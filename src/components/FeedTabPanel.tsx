import { useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import { StyleSheet } from 'react-native';
import { TabLegendList } from 'react-native-collapsible-tab/legend-list';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  mergeHotTopics,
  useTopicsFeed,
  V2exApiError,
  v2exKeys,
  type PaginatedResult,
  type TopicSummary,
} from '@/api';
import { hotApiOptions, hotWebOptions } from '@/api/readingQueries';
import { AdjacentFeedPrefetch } from '@/components/AdjacentFeedPrefetch';
import { EmptyState } from '@/components/EmptyState';
import { renderFeedScrollView } from '@/components/FeedScrollView';
import { ListFooter } from '@/components/ListFooter';
import { PendingUpdatePill } from '@/components/PendingUpdatePill';
import { RefreshFeedbackPill } from '@/components/RefreshFeedbackPill';
import { TopicCard } from '@/components/TopicCard';
import { TopicListSkeleton } from '@/components/TopicListSkeleton';
import { useForegroundFeedCheck } from '@/hooks/useForegroundFeedCheck';
import { useNewlyArrivedHighlight } from '@/hooks/useNewlyArrivedHighlight';
import { useOpenTopic } from '@/hooks/useOpenTopic';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { useAuth } from '@/store/AuthProvider';
import { useModeration } from '@/store/ModerationProvider';
import { useAppTheme } from '@/theme/ThemeProvider';
import { spacing } from '@/theme/tokens';
import { collectNewTopicIds } from '@/utils/foregroundFeedCheck';
import { extractQueryDataIds } from '@/utils/refreshResult';

/** 非热门 Tab 下拉刷新时，联动刷新顶部「今日热议」的最小冷却间隔，避免连续下拉触发限流 */
const HOT_PULL_REFRESH_COOLDOWN_MS = 30 * 1000;

interface FeedTabPanelProps {
  feedKey: string;
  selectedTopicId?: number | null;
  onSelectTopic?: (topic: TopicSummary) => void;
  onRegisterRefresh?: (feedKey: string, handler: (() => void) | null) => void;
  onScrollToTop?: () => void;
  onPressMoreLatest?: () => void;
}

