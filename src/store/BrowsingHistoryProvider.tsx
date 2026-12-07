import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

import type { TopicSummary } from '@/api';
import { useAuth } from '@/store/AuthProvider';
import { getScopedPrefItem, setScopedPrefItem, STORAGE_KEYS } from '@/store/storage';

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

const MAX_HISTORY_ITEMS = 200;

const BrowsingHistoryContext = createContext<BrowsingHistoryContextValue>({
  items: [],
  isLoaded: false,
  recordTopicView: () => {},
  removeHistoryItem: () => {},
  clearHistory: async () => {},
});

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

export function BrowsingHistoryProvider({ children }: { children: React.ReactNode }) {
  const { accountKey, isHydrated } = useAuth();
  const [items, setItems] = useState<BrowsingHistoryItem[]>([]);
  const [isLoaded, setIsLoaded] = useState(false);

  useEffect(() => {
    if (!isHydrated) return;
    let active = true;
    (async () => {
      try {
        const saved = await getScopedPrefItem(STORAGE_KEYS.BROWSING_HISTORY, accountKey);
        if (!active) return;
        if (saved) {
          setItems(sanitizeHistory(JSON.parse(saved)));
        } else {
          setItems([]);
        }
      } catch {
        if (active) {
          setItems([]);
        }
      } finally {
        if (active) {
          setIsLoaded(true);
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [accountKey, isHydrated]);

  const recordTopicView = useCallback(
    (topic: TopicSummary) => {
      if (!topic || !topic.id || !topic.title?.trim()) return;
      const nextItem = toHistoryItem(topic, Date.now());
      setItems((prev) => {
        const next = [nextItem, ...prev.filter((item) => item.id !== topic.id)].slice(
          0,
          MAX_HISTORY_ITEMS,
        );
        void setScopedPrefItem(STORAGE_KEYS.BROWSING_HISTORY, accountKey, JSON.stringify(next));
        return next;
      });
    },
    [accountKey],
  );

  const removeHistoryItem = useCallback(
    (topicId: number) => {
      setItems((prev) => {
        const next = prev.filter((item) => item.id !== topicId);
        void setScopedPrefItem(STORAGE_KEYS.BROWSING_HISTORY, accountKey, JSON.stringify(next));
        return next;
      });
    },
    [accountKey],
  );

  const clearHistory = useCallback(async () => {
    setItems([]);
    await setScopedPrefItem(STORAGE_KEYS.BROWSING_HISTORY, accountKey, JSON.stringify([]));
  }, [accountKey]);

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
    <BrowsingHistoryContext.Provider value={value}>{children}</BrowsingHistoryContext.Provider>
  );
}

export function useBrowsingHistory() {
  return useContext(BrowsingHistoryContext);
}
