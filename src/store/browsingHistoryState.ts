import type { TopicSummary } from '@/api';

export const MAX_HISTORY_ITEMS = 1000;
export const HISTORY_PERSIST_DEBOUNCE_MS = 800;

export interface HistoryEntryBase {
  id: number;
  viewedAt: number;
}

export interface BrowsingHistoryItem extends TopicSummary {
  /** Unix timestamp in milliseconds when the user last viewed this topic. */
  viewedAt: number;
}

interface CompactHistoryMember {
  id?: number;
  username: string;
  avatar?: string;
  isPro?: true;
  proTier?: number;
}

interface CompactHistoryNode {
  name: string;
  title: string;
}

interface CompactHistoryRecord {
  id: number;
  title: string;
  replies: number;
  member?: CompactHistoryMember;
  node?: CompactHistoryNode;
  viewedAt: number;
}

function buildCompactMember(member: TopicSummary['member'] | undefined): CompactHistoryMember | undefined {
  if (!member || typeof member !== 'object') return undefined;
  const username = typeof member.username === 'string' ? member.username.trim() : '';
  if (!username) return undefined;

  const compact: CompactHistoryMember = { username };
  if (typeof member.id === 'number' && Number.isFinite(member.id)) {
    compact.id = member.id;
  }
  if (typeof member.avatar === 'string' && member.avatar.length > 0) {
    compact.avatar = member.avatar;
  }
  if (member.isPro === true) {
    compact.isPro = true;
    if (Number.isSafeInteger(member.proTier)) {
      compact.proTier = member.proTier;
    }
  }
  return compact;
}

function buildCompactNode(node: TopicSummary['node'] | undefined): CompactHistoryNode | undefined {
  if (!node || typeof node !== 'object') return undefined;
  const name = typeof node.name === 'string' ? node.name.trim() : '';
  if (!name) return undefined;

  const title = typeof node.title === 'string' && node.title.trim() ? node.title.trim() : name;
  return { name, title };
}

/**
 * 精简 TopicSummary 为浏览历史条目，仅保留列表卡片、屏蔽过滤与桌面小组件所需字段，
 * 去掉正文、URL、节点头像、最后回复者与多余时间戳以控制本地存储和 iCloud 同步体积。
 */
export function toHistoryItem(topic: TopicSummary, viewedAt: number): BrowsingHistoryItem {
  const member = buildCompactMember(topic.member);
  const node = buildCompactNode(topic.node);

  return {
    id: topic.id,
    title: topic.title.trim(),
    replies:
      typeof topic.replies === 'number' && Number.isFinite(topic.replies) ? topic.replies : 0,
    created: 0,
    ...(member ? { member } : {}),
    ...(node ? { node } : {}),
    viewedAt,
  };
}

/**
 * 序列化为紧凑 JSON（省略内存兼容字段 `created: 0`），用于本地持久化与 iCloud 同步。
 */
export function serializeHistoryItems(items: readonly BrowsingHistoryItem[]): string {
  const compact: CompactHistoryRecord[] = items.map((item) => {
    const member = buildCompactMember(item.member);
    const node = buildCompactNode(item.node);
    const record: CompactHistoryRecord = {
      id: item.id,
      title: item.title,
      replies:
        typeof item.replies === 'number' && Number.isFinite(item.replies) ? item.replies : 0,
      viewedAt: item.viewedAt,
    };
    if (member) record.member = member;
    if (node) record.node = node;
    return record;
  });
  return JSON.stringify(compact);
}

/**
 * 清洗并兼容解析新旧格式的浏览历史记录（自动丢弃旧版多余字段并截断至 MAX_HISTORY_ITEMS）。
 */
export function sanitizeHistory(
  raw: unknown,
  maxItems = MAX_HISTORY_ITEMS,
): BrowsingHistoryItem[] {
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
    const member = buildCompactMember(candidate.member);
    const node = buildCompactNode(candidate.node);

    valid.push({
      id,
      title,
      replies:
        typeof candidate.replies === 'number' && Number.isFinite(candidate.replies)
          ? candidate.replies
          : 0,
      created: 0,
      ...(member ? { member } : {}),
      ...(node ? { node } : {}),
      viewedAt,
    });

    if (valid.length >= maxItems) break;
  }

  return valid;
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