export function FeedTabPanel({
  feedKey,
  selectedTopicId = null,
  onSelectTopic,
  onRegisterRefresh,
  onScrollToTop,
  onPressMoreLatest,
}: FeedTabPanelProps) {
  const { colors, viewMode } = useAppTheme();
  const { webSession } = useAuth();
  const { isUserBlocked, isTopicHidden } = useModeration();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const isHotFeed = feedKey === 'hot' || feedKey === 'tab:hot';
  const webUsername = webSession?.username;

  const {
    data,
    isLoading,
    isFetching,
    isRefetching,
    isFetchingNextPage,
    hasNextPage,
    error,
    refetch,
    fetchNextPage,
  } = useTopicsFeed(feedKey);

  const ready = Boolean(data) && !error && !isFetching;

  const isTopicVisible = useCallback(
    (item: TopicSummary) =>
      !isTopicHidden(item.id) && !isUserBlocked(item.member?.username, item.member?.id),
    [isTopicHidden, isUserBlocked],
  );

  const topics = useMemo<TopicSummary[]>(() => {
    const all = data?.pages.flatMap((p) => p.items) ?? [];
    const seen = new Set<number>();
    return all.filter((item) => {
      if (seen.has(item.id)) return false;
      if (!isTopicVisible(item)) return false;
      seen.add(item.id);
      return true;
    });
  }, [data, isTopicVisible]);

  const refreshHotApiIfNeeded = useCallback((): Promise<unknown> | null => {
    if (feedKey === 'hot' || feedKey === 'tab:hot') return null;

    const hotKey = v2exKeys.hotApi();
    const hotState = queryClient.getQueryState(hotKey);
    const isHotFetching = hotState?.fetchStatus === 'fetching';
    const isCoolingDown =
      hotState?.status === 'success' &&
      Date.now() - hotState.dataUpdatedAt < HOT_PULL_REFRESH_COOLDOWN_MS;

    if (!isHotFetching && !isCoolingDown) {
      return queryClient.refetchQueries({ queryKey: hotKey, type: 'active' });
    }
    return null;
  }, [feedKey, queryClient]);

  const triggerRefreshRef = useRef<() => void>(() => {});
  const topicsRef = useRef(topics);
  const staleApplyBeforeTopicsRef = useRef<readonly TopicSummary[] | null>(null);
  const {
    newlyArrivedIds: newlyArrivedTopicIds,
    triggerNewlyArrived: triggerNewlyArrivedTopics,
  } = useNewlyArrivedHighlight(feedKey);

  useEffect(() => {
    topicsRef.current = topics;
  }, [topics]);

  useEffect(() => {
    staleApplyBeforeTopicsRef.current = null;
  }, [feedKey]);

  const handleAppliedPendingUpdate = useCallback(
    (newTopicIds: number[]) => {
      triggerNewlyArrivedTopics(newTopicIds);
      void refreshHotApiIfNeeded();
    },
    [refreshHotApiIfNeeded, triggerNewlyArrivedTopics],
  );

  const handleStalePendingApply = useCallback(() => {
    staleApplyBeforeTopicsRef.current = topicsRef.current;
    triggerRefreshRef.current();
  }, []);

  const { pendingUpdate, applyPendingUpdate, dismissPendingUpdate } = useForegroundFeedCheck({
    feedKey,
    currentTopics: topics,
    isFetching,
    isTopicVisible,
    onScrollToTop,
    onAppliedUpdate: handleAppliedPendingUpdate,
    onStaleApply: handleStalePendingApply,
  });

  const handleRefresh = useCallback(async () => {
    dismissPendingUpdate();
    const staleBeforeTopics = staleApplyBeforeTopicsRef.current;
    staleApplyBeforeTopicsRef.current = null;
    const tasks: Promise<unknown>[] = [refetch()];

    const hotTask = refreshHotApiIfNeeded();
    if (hotTask) {
      tasks.push(hotTask);
    }

    const [feedResult] = await Promise.allSettled(tasks);
    if (staleBeforeTopics && feedResult.status === 'fulfilled') {
      let incomingTopics: readonly TopicSummary[] = [];
      if (isHotFeed) {
        const hotApi = queryClient.getQueryData<PaginatedResult<TopicSummary>>(
          hotApiOptions.queryKey,
        );
        const hotWeb = queryClient.getQueryData<PaginatedResult<TopicSummary>>(
          hotWebOptions(webUsername).queryKey,
        );
        incomingTopics = mergeHotTopics(hotApi?.items ?? [], hotWeb?.items ?? []);
      } else {
        const refreshed = feedResult.value as
          | { pages?: readonly PaginatedResult<TopicSummary>[] }
          | undefined;
        incomingTopics = refreshed?.pages?.flatMap((page) => page.items) ?? [];
      }
      const newIds = collectNewTopicIds(staleBeforeTopics, incomingTopics, isTopicVisible);
      triggerNewlyArrivedTopics(newIds);
    }
    return feedResult;
  }, [
    dismissPendingUpdate,
    isHotFeed,
    isTopicVisible,
    queryClient,
    refetch,
    refreshHotApiIfNeeded,
    triggerNewlyArrivedTopics,
    webUsername,
  ]);

  const { refreshControl, triggerRefresh, feedback, clearFeedback } = usePullToRefresh({
    onRefresh: handleRefresh,
    getItemIds: () => extractQueryDataIds(data),
  });

  useEffect(() => {
    triggerRefreshRef.current = triggerRefresh;
  }, [triggerRefresh]);

  const latestRefreshRef = useRef(triggerRefresh);
  useEffect(() => {
    latestRefreshRef.current = triggerRefresh;
  }, [triggerRefresh]);

  useEffect(() => {
    if (!onRegisterRefresh) return;
    const trigger = () => {
      latestRefreshRef.current();
    };
    onRegisterRefresh(feedKey, trigger);
    return () => {
      onRegisterRefresh(feedKey, null);
    };
  }, [feedKey, onRegisterRefresh]);

  const handleOpenTopic = useOpenTopic(onSelectTopic);

  const handleOpenNode = useCallback((nodeName: string) => {
    router.push({ pathname: '/node/[name]', params: { name: nodeName } });
  }, []);

  const handleOpenMember = useCallback((username: string) => {
    router.push({ pathname: '/member/[username]', params: { username } });
  }, []);

  const listExtraData = useMemo(
    () => ({ selectedTopicId, newlyArrivedTopicIds }),
    [newlyArrivedTopicIds, selectedTopicId],
  );

  const list = (
    <TabLegendList
      renderScrollComponent={renderFeedScrollView}
      data={topics}
      extraData={listExtraData}
      keyExtractor={(item) => String(item.id)}
      recycleItems
      estimatedItemSize={viewMode === 'card' ? 116 : 84}
      style={{ backgroundColor: colors.canvas }}
      contentContainerStyle={[
        viewMode === 'card' ? styles.cardListContent : styles.classicListContent,
        { paddingBottom: insets.bottom + spacing.lg },
      ]}
      refreshControl={refreshControl}
      renderItem={({ item }) => (
        <TopicCard
          topic={item}
          selected={selectedTopicId === item.id}
          isNewlyArrived={newlyArrivedTopicIds.has(item.id)}
          onPress={handleOpenTopic}
          onPressNode={handleOpenNode}
          onPressMember={handleOpenMember}
        />
      )}
      onEndReached={() => {
        if (hasNextPage && !isFetchingNextPage && !isRefetching && !error) {
          void fetchNextPage({ cancelRefetch: false });
        }
      }}
      onEndReachedThreshold={1.2}
      ListEmptyComponent={
        isLoading || isRefetching ? (
          <TopicListSkeleton count={6} />
        ) : error ? (
          error instanceof V2exApiError && error.code === 'UNAUTHORIZED' ? (
            <EmptyState
              icon="globe-outline"
              title="需要网页登录"
              description={error.message}
              actionLabel="前往网页登录"
              onAction={() => router.push({ pathname: '/web-signin', params: { mode: 'web' } })}
            />
          ) : (
            <EmptyState
              icon="cloud-offline-outline"
              title="加载失败"
              description={error instanceof Error ? error.message : '请检查网络后重试'}
              actionLabel="重新加载"
              onAction={() => void refetch()}
            />
          )
        ) : (
          <EmptyState icon="newspaper-outline" title="暂无主题" description="稍后下拉刷新试试" />
        )
      }
      ListFooterComponent={
        <ListFooter
          isLoadingMore={isFetchingNextPage}
          hasMore={Boolean(hasNextPage) && !error}
          hasItems={topics.length > 0}
          loadingComponent={<TopicListSkeleton count={2} accessibilityLabel="正在加载更多主题" />}
          actionLabel={
            error ? '加载失败，点击刷新' : onPressMoreLatest ? '查看更多新主题' : undefined
          }
          onAction={error ? () => void refetch() : onPressMoreLatest}
        />
      }
    />
  );

  return (
    <>
      {list}
      <RefreshFeedbackPill feedback={feedback} onHidden={clearFeedback} followCollapsibleHeader />
      <PendingUpdatePill
        count={pendingUpdate?.count ?? 0}
        onPress={applyPendingUpdate}
        onDismiss={dismissPendingUpdate}
        followCollapsibleHeader
      />
      {ready && <AdjacentFeedPrefetch feedKey={feedKey} />}
    </>
  );
}

const styles = StyleSheet.create({
  cardListContent: {
    paddingVertical: spacing.sm,
  },
  classicListContent: {
    paddingBottom: spacing.lg,
  },
  footerLoading: {
    paddingVertical: spacing.lg,
    alignItems: 'center',
  },
});
