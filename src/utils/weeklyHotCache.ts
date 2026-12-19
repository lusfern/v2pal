import { File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';

import { WEEKLY_HOT_MAX_LIMIT, WEEKLY_HOT_MAX_PAGE } from '@/api/config';
import type { WeeklyHotTopic, WeeklyHotTopicsPage } from '@/api/types';

export const WEEKLY_HOT_CACHE_FILENAME = 'weekly-hot-cache-v1.json';
export const WEEKLY_HOT_CACHE_VERSION = 1 as const;
export const WEEKLY_HOT_FRESH_TTL_MS = 60 * 60 * 1000;
export const WEEKLY_HOT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
export const WEEKLY_HOT_MAX_CACHED_PAGES = 3;
export const WEEKLY_HOT_MAX_PREVIEW_CHARS = 320;
export const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;

export interface WeeklyHotDiskCacheV1 {
  version: 1;
  limit: number;
  savedAt: number;
  pages: WeeklyHotTopicsPage[];
}

export interface WeeklyHotCacheEntry {
  limit: number;
  pages: WeeklyHotTopicsPage[];
  savedAt: number;
  isFresh: boolean;
}

export interface LoadWeeklyHotPageOptions {
  force?: boolean;
  now?: number;
  onRevalidated?: (page: WeeklyHotTopicsPage, savedAt: number) => void;
}

interface InMemoryEntry {
  limit: number;
  savedAt: number;
  pages: WeeklyHotTopicsPage[];
}

let memoryEntry: InMemoryEntry | null = null;
let readInFlight: Promise<WeeklyHotCacheEntry | null> | null = null;
let readInFlightLimit = 0;
let pendingWrite: { serialized: string; generation: number } | null = null;
let writeInFlight: Promise<void> | null = null;
let page1NetworkInFlight: Promise<WeeklyHotTopicsPage> | null = null;
let page1NetworkGeneration = 0;
let page1NetworkLimit = 0;
let cacheGeneration = 0;
const revalidatedListeners = new Set<(page: WeeklyHotTopicsPage, savedAt: number) => void>();

function optionalNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

function optionalPositiveSafeInt(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

function optionalNonNegativeFiniteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
}

function sanitizeImageUrlForPlatform(rawUrl: unknown, imageStatus: unknown): string | undefined {
  if (typeof imageStatus === 'string' && imageStatus !== 'ready') {
    return undefined;
  }
  const trimmed = optionalNonEmptyString(rawUrl);
  if (!trimmed) return undefined;
  const protocolOk =
    Platform.OS === 'ios' ? /^https:\/\//i.test(trimmed) : /^https?:\/\//i.test(trimmed);
  return protocolOk ? trimmed : undefined;
}

/** Trim a WeeklyHotTopic to list-relevant fields, enforcing preview cap and platform image policy. */
export function trimWeeklyHotTopicForCache(raw: unknown): WeeklyHotTopic | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Partial<WeeklyHotTopic>;
  const id = optionalPositiveSafeInt(candidate.id);
  const title = optionalNonEmptyString(candidate.title);
  if (id === undefined || !title) {
    return null;
  }

  const rawContent = optionalNonEmptyString(candidate.content);
  const content = rawContent
    ? rawContent.replace(/\s+/g, ' ').trim().slice(0, WEEKLY_HOT_MAX_PREVIEW_CHARS) || undefined
    : undefined;

  const imageStatus = optionalNonEmptyString(candidate.imageStatus);
  const imageUrl = sanitizeImageUrlForPlatform(candidate.imageUrl, imageStatus);
  const rawThumbhash = optionalNonEmptyString(candidate.thumbhash);
  const thumbhash =
    imageUrl && rawThumbhash && rawThumbhash.length <= 256 ? rawThumbhash : undefined;
  const rank =
    typeof candidate.rank === 'number' && Number.isFinite(candidate.rank) && candidate.rank > 0
      ? Math.trunc(candidate.rank)
      : 1;
  const replies = optionalNonNegativeFiniteNumber(candidate.replies) ?? 0;
  const created = optionalNonNegativeFiniteNumber(candidate.created) ?? 0;
  const url = optionalNonEmptyString(candidate.url);
  const firstHotAt = optionalNonNegativeFiniteNumber(candidate.firstHotAt);
  const lastHotAt = optionalNonNegativeFiniteNumber(candidate.lastHotAt);

  let member: WeeklyHotTopic['member'];
  if (candidate.member && typeof candidate.member === 'object') {
    const username = optionalNonEmptyString(candidate.member.username);
    if (username) {
      const memberId = optionalPositiveSafeInt(candidate.member.id);
      const avatar = optionalNonEmptyString(candidate.member.avatar);
      member = {
        username,
        ...(memberId !== undefined ? { id: memberId } : {}),
        ...(avatar ? { avatar } : {}),
        ...(candidate.member.isPro === true ? { isPro: true } : {}),
        ...(candidate.member.isPro === true && Number.isSafeInteger(candidate.member.proTier)
          ? { proTier: candidate.member.proTier }
          : {}),
      };
    }
  }

  let node: WeeklyHotTopic['node'];
  if (candidate.node && typeof candidate.node === 'object') {
    const name = optionalNonEmptyString(candidate.node.name);
    if (name) {
      const nodeTitle = optionalNonEmptyString(candidate.node.title) ?? name;
      const avatar = optionalNonEmptyString(candidate.node.avatar);
      node = {
        name,
        title: nodeTitle,
        ...(avatar ? { avatar } : {}),
      };
    }
  }

  return {
    id,
    rank,
    title,
    replies,
    created,
    ...(content ? { content } : {}),
    ...(url ? { url } : {}),
    ...(member ? { member } : {}),
    ...(node ? { node } : {}),
    ...(imageUrl ? { imageUrl } : {}),
    ...(imageStatus ? { imageStatus } : {}),
    ...(thumbhash ? { thumbhash } : {}),
    ...(firstHotAt !== undefined ? { firstHotAt } : {}),
    ...(lastHotAt !== undefined ? { lastHotAt } : {}),
  };
}

