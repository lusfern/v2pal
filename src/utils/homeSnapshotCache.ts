import AsyncStorage from '@react-native-async-storage/async-storage';
import type { InfiniteData, QueryClient, QueryKey } from '@tanstack/react-query';

import type { PaginatedResult, TopicSummary } from '@/api/types';

export const HOME_SNAPSHOT_STORAGE_KEY = 'v2pal_home_snapshot_v1';
export const HOME_SNAPSHOT_VERSION = 1 as const;
export const HOME_SNAPSHOT_MAX_AGE_MS = 24 * 60 * 60 * 1000;
export const SNAPSHOT_STALE_UPDATED_AT = 1;
export const MAX_FEED_SNAPSHOT_ITEMS = 30;
export const MAX_HOT_API_SNAPSHOT_ITEMS = 15;
export const MAX_PREVIEW_CHARS = 320;
export const SAVE_DEBOUNCE_MS = 1_000;
export const SAVE_TOUCH_INTERVAL_MS = 60 * 60 * 1000;

const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;

const HTML_ENTITY_MAP: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&apos;': "'",
  '&nbsp;': ' ',
};

export interface HomeSnapshotScope {
  accountKey: string;
  hasToken: boolean;
  webUsername?: string;
}

export interface HomeSnapshotV1 {
  version: 1;
  savedAt: number;
  accountKey: string;
  hasToken: boolean;
  webUsername?: string;
  defaultTabKey: string;
  feed?: {
    feedKey: string;
    page: PaginatedResult<TopicSummary>;
  };
  hotApi?: PaginatedResult<TopicSummary>;
  hotWeb?: PaginatedResult<TopicSummary>;
}

export interface HomeSnapshotKeyBuilders {
  hotApiKey: QueryKey;
  hotWebKey: (webUsername?: string) => QueryKey;
  feedKey: (
    feedKey: string,
    scope: { hasToken: boolean; accountKey: string },
    webUsername?: string,
  ) => QueryKey;
}

