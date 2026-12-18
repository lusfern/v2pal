import { onlineManager, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Platform, type AppStateStatus } from 'react-native';

import {
  nodes,
  V2exApiError,
  v2exKeys,
  type NodeSummary,
  type PaginatedResult,
  type TopicSummary,
} from '@/api';
import { useAuth } from '@/store/AuthProvider';
import { withRequestDebugSource } from '@/api/requestDebugLogger';
import { useHomeTabs } from '@/store/HomeTabsProvider';
import { useModeration } from '@/store/ModerationProvider';
import { isWidgetPlatform } from '@/widgets/shared';

import { useInstalledWidgets } from './installedWidgets';

import {
  getStaleWidgetNodesToRefresh,
  resyncNodeTopicsWidgetForModeration,
  syncNodeTopicsToWidget,
  syncNodeWidgetPickerOptions,
} from './syncNodeTopicsWidget';

const FOREGROUND_NODE_SYNC_LIMIT = 2;
const NODE_QUERY_STALE_MS = 5 * 60 * 1000;
const INITIAL_WIDGET_SYNC_DEFER_MS = 9_000;

/**
 * 管理「节点主题」桌面小组件的动态节点选择项同步与前台自动刷新：
 * 1. 自动向 iOS 系统编辑菜单下发可选节点列表（收藏节点 > 首页标签 > 常用节点 > 热门节点 > 全站节点）
 * 2. 在应用冷启动与回到前台时按需静默刷新重点节点（受限于频率与在线状态，避免重复或过度请求）
 * 3. 在屏蔽规则变化时同步过滤小组件中的节点缓存
 */
