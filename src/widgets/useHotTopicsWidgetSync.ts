import { onlineManager, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { AppState, type AppStateStatus } from 'react-native';

import { topics, v2exKeys, type PaginatedResult, type TopicSummary } from '@/api';
import { useAuth } from '@/store/AuthProvider';
import { useModeration } from '@/store/ModerationProvider';

import { syncHotTopicsToWidget } from './syncHotTopicsWidget';

/** App 切回前台时，距上次更新超过该阈值则静默刷新今日热议（同时更新首页顶部与桌面小组件） */
const HOT_FOREGROUND_REFRESH_MS = 5 * 60 * 1000;

/**
 * 统一管理「今日热议」在应用启动及回到前台时的自动刷新：
 * 通过 React Query 缓存发起单次请求，自动同时更新首页顶部热议与桌面小组件，避免重复请求。
 */
export function useHotTopicsWidgetSync(): void {
  const queryClient = useQueryClient();
  const { hasToken, isHydrated } = useAuth();
  const { blockedUsers, hiddenTopics, isLoaded: moderationLoaded } = useModeration();
  const prevAppStateRef = useRef<string | null | undefined>(AppState.currentState);

  useEffect(() => {
    if (!isHydrated) {
      return;
    }

    const hotKey = v2exKeys.feed('hot', hasToken);

    const refreshHotIfStale = () => {
      if (!onlineManager.isOnline()) {
        return;
      }

      const state = queryClient.getQueryState(hotKey);
      if (state?.fetchStatus === 'fetching') {
        return;
      }

      const isFresh =
        state?.status === 'success' &&
        Date.now() - state.dataUpdatedAt < HOT_FOREGROUND_REFRESH_MS;
      if (isFresh) {
        return;
      }

      const query = queryClient.getQueryCache().find({ queryKey: hotKey });
      if (query && query.getObserversCount() > 0) {
        void queryClient.refetchQueries({ queryKey: hotKey, type: 'active' });
      } else {
        void queryClient.prefetchInfiniteQuery({
          queryKey: hotKey,
          queryFn: () => topics.hot(),
          initialPageParam: 1,
          getNextPageParam: () => undefined,
          staleTime: HOT_FOREGROUND_REFRESH_MS,
        });
      }
    };

    // 启动时兜底（例如深链直达详情页、尚未挂载首页热议头部时仍能预热缓存并同步小组件）
    refreshHotIfStale();

    const subscription = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      const prevState = prevAppStateRef.current;
      prevAppStateRef.current = nextState;

      if (prevState !== 'active' && nextState === 'active') {
        refreshHotIfStale();
      }
    });

    return () => {
      subscription.remove();
    };
  }, [hasToken, isHydrated, queryClient]);

  // Re-sync cached hot topics to widget immediately when moderation filters load or change
  useEffect(() => {
    if (!isHydrated || !moderationLoaded) {
      return;
    }
    const hotKey = v2exKeys.feed('hot', hasToken);
    const cached = queryClient.getQueryData<InfiniteData<PaginatedResult<TopicSummary>>>(hotKey);
    const items = cached?.pages[0]?.items;
    if (items && items.length > 0) {
      syncHotTopicsToWidget(items);
    }
  }, [blockedUsers, hiddenTopics, moderationLoaded, hasToken, isHydrated, queryClient]);
}