/** Validate and deduplicate a single WeeklyHotTopicsPage. Returns null if malformed or empty. */
export function trimWeeklyHotPageForCache(raw: unknown): WeeklyHotTopicsPage | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Partial<WeeklyHotTopicsPage>;

  const page = optionalPositiveSafeInt(candidate.page);
  const limit = optionalPositiveSafeInt(candidate.limit);
  if (
    page === undefined ||
    page > WEEKLY_HOT_MAX_PAGE ||
    limit === undefined ||
    limit > WEEKLY_HOT_MAX_LIMIT
  ) {
    return null;
  }

  if (!Array.isArray(candidate.items) || candidate.items.length === 0) {
    return null;
  }

  const seen = new Set<number>();
  const items: WeeklyHotTopic[] = [];
  for (const entry of candidate.items) {
    const trimmed = trimWeeklyHotTopicForCache(entry);
    if (!trimmed || seen.has(trimmed.id)) continue;
    seen.add(trimmed.id);
    items.push(trimmed);
  }

  if (items.length === 0) {
    return null;
  }

  const hasMore = Boolean(candidate.hasMore);
  const rawNextPage = candidate.nextPage;
  const nextPage =
    hasMore &&
    typeof rawNextPage === 'number' &&
    Number.isInteger(rawNextPage) &&
    rawNextPage >= 1 &&
    rawNextPage <= WEEKLY_HOT_MAX_PAGE
      ? rawNextPage
      : null;

  const period = optionalNonEmptyString(candidate.period) ?? 'weekly';
  const windowDays =
    typeof candidate.windowDays === 'number' &&
    Number.isFinite(candidate.windowDays) &&
    candidate.windowDays > 0
      ? candidate.windowDays
      : 7;
  const sort = optionalNonEmptyString(candidate.sort) ?? 'replies';
  const since = optionalNonEmptyString(candidate.since);
  const until = optionalNonEmptyString(candidate.until);

  return {
    period,
    windowDays,
    sort,
    ...(since ? { since } : {}),
    ...(until ? { until } : {}),
    page,
    limit,
    hasMore,
    nextPage,
    items,
  };
}

