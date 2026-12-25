import AsyncStorage from '@react-native-async-storage/async-storage';
import React, {
  createContext,
  startTransition,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from 'react';
import { AppState, type AppStateStatus } from 'react-native';

import type { TopicSummary } from '@/api';
import {
  createBrowsingHistoryCoordinator,
  createViewedTopicIdsStore,
  MAX_HISTORY_ITEMS,
  mergeHistoryLists,
  type ViewedTopicIdsStore,
} from '@/store/browsingHistoryState';
import { useCloudRevision } from '@/store/cloudEvents';
import { getPrefItem, setPrefItem, STORAGE_KEYS } from '@/store/storage';

export interface BrowsingHistoryItem extends TopicSummary {
  /** Unix timestamp in milliseconds when the user last viewed this topic. */
  viewedAt: number;
}

interface BrowsingHistoryContextValue {
  items: BrowsingHistoryItem[];
  isLoaded: boolean;
  recordTopicView: (topic: TopicSummary) => void;
  removeHistoryItem: (topicId: number) => void;
  clearHistory: () => Promise<void>;
}

type BrowsingHistoryActionsContextValue = Pick<
  BrowsingHistoryContextValue,
  'recordTopicView' | 'removeHistoryItem' | 'clearHistory'
>;

const LEGACY_SCOPED_PREFIX = `${STORAGE_KEYS.BROWSING_HISTORY}::`;
const LEGACY_MIGRATED_KEY = 'v2pal_meta_browsing_history_legacy_migrated_v1';
const COLD_START_HYDRATE_DEFER_MS = 350;

function parseRawHistory(raw: string | null): unknown[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

const BrowsingHistoryContext = createContext<BrowsingHistoryContextValue>({
  items: [],
  isLoaded: false,
  recordTopicView: () => {},
  removeHistoryItem: () => {},
  clearHistory: async () => {},
});

const BrowsingHistoryActionsContext = createContext<BrowsingHistoryActionsContextValue>({
  recordTopicView: () => {},
  removeHistoryItem: () => {},
  clearHistory: async () => {},
});

const EMPTY_VIEWED_STORE: ViewedTopicIdsStore = {
  isViewed: () => false,
  subscribe: () => () => {},
  syncFromItems: () => {},
};

const BrowsingHistoryViewedContext = createContext<ViewedTopicIdsStore>(EMPTY_VIEWED_STORE);

const noopUnsubscribe = () => {};

function toHistoryItem(topic: TopicSummary, viewedAt: number): BrowsingHistoryItem {
  return {
    id: topic.id,
    title: topic.title,
    url: topic.url,
    replies:
      typeof topic.replies === 'number' && Number.isFinite(topic.replies) ? topic.replies : 0,
    created:
      typeof topic.created === 'number' && Number.isFinite(topic.created) ? topic.created : 0,
    lastModified: topic.lastModified,
    lastTouched: topic.lastTouched,
    lastReplyBy: topic.lastReplyBy,
    member: topic.member
      ? {
          id: topic.member.id,
          username: topic.member.username,
          avatar: topic.member.avatar,
          isPro: topic.member.isPro,
          proTier: topic.member.proTier,
        }
      : undefined,
    node: topic.node
      ? {
          name: topic.node.name,
          title: topic.node.title,
          avatar: topic.node.avatar,
        }
      : undefined,
    viewedAt,
  };
}

function sanitizeHistory(raw: unknown): BrowsingHistoryItem[] {
  if (!Array.isArray(raw)) return [];

  const seen = new Set<number>();
  const valid: BrowsingHistoryItem[] = [];

  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const candidate = entry as Partial<BrowsingHistoryItem>;
    const id = typeof candidate.id === 'number' && Number.isFinite(candidate.id) ? candidate.id : 0;
    const title = typeof candidate.title === 'string' ? candidate.title.trim() : '';
    if (id <= 0 || !title || seen.has(id)) continue;
    seen.add(id);

    const viewedAt =
      typeof candidate.viewedAt === 'number' && Number.isFinite(candidate.viewedAt)
        ? candidate.viewedAt
        : Date.now();

    const member =
      candidate.member &&
      typeof candidate.member === 'object' &&
      typeof candidate.member.username === 'string' &&
      candidate.member.username.trim()
        ? {
            id: typeof candidate.member.id === 'number' ? candidate.member.id : undefined,
            username: candidate.member.username.trim(),
            avatar:
              typeof candidate.member.avatar === 'string' ? candidate.member.avatar : undefined,
            isPro: typeof candidate.member.isPro === 'boolean' ? candidate.member.isPro : undefined,
            proTier: Number.isSafeInteger(candidate.member.proTier)
              ? candidate.member.proTier
              : undefined,
          }
        : undefined;

    const node =
      candidate.node &&
      typeof candidate.node === 'object' &&
      typeof candidate.node.name === 'string' &&
      candidate.node.name.trim()
        ? {
            name: candidate.node.name.trim(),
            title:
              typeof candidate.node.title === 'string' && candidate.node.title.trim()
                ? candidate.node.title.trim()
                : candidate.node.name.trim(),
            avatar: typeof candidate.node.avatar === 'string' ? candidate.node.avatar : undefined,
          }
        : undefined;

    valid.push({
      id,
      title,
      url: typeof candidate.url === 'string' ? candidate.url : undefined,
      replies:
        typeof candidate.replies === 'number' && Number.isFinite(candidate.replies)
          ? candidate.replies
          : 0,
      created:
        typeof candidate.created === 'number' && Number.isFinite(candidate.created)
          ? candidate.created
          : 0,
      lastModified: typeof candidate.lastModified === 'number' ? candidate.lastModified : undefined,
      lastTouched: typeof candidate.lastTouched === 'number' ? candidate.lastTouched : undefined,
      lastReplyBy: typeof candidate.lastReplyBy === 'string' ? candidate.lastReplyBy : undefined,
      member,
      node,
      viewedAt,
    });

    if (valid.length >= MAX_HISTORY_ITEMS) break;
  }

  return valid;
}

async function loadBrowsingHistorySnapshot(
  cloudRevision: number,
): Promise<{ items: BrowsingHistoryItem[]; replaceDirect: boolean }> {
  let primaryRaw: string | null;
  let migratedFlag: string | null = null;
  if (cloudRevision > 0) {
    primaryRaw = await getPrefItem(STORAGE_KEYS.BROWSING_HISTORY);
  } else {
    const pairs = await AsyncStorage.multiGet([STORAGE_KEYS.BROWSING_HISTORY, LEGACY_MIGRATED_KEY]);
    primaryRaw = pairs[0]?.[1] ?? null;
    migratedFlag = pairs[1]?.[1] ?? null;
  }
  const primaryItems = sanitizeHistory(parseRawHistory(primaryRaw));

  if (cloudRevision > 0) {
    return { items: primaryItems, replaceDirect: true };
  }

  let loadedItems = primaryItems;
  if (migratedFlag !== '1') {
    let migrationScanOk = false;
    let legacyKeys: string[] = [];
    try {
      const allKeys = await AsyncStorage.getAllKeys();
      legacyKeys = allKeys.filter((key) => key.startsWith(LEGACY_SCOPED_PREFIX));
      migrationScanOk = true;
    } catch {
      legacyKeys = [];
    }

    let legacyCleanupOk = true;
    if (legacyKeys.length > 0) {
      const legacyPairs = await AsyncStorage.multiGet(legacyKeys);
      const legacyLists = legacyPairs.map(([, value]) => sanitizeHistory(parseRawHistory(value)));
      loadedItems = mergeHistoryLists(primaryItems, ...legacyLists);
      await setPrefItem(STORAGE_KEYS.BROWSING_HISTORY, JSON.stringify(loadedItems));
      try {
        await AsyncStorage.multiRemove(legacyKeys);
      } catch {
        legacyCleanupOk = false;
      }
    }

    if (migrationScanOk && legacyCleanupOk) {
      await AsyncStorage.setItem(LEGACY_MIGRATED_KEY, '1').catch(() => {});
    }
  }

  return { items: loadedItems, replaceDirect: false };
}

export function BrowsingHistoryProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<BrowsingHistoryItem[]>([]);
  const [isLoaded, setIsLoaded] = useState(false);
  const [viewedStore] = useState(() => createViewedTopicIdsStore());
  const [coordinator] = useState(() =>
    createBrowsingHistoryCoordinator<BrowsingHistoryItem>({
      persist: (nextItems, removedTopicId) =>
        setPrefItem(STORAGE_KEYS.BROWSING_HISTORY, JSON.stringify(nextItems), removedTopicId),
    }),
  );

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      if (nextState !== 'active') {
        coordinator.flushPending();
      }
    });
    return () => {
      subscription.remove();
      coordinator.flushPending();
    };
  }, [coordinator]);

  const cloudRevision = useCloudRevision('history');
  useEffect(() => {
    let active = true;
    const runHydrate = () => {
      void loadBrowsingHistorySnapshot(cloudRevision)
        .then(({ items: loadedItems, replaceDirect }) => {
          if (!active) return;
          const applied = coordinator.applyLoadedSnapshot(loadedItems, replaceDirect);
          viewedStore.syncFromItems(applied.items);
          setItems(applied.items);
        })
        .catch(() => {
          if (active) {
            setItems((prev) => prev);
          }
        })
        .finally(() => {
          if (active) {
            setIsLoaded(true);
          }
        });
    };

    if (cloudRevision > 0) {
      runHydrate();
      return () => {
        active = false;
      };
    }

    const timer = setTimeout(runHydrate, COLD_START_HYDRATE_DEFER_MS);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [cloudRevision, coordinator, viewedStore]);

  const recordTopicView = useCallback(
    (topic: TopicSummary) => {
      if (!topic || !topic.id || !topic.title?.trim()) return;
      const nextItem = toHistoryItem(topic, Date.now());
      const next = coordinator.recordView(nextItem);
      startTransition(() => {
        viewedStore.syncFromItems(next);
        setItems(next);
      });
    },
    [coordinator, viewedStore],
  );

  const removeHistoryItem = useCallback(
    (topicId: number) => {
      const next = coordinator.removeItem(topicId);
      viewedStore.syncFromItems(next);
      setItems(next);
    },
    [coordinator, viewedStore],
  );

  const clearHistory = useCallback(async () => {
    viewedStore.syncFromItems([]);
    setItems([]);
    await coordinator.clearAll();
  }, [coordinator, viewedStore]);

  const actionsValue = useMemo<BrowsingHistoryActionsContextValue>(
    () => ({
      recordTopicView,
      removeHistoryItem,
      clearHistory,
    }),
    [recordTopicView, removeHistoryItem, clearHistory],
  );

  const value = useMemo<BrowsingHistoryContextValue>(
    () => ({
      items,
      isLoaded,
      recordTopicView,
      removeHistoryItem,
      clearHistory,
    }),
    [items, isLoaded, recordTopicView, removeHistoryItem, clearHistory],
  );

  return (
    <BrowsingHistoryViewedContext.Provider value={viewedStore}>
      <BrowsingHistoryActionsContext.Provider value={actionsValue}>
        <BrowsingHistoryContext.Provider value={value}>{children}</BrowsingHistoryContext.Provider>
      </BrowsingHistoryActionsContext.Provider>
    </BrowsingHistoryViewedContext.Provider>
  );
}

export function useBrowsingHistory() {
  return useContext(BrowsingHistoryContext);
}

export function useBrowsingHistoryActions() {
  return useContext(BrowsingHistoryActionsContext);
}

export function useBrowsingHistoryViewedStore() {
  return useContext(BrowsingHistoryViewedContext);
}

export function useIsTopicViewed(topicId: number, enabled = true): boolean {
  const viewedStore = useContext(BrowsingHistoryViewedContext);
  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      if (!enabled || topicId <= 0) {
        return noopUnsubscribe;
      }
      return viewedStore.subscribe(topicId, onStoreChange);
    },
    [enabled, topicId, viewedStore],
  );
  const getSnapshot = useCallback(
    () => (enabled && topicId > 0 ? viewedStore.isViewed(topicId) : false),
    [enabled, topicId, viewedStore],
  );
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