function decodePreviewEntities(input: string): string {
  return input
    .replace(/&(?:amp|lt|gt|quot|#39|apos|nbsp);/g, (match) => HTML_ENTITY_MAP[match] ?? match)
    .replace(/&#(\d+);/g, (_, num: string) => {
      const code = Number(num);
      return Number.isInteger(code) && code >= 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : '';
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isInteger(code) && code >= 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : '';
    });
}

function sanitizePreviewText(rawContent?: string, rawHtml?: string): string | undefined {
  let text = '';
  if (typeof rawContent === 'string' && rawContent.trim()) {
    text = rawContent;
  } else if (typeof rawHtml === 'string' && rawHtml.trim()) {
    text = decodePreviewEntities(
      rawHtml
        .replace(/<br\s*\/?>/gi, ' ')
        .replace(/<\/p>/gi, ' ')
        .replace(/<[^>]+>/g, ''),
    );
  }
  if (!text) return undefined;
  const compact = text.replace(/\s+/g, ' ').trim();
  if (!compact) return undefined;
  return compact.slice(0, MAX_PREVIEW_CHARS);
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function optionalNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

/** Trim a topic item down to lightweight fields needed for HomeFeed / HotTopicsHeader first-paint. */
export function trimTopicForSnapshot(topic: unknown): TopicSummary | null {
  if (!topic || typeof topic !== 'object') return null;
  const candidate = topic as Partial<TopicSummary>;
  const id = candidate.id;
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0) {
    return null;
  }
  const title = optionalNonEmptyString(candidate.title);
  if (!title) return null;

  const content = sanitizePreviewText(candidate.content, candidate.contentRendered);
  const replies = finiteNumber(candidate.replies);
  const created = finiteNumber(candidate.created);
  const lastModified = finiteNumber(candidate.lastModified);
  const lastTouched = finiteNumber(candidate.lastTouched);
  const url = optionalNonEmptyString(candidate.url);
  const lastReplyBy = optionalNonEmptyString(candidate.lastReplyBy);
  const imageStatus = optionalNonEmptyString(candidate.imageStatus);
  const rawImageUrl = optionalNonEmptyString(candidate.imageUrl);
  const imageUrl =
    rawImageUrl && /^https?:\/\//i.test(rawImageUrl) && (!imageStatus || imageStatus === 'ready')
      ? rawImageUrl
      : undefined;
  const rawThumbhash = optionalNonEmptyString(candidate.thumbhash);
  const thumbhash =
    imageUrl && rawThumbhash && rawThumbhash.length <= 256 ? rawThumbhash : undefined;

  let member: TopicSummary['member'];
  if (candidate.member && typeof candidate.member === 'object') {
    const username = optionalNonEmptyString(candidate.member.username);
    if (username) {
      const memberId = finiteNumber(candidate.member.id);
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

  let node: TopicSummary['node'];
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
    title,
    replies: replies !== undefined && replies >= 0 ? replies : 0,
    created: created !== undefined && created >= 0 ? created : 0,
    ...(content ? { content } : {}),
    ...(url ? { url } : {}),
    ...(lastModified !== undefined ? { lastModified } : {}),
    ...(lastTouched !== undefined ? { lastTouched } : {}),
    ...(lastReplyBy ? { lastReplyBy } : {}),
    ...(member ? { member } : {}),
    ...(node ? { node } : {}),
    ...(imageUrl ? { imageUrl } : {}),
    ...(imageStatus ? { imageStatus } : {}),
    ...(thumbhash ? { thumbhash } : {}),
    ...(candidate.isPinned === true ? { isPinned: true } : {}),
  };
}

/** Validate, deduplicate, and cap a first-page feed payload for disk persistence. */
export function trimPageForSnapshot(
  raw: unknown,
  maxItems: number,
): PaginatedResult<TopicSummary> | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Partial<PaginatedResult<TopicSummary>>;
  if (!Array.isArray(candidate.items) || candidate.items.length === 0) {
    return null;
  }

  const seen = new Set<number>();
  const items: TopicSummary[] = [];
  for (const entry of candidate.items) {
    const trimmed = trimTopicForSnapshot(entry);
    if (!trimmed || seen.has(trimmed.id)) continue;
    seen.add(trimmed.id);
    items.push(trimmed);
    if (items.length >= maxItems) break;
  }

  if (items.length === 0) {
    return null;
  }

  const source: PaginatedResult<TopicSummary>['source'] =
    candidate.source === 'v2' || candidate.source === 'v1' || candidate.source === 'web'
      ? candidate.source
      : 'web';

  return {
    items,
    page: 1,
    hasMore: Boolean(candidate.hasMore),
    source,
  };
}

/** Parse and validate a serialized Home snapshot from storage, rejecting stale or malformed payloads. */
export function parseHomeSnapshot(raw: string | null, now = Date.now()): HomeSnapshotV1 | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;

  const candidate = parsed as Partial<HomeSnapshotV1>;
  if (candidate.version !== HOME_SNAPSHOT_VERSION) return null;
  if (typeof candidate.hasToken !== 'boolean') return null;

  const accountKey = optionalNonEmptyString(candidate.accountKey);
  const defaultTabKey = optionalNonEmptyString(candidate.defaultTabKey);
  if (!accountKey || !defaultTabKey) return null;

  const savedAt = finiteNumber(candidate.savedAt);
  if (
    savedAt === undefined ||
    savedAt <= 0 ||
    now - savedAt > HOME_SNAPSHOT_MAX_AGE_MS ||
    savedAt > now + MAX_FUTURE_SKEW_MS
  ) {
    return null;
  }

  const webUsername = optionalNonEmptyString(candidate.webUsername);

  let feed: HomeSnapshotV1['feed'];
  if (candidate.feed && typeof candidate.feed === 'object') {
    const feedKey = optionalNonEmptyString(candidate.feed.feedKey);
    const page = feedKey ? trimPageForSnapshot(candidate.feed.page, MAX_FEED_SNAPSHOT_ITEMS) : null;
    if (feedKey && page) {
      feed = { feedKey, page };
    }
  }

  const hotApi = trimPageForSnapshot(candidate.hotApi, MAX_HOT_API_SNAPSHOT_ITEMS) ?? undefined;
  const hotWeb = trimPageForSnapshot(candidate.hotWeb, MAX_FEED_SNAPSHOT_ITEMS) ?? undefined;

  if (!feed && !hotApi && !hotWeb) {
    return null;
  }

  return {
    version: HOME_SNAPSHOT_VERSION,
    savedAt,
    accountKey,
    hasToken: candidate.hasToken,
    ...(webUsername ? { webUsername } : {}),
    defaultTabKey,
    ...(feed ? { feed } : {}),
    ...(hotApi ? { hotApi } : {}),
    ...(hotWeb ? { hotWeb } : {}),
  };
}