function collectContiguousPages(
  rawPages: readonly unknown[],
  expectedLimit: number,
): WeeklyHotTopicsPage[] {
  const pages: WeeklyHotTopicsPage[] = [];
  for (let i = 0; i < rawPages.length && pages.length < WEEKLY_HOT_MAX_CACHED_PAGES; i += 1) {
    const trimmed = trimWeeklyHotPageForCache(rawPages[i]);
    if (!trimmed || trimmed.page !== i + 1 || trimmed.limit !== expectedLimit) {
      break;
    }
    pages.push(trimmed);
  }
  return pages;
}

/** Serialize up to 3 contiguous pages of weekly hot topics for disk persistence. */
export function serializeWeeklyHotCache(
  limit: number,
  pages: readonly WeeklyHotTopicsPage[],
  savedAt = Date.now(),
): string | null {
  if (typeof savedAt !== 'number' || !Number.isFinite(savedAt) || savedAt <= 0) {
    return null;
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > WEEKLY_HOT_MAX_LIMIT) {
    return null;
  }
  if (!Array.isArray(pages) || pages.length === 0) {
    return null;
  }

  const contiguous = collectContiguousPages(pages, limit);
  if (contiguous.length === 0) {
    return null;
  }

  const payload: WeeklyHotDiskCacheV1 = {
    version: WEEKLY_HOT_CACHE_VERSION,
    limit,
    savedAt,
    pages: contiguous,
  };
  return JSON.stringify(payload);
}

/** Parse and validate serialized weekly hot disk cache, computing 1h freshness and rejecting >7d stale/corrupt payloads. */
export function parseWeeklyHotCache(
  raw: string | null | undefined,
  now = Date.now(),
): WeeklyHotCacheEntry | null {
  if (typeof raw !== 'string' || !raw) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }

  if (!parsed || typeof parsed !== 'object') return null;
  const candidate = parsed as Partial<WeeklyHotDiskCacheV1>;
  if (candidate.version !== WEEKLY_HOT_CACHE_VERSION) return null;

  const limit = optionalPositiveSafeInt(candidate.limit);
  if (limit === undefined || limit > WEEKLY_HOT_MAX_LIMIT) return null;

  const savedAt = candidate.savedAt;
  if (
    typeof savedAt !== 'number' ||
    !Number.isFinite(savedAt) ||
    savedAt <= 0 ||
    savedAt > now + MAX_FUTURE_SKEW_MS ||
    now - savedAt > WEEKLY_HOT_MAX_AGE_MS
  ) {
    return null;
  }

  if (!Array.isArray(candidate.pages) || candidate.pages.length === 0) {
    return null;
  }

  const pages = collectContiguousPages(candidate.pages, limit);
  if (pages.length === 0) {
    return null;
  }

  return {
    limit,
    pages,
    savedAt,
    isFresh: now - savedAt <= WEEKLY_HOT_FRESH_TTL_MS,
  };
}

function getWeeklyHotCacheFile(): File | null {
  if (Platform.OS === 'web') return null;
  try {
    const cacheDir = Paths.cache;
    if (!cacheDir) return null;
    return new File(cacheDir, WEEKLY_HOT_CACHE_FILENAME);
  } catch {
    return null;
  }
}

function deleteDiskCacheFile(file: File | null): void {
  if (!file) return;
  try {
    if (file.exists) {
      file.delete();
    }
  } catch {
    // ignore file deletion errors
  }
}

/** Synchronously inspect the in-memory weekly hot cache for instant initialData rendering. */
export function peekWeeklyHotMemoryCache(
  limit: number,
  now = Date.now(),
): WeeklyHotCacheEntry | null {
  if (!memoryEntry) return null;
  const { limit: entryLimit, pages, savedAt } = memoryEntry;
  if (savedAt > now + MAX_FUTURE_SKEW_MS || now - savedAt > WEEKLY_HOT_MAX_AGE_MS) {
    memoryEntry = null;
    return null;
  }
  if (entryLimit !== limit || pages.length === 0) {
    return null;
  }
  return {
    limit: entryLimit,
    pages,
    savedAt,
    isFresh: now - savedAt <= WEEKLY_HOT_FRESH_TTL_MS,
  };
}

