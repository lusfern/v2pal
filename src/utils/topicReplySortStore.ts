import AsyncStorage from '@react-native-async-storage/async-storage';

import type { ReplySortOrder } from '@/api/replySortUtils';
import { STORAGE_KEYS } from '@/store/storage';
import {
  parseTopicReplySortEntries,
  resolveInitialTopicReplySort as resolveFromMap,
  serializeTopicReplySortEntries,
  trimTopicReplySortMap,
  updateTopicReplySortMap,
} from '@/utils/topicReplySortState';

const sortMap = new Map<number, Exclude<ReplySortOrder, 'default'>>();
/** Topics explicitly toggled before hydration finishes take precedence over disk values. */
const dirtyBeforeHydrate = new Set<number>();

let hydrated = false;
let hydratePromise: Promise<void> | null = null;

function persistSortMap(): void {
  const serialized = serializeTopicReplySortEntries(sortMap);
  void AsyncStorage.setItem(STORAGE_KEYS.TOPIC_REPLY_SORT, serialized).catch((err) => {
    console.warn('[topicReplySortStore] Failed to persist:', err);
  });
}

export function isTopicReplySortStoreHydrated(): boolean {
  return hydrated;
}

export function getCachedTopicReplySort(
  topicId: number,
  initialReplyTarget?: number | boolean,
): ReplySortOrder {
  return resolveFromMap(sortMap, topicId, initialReplyTarget);
}

/**
 * Lazily hydrates persisted per-topic reply sort preferences from AsyncStorage once per session.
 */
export function hydrateTopicReplySortStore(): Promise<void> {
  if (hydrated) return Promise.resolve();
  if (hydratePromise) return hydratePromise;

  hydratePromise = AsyncStorage.getItem(STORAGE_KEYS.TOPIC_REPLY_SORT)
    .then((raw) => {
      const diskMap = parseTopicReplySortEntries(raw);
      // Preserve any writes made before hydration completed, while merging disk entries behind them.
      const hadDirtyWrites = dirtyBeforeHydrate.size > 0;
      if (hadDirtyWrites) {
        const recentEntries = Array.from(sortMap.entries());
        sortMap.clear();
        for (const [id, order] of diskMap.entries()) {
          if (!dirtyBeforeHydrate.has(id)) {
            sortMap.set(id, order);
          }
        }
        for (const [id, order] of recentEntries) {
          sortMap.set(id, order);
        }
        trimTopicReplySortMap(sortMap);
        persistSortMap();
      } else {
        sortMap.clear();
        for (const [id, order] of diskMap.entries()) {
          sortMap.set(id, order);
        }
      }
    })
    .catch((err) => {
      console.warn('[topicReplySortStore] Failed to hydrate:', err);
    })
    .finally(() => {
      hydrated = true;
      dirtyBeforeHydrate.clear();
      hydratePromise = null;
    });

  return hydratePromise;
}

/**
 * Updates the sort preference for `topicId` in memory immediately and persists asynchronously.
 */
export function setTopicReplySort(topicId: number, sortOrder: ReplySortOrder): void {
  if (!hydrated) {
    dirtyBeforeHydrate.add(topicId);
    updateTopicReplySortMap(sortMap, topicId, sortOrder);
    void hydrateTopicReplySortStore();
    return;
  }
  const changed = updateTopicReplySortMap(sortMap, topicId, sortOrder);
  if (!changed) return;

  persistSortMap();
}
