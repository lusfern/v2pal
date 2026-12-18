import { onlineManager, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { addUserInteractionListener } from 'expo-widgets';
import { useCallback, useEffect, useRef } from 'react';
import { AppState, Platform, type AppStateStatus } from 'react-native';

import { topics, v2exKeys, type PaginatedResult, type TopicSummary } from '@/api';
import { withRequestDebugSource } from '@/api/requestDebugLogger';
import { useAuth } from '@/store/AuthProvider';
import { useBrowsingHistory, type BrowsingHistoryItem } from '@/store/BrowsingHistoryProvider';
import { getBuiltInImageServiceTemplate, useImageService } from '@/store/ImageServiceProvider';
import { useModeration } from '@/store/ModerationProvider';

import { useInstalledWidgets } from './installedWidgets';
import {
  stepHotTopicPosterWidgetIndex,
  syncHotTopicPosterWidget,
} from './syncHotTopicPosterWidget';
import {
  setHotTopicsWidgetActiveTab,
  syncHistoryTopicsToWidget,
  syncHotTopicsToWidget,
  syncLatestTopicsToWidget,
} from './syncHotTopicsWidget';
import {
  HOT_TOPIC_POSTER_WIDGET_NAME,
  HOT_TOPICS_WIDGET_NAME,
  type HotTopicsWidgetTab,
} from './types';

/** App 切回前台时，距上次更新超过该阈值则静默刷新今日热议与最新（同时更新首页与桌面小组件） */
const HOT_FOREGROUND_REFRESH_MS = 5 * 60 * 1000;
const HISTORY_WIDGET_SYNC_DEBOUNCE_MS = 800;
const INITIAL_HOT_WIDGET_SYNC_DEFER_MS = 8_000;

function parseTabTarget(target: string): HotTopicsWidgetTab | null {
  if (target === 'tab_hot') return 'hot';
  if (target === 'tab_history') return 'history';
  if (target === 'tab_latest') return 'latest';
  return null;
}

/**
 * 统一管理「今日热帖」小组件在应用启动、前台恢复、标签切换及内容变更时的自动同步：
 * - 通过 React Query 缓存刷新「今日热帖」与「最新」，避免重复请求；
 * - 监听本地浏览历史与屏蔽/隐藏列表变化，实时更新对应小组件标签页；
 * - 监听小组件交互事件，保持用户当前选中的标签页状态。
 */
export function useHotTopicsWidgetSync(): void {
  const { hotTopics: isHotTopicsInstalled, hotTopicPoster: isPosterInstalled } =
    useInstalledWidgets();
  const needsHotApi = isHotTopicsInstalled || isPosterInstalled;
  const queryClient = useQueryClient();
  const { accountKey, hasToken, isHydrated } = useAuth();
  const { items: historyItems, isLoaded: historyLoaded } = useBrowsingHistory();
  const {
    blockedUsers,
    hiddenTopics,
    syncedBlockedMemberIds,
    syncedIgnoredTopicIds,
    isLoaded: moderationLoaded,
  } = useModeration();
  const {
    enabled: imageEnabled,
    useCustomServer,
    urlTemplate,
    isLoaded: imageServiceLoaded,
  } = useImageService();
  const prevAppStateRef = useRef<string | null | undefined>(AppState.currentState);
  const pendingHistoryRef = useRef<BrowsingHistoryItem[] | null>(null);
  const historySyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flushHistoryWidgetSync = useCallback(() => {
    if (historySyncTimerRef.current !== null) {
      clearTimeout(historySyncTimerRef.current);
      historySyncTimerRef.current = null;
    }
    const pending = pendingHistoryRef.current;
    if (!pending) return;
    pendingHistoryRef.current = null;
    syncHistoryTopicsToWidget(pending);
  }, []);

  useEffect(() => {
    if (Platform.OS !== 'ios' && Platform.OS !== 'android') {
      return;
    }

    const subscription = addUserInteractionListener((event) => {
      if (event.source === HOT_TOPICS_WIDGET_NAME) {
        const nextTab = parseTabTarget(event.target);
        if (nextTab) {
          setHotTopicsWidgetActiveTab(nextTab);
        }
        return;
      }

      if (event.source === HOT_TOPIC_POSTER_WIDGET_NAME) {
        if (event.target === 'poster_next') {
          stepHotTopicPosterWidgetIndex(1);
        } else if (event.target === 'poster_prev') {
          stepHotTopicPosterWidgetIndex(-1);
        }
      }
    });

    return () => {
      subscription.remove();
    };
  }, []);

  useEffect(() => {
    if (!isHydrated || !needsHotApi) {
      return;
    }

    const hotKey = v2exKeys.hotApi();
    const latestKey = v2exKeys.feed('latest', hasToken, accountKey);

    const refreshIfStale = (queryKey: readonly unknown[], prefetch: () => Promise<unknown>) => {
      const state = queryClient.getQueryState(queryKey);
      if (state?.fetchStatus === 'fetching') {
        return;
      }

      const isFresh =
        state?.status === 'success' && Date.now() - state.dataUpdatedAt < HOT_FOREGROUND_REFRESH_MS;
      if (isFresh) {
        return;
      }

      const query = queryClient.getQueryCache().find({ queryKey });
      if (query && query.getObserversCount() > 0) {
        void withRequestDebugSource('HotWidgetSync', () =>
          queryClient.refetchQueries({ queryKey, type: 'active' }),
        );
      } else {
        void withRequestDebugSource('HotWidgetSync', prefetch);
      }
    };

    const refreshAllIfStale = () => {
      if (!onlineManager.isOnline()) {
        return;
      }
      refreshIfStale(hotKey, () =>
        queryClient.prefetchQuery({
          queryKey: hotKey,
          queryFn: () => topics.hot(),
          staleTime: HOT_FOREGROUND_REFRESH_MS,
        }),
      );
      if (isHotTopicsInstalled) {
        refreshIfStale(latestKey, () =>
          queryClient.prefetchInfiniteQuery({
            queryKey: latestKey,
            queryFn: () => topics.latest(1),
            initialPageParam: 1,
            getNextPageParam: () => undefined,
            staleTime: HOT_FOREGROUND_REFRESH_MS,
          }),
        );
      }
    };

    // 启动时延迟兜底（避免与首屏默认 Tab / 热议请求争抢，同时兼顾深链直达详情页时的预热）
    const initialTimer = setTimeout(() => {
      if (AppState.currentState === 'active') {
        refreshAllIfStale();
      }
    }, INITIAL_HOT_WIDGET_SYNC_DEFER_MS);

    const subscription = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      const prevState = prevAppStateRef.current;
      prevAppStateRef.current = nextState;

      if (prevState !== 'active' && nextState === 'active') {
        refreshAllIfStale();
      }
    });

    return () => {
      clearTimeout(initialTimer);
      subscription.remove();
    };
  }, [accountKey, hasToken, isHotTopicsInstalled, isHydrated, needsHotApi, queryClient]);

  // Re-sync cached hot & latest topics to widget immediately when moderation filters load or change
  useEffect(() => {
    if (!isHydrated || !moderationLoaded || !isHotTopicsInstalled) {
      return;
    }
    const hotKey = v2exKeys.hotApi();
    const cachedHot = queryClient.getQueryData<PaginatedResult<TopicSummary>>(hotKey);
    const hotItems = cachedHot?.items;
    if (hotItems && hotItems.length > 0) {
      syncHotTopicsToWidget(hotItems);
    }

    const latestKey = v2exKeys.feed('latest', hasToken, accountKey);
    const cachedLatest =
      queryClient.getQueryData<InfiniteData<PaginatedResult<TopicSummary>>>(latestKey);
    const latestItems = cachedLatest?.pages[0]?.items;
    if (latestItems && latestItems.length > 0) {
      syncLatestTopicsToWidget(latestItems);
    }
  }, [
    blockedUsers,
    hiddenTopics,
    syncedBlockedMemberIds,
    syncedIgnoredTopicIds,
    moderationLoaded,
    accountKey,
    hasToken,
    isHotTopicsInstalled,
    isHydrated,
    queryClient,
  ]);

  // Sync browsing history to widget whenever history or moderation filters load or change (debounced)
  useEffect(() => {
    if (!historyLoaded || !moderationLoaded || !isHotTopicsInstalled) {
      return;
    }
    pendingHistoryRef.current = historyItems;
    if (historySyncTimerRef.current !== null) {
      clearTimeout(historySyncTimerRef.current);
    }
    historySyncTimerRef.current = setTimeout(() => {
      historySyncTimerRef.current = null;
      const pending = pendingHistoryRef.current;
      if (!pending) return;
      pendingHistoryRef.current = null;
      syncHistoryTopicsToWidget(pending);
    }, HISTORY_WIDGET_SYNC_DEBOUNCE_MS);
    return () => {
      if (historySyncTimerRef.current !== null) {
        clearTimeout(historySyncTimerRef.current);
        historySyncTimerRef.current = null;
      }
    };
  }, [
    historyItems,
    historyLoaded,
    blockedUsers,
    hiddenTopics,
    syncedBlockedMemberIds,
    syncedIgnoredTopicIds,
    isHotTopicsInstalled,
    moderationLoaded,
  ]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      if (nextState !== 'active') {
        flushHistoryWidgetSync();
      }
    });
    return () => {
      subscription.remove();
      flushHistoryWidgetSync();
    };
  }, [flushHistoryWidgetSync]);

  // Re-sync poster widget when image service settings load or change
  useEffect(() => {
    if (!isHydrated || !moderationLoaded || !imageServiceLoaded || !isPosterInstalled) {
      return;
    }
    const hotKey = v2exKeys.hotApi();
    const cached = queryClient.getQueryData<PaginatedResult<TopicSummary>>(hotKey);
    const items = cached?.items;
    if (items && items.length > 0) {
      const activeTemplate = useCustomServer
        ? urlTemplate.trim()
        : getBuiltInImageServiceTemplate();
      void syncHotTopicPosterWidget(items, {
        imageService: {
          enabled: imageEnabled,
          urlTemplate: activeTemplate,
        },
      });
    }
  }, [
    imageEnabled,
    useCustomServer,
    urlTemplate,
    imageServiceLoaded,
    blockedUsers,
    hiddenTopics,
    syncedBlockedMemberIds,
    syncedIgnoredTopicIds,
    moderationLoaded,
    hasToken,
    isHydrated,
    isPosterInstalled,
    queryClient,
  ]);
}
