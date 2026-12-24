import AsyncStorage from '@react-native-async-storage/async-storage';

import type { ReplySortOrder } from '@/api/replySortUtils';
import { setPrefItem, STORAGE_KEYS } from '@/store/storage';
import {
  DEFAULT_TOPIC_REPLY_SORT_PREFS,
  MAX_TOPIC_REPLY_SORT_ENTRIES,
  parseReplySortOrder,
  parseReplySortScope,
  parseTopicReplySortEntries,
  resolveInitialTopicReplySort as resolveFromMap,
  serializeTopicReplySortEntries,
  trimTopicReplySortMap,
  updateTopicReplySortMap,
  type TopicReplySortPrefs,
} from '@/utils/topicReplySortState';

const sortMap = new Map<number, ReplySortOrder>();
/** Topics explicitly toggled before hydration finishes take precedence over disk values. */
const dirtyBeforeHydrate = new Set<number>();

let currentPrefs: TopicReplySortPrefs = { ...DEFAULT_TOPIC_REPLY_SORT_PREFS };
let prefsDirtyBeforeHydrate = false;

let hydrated = false;
let hydratePromise: Promise<void> | null = null;

type GlobalSortListener = (nextDefaultSort: ReplySortOrder) => void;
const globalSortListeners = new Set<GlobalSortListener>();

function persistSortMap(): void {
  const serialized = serializeTopicReplySortEntries(sortMap);
  void AsyncStorage.setItem(STORAGE_KEYS.TOPIC_REPLY_SORT, serialized).catch((err) => {
    console.warn('[topicReplySortStore] Failed to persist:', err);
  });
}

export function isTopicReplySortStoreHydrated(): boolean {
  return hydrated;
}

export function getTopicReplySortPrefs(): TopicReplySortPrefs {
  return currentPrefs;
}

/**
 * Keeps the store's in-memory preference mirror in sync with `AppThemeProvider`
 * (including initial hydration and iCloud preference updates).
 */
export function syncTopicReplySortPrefs(prefs: Partial<TopicReplySortPrefs>): void {
  const nextDefaultSort = prefs.defaultSortOrder ?? currentPrefs.defaultSortOrder;
  const nextScope = prefs.scope ?? currentPrefs.scope;
  if (
    nextDefaultSort === currentPrefs.defaultSortOrder &&
    nextScope === currentPrefs.scope
  ) {
    return;
  }
  currentPrefs = {
    defaultSortOrder: nextDefaultSort,
    scope: nextScope,
  };
  if (!hydrated) {
    prefsDirtyBeforeHydrate = true;
  }
}

/**
 * Subscribes to global default-sort updates triggered from inside a topic when
 * `scope === 'global'`, so `AppThemeProvider` stays in sync immediately.
 */
export function subscribeGlobalReplySortChange(listener: GlobalSortListener): () => void {
  globalSortListeners.add(listener);
  return () => {
    globalSortListeners.delete(listener);
  };
}

export function getCachedTopicReplySort(
  topicId: number,
  initialReplyTarget?: number | boolean,
): ReplySortOrder {
  return resolveFromMap(sortMap, topicId, initialReplyTarget, currentPrefs);
}

/**
 * Lazily hydrates persisted per-topic reply sort entries and global sort preferences
 * from AsyncStorage once per session.
 */
export function hydrateTopicReplySortStore(): Promise<void> {
  if (hydrated) return Promise.resolve();
  if (hydratePromise) return hydratePromise;

  hydratePromise = AsyncStorage.multiGet([
    STORAGE_KEYS.TOPIC_REPLY_SORT,
    STORAGE_KEYS.REPLY_DEFAULT_SORT,
    STORAGE_KEYS.REPLY_SORT_SCOPE,
  ])
    .then((pairs) => {
      const rawMap = new Map(pairs);
      const rawEntries = rawMap.get(STORAGE_KEYS.TOPIC_REPLY_SORT) ?? null;

      if (!prefsDirtyBeforeHydrate) {
        currentPrefs = {
          defaultSortOrder: parseReplySortOrder(rawMap.get(STORAGE_KEYS.REPLY_DEFAULT_SORT)),
          scope: parseReplySortScope(rawMap.get(STORAGE_KEYS.REPLY_SORT_SCOPE)),
        };
      }

      const diskMap = parseTopicReplySortEntries(rawEntries);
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
      prefsDirtyBeforeHydrate = false;
      hydratePromise = null;
    });

  return hydratePromise;
}

/**
 * Persists a user-initiated sort change from inside a topic screen.
 * - When `scope === 'global'`, updates the global default sort preference for all topics.
 * - When `scope === 'per_topic'`, updates only `topicId`'s LRU override entry.
 */
export function setTopicReplySort(topicId: number, sortOrder: ReplySortOrder): void {
  if (currentPrefs.scope === 'global') {
    if (currentPrefs.defaultSortOrder !== sortOrder) {
      currentPrefs = { ...currentPrefs, defaultSortOrder: sortOrder };
      if (!hydrated) {
        prefsDirtyBeforeHydrate = true;
      }
      void setPrefItem(STORAGE_KEYS.REPLY_DEFAULT_SORT, sortOrder);
      for (const listener of globalSortListeners) {
        listener(sortOrder);
      }
    }
    return;
  }

  if (!hydrated) {
    dirtyBeforeHydrate.add(topicId);
    updateTopicReplySortMap(
      sortMap,
      topicId,
      sortOrder,
      MAX_TOPIC_REPLY_SORT_ENTRIES,
      currentPrefs.defaultSortOrder,
    );
    void hydrateTopicReplySortStore();
    return;
  }

  const changed = updateTopicReplySortMap(
    sortMap,
    topicId,
    sortOrder,
    MAX_TOPIC_REPLY_SORT_ENTRIES,
    currentPrefs.defaultSortOrder,
  );
  if (!changed) return;

  persistSortMap();
}
