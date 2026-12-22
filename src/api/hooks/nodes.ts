import { useCallback, useEffect, useMemo, useRef } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import {
  scheduleAllNodesIdlePrefetch,
  type AllNodesIdlePrefetchResult,
} from '@/api/allNodesPrefetch';
import { nodes } from '@/api/api';
import { QUERY_STALE_TIME } from '@/api/config';
import { v2exKeys } from '@/api/queryKeys';
import { nodeDetailOptions, nodeTopicsOptions } from '@/api/readingQueries';
import { withRequestDebugSource } from '@/api/requestDebugLogger';
import type { NodeSummary } from '@/api/types';
import { getCachedWebOnce, type NodeActionState } from '@/api/web';
import { useAuth } from '@/store/AuthProvider';
import { readAllNodesDiskCache } from '@/utils/allNodesCache';

const ALL_NODES_DISK_WARMUP_DELAY_MS = 1_200;
let pendingForceAllNodesRefresh = false;

export function useAllNodes(enabled = true) {
  const { isHydrated } = useAuth();
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!isHydrated || enabled || queryClient.getQueryData(v2exKeys.allNodes())) {
      return;
    }
    let active = true;
    const timer = setTimeout(() => {
      void readAllNodesDiskCache().then((entry) => {
        if (!active || !entry || entry.items.length === 0) return;
        if (queryClient.getQueryData(v2exKeys.allNodes())) return;
        queryClient.setQueryData<NodeSummary[]>(v2exKeys.allNodes(), entry.items, {
          updatedAt: entry.isFresh ? Date.now() : entry.savedAt,
        });
      });
    }, ALL_NODES_DISK_WARMUP_DELAY_MS);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [enabled, isHydrated, queryClient]);

  const query = useQuery({
    queryKey: v2exKeys.allNodes(),
    queryFn: () => {
      const force = pendingForceAllNodesRefresh;
      pendingForceAllNodesRefresh = false;
      return withRequestDebugSource(
        'AllNodes',
        () =>
          nodes.list({
            force,
            onRevalidated: (freshNodes) => {
              queryClient.setQueryData<NodeSummary[]>(v2exKeys.allNodes(), freshNodes);
            },
          }),
        { onlyIfUnset: true },
      );
    },
    enabled: isHydrated && enabled,
    staleTime: QUERY_STALE_TIME.NODE,
  });

  const baseRefetch = query.refetch;
  const refetch = useCallback<typeof baseRefetch>(
    (options) => {
      pendingForceAllNodesRefresh = true;
      return baseRefetch(options).finally(() => {
        pendingForceAllNodesRefresh = false;
      });
    },
    [baseRefetch],
  );

  return useMemo(
    () =>
      new Proxy(query, {
        get(target, prop) {
          if (prop === 'refetch') {
            return refetch;
          }
          return Reflect.get(target, prop, target);
        },
      }),
    [query, refetch],
  );
}

const COMPLETED_IDLE_PREFETCH_RESULTS = new Set<AllNodesIdlePrefetchResult>([
  'already-fresh',
  'disk-fresh',
  'disk-revalidating',
  'network-prefetched',
]);

export function useAllNodesIdlePrefetch(enabled: boolean): void {
  const { isHydrated } = useAuth();
  const queryClient = useQueryClient();
  const completedRef = useRef(false);

  useEffect(() => {
    if (!enabled || !isHydrated || completedRef.current) {
      return;
    }

    let cancelScheduled: (() => void) | null = null;

    const triggerSchedule = () => {
      if (completedRef.current) return;
      cancelScheduled?.();
      cancelScheduled = scheduleAllNodesIdlePrefetch(queryClient, {
        onComplete: (result) => {
          cancelScheduled = null;
          if (COMPLETED_IDLE_PREFETCH_RESULTS.has(result)) {
            completedRef.current = true;
          }
        },
      });
    };

    if (AppState.currentState === 'active') {
      triggerSchedule();
    }

    const appStateSub = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      if (nextState === 'active') {
        if (!completedRef.current && !cancelScheduled) {
          triggerSchedule();
        }
      } else {
        cancelScheduled?.();
        cancelScheduled = null;
      }
    });

    return () => {
      appStateSub.remove();
      cancelScheduled?.();
      cancelScheduled = null;
    };
  }, [enabled, isHydrated, queryClient]);
}

