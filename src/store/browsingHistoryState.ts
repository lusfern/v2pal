export const MAX_HISTORY_ITEMS = 200;
export const HISTORY_PERSIST_DEBOUNCE_MS = 800;

export interface HistoryEntryBase {
  id: number;
  viewedAt: number;
}

export function mergeHistoryLists<T extends HistoryEntryBase>(...lists: T[][]): T[] {
  const byId = new Map<number, T>();
  for (const list of lists) {
    for (const item of list) {
      const existing = byId.get(item.id);
      if (!existing || item.viewedAt > existing.viewedAt) {
        byId.set(item.id, item);
      }
    }
  }
  return Array.from(byId.values())
    .sort((a, b) => b.viewedAt - a.viewedAt)
    .slice(0, MAX_HISTORY_ITEMS);
}

export interface BrowsingHistoryCoordinatorOptions<T extends HistoryEntryBase> {
  persist: (items: T[], removedTopicId?: number) => Promise<void> | void;
  debounceMs?: number;
  maxItems?: number;
}

export interface AppliedHistorySnapshot<T extends HistoryEntryBase> {
  items: T[];
  shouldPersist: boolean;
}

/**
 * 协调浏览历史的防抖落盘、主动删除/清空、冷启动合并与 iCloud 推送覆写，
 * 避免待写定时器覆盖刚同步的云端列表或复活已删除记录。
 */
export function createBrowsingHistoryCoordinator<T extends HistoryEntryBase>({
  persist,
  debounceMs = HISTORY_PERSIST_DEBOUNCE_MS,
  maxItems = MAX_HISTORY_ITEMS,
}: BrowsingHistoryCoordinatorOptions<T>) {
  let items: T[] = [];
  let unpersistedViews: T[] = [];
  let persistTimer: ReturnType<typeof setTimeout> | null = null;

  const clearTimer = () => {
    if (persistTimer !== null) {
      clearTimeout(persistTimer);
      persistTimer = null;
    }
  };

  const commitPersist = (removedTopicId?: number) => {
    clearTimer();
    unpersistedViews = [];
    return persist(items, removedTopicId);
  };

  const recordView = (item: T): T[] => {
    items = [item, ...items.filter((entry) => entry.id !== item.id)].slice(0, maxItems);
    unpersistedViews = [item, ...unpersistedViews.filter((entry) => entry.id !== item.id)].slice(
      0,
      maxItems,
    );

    clearTimer();
    persistTimer = setTimeout(() => {
      persistTimer = null;
      if (unpersistedViews.length === 0) return;
      unpersistedViews = [];
      void persist(items);
    }, debounceMs);

    return items;
  };

  const removeItem = (topicId: number): T[] => {
    items = items.filter((entry) => entry.id !== topicId);
    void commitPersist(topicId);
    return items;
  };

  const clearAll = async (): Promise<T[]> => {
    items = [];
    await commitPersist();
    return items;
  };

  const applyLoadedSnapshot = (
    loadedItems: T[],
    replaceDirect: boolean,
  ): AppliedHistorySnapshot<T> => {
    clearTimer();

    if (replaceDirect) {
      if (unpersistedViews.length === 0) {
        items = loadedItems.slice(0, maxItems);
        return { items, shouldPersist: false };
      }
      const merged = mergeHistoryLists(unpersistedViews, loadedItems);
      items = merged;
      unpersistedViews = [];
      void persist(merged);
      return { items: merged, shouldPersist: true };
    }

    if (items.length === 0) {
      items = loadedItems.slice(0, maxItems);
      unpersistedViews = [];
      return { items, shouldPersist: false };
    }

    const merged = mergeHistoryLists(items, loadedItems);
    items = merged;
    unpersistedViews = [];
    void persist(merged);
    return { items: merged, shouldPersist: true };
  };

  const flushPending = (): boolean => {
    clearTimer();
    if (unpersistedViews.length === 0) {
      return false;
    }
    unpersistedViews = [];
    void persist(items);
    return true;
  };

  return {
    recordView,
    removeItem,
    clearAll,
    applyLoadedSnapshot,
    flushPending,
    getItems: () => items,
    getUnpersistedViewsCount: () => unpersistedViews.length,
    hasPendingTimer: () => persistTimer !== null,
  };
}

export interface ViewedTopicIdsStore {
  isViewed: (topicId: number) => boolean;
  subscribe: (topicId: number, listener: () => void) => () => void;
  syncFromItems: (items: readonly HistoryEntryBase[]) => void;
}

/**
 * 按 topicId 粒度维护已读集合与订阅者。
 * 只有状态真正发生切换（未读 <-> 已读）的 topicId 对应的订阅者会被通知，
 * 避免点开一篇帖子导致整个帖子列表重新渲染。
 */
export function createViewedTopicIdsStore(
  initialItems: readonly HistoryEntryBase[] = [],
): ViewedTopicIdsStore {
  let viewedIds = new Set<number>();
  for (const item of initialItems) {
    if (item.id > 0) {
      viewedIds.add(item.id);
    }
  }
  const listenersById = new Map<number, Set<() => void>>();

  const notifyId = (topicId: number) => {
    const listeners = listenersById.get(topicId);
    if (!listeners || listeners.size === 0) return;
    for (const listener of Array.from(listeners)) {
      listener();
    }
  };

  return {
    isViewed(topicId: number) {
      return topicId > 0 && viewedIds.has(topicId);
    },
    subscribe(topicId: number, listener: () => void) {
      if (topicId <= 0) {
        return () => {};
      }
      let listeners = listenersById.get(topicId);
      if (!listeners) {
        listeners = new Set();
        listenersById.set(topicId, listeners);
      }
      listeners.add(listener);
      return () => {
        const current = listenersById.get(topicId);
        if (!current) return;
        current.delete(listener);
        if (current.size === 0) {
          listenersById.delete(topicId);
        }
      };
    },
    syncFromItems(items: readonly HistoryEntryBase[]) {
      const nextIds = new Set<number>();
      for (const item of items) {
        if (item.id > 0) {
          nextIds.add(item.id);
        }
      }

      const changedIds: number[] = [];
      for (const id of nextIds) {
        if (!viewedIds.has(id)) {
          changedIds.push(id);
        }
      }
      for (const id of viewedIds) {
        if (!nextIds.has(id)) {
          changedIds.push(id);
        }
      }

      viewedIds = nextIds;
      for (const id of changedIds) {
        notifyId(id);
      }
    },
  };
}
