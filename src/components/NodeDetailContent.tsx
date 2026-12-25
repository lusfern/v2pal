import Ionicons from '@react-native-vector-icons/ionicons';
import { LegendList, type LegendListRef } from '@legendapp/list/react-native';
import * as Haptics from '@/utils/haptics';
import { Image } from 'expo-image';
import { router, Stack } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from 'react-native';

import {
  nodeTopicsOptions,
  refreshFirstPage,
  useFavoriteNodes,
  useNodeActionState,
  useNodeDetail,
  useNodeTopics,
  useToggleFavoriteNode,
  type TopicSummary,
} from '@/api';
import { EmptyState } from '@/components/EmptyState';
import { HeaderToolbar, type ToolbarActionItem } from '@/components/HeaderToolbar';
import { ListFooter } from '@/components/ListFooter';
import { RefreshFeedbackPill } from '@/components/RefreshFeedbackPill';
import { SafeScreen } from '@/components/SafeScreen';
import { TopicCard } from '@/components/TopicCard';
import { TopicListSkeleton } from '@/components/TopicListSkeleton';
import { useDuo } from '@/hooks/useDuo';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { useOpenTopic } from '@/hooks/useOpenTopic';
import { useAuth } from '@/store/AuthProvider';
import { useBrowsingHistoryViewedStore } from '@/store/BrowsingHistoryProvider';
import { useModeration } from '@/store/ModerationProvider';
import { useNodeHistoryActions } from '@/store/NodeHistoryProvider';
import { useAppTheme } from '@/theme/ThemeProvider';
import { spacing, typography } from '@/theme/tokens';
import { getErrorMessage } from '@/utils/errors';
import { formatCount, formatRelativeTime } from '@/utils/format';
import { extractQueryDataIds } from '@/utils/refreshResult';
import { toastError, toastSuccess } from '@/utils/toast';
import { markWidgetPriorityNode, updateWidgetNodeTitle } from '@/widgets/syncNodeTopicsWidget';

export interface NodeDetailContentProps {
  nodeName: string;
  widgetSync?: string;
  /** Render inside a split pane (no Stack.Screen / outer SafeScreen). */
  embedded?: boolean;
  onEmbeddedBack?: () => void;
  /** Optional handler to open a topic inline inside the right split pane. */
  onOpenTopic?: (topic: TopicSummary, nodeTitle: string) => void;
  selectedTopicId?: number | null;
}

