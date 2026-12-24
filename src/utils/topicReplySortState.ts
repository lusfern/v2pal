import type { ReplySortOrder } from '@/api/replySortUtils';

export const MAX_TOPIC_REPLY_SORT_ENTRIES = 250;

export type ReplySortScope = 'per_topic' | 'global';

export type TopicReplySortEntry = readonly [topicId: number, sortOrder: ReplySortOrder];

export interface TopicReplySortPrefs {
  defaultSortOrder: ReplySortOrder;
  scope: ReplySortScope;
}

export const DEFAULT_TOPIC_REPLY_SORT_PREFS: TopicReplySortPrefs = {
  defaultSortOrder: 'default',
  scope: 'per_topic',
};

function isValidTopicId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

export function isReplySortOrder(value: unknown): value is ReplySortOrder {
  return value === 'default' || value === 'latest' || value === 'hot';
}

export function parseReplySortOrder(raw: string | null | undefined): ReplySortOrder {
  return isReplySortOrder(raw) ? raw : 'default';
}

export function parseReplySortScope(raw: string | null | undefined): ReplySortScope {
  return raw === 'global' ? 'global' : 'per_topic';
}

/**
 * Parses a persisted JSON array of `[topicId, sortOrder]` LRU entries (oldest -> newest).
 * Invalid entries are skipped safely; duplicates keep the latest occurrence and the map
 * is capped to `maxEntries`.
 */
export function parseTopicReplySortEntries(
  raw: string | null,
  maxEntries = MAX_TOPIC_REPLY_SORT_ENTRIES,
): Map<number, ReplySortOrder> {
  const map = new Map<number, ReplySortOrder>();
  if (!raw) return map;

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return map;
  }
  if (!Array.isArray(parsed)) return map;

  for (const item of parsed) {
    if (!Array.isArray(item) || item.length < 2) continue;
    const [topicId, sortOrder] = item;
    if (!isValidTopicId(topicId) || !isReplySortOrder(sortOrder)) continue;
    if (map.has(topicId)) {
      map.delete(topicId);
    }
    map.set(topicId, sortOrder);
  }

  trimTopicReplySortMap(map, maxEntries);
  return map;
}

/**
 * Serializes the LRU map to JSON (`[topicId, sortOrder][]`, oldest -> newest).
 */
export function serializeTopicReplySortEntries(
  map: ReadonlyMap<number, ReplySortOrder>,
  maxEntries = MAX_TOPIC_REPLY_SORT_ENTRIES,
): string {
  const entries = Array.from(map.entries());
  const sliced = entries.length > maxEntries ? entries.slice(entries.length - maxEntries) : entries;
  return JSON.stringify(sliced);
}

/**
 * Evicts the least recently used entries from the front of the Map when exceeding `maxEntries`.
 */
export function trimTopicReplySortMap(
  map: Map<number, ReplySortOrder>,
  maxEntries = MAX_TOPIC_REPLY_SORT_ENTRIES,
): void {
  const safeMax = Math.max(0, Math.floor(maxEntries));
  while (map.size > safeMax) {
    const oldestKey = map.keys().next().value;
    if (oldestKey === undefined) break;
    map.delete(oldestKey);
  }
}

/**
 * Updates the in-memory LRU map for `topicId`.
 * - Matching `defaultSortOrder` removes the per-topic override entry;
 * - Other sort orders move `topicId` to the most-recent position and enforce `maxEntries`.
 * Returns `true` when the map changed.
 */
export function updateTopicReplySortMap(
  map: Map<number, ReplySortOrder>,
  topicId: number,
  sortOrder: ReplySortOrder,
  maxEntries = MAX_TOPIC_REPLY_SORT_ENTRIES,
  defaultSortOrder: ReplySortOrder = 'default',
): boolean {
  if (!isValidTopicId(topicId)) return false;

  if (sortOrder === defaultSortOrder) {
    return map.delete(topicId);
  }

  const prev = map.get(topicId);
  if (prev !== undefined) {
    map.delete(topicId);
  }
  map.set(topicId, sortOrder);
  trimTopicReplySortMap(map, maxEntries);
  return true;
}

/**
 * Resolves the initial sort order when opening a topic.
 * - Deep-links or notification jumps targeting a specific reply temporarily open in `'default'`
 *   order so page-based auto-scroll works reliably without overwriting the saved preference.
 * - When `scope === 'global'`, always opens with `defaultSortOrder`.
 * - When `scope === 'per_topic'`, restores the topic's persisted preference or falls back to
 *   `defaultSortOrder`.
 */
export function resolveInitialTopicReplySort(
  map: ReadonlyMap<number, ReplySortOrder>,
  topicId: number,
  initialReplyTarget?: number | boolean,
  prefs: Partial<TopicReplySortPrefs> = DEFAULT_TOPIC_REPLY_SORT_PREFS,
): ReplySortOrder {
  if (
    (typeof initialReplyTarget === 'boolean' && initialReplyTarget) ||
    (typeof initialReplyTarget === 'number' && initialReplyTarget > 0)
  ) {
    return 'default';
  }
  const defaultSortOrder = prefs.defaultSortOrder ?? 'default';
  const scope = prefs.scope ?? 'per_topic';
  if (scope === 'global') {
    return defaultSortOrder;
  }
  if (!isValidTopicId(topicId)) {
    return defaultSortOrder;
  }
  return map.get(topicId) ?? defaultSortOrder;
}
