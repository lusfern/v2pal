import type { ReplySortOrder } from '@/api/replySortUtils';

export const MAX_TOPIC_REPLY_SORT_ENTRIES = 250;

export type TopicReplySortEntry = readonly [topicId: number, sortOrder: Exclude<ReplySortOrder, 'default'>];

function isValidTopicId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function isPersistedSortOrder(value: unknown): value is Exclude<ReplySortOrder, 'default'> {
  return value === 'latest' || value === 'hot';
}

/**
 * Parses a persisted JSON array of `[topicId, sortOrder]` LRU entries (oldest -> newest).
 * Invalid entries are skipped safely; duplicates keep the latest occurrence and the map
 * is capped to `maxEntries`.
 */
export function parseTopicReplySortEntries(
  raw: string | null,
  maxEntries = MAX_TOPIC_REPLY_SORT_ENTRIES,
): Map<number, Exclude<ReplySortOrder, 'default'>> {
  const map = new Map<number, Exclude<ReplySortOrder, 'default'>>();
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
    if (!isValidTopicId(topicId) || !isPersistedSortOrder(sortOrder)) continue;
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
  map: ReadonlyMap<number, Exclude<ReplySortOrder, 'default'>>,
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
  map: Map<number, Exclude<ReplySortOrder, 'default'>>,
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
 * - `'default'` removes the topic entry (only non-default preferences are persisted);
 * - non-default sort orders move `topicId` to the most-recent position and enforce `maxEntries`.
 * Returns `true` when the map changed.
 */
export function updateTopicReplySortMap(
  map: Map<number, Exclude<ReplySortOrder, 'default'>>,
  topicId: number,
  sortOrder: ReplySortOrder,
  maxEntries = MAX_TOPIC_REPLY_SORT_ENTRIES,
): boolean {
  if (!isValidTopicId(topicId)) return false;

  if (sortOrder === 'default') {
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
 * - Normal opens restore the topic's persisted preference (or `'default'` if none).
 */
export function resolveInitialTopicReplySort(
  map: ReadonlyMap<number, Exclude<ReplySortOrder, 'default'>>,
  topicId: number,
  initialReplyTarget?: number | boolean,
): ReplySortOrder {
  if (
    (typeof initialReplyTarget === 'boolean' && initialReplyTarget) ||
    (typeof initialReplyTarget === 'number' && initialReplyTarget > 0)
  ) {
    return 'default';
  }
  if (!isValidTopicId(topicId)) {
    return 'default';
  }
  return map.get(topicId) ?? 'default';
}
