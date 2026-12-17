import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

import { useCloudRevision } from '@/store/cloudEvents';
import { getPrefItem, setPrefItem, STORAGE_KEYS } from '@/store/storage';
import {
  mergeNodeHistoryLists,
  parseRawNodeHistory,
  sanitizeNodeHistory,
  upsertNodeHistory,
  type NodeHistoryItem,
} from '@/utils/nodeHistory';

export type { NodeHistoryItem };

const COLD_START_HYDRATE_DEFER_MS = 350;

export interface NodeVisitInput {
  name: string;
  title?: string;
  avatar?: string;
}

interface NodeHistoryContextValue {
  items: NodeHistoryItem[];
  isLoaded: boolean;
  recordNodeVisit: (node: NodeVisitInput) => void;
  enrichNodeVisit: (node: NodeVisitInput) => void;
  removeNodeHistoryItem: (nodeName: string) => void;
  clearNodeHistory: () => Promise<void>;
}

type NodeHistoryActionsContextValue = Pick<
  NodeHistoryContextValue,
  'recordNodeVisit' | 'enrichNodeVisit' | 'removeNodeHistoryItem' | 'clearNodeHistory'
>;

const NodeHistoryContext = createContext<NodeHistoryContextValue>({
  items: [],
  isLoaded: false,
  recordNodeVisit: () => {},
  enrichNodeVisit: () => {},
  removeNodeHistoryItem: () => {},
  clearNodeHistory: async () => {},
});

const NodeHistoryActionsContext = createContext<NodeHistoryActionsContextValue>({
  recordNodeVisit: () => {},
  enrichNodeVisit: () => {},
  removeNodeHistoryItem: () => {},
  clearNodeHistory: async () => {},
});

export function NodeHistoryProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<NodeHistoryItem[]>([]);
  const [isLoaded, setIsLoaded] = useState(false);

  const cloudRevision = useCloudRevision('history');

  useEffect(() => {
    let active = true;
    const runHydrate = async () => {
      try {
        const raw = await getPrefItem(STORAGE_KEYS.RECENT_VISITED_NODES);
        const loadedItems = sanitizeNodeHistory(parseRawNodeHistory(raw));
        if (!active) return;

        if (cloudRevision > 0) {
          setItems(loadedItems);
          return;
        }

        setItems((prev) => {
          if (prev.length === 0) return loadedItems;
          const merged = mergeNodeHistoryLists(prev, loadedItems);
          void setPrefItem(STORAGE_KEYS.RECENT_VISITED_NODES, JSON.stringify(merged));
          return merged;
        });
      } catch {
        if (active) {
          setItems((prev) => prev);
        }
      } finally {
        if (active) {
          setIsLoaded(true);
        }
      }
    };

    if (cloudRevision > 0) {
      void runHydrate();
      return () => {
        active = false;
      };
    }

    const timer = setTimeout(() => {
      void runHydrate();
    }, COLD_START_HYDRATE_DEFER_MS);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [cloudRevision]);

  const recordNodeVisit = useCallback((node: NodeVisitInput) => {
    if (!node || !node.name?.trim()) return;
    setItems((prev) => {
      const next = upsertNodeHistory(prev, node, Date.now());
      if (next === prev) return prev;
      void setPrefItem(STORAGE_KEYS.RECENT_VISITED_NODES, JSON.stringify(next));
      return next;
    });
  }, []);

  const enrichNodeVisit = useCallback((node: NodeVisitInput) => {
    if (!node || !node.name?.trim()) return;
    setItems((prev) => {
      const next = upsertNodeHistory(prev, node, Date.now(), { preserveOrderIfExisting: true });
      if (next === prev) return prev;
      void setPrefItem(STORAGE_KEYS.RECENT_VISITED_NODES, JSON.stringify(next));
      return next;
    });
  }, []);

  const removeNodeHistoryItem = useCallback((nodeName: string) => {
    const trimmed = nodeName.trim();
    if (!trimmed) return;
    const lower = trimmed.toLowerCase();
    setItems((prev) => {
      const next = prev.filter((item) => item.name.toLowerCase() !== lower);
      if (next.length === prev.length) return prev;
      void setPrefItem(STORAGE_KEYS.RECENT_VISITED_NODES, JSON.stringify(next), `n:${lower}`);
      return next;
    });
  }, []);

  const clearNodeHistory = useCallback(async () => {
    setItems([]);
    await setPrefItem(STORAGE_KEYS.RECENT_VISITED_NODES, JSON.stringify([]));
  }, []);

  const actionsValue = useMemo<NodeHistoryActionsContextValue>(
    () => ({
      recordNodeVisit,
      enrichNodeVisit,
      removeNodeHistoryItem,
      clearNodeHistory,
    }),
    [recordNodeVisit, enrichNodeVisit, removeNodeHistoryItem, clearNodeHistory],
  );

  const value = useMemo<NodeHistoryContextValue>(
    () => ({
      items,
      isLoaded,
      recordNodeVisit,
      enrichNodeVisit,
      removeNodeHistoryItem,
      clearNodeHistory,
    }),
    [items, isLoaded, recordNodeVisit, enrichNodeVisit, removeNodeHistoryItem, clearNodeHistory],
  );

  return (
    <NodeHistoryActionsContext.Provider value={actionsValue}>
      <NodeHistoryContext.Provider value={value}>{children}</NodeHistoryContext.Provider>
    </NodeHistoryActionsContext.Provider>
  );
}

export function useNodeHistory() {
  return useContext(NodeHistoryContext);
}

export function useNodeHistoryActions() {
  return useContext(NodeHistoryActionsContext);
}