export function useNodeTopicsWidgetSync(): void {
  const enabledPlatform = isWidgetPlatform();
  const { nodeTopics: isNodeWidgetInstalled } = useInstalledWidgets();
  const syncEnabled = enabledPlatform && isNodeWidgetInstalled;
  const queryClient = useQueryClient();
  const { accountKey, hasToken, hasWebSession, isHydrated } = useAuth();
  const { tabs, isLoaded: tabsLoaded } = useHomeTabs();
  const {
    blockedUsers,
    hiddenTopics,
    syncedBlockedMemberIds,
    syncedIgnoredTopicIds,
    isLoaded: moderationLoaded,
  } = useModeration();
  const [allNodes, setAllNodes] = useState<NodeSummary[] | undefined>(() =>
    queryClient.getQueryData<NodeSummary[]>(v2exKeys.allNodes()),
  );
  const [favoriteNodes, setFavoriteNodes] = useState<NodeSummary[] | undefined>(() =>
    hasWebSession ? queryClient.getQueryData<NodeSummary[]>(v2exKeys.favoriteNodes()) : undefined,
  );

  useEffect(() => {
    if (!syncEnabled) return;
    const allNodesKey = v2exKeys.allNodes();
    const favoriteNodesKey = v2exKeys.favoriteNodes();

    const syncCachedNodes = () => {
      const cached = queryClient.getQueryData<NodeSummary[]>(allNodesKey);
      if (cached) {
        setAllNodes((prev) => (prev === cached ? prev : cached));
      }
    };

    const syncCachedFavorites = () => {
      if (!hasWebSession) {
        setFavoriteNodes(undefined);
        return;
      }
      const cached = queryClient.getQueryData<NodeSummary[]>(favoriteNodesKey);
      setFavoriteNodes((prev) => (prev === cached ? prev : cached));
    };

    syncCachedNodes();
    syncCachedFavorites();

    const unsubscribe = queryClient.getQueryCache().subscribe((event) => {
      if (event.type !== 'updated' && event.type !== 'removed') {
        return;
      }
      const key = event.query.queryKey;
      if (key[0] === allNodesKey[0] && key[1] === allNodesKey[1] && key[2] === allNodesKey[2]) {
        if (event.type === 'updated' && event.query.state.status === 'success') {
          syncCachedNodes();
        }
        return;
      }
      if (
        key[0] === favoriteNodesKey[0] &&
        key[1] === favoriteNodesKey[1] &&
        key[2] === favoriteNodesKey[2]
      ) {
        if (event.type === 'removed' || event.query.state.status === 'success') {
          syncCachedFavorites();
        }
      }
    });
    return unsubscribe;
  }, [hasWebSession, queryClient, syncEnabled]);

  const prevAppStateRef = useRef<string | null | undefined>(AppState.currentState);
  const inFlightRefreshRef = useRef(false);

  const homeTabNodes = useMemo(
    () =>
      tabs
        .filter(
          (tab): tab is typeof tab & { nodeName: string } =>
            tab.type === 'node' && Boolean(tab.nodeName),
        )
        .map((tab) => ({ name: tab.nodeName, title: tab.label })),
    [tabs],
  );

  // 1. 保持系统「编辑小组件 -> 节点」动态选项与节点标题表最新
  useEffect(() => {
    if (!syncEnabled || !isHydrated || !tabsLoaded) {
      return;
    }

    void syncNodeWidgetPickerOptions({
      favoriteNodes,
      homeTabNodes,
      allNodes,
    });
  }, [allNodes, favoriteNodes, homeTabNodes, isHydrated, syncEnabled, tabsLoaded]);

  // 2. 启动与回到前台时静默同步重点节点（与 React Query 缓存共享，不产生重复请求）
  useEffect(() => {
    if (!syncEnabled || !isHydrated || !tabsLoaded || !moderationLoaded) {
      return;
    }

    let active = true;

    const refreshStaleNodes = async () => {
      if (!active || inFlightRefreshRef.current || !onlineManager.isOnline()) {
        return;
      }

      inFlightRefreshRef.current = true;
      try {
        const staleNodeNames = await getStaleWidgetNodesToRefresh({
          maxCount: Platform.OS === 'android' ? 1 : FOREGROUND_NODE_SYNC_LIMIT,
        });

        for (const nodeName of staleNodeNames) {
          if (!active || !onlineManager.isOnline()) {
            break;
          }

          const queryKey = v2exKeys.nodeTopics(nodeName, hasToken, accountKey);
          const state = queryClient.getQueryState(queryKey);
          if (state?.fetchStatus === 'fetching') {
            continue;
          }

          try {
            const cached = queryClient.getQueryData<{
              pages: PaginatedResult<TopicSummary>[];
            }>(queryKey);
            const cachedItems = cached?.pages[0]?.items;
            const isQueryFresh =
              state?.status === 'success' &&
              Date.now() - state.dataUpdatedAt < NODE_QUERY_STALE_MS &&
              Boolean(cachedItems && cachedItems.length > 0);

            if (isQueryFresh && cachedItems) {
              await syncNodeTopicsToWidget(nodeName, cachedItems);
              continue;
            }

            const query = queryClient.getQueryCache().find({ queryKey });
            if (query && query.getObserversCount() > 0) {
              await withRequestDebugSource('NodeWidgetSync', () =>
                queryClient.refetchQueries({ queryKey, type: 'active' }),
              );
            } else {
              await withRequestDebugSource('NodeWidgetSync', () =>
                queryClient.prefetchInfiniteQuery({
                  queryKey,
                  queryFn: () => nodes.topics(nodeName, 1),
                  initialPageParam: 1,
                  getNextPageParam: () => undefined,
                  staleTime: NODE_QUERY_STALE_MS,
                }),
              );
            }
          } catch (error) {
            if (
              error instanceof V2exApiError &&
              (error.code === 'RATE_LIMITED' || error.code === 'NETWORK_ERROR')
            ) {
              break;
            }
          }
        }
      } finally {
        inFlightRefreshRef.current = false;
      }
    };

    const initialTimer = setTimeout(() => {
      if (active && AppState.currentState === 'active') {
        void refreshStaleNodes();
      }
    }, INITIAL_WIDGET_SYNC_DEFER_MS);

    const subscription = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      const prevState = prevAppStateRef.current;
      prevAppStateRef.current = nextState;

      if (prevState !== 'active' && nextState === 'active') {
        void refreshStaleNodes();
      }
    });

    return () => {
      active = false;
      clearTimeout(initialTimer);
      subscription.remove();
    };
  }, [
    accountKey,
    hasToken,
    isHydrated,
    moderationLoaded,
    queryClient,
    syncEnabled,
    tabsLoaded,
  ]);

  // 3. 屏蔽用户或隐藏主题规则更新时立即过滤小组件缓存
  useEffect(() => {
    if (!syncEnabled || !isHydrated || !moderationLoaded) {
      return;
    }
    void resyncNodeTopicsWidgetForModeration();
  }, [
    blockedUsers,
    hiddenTopics,
    syncedBlockedMemberIds,
    syncedIgnoredTopicIds,
    isHydrated,
    moderationLoaded,
    syncEnabled,
  ]);
}