/** Lazily read weekly hot cache from memory or `Paths.cache`, deduplicating concurrent reads. */
export async function readWeeklyHotDiskCache(
  limit: number,
  now = Date.now(),
): Promise<WeeklyHotCacheEntry | null> {
  const memHit = peekWeeklyHotMemoryCache(limit, now);
  if (memHit) {
    return memHit;
  }

  if (readInFlight && readInFlightLimit === limit) {
    return readInFlight;
  }

  const file = getWeeklyHotCacheFile();
  if (!file) {
    return null;
  }

  const startGeneration = cacheGeneration;
  readInFlightLimit = limit;
  const task = (async (): Promise<WeeklyHotCacheEntry | null> => {
    try {
      if (!file.exists) {
        return null;
      }
      const raw = await file.text();
      if (cacheGeneration !== startGeneration) {
        return null;
      }
      const entry = parseWeeklyHotCache(raw, now);
      if (!entry || entry.limit !== limit) {
        return null;
      }
      if (cacheGeneration !== startGeneration) {
        return null;
      }
      memoryEntry = { limit: entry.limit, pages: entry.pages, savedAt: entry.savedAt };
      return entry;
    } catch {
      return null;
    }
  })().finally(() => {
    if (readInFlight === task) {
      readInFlight = null;
      readInFlightLimit = 0;
    }
  });

  readInFlight = task;
  return task;
}

/** Serialize and coalesce concurrent writes to the weekly hot disk cache file. */
export async function writeWeeklyHotDiskCache(
  limit: number,
  pages: readonly WeeklyHotTopicsPage[],
  savedAt = Date.now(),
): Promise<void> {
  const file = getWeeklyHotCacheFile();
  if (!file) return;

  const serialized = serializeWeeklyHotCache(limit, pages, savedAt);
  if (!serialized) return;

  pendingWrite = { serialized, generation: cacheGeneration };
  if (writeInFlight) {
    return writeInFlight;
  }

  const task = (async () => {
    while (pendingWrite) {
      const next = pendingWrite;
      pendingWrite = null;
      if (next.generation !== cacheGeneration) {
        continue;
      }
      try {
        await file.write(next.serialized);
        if (next.generation !== cacheGeneration) {
          deleteDiskCacheFile(file);
        }
      } catch {
        // ignore disk write failures
      }
    }
  })().finally(() => {
    if (writeInFlight === task) {
      writeInFlight = null;
    }
  });

  writeInFlight = task;
  return task;
}

/** Synchronously invalidate in-memory state and delete the weekly hot disk cache file. */
export function clearWeeklyHotCache(): void {
  cacheGeneration += 1;
  memoryEntry = null;
  pendingWrite = null;
  readInFlight = null;
  readInFlightLimit = 0;
  page1NetworkInFlight = null;
  page1NetworkLimit = 0;
  revalidatedListeners.clear();
  deleteDiskCacheFile(getWeeklyHotCacheFile());
}