export function useNodeDetail(nodeName: string) {
  const client = useQueryClient();
  const { isHydrated, hasToken, accountKey, webSession } = useAuth();
  return useQuery({
    ...nodeDetailOptions(client, nodeName, {
      hasToken,
      accountKey,
      webUsername: webSession?.username,
    }),
    enabled: isHydrated && Boolean(nodeName),
  });
}

export function useNodeTopics(nodeName: string) {
  const { hasToken, isHydrated, accountKey } = useAuth();
  return useInfiniteQuery({
    ...nodeTopicsOptions(nodeName, { hasToken, accountKey }),
    enabled: isHydrated && Boolean(nodeName),
  });
}

export function useNodeActionState(nodeName: string) {
  const { isHydrated, hasWebSession } = useAuth();
  return useQuery({
    queryKey: v2exKeys.nodeActionState(nodeName),
    queryFn: () => nodes.actionState(nodeName),
    enabled: isHydrated && hasWebSession && Boolean(nodeName),
    staleTime: QUERY_STALE_TIME.TOPIC_DETAIL,
  });
}

export function useToggleFavoriteNode(nodeName: string) {
  const { hasToken, accountKey } = useAuth();
  const queryClient = useQueryClient();
  const actionKey = v2exKeys.nodeActionState(nodeName);
  const nodeKey = v2exKeys.nodeDetail(nodeName, hasToken, accountKey);

  return useMutation({
    mutationFn: (params: { currentlyFavorite: boolean; nodeId?: number; once?: string }) => {
      const cachedOnce = params.once ?? queryClient.getQueryData<NodeActionState>(actionKey)?.once;
      return nodes.toggleFavorite(nodeName, params.currentlyFavorite, params.nodeId, cachedOnce);
    },
    onMutate: async ({ currentlyFavorite, nodeId }) => {
      await Promise.all([
        queryClient.cancelQueries({ queryKey: actionKey }),
        queryClient.cancelQueries({ queryKey: nodeKey }),
      ]);
      const previousActionState = queryClient.getQueryData<NodeActionState>(actionKey);
      const previousNode = queryClient.getQueryData<NodeSummary>(nodeKey);

      queryClient.setQueryData<NodeActionState>(actionKey, (prev) => ({
        nodeId: prev?.nodeId ?? nodeId,
        once: prev?.once,
        isFavorite: !currentlyFavorite,
      }));

      if (previousNode && typeof previousNode.stars === 'number') {
        queryClient.setQueryData<NodeSummary>(nodeKey, {
          ...previousNode,
          stars: Math.max(0, previousNode.stars + (currentlyFavorite ? -1 : 1)),
        });
      }

      return { previousActionState, previousNode };
    },
    onSuccess: (isFavorite, vars) => {
      queryClient.setQueryData<NodeActionState>(actionKey, (prev) => ({
        nodeId: prev?.nodeId ?? vars.nodeId,
        once: getCachedWebOnce() ?? prev?.once,
        isFavorite,
      }));
    },
    onError: (_err, _vars, ctx) => {
      queryClient.setQueryData(actionKey, ctx?.previousActionState);
      if (ctx?.previousNode) {
        queryClient.setQueryData(nodeKey, ctx.previousNode);
      }
      void queryClient.invalidateQueries({ queryKey: actionKey });
      void queryClient.invalidateQueries({ queryKey: nodeKey });
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: v2exKeys.favoriteNodes() });
      void queryClient.invalidateQueries({ queryKey: v2exKeys.sectionTab('nodes') });
    },
  });
}
