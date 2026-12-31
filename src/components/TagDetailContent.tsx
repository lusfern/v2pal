import { LegendList, type LegendListRef } from '@legendapp/list/react-native';
import { router, Stack } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import { StyleSheet, View } from 'react-native';

import { useTagTopics, type TopicSummary } from '@/api';
import { EmptyState } from '@/components/EmptyState';
import { ListFooter } from '@/components/ListFooter';
import { RefreshFeedbackPill } from '@/components/RefreshFeedbackPill';
import { SafeScreen } from '@/components/SafeScreen';
import { TopicCard } from '@/components/TopicCard';
import { TopicListSkeleton } from '@/components/TopicListSkeleton';
import { useOpenTopic } from '@/hooks/useOpenTopic';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { useBrowsingHistoryViewedStore } from '@/store/BrowsingHistoryProvider';
import { useModeration } from '@/store/ModerationProvider';
import { useAppTheme } from '@/theme/ThemeProvider';
import { spacing } from '@/theme/tokens';
import { formatRelativeTime } from '@/utils/format';

export interface TagDetailContentProps {
  tagName: string;
}

export function TagDetailContent({ tagName }: TagDetailContentProps) {
  const { viewMode } = useAppTheme();
  const viewedStore = useBrowsingHistoryViewedStore();
  const { isUserBlocked, isTopicHidden } = useModeration();
  const listRef = useRef<LegendListRef>(null);

  const normalizedTag = tagName.trim();

  useEffect(() => {
    listRef.current?.scrollToOffset({ offset: 0, animated: false });
  }, [normalizedTag]);

  const { data, isPending, isLoading, isRefetching, error, refetch } = useTagTopics(normalizedTag);

  const topics = useMemo<TopicSummary[]>(() => {
    const items = data?.items ?? [];
    const seen = new Set<number>();
    return items.filter((item) => {
      if (seen.has(item.id)) return false;
      if (isTopicHidden(item.id)) return false;
      if (isUserBlocked(item.member?.username, item.member?.id)) return false;
      seen.add(item.id);
      return true;
    });
  }, [data, isTopicHidden, isUserBlocked]);

  const { refreshControl, feedback, clearFeedback } = usePullToRefresh({
    onRefresh: () => refetch(),
    getItemIds: () => data?.items.map((item) => item.id) ?? [],
    shouldIgnoreNewKey: (key) => typeof key === 'number' && viewedStore.isViewed(key),
  });

  const handleOpenTopic = useOpenTopic();

  const handleOpenNode = useCallback((nodeName: string) => {
    router.push({ pathname: '/node/[name]', params: { name: nodeName } });
  }, []);

  const handleOpenMember = useCallback((username: string) => {
    router.push({ pathname: '/member/[username]', params: { username } });
  }, []);

  const stackScreenOptions = useMemo(
    () => ({ title: normalizedTag || '标签' }),
    [normalizedTag],
  );

  const showTopicsSkeleton =
    (Boolean(normalizedTag) && (isPending || isLoading)) || (isRefetching && topics.length === 0);

  return (
    <SafeScreen>
      <Stack.Screen options={stackScreenOptions} />
      <View style={styles.container}>
        <LegendList
          ref={listRef}
          data={topics}
          keyExtractor={(item) => String(item.id)}
          estimatedItemSize={120}
          recycleItems
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={
            viewMode === 'card' ? styles.cardListContent : styles.classicListContent
          }
          refreshControl={refreshControl}
          renderItem={({ item }) => (
            <TopicCard
              topic={item}
              timestampLabel={formatRelativeTime(item.created || item.lastTouched)}
              onPress={handleOpenTopic}
              onPressNode={handleOpenNode}
              onPressMember={handleOpenMember}
            />
          )}
          ListEmptyComponent={
            showTopicsSkeleton ? (
              <TopicListSkeleton
                count={6}
                style={viewMode === 'card' ? styles.skeletonTopPad : undefined}
              />
            ) : error ? (
              <EmptyState
                icon="cloud-offline-outline"
                title="加载标签失败"
                description={error instanceof Error ? error.message : '请稍后重试'}
                actionLabel="重试"
                onAction={() => void refetch()}
              />
            ) : (
              <EmptyState icon="pricetag-outline" title="该标签暂无主题" />
            )
          }
          ListFooterComponent={
            <ListFooter
              isLoadingMore={false}
              hasMore={false}
              hasItems={topics.length > 0}
              endLabel="已加载全部主题"
            />
          }
        />
        <RefreshFeedbackPill feedback={feedback} onHidden={clearFeedback} />
      </View>
    </SafeScreen>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  cardListContent: {
    paddingBottom: spacing.xl,
  },
  classicListContent: {
    paddingBottom: spacing.xl,
  },
  skeletonTopPad: {
    paddingTop: spacing.sm,
  },
});