function fetchAndPersistPage1(
  limit: number,
  fetcher: () => Promise<WeeklyHotTopicsPage>,
  nowOverride?: number,
  startGeneration = cacheGeneration,
): Promise<WeeklyHotTopicsPage> {
  if (startGeneration !== cacheGeneration) {
    return Promise.resolve()
      .then(() => fetcher())
      .then((fetched) => trimWeeklyHotPageForCache(fetched) ?? fetched);
  }
  if (
    page1NetworkInFlight &&
    page1NetworkGeneration === startGeneration &&
    page1NetworkLimit === limit
  ) {
    return page1NetworkInFlight;
  }

  page1NetworkGeneration = startGeneration;
  page1NetworkLimit = limit;

  const task = Promise.resolve()
    .then(() => fetcher())
    .then((fetched) => {
      const trimmed = trimWeeklyHotPageForCache(fetched);
      if (cacheGeneration === startGeneration && trimmed && trimmed.page === 1) {
        const savedAt =
          typeof nowOverride === 'number' && Number.isFinite(nowOverride) && nowOverride > 0
            ? nowOverride
            : Date.now();
        const nextPages = [trimmed];
        memoryEntry = { limit, pages: nextPages, savedAt };
        void writeWeeklyHotDiskCache(limit, nextPages, savedAt);

        const listeners = Array.from(revalidatedListeners);
        revalidatedListeners.clear();
        for (const listener of listeners) {
          try {
            listener(trimmed, savedAt);
          } catch {
            // ignore listener failures
          }
        }
      }
      return trimmed ?? fetched;
    })
    .finally(() => {
      if (page1NetworkInFlight === task) {
        page1NetworkInFlight = null;
        page1NetworkLimit = 0;
        revalidatedListeners.clear();
      }
    });

  page1NetworkInFlight = task;
  return task;
}

/**
 * Load a page of weekly hot topics with lazy disk cache and 1h-fresh / 7d-SWR policy:
 * - Page 1:
 *   - `force: true` bypasses cache, fetches page 1, and resets cached pages to `[freshPage1]`.
 *   - Within 1h: returns cached page 1 immediately without network request.
 *   - Between 1h and 7d: returns cached page 1 immediately and silently revalidates in background.
 *   - Missing, >7d expired, or corrupted cache: fetches from network and persists.
 * - Page 2+:
 *   - `!force` & fresh snapshot already caches that page: returns cached page immediately.
 *   - Otherwise fetches from network and appends up to `WEEKLY_HOT_MAX_CACHED_PAGES`, preserving page 1's `savedAt`.
 */
export async function loadWeeklyHotPageWithCache(
  page: number,
  limit: number,
  fetcher: () => Promise<WeeklyHotTopicsPage>,
  options?: LoadWeeklyHotPageOptions,
): Promise<WeeklyHotTopicsPage> {
  const now = options?.now ?? Date.now();
  const startGeneration = cacheGeneration;

  if (page === 1) {
    if (options?.force) {
      return fetchAndPersistPage1(limit, fetcher, options.now, startGeneration);
    }

    const cached = await readWeeklyHotDiskCache(limit, now);
    if (cached && cached.pages.length > 0) {
      if (!cached.isFresh) {
        if (options?.onRevalidated) {
          revalidatedListeners.add(options.onRevalidated);
        }
        void fetchAndPersistPage1(limit, fetcher, options?.now, startGeneration).catch(() => {});
      }
      return cached.pages[0];
    }

    return fetchAndPersistPage1(limit, fetcher, options?.now, startGeneration);
  }

  if (!options?.force) {
    const cached = await readWeeklyHotDiskCache(limit, now);
    const cachedPage = cached?.isFresh ? cached.pages[page - 1] : undefined;
    if (cachedPage && cachedPage.page === page) {
      return cachedPage;
    }
  }

  const fetched = await fetcher();
  const trimmed = trimWeeklyHotPageForCache(fetched);
  if (
    cacheGeneration === startGeneration &&
    trimmed &&
    trimmed.page === page &&
    trimmed.limit === limit &&
    page <= WEEKLY_HOT_MAX_CACHED_PAGES &&
    memoryEntry &&
    memoryEntry.limit === limit &&
    memoryEntry.pages.length >= page - 1
  ) {
    const nextPages = [...memoryEntry.pages.slice(0, page - 1), trimmed];
    memoryEntry = {
      limit,
      pages: nextPages,
      savedAt: memoryEntry.savedAt,
    };
    void writeWeeklyHotDiskCache(limit, nextPages, memoryEntry.savedAt);
  }

  return trimmed ?? fetched;
}

export async function flushWeeklyHotCacheWritesForTests(): Promise<void> {
  if (writeInFlight) {
    await writeInFlight;
  }
}

export function resetWeeklyHotCacheForTests(): void {
  clearWeeklyHotCache();
}