export function NodeDetailContent({
  nodeName,
  widgetSync,
  embedded = false,
  onEmbeddedBack,
  onOpenTopic,
  selectedTopicId = null,
}: NodeDetailContentProps) {
  const { colors, viewMode } = useAppTheme();
  const viewedStore = useBrowsingHistoryViewedStore();
  const { isDuo } = useDuo();
  const { hasToken, accountKey, hasWebSession } = useAuth();
  const queryClient = useQueryClient();
  const { isUserBlocked, isTopicHidden } = useModeration();
  const { recordNodeVisit, enrichNodeVisit } = useNodeHistoryActions();
  const listRef = useRef<LegendListRef>(null);
  const recordedNodeNameRef = useRef<string | null>(null);

  useEffect(() => {
    listRef.current?.scrollToOffset({ offset: 0, animated: false });
  }, [nodeName]);

  const { data: node, refetch: refetchNode } = useNodeDetail(nodeName);
  const { data: actionState, refetch: refetchActionState } = useNodeActionState(nodeName);
  const { data: favoriteNodes } = useFavoriteNodes(hasWebSession);
  const toggleFavoriteMutation = useToggleFavoriteNode(nodeName);

  useEffect(() => {
    const trimmedName = nodeName.trim();
    if (!trimmedName) return;
    const lower = trimmedName.toLowerCase();
    const matchedNode = node && node.name.toLowerCase() === lower ? node : undefined;

    if (recordedNodeNameRef.current !== lower) {
      recordedNodeNameRef.current = lower;
      recordNodeVisit({
        name: trimmedName,
        title: matchedNode?.title,
        avatar: matchedNode?.avatar,
      });
    } else if (matchedNode && (matchedNode.title || matchedNode.avatar)) {
      enrichNodeVisit({
        name: trimmedName,
        title: matchedNode.title,
        avatar: matchedNode.avatar,
      });
    }
  }, [nodeName, node, recordNodeVisit, enrichNodeVisit]);

  useEffect(() => {
    if (!nodeName) {
      return;
    }
    if (widgetSync === '1') {
      void markWidgetPriorityNode(nodeName, node?.title);
      return;
    }
    if (node?.title) {
      void updateWidgetNodeTitle(nodeName, node.title);
    }
  }, [node?.title, nodeName, widgetSync]);

  const {
    data,
    isPending,
    isLoading,
    isRefetching,
    isFetchingNextPage,
    hasNextPage,
    error,
    refetch,
    fetchNextPage,
  } = useNodeTopics(nodeName);

  const topics = useMemo<TopicSummary[]>(() => {
    const all = data?.pages.flatMap((p) => p.items) ?? [];
    const seen = new Set<number>();
    return all.filter((item) => {
      if (seen.has(item.id)) return false;
      if (isTopicHidden(item.id)) return false;
      if (isUserBlocked(item.member?.username, item.member?.id)) return false;
      seen.add(item.id);
      return true;
    });
  }, [data, isTopicHidden, isUserBlocked]);

  const nodeDisplayTitle = node?.title || nodeName || '节点';

  const isFavorite = useMemo(() => {
    if (actionState !== undefined) {
      return actionState.isFavorite;
    }
    if (hasWebSession && favoriteNodes) {
      return favoriteNodes.some((item) => item.name === nodeName);
    }
    return false;
  }, [actionState, favoriteNodes, hasWebSession, nodeName]);

  const resolvedNodeId = actionState?.nodeId ?? node?.id;

  const handleToggleFavorite = useCallback(async () => {
    if (!nodeName || toggleFavoriteMutation.isPending) return;
    if (!hasWebSession) {
      Alert.alert('需要网页登录', '关注节点需要使用 V2EX 网页登录，是否立即前往登录？', [
        { text: '取消', style: 'cancel' },
        {
          text: '去登录',
          onPress: () => router.push({ pathname: '/web-signin', params: { mode: 'web' } }),
        },
      ]);
      return;
    }

    const nextFavorite = !isFavorite;
    const successTitle = nextFavorite ? `已关注 ${nodeDisplayTitle}` : '已取消关注';
    const successIcon = nextFavorite ? 'star.fill' : 'star.slash';
    const failTitle = nextFavorite ? '关注失败' : '取消关注失败';
    void Haptics.selectionAsync();
    try {
      await toggleFavoriteMutation.mutateAsync({
        currentlyFavorite: isFavorite,
        nodeId: resolvedNodeId,
      });
      toastSuccess(successTitle, {
        iosIcon: successIcon,
        iosIconColor: colors.brand,
      });
    } catch (err) {
      toastError(failTitle, getErrorMessage(err));
    }
  }, [
    colors.brand,
    hasWebSession,
    isFavorite,
    nodeDisplayTitle,
    nodeName,
    resolvedNodeId,
    toggleFavoriteMutation,
  ]);

  const { refreshControl, feedback, clearFeedback } = usePullToRefresh({
    onRefresh: async () => {
      const tasks: Promise<unknown>[] = [
        refetchNode(),
        refreshFirstPage(queryClient, nodeTopicsOptions(nodeName, { hasToken, accountKey })),
      ];
      if (hasWebSession) {
        tasks.push(refetchActionState());
      }
      const [, topicsResult] = await Promise.allSettled(tasks);
      return topicsResult;
    },
    getItemIds: () => extractQueryDataIds(data),
    shouldIgnoreNewKey: (key) => typeof key === 'number' && viewedStore.isViewed(key),
  });

  const handleOpenTopic = useOpenTopic(
    onOpenTopic
      ? (topic) => {
          void Haptics.selectionAsync();
          onOpenTopic(topic, nodeDisplayTitle);
        }
      : undefined,
  );

  const handleOpenMember = (username: string) => {
    router.push({ pathname: '/member/[username]', params: { username } });
  };

  const handleExpandFullScreen = () => {
    if (!nodeName) return;
    void Haptics.selectionAsync();
    router.push({ pathname: '/node/[name]', params: { name: nodeName } });
  };

  const handleCreateTopic = useCallback(() => {
    const trimmedName = nodeName.trim();
    if (!trimmedName) return;
    void Haptics.selectionAsync();
    const trimmedTitle = node?.title?.trim();
    router.push({
      pathname: '/create-topic',
      params: {
        nodeName: trimmedName,
        ...(trimmedTitle ? { nodeTitle: trimmedTitle } : {}),
      },
    });
  }, [node?.title, nodeName]);

  const headerComponent = node ? (
    <View
      style={[
        styles.nodeBanner,
        { backgroundColor: colors.card, borderBottomColor: colors.divider },
      ]}
    >
      {node.avatar ? (
        <Image
          source={{ uri: node.avatar }}
          recyclingKey={node.avatar}
          cachePolicy="memory-disk"
          style={[styles.avatar, { backgroundColor: colors.surface2 }]}
          contentFit="cover"
        />
      ) : null}
      <View style={styles.nodeMeta}>
        <Text style={[typography.largeTitle, { color: colors.textPrimary }]} numberOfLines={1}>
          {node.title || node.name}
        </Text>
        <Text style={[typography.metadata, { color: colors.textSecondary }]}>
          /{node.name}
          {node.topics !== undefined ? ` • ${formatCount(node.topics)} 主题` : ''}
          {node.stars !== undefined ? ` • ${formatCount(node.stars)} 收藏` : ''}
        </Text>
        {node.header ? (
          <Text style={[typography.body, { color: colors.textSecondary }]} numberOfLines={3}>
            {node.header}
          </Text>
        ) : null}
      </View>
    </View>
  ) : null;

  const showTopicsSkeleton = (Boolean(nodeName) && (isPending || isLoading)) || isRefetching;

  const listBody = (
    <View style={styles.container}>
      <LegendList
        ref={listRef}
        data={topics}
        extraData={selectedTopicId}
        keyExtractor={(item) => String(item.id)}
        estimatedItemSize={120}
        recycleItems
        contentInsetAdjustmentBehavior={embedded ? 'never' : 'automatic'}
        ListHeaderComponent={headerComponent}
        contentContainerStyle={
          viewMode === 'card' ? styles.cardListContent : styles.classicListContent
        }
        refreshControl={refreshControl}
        renderItem={({ item }) => (
          <TopicCard
            topic={item}
            timestampLabel={formatRelativeTime(item.created || item.lastTouched)}
            selected={selectedTopicId === item.id}
            onPress={handleOpenTopic}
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
          showTopicsSkeleton ? (
            <TopicListSkeleton
              count={6}
              style={viewMode === 'card' && !headerComponent ? styles.skeletonTopPad : undefined}
            />
          ) : error ? (
            <EmptyState
              icon="cloud-offline-outline"
              title="加载节点失败"
              description={error instanceof Error ? error.message : '请稍后重试'}
              actionLabel="重试"
              onAction={() => void refetch()}
            />
          ) : (
            <EmptyState icon="albums-outline" title="该节点暂无主题" />
          )
        }
        ListFooterComponent={
          <ListFooter
            isLoadingMore={isFetchingNextPage}
            hasMore={Boolean(hasNextPage) && !error}
            hasItems={topics.length > 0}
            loadingComponent={<TopicListSkeleton count={2} accessibilityLabel="正在加载更多主题" />}
            actionLabel={error ? '加载失败，点击刷新' : undefined}
            onAction={() => void refetch()}
            endLabel="已加载全部主题"
          />
        }
      />
      <RefreshFeedbackPill feedback={feedback} onHidden={clearFeedback} />
    </View>
  );

  const stackScreenOptions = useMemo(() => ({ title: nodeDisplayTitle }), [nodeDisplayTitle]);
  const favoriteTintColor = isFavorite ? colors.brand : isDuo ? colors.textPrimary : undefined;
  const createTopicTintColor = isDuo ? colors.textPrimary : undefined;
  const toolbarItems = useMemo<ToolbarActionItem[]>(
    () => [
      {
        key: 'favorite',
        label: isFavorite ? '已关注' : '关注',
        sfIcon: isFavorite ? 'star.fill' : 'star',
        androidIcon: isFavorite ? 'star' : 'star-outline',
        iconSize: 20,
        loading: toggleFavoriteMutation.isPending,
        tintColor: favoriteTintColor,
        accessibilityLabel: isFavorite ? '取消关注节点' : '关注节点',
        onPress: () => void handleToggleFavorite(),
      },
      {
        key: 'create-topic',
        label: '发帖',
        sfIcon: 'square.and.pencil',
        androidIcon: 'create-outline',
        iconSize: 20,
        tintColor: createTopicTintColor,
        accessibilityLabel: '在当前节点发布新主题',
        disabled: !nodeName,
        onPress: handleCreateTopic,
      },
    ],
    [
      createTopicTintColor,
      favoriteTintColor,
      handleCreateTopic,
      handleToggleFavorite,
      isFavorite,
      nodeName,
      toggleFavoriteMutation.isPending,
    ],
  );

  if (embedded) {
    return (
      <View style={[styles.container, { backgroundColor: colors.canvas }]}>
        <View
          style={[
            styles.embeddedHeader,
            { backgroundColor: colors.card, borderBottomColor: colors.divider },
          ]}
        >
          {onEmbeddedBack ? (
            <Pressable
              hitSlop={8}
              onPress={onEmbeddedBack}
              accessibilityRole="button"
              accessibilityLabel="返回节点列表"
              style={({ pressed }) => [styles.headerIconBtn, pressed && { opacity: 0.65 }]}
            >
              <Ionicons name="chevron-back" size={22} color={colors.brand} />
            </Pressable>
          ) : null}
          <Text
            style={[typography.navTitle, styles.embeddedTitle, { color: colors.textPrimary }]}
            numberOfLines={1}
          >
            {nodeDisplayTitle}
          </Text>
          <View style={styles.embeddedActions}>
            <Pressable
              hitSlop={8}
              disabled={toggleFavoriteMutation.isPending}
              onPress={() => void handleToggleFavorite()}
              accessibilityRole="button"
              accessibilityLabel={isFavorite ? '取消关注节点' : '关注节点'}
              style={({ pressed }) => [
                styles.headerIconBtn,
                (pressed || toggleFavoriteMutation.isPending) && { opacity: 0.65 },
              ]}
            >
              {toggleFavoriteMutation.isPending ? (
                <ActivityIndicator
                  size="small"
                  color={isFavorite ? colors.brand : colors.textSecondary}
                />
              ) : (
                <Ionicons
                  name={isFavorite ? 'star' : 'star-outline'}
                  size={19}
                  color={isFavorite ? colors.brand : colors.textPrimary}
                />
              )}
            </Pressable>
            <Pressable
              hitSlop={8}
              disabled={!nodeName}
              onPress={handleCreateTopic}
              accessibilityRole="button"
              accessibilityLabel="在当前节点发布新主题"
              style={({ pressed }) => [
                styles.headerIconBtn,
                (pressed || !nodeName) && { opacity: 0.65 },
              ]}
            >
              <Ionicons name="create-outline" size={20} color={colors.textPrimary} />
            </Pressable>
            {!onEmbeddedBack ? (
              <Pressable
                hitSlop={8}
                onPress={handleExpandFullScreen}
                accessibilityRole="button"
                accessibilityLabel="全屏查看节点"
                style={({ pressed }) => [styles.headerIconBtn, pressed && { opacity: 0.65 }]}
              >
                <Ionicons name="expand-outline" size={18} color={colors.textSecondary} />
              </Pressable>
            ) : null}
          </View>
        </View>
        {listBody}
      </View>
    );
  }

  return (
    <SafeScreen>
      <Stack.Screen options={stackScreenOptions} />
      <HeaderToolbar placement="right" items={toolbarItems} />
      {listBody}
    </SafeScreen>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  embeddedHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 44,
    paddingLeft: spacing.lg,
    paddingRight: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  embeddedTitle: {
    flex: 1,
  },
  embeddedActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  headerIconBtn: {
    width: 38,
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
  },
  nodeBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: spacing.lg,
    gap: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    marginBottom: spacing.xs,
  },
  avatar: {
    width: 52,
    height: 52,
    borderRadius: 26,
  },
  nodeMeta: {
    flex: 1,
    minWidth: 0,
    gap: 4,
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