/** Build a trimmed Home snapshot object for the active read scope and default tab. */
export function buildHomeSnapshot(input: {
  scope: HomeSnapshotScope;
  defaultTabKey: string;
  feedPage?: PaginatedResult<TopicSummary>;
  hotApiPage?: PaginatedResult<TopicSummary>;
  hotWebPage?: PaginatedResult<TopicSummary>;
  now?: number;
}): HomeSnapshotV1 | null {
  const accountKey = optionalNonEmptyString(input.scope.accountKey);
  const defaultTabKey = optionalNonEmptyString(input.defaultTabKey);
  if (!accountKey || !defaultTabKey) return null;

  const webUsername = optionalNonEmptyString(input.scope.webUsername);
  const isHotTab = defaultTabKey === 'hot' || defaultTabKey === 'tab:hot';

  const hotApi = trimPageForSnapshot(input.hotApiPage, MAX_HOT_API_SNAPSHOT_ITEMS) ?? undefined;
  const hotWeb = isHotTab
    ? (trimPageForSnapshot(input.hotWebPage, MAX_FEED_SNAPSHOT_ITEMS) ?? undefined)
    : undefined;
  const feedPage = !isHotTab
    ? (trimPageForSnapshot(input.feedPage, MAX_FEED_SNAPSHOT_ITEMS) ?? undefined)
    : undefined;
  const feed = feedPage ? { feedKey: defaultTabKey, page: feedPage } : undefined;

  if (!feed && !hotApi && !hotWeb) {
    return null;
  }

  return {
    version: HOME_SNAPSHOT_VERSION,
    savedAt: input.now ?? Date.now(),
    accountKey,
    hasToken: input.scope.hasToken,
    ...(webUsername ? { webUsername } : {}),
    defaultTabKey,
    ...(feed ? { feed } : {}),
    ...(hotApi ? { hotApi } : {}),
    ...(hotWeb ? { hotWeb } : {}),
  };
}

/** Seed a validated Home snapshot into TanStack Query with stale timestamps for background SWR. */
export function seedHomeSnapshotToQueryClient(
  queryClient: QueryClient,
  snapshot: HomeSnapshotV1,
  scope: HomeSnapshotScope,
  keys: HomeSnapshotKeyBuilders,
): { seededFeed: boolean; seededHotApi: boolean; seededHotWeb: boolean } {
  const outcome = { seededFeed: false, seededHotApi: false, seededHotWeb: false };
  if (snapshot.accountKey !== scope.accountKey) {
    return outcome;
  }

  const scopeWebUsername = optionalNonEmptyString(scope.webUsername);
  const snapshotWebUsername = optionalNonEmptyString(snapshot.webUsername);

  if (snapshot.hotApi?.items.length && queryClient.getQueryData(keys.hotApiKey) === undefined) {
    queryClient.setQueryData<PaginatedResult<TopicSummary>>(keys.hotApiKey, snapshot.hotApi, {
      updatedAt: SNAPSHOT_STALE_UPDATED_AT,
    });
    outcome.seededHotApi = true;
  }

  if (snapshot.hotWeb?.items.length && snapshotWebUsername === scopeWebUsername) {
    const hotWebKey = keys.hotWebKey(scopeWebUsername);
    if (queryClient.getQueryData(hotWebKey) === undefined) {
      queryClient.setQueryData<PaginatedResult<TopicSummary>>(hotWebKey, snapshot.hotWeb, {
        updatedAt: SNAPSHOT_STALE_UPDATED_AT,
      });
      outcome.seededHotWeb = true;
    }
  }

  if (snapshot.feed?.page.items.length) {
    const { feedKey, page } = snapshot.feed;
    const isSectionTab = feedKey === 'all' || feedKey.startsWith('tab:');
    let scopeMatches = false;

    if (isSectionTab) {
      const section = feedKey === 'all' ? 'all' : feedKey.slice(4);
      const requiresWebAuth = section === 'members' || section === 'nodes';
      scopeMatches =
        (!requiresWebAuth || Boolean(scopeWebUsername)) && snapshotWebUsername === scopeWebUsername;
    } else {
      scopeMatches = snapshot.hasToken === scope.hasToken;
    }

    if (scopeMatches) {
      const feedQueryKey = keys.feedKey(
        feedKey,
        { hasToken: scope.hasToken, accountKey: scope.accountKey },
        scopeWebUsername,
      );
      if (queryClient.getQueryData(feedQueryKey) === undefined) {
        queryClient.setQueryData<InfiniteData<PaginatedResult<TopicSummary>>>(
          feedQueryKey,
          { pages: [page], pageParams: [1] },
          { updatedAt: SNAPSHOT_STALE_UPDATED_AT },
        );
        outcome.seededFeed = true;
      }
    }
  }

  return outcome;
}

