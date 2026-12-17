import { File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';

import type { NodeSummary } from '@/api/types';

export const ALL_NODES_CACHE_FILENAME = 'all-nodes-cache-v1.json';
export const ALL_NODES_CACHE_VERSION = 1 as const;
export const ALL_NODES_FRESH_TTL_MS = 24 * 60 * 60 * 1000;
export const ALL_NODES_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
export const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;

export interface AllNodesDiskCacheV1 {
  version: 1;
  savedAt: number;
  items: NodeSummary[];
}

export interface AllNodesCacheEntry {
  items: NodeSummary[];
  savedAt: number;
  isFresh: boolean;
}

export interface LoadAllNodesOptions {
  force?: boolean;
  now?: number;
  onRevalidated?: (items: NodeSummary[]) => void;
}

interface InMemoryEntry {
  items: NodeSummary[];
  savedAt: number;
}

let memoryEntry: InMemoryEntry | null = null;
let readInFlight: Promise<AllNodesCacheEntry | null> | null = null;
let pendingWrite: { serialized: string; generation: number } | null = null;
let writeInFlight: Promise<void> | null = null;
let networkInFlight: Promise<NodeSummary[]> | null = null;
let networkGeneration = 0;
let cacheGeneration = 0;
const revalidatedListeners = new Set<(items: NodeSummary[]) => void>();

function optionalNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

function optionalNonNegativeFiniteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
}

function optionalPositiveSafeInt(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

/** Trim a normalized NodeSummary down to list-relevant fields, dropping footer/url/unknown extras. */
export function trimNodeForCache(node: unknown): NodeSummary | null {
  if (!node || typeof node !== 'object') return null;
  const candidate = node as Partial<NodeSummary>;
  const name = optionalNonEmptyString(candidate.name);
  if (!name) return null;

  const title = optionalNonEmptyString(candidate.title) ?? name;
  const id = optionalPositiveSafeInt(candidate.id);
  const header = optionalNonEmptyString(candidate.header);
  const avatar = optionalNonEmptyString(candidate.avatar);
  const topics = optionalNonNegativeFiniteNumber(candidate.topics);
  const stars = optionalNonNegativeFiniteNumber(candidate.stars);
  const parentNodeName = optionalNonEmptyString(candidate.parentNodeName);

  return {
    ...(id !== undefined ? { id } : {}),
    name,
    title,
    ...(header ? { header } : {}),
    ...(avatar ? { avatar } : {}),
    ...(topics !== undefined ? { topics } : {}),
    ...(stars !== undefined ? { stars } : {}),
    ...(parentNodeName ? { parentNodeName } : {}),
  };
}

/** Validate and deduplicate a list of nodes by lowercase name while preserving order. */
export function trimNodesForCache(rawItems: unknown): NodeSummary[] {
  if (!Array.isArray(rawItems) || rawItems.length === 0) return [];

  const seen = new Set<string>();
  const items: NodeSummary[] = [];

  for (const entry of rawItems) {
    const trimmed = trimNodeForCache(entry);
    if (!trimmed) continue;
    const key = trimmed.name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    items.push(trimmed);
  }

  return items;
}

/** Serialize trimmed all-nodes payload for disk persistence. */
export function serializeAllNodesCache(
  items: readonly NodeSummary[],
  savedAt = Date.now(),
): string | null {
  if (typeof savedAt !== 'number' || !Number.isFinite(savedAt) || savedAt <= 0) {
    return null;
  }
  const trimmed = trimNodesForCache(items);
  if (trimmed.length === 0) {
    return null;
  }
  const payload: AllNodesDiskCacheV1 = {
    version: ALL_NODES_CACHE_VERSION,
    savedAt,
    items: trimmed,
  };
  return JSON.stringify(payload);
}

/** Parse and validate serialized all-nodes disk cache, computing 24h freshness and rejecting >7d stale/corrupt payloads. */
export function parseAllNodesCache(
  raw: string | null | undefined,
  now = Date.now(),
): AllNodesCacheEntry | null {
  if (typeof raw !== 'string' || !raw) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }

  if (!parsed || typeof parsed !== 'object') return null;
  const candidate = parsed as Partial<AllNodesDiskCacheV1>;
  if (candidate.version !== ALL_NODES_CACHE_VERSION) return null;

  const savedAt = candidate.savedAt;
  if (
    typeof savedAt !== 'number' ||
    !Number.isFinite(savedAt) ||
    savedAt <= 0 ||
    savedAt > now + MAX_FUTURE_SKEW_MS ||
    now - savedAt > ALL_NODES_MAX_AGE_MS
  ) {
    return null;
  }

  const items = trimNodesForCache(candidate.items);
  if (items.length === 0) {
    return null;
  }

  return {
    items,
    savedAt,
    isFresh: now - savedAt <= ALL_NODES_FRESH_TTL_MS,
  };
}