let preloadPromise: Promise<HomeSnapshotV1 | null> | null = null;
let loadedSnapshot: HomeSnapshotV1 | null = null;
let hasPreloaded = false;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let pendingSnapshot: HomeSnapshotV1 | null = null;
let lastSavedSignature = '';
let lastSavedAt = 0;
let generation = 0;

function clearScheduledTimer(): void {
  if (saveTimer !== null) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
}

function buildSnapshotSignature(snapshot: HomeSnapshotV1): string {
  return JSON.stringify({ ...snapshot, savedAt: 0 });
}

/** Kick off or await the initial AsyncStorage read for the Home snapshot. */
export function preloadHomeSnapshot(): Promise<HomeSnapshotV1 | null> {
  if (hasPreloaded) {
    return Promise.resolve(loadedSnapshot);
  }
  if (preloadPromise) {
    return preloadPromise;
  }

  const startGeneration = generation;
  let task!: Promise<HomeSnapshotV1 | null>;
  task = (async () => {
    try {
      const raw = await AsyncStorage?.getItem?.(HOME_SNAPSHOT_STORAGE_KEY);
      if (generation !== startGeneration) {
        return loadedSnapshot;
      }
      const parsed = parseHomeSnapshot(raw ?? null);
      loadedSnapshot = parsed;
      hasPreloaded = true;
      return parsed;
    } catch {
      if (generation === startGeneration) {
        loadedSnapshot = null;
        hasPreloaded = true;
      }
      return null;
    } finally {
      if (preloadPromise === task) {
        preloadPromise = null;
      }
    }
  })();

  preloadPromise = task;
  return task;
}

/** Synchronously inspect whether the disk snapshot preload has finished. */
export function getPreloadedHomeSnapshot(): {
  loaded: boolean;
  snapshot: HomeSnapshotV1 | null;
} {
  return {
    loaded: hasPreloaded,
    snapshot: loadedSnapshot,
  };
}

/** Debounce persistence of the latest Home snapshot to AsyncStorage. */
export function scheduleHomeSnapshotSave(
  snapshot: HomeSnapshotV1,
  delayMs = SAVE_DEBOUNCE_MS,
): void {
  pendingSnapshot = snapshot;
  loadedSnapshot = snapshot;
  hasPreloaded = true;
  clearScheduledTimer();
  saveTimer = setTimeout(() => {
    saveTimer = null;
    void flushHomeSnapshotSave();
  }, delayMs);
}

/** Immediately flush any pending Home snapshot write to AsyncStorage. */
export async function flushHomeSnapshotSave(): Promise<void> {
  clearScheduledTimer();
  const snapshot = pendingSnapshot;
  pendingSnapshot = null;
  if (!snapshot) return;

  const signature = buildSnapshotSignature(snapshot);
  if (signature === lastSavedSignature && snapshot.savedAt - lastSavedAt < SAVE_TOUCH_INTERVAL_MS) {
    return;
  }

  const writeGeneration = generation;
  try {
    await AsyncStorage?.setItem?.(HOME_SNAPSHOT_STORAGE_KEY, JSON.stringify(snapshot));
    if (generation === writeGeneration) {
      lastSavedSignature = signature;
      lastSavedAt = snapshot.savedAt;
    }
  } catch {
    // Best-effort local snapshot persistence
  }
}

/** Cancel pending snapshot writes and remove the cached Home snapshot from memory and disk. */
export async function clearHomeSnapshot(): Promise<void> {
  generation += 1;
  clearScheduledTimer();
  pendingSnapshot = null;
  loadedSnapshot = null;
  hasPreloaded = true;
  preloadPromise = null;
  lastSavedSignature = '';
  lastSavedAt = 0;

  try {
    await AsyncStorage?.removeItem?.(HOME_SNAPSHOT_STORAGE_KEY);
  } catch {
    // Ignore storage removal failures
  }
}

/** Reset module-level snapshot state (for unit tests only). */
export function resetHomeSnapshotCacheForTests(): void {
  generation += 1;
  clearScheduledTimer();
  pendingSnapshot = null;
  loadedSnapshot = null;
  hasPreloaded = false;
  preloadPromise = null;
  lastSavedSignature = '';
  lastSavedAt = 0;
}