function getAllNodesCacheFile(): File | null {
  if (Platform.OS === 'web') return null;
  try {
    const cacheDir = Paths.cache;
    if (!cacheDir) return null;
    return new File(cacheDir, ALL_NODES_CACHE_FILENAME);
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

/** Lazily read all-nodes cache from memory or `Paths.cache`, deduplicating concurrent reads. */
export async function readAllNodesDiskCache(now = Date.now()): Promise<AllNodesCacheEntry | null> {
  if (memoryEntry) {
    const { items, savedAt } = memoryEntry;
    if (savedAt <= now + MAX_FUTURE_SKEW_MS && now - savedAt <= ALL_NODES_MAX_AGE_MS) {
      return {
        items,
        savedAt,
        isFresh: now - savedAt <= ALL_NODES_FRESH_TTL_MS,
      };
    }
    memoryEntry = null;
  }

  if (readInFlight) {
    return readInFlight;
  }

  const file = getAllNodesCacheFile();
  if (!file) {
    return null;
  }

  const startGeneration = cacheGeneration;
  const task = (async (): Promise<AllNodesCacheEntry | null> => {
    try {
      if (!file.exists) {
        return null;
      }
      const raw = await file.text();
      if (cacheGeneration !== startGeneration) {
        return null;
      }
      const entry = parseAllNodesCache(raw, now);
      if (!entry) {
        return null;
      }
      if (cacheGeneration !== startGeneration) {
        return null;
      }
      memoryEntry = { items: entry.items, savedAt: entry.savedAt };
      return entry;
    } catch {
      return null;
    }
  })().finally(() => {
    if (readInFlight === task) {
      readInFlight = null;
    }
  });

  readInFlight = task;
  return task;
}

/** Serialize and coalesce concurrent writes to the all-nodes disk cache file. */
export async function writeAllNodesDiskCache(
  items: readonly NodeSummary[],
  savedAt = Date.now(),
): Promise<void> {
  const file = getAllNodesCacheFile();
  if (!file) return;

  const serialized = serializeAllNodesCache(items, savedAt);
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

/** Synchronously invalidate in-memory state and delete the all-nodes disk cache file. */
export function clearAllNodesCache(): void {
  cacheGeneration += 1;
  memoryEntry = null;
  pendingWrite = null;
  readInFlight = null;
  networkInFlight = null;
  revalidatedListeners.clear();
  deleteDiskCacheFile(getAllNodesCacheFile());
}

function fetchAndPersistAllNodes(
  fetcher: () => Promise<NodeSummary[]>,
  nowOverride?: number,
  startGeneration = cacheGeneration,
): Promise<NodeSummary[]> {
  if (startGeneration !== cacheGeneration) {
    return Promise.resolve()
      .then(() => fetcher())
      .then((fetched) => trimNodesForCache(fetched));
  }
  if (networkInFlight && networkGeneration === startGeneration) {
    return networkInFlight;
  }

  networkGeneration = startGeneration;

  const task = Promise.resolve()
    .then(() => fetcher())
    .then((fetched) => {
      const trimmed = trimNodesForCache(fetched);
      if (cacheGeneration === startGeneration && trimmed.length > 0) {
        const savedAt =
          typeof nowOverride === 'number' && Number.isFinite(nowOverride) && nowOverride > 0
            ? nowOverride
            : Date.now();
        memoryEntry = { items: trimmed, savedAt };
        void writeAllNodesDiskCache(trimmed, savedAt);

        const listeners = Array.from(revalidatedListeners);
        revalidatedListeners.clear();
        for (const listener of listeners) {
          try {
            listener(trimmed);
          } catch {
            // ignore listener failures
          }
        }
      }
      return trimmed;
    })
    .finally(() => {
      if (networkInFlight === task) {
        networkInFlight = null;
        revalidatedListeners.clear();
      }
    });

  networkInFlight = task;
  return task;
}

/**
 * Load all nodes with lazy disk cache and 24h-fresh / 7d-SWR policy:
 * - `force: true` bypasses cache and persists fresh result on success.
 * - Within 24h: returns cached items immediately without network request.
 * - Between 24h and 7d: returns cached items immediately and silently revalidates in background.
 * - Missing, >7d expired, or corrupted cache: fetches from network and persists.
 */
export async function loadAllNodesWithCache(
  fetcher: () => Promise<NodeSummary[]>,
  options?: LoadAllNodesOptions,
): Promise<NodeSummary[]> {
  const now = options?.now ?? Date.now();
  const startGeneration = cacheGeneration;

  if (options?.force) {
    return fetchAndPersistAllNodes(fetcher, options.now, startGeneration);
  }

  const cached = await readAllNodesDiskCache(now);
  if (cached) {
    if (!cached.isFresh) {
      if (options?.onRevalidated) {
        revalidatedListeners.add(options.onRevalidated);
      }
      void fetchAndPersistAllNodes(fetcher, options?.now, startGeneration).catch(() => {});
    }
    return cached.items;
  }

  return fetchAndPersistAllNodes(fetcher, options?.now, startGeneration);
}

export async function flushAllNodesCacheWritesForTests(): Promise<void> {
  if (writeInFlight) {
    await writeInFlight;
  }
}

export function resetAllNodesCacheForTests(): void {
  clearAllNodesCache();
}
