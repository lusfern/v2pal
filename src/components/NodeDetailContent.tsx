import Ionicons from '@react-native-vector-icons/ionicons';
import { LegendList, type LegendListRef } from '@legendapp/list/react-native';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { router, Stack } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import {
  useFavoriteNodes,
  useNodeActionState,
  useNodeDetail,
  useNodeTopics,
  useToggleFavoriteNode,
  type TopicSummary,
} from '@/api';
import { EmptyState } from '@/components/EmptyState';
import { ListFooter } from '@/components/ListFooter';
import { SafeScreen } from '@/components/SafeScreen';
import { TopicCard } from '@/components/TopicCard';
import { useDuo } from '@/hooks/useDuo';
import { useAuth } from '@/store/AuthProvider';
import { useModeration } from '@/store/ModerationProvider';
import { useAppTheme } from '@/theme/ThemeProvider';
import { spacing, typography } from '@/theme/tokens';
import { formatCount } from '@/utils/format';
import { toastError, toastSuccess } from '@/utils/toast';
import { markWidgetPriorityNode, updateWidgetNodeTitle } from '@/widgets';

export interface NodeDetailContentProps {
  nodeName: string;
  widgetSync?: string;
  /** Render inside the right pane of iPhone Duo split view (no Stack.Screen / outer SafeScreen). */
  embedded?: boolean;
  /** Optional handler to open a topic inline inside the right split pane. */
  onOpenTopic?: (topic: TopicSummary, nodeTitle: string) => void;
  selectedTopicId?: number | null;
}

export function NodeDetailContent({
  nodeName,
  widgetSync,
  embedded = false,
  onOpenTopic,
  selectedTopicId = null,
}: NodeDetailContentProps) {
  const { colors, viewMode } = useAppTheme();
  const { isDuo } = useDuo();
  const { hasWebSession } = useAuth();
  const { isUserBlocked, isTopicHidden } = useModeration();
  const listRef = useRef<LegendListRef>(null);

  useEffect(() => {
    listRef.current?.scrollToOffset({ offset: 0, animated: false });
  }, [nodeName]);

  const { data: node, refetch: refetchNode } = useNodeDetail(nodeName);
  const { data: actionState, refetch: refetchActionState } = useNodeActionState(nodeName);
  const { data: favoriteNodes } = useFavoriteNodes(hasWebSession);
  const toggleFavoriteMutation = useToggleFavoriteNode(nodeName);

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
    void Haptics.selectionAsync();
    try {
      await toggleFavoriteMutation.mutateAsync({
        currentlyFavorite: isFavorite,
        nodeId: actionState?.nodeId ?? node?.id,
      });
      toastSuccess(nextFavorite ? `已关注 ${nodeDisplayTitle}` : '已取消关注', {
        iosIcon: nextFavorite ? 'star.fill' : 'star.slash',
        iosIconColor: colors.brand,
      });
    } catch (err) {
      toastError(
        nextFavorite ? '关注失败' : '取消关注失败',
        err instanceof Error ? err.message : '请稍后重试',
      );
    }
  }, [
    actionState?.nodeId,
    colors.brand,
    hasWebSession,
    isFavorite,
    node?.id,
    nodeDisplayTitle,
    nodeName,
    toggleFavoriteMutation,
  ]);

  const handleOpenTopic = (topic: TopicSummary) => {
    if (onOpenTopic) {
      void Haptics.selectionAsync();
      onOpenTopic(topic, nodeDisplayTitle);
      return;
    }
    router.push({ pathname: '/topic/[id]', params: { id: String(topic.id) } });
  };

  const handleOpenMember = (username: string) => {
    router.push({ pathname: '/member/[username]', params: { username } });
  };

  const handleExpandFullScreen = () => {
    if (!nodeName) return;
    void Haptics.selectionAsync();
    router.push({ pathname: '/node/[name]', params: { name: nodeName } });
  };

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

  const listBody = isLoading ? (
    <EmptyState loading title="正在加载节点主题..." />
  ) : error && topics.length === 0 ? (
    <EmptyState
      icon="cloud-offline-outline"
      title="加载节点失败"
      description={error instanceof Error ? error.message : '请稍后重试'}
      actionLabel="重试"
      onAction={() => void refetch()}
    />
  ) : (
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
      refreshControl={
        <RefreshControl
          refreshing={isRefetching && !isFetchingNextPage}
          onRefresh={() => {
            void refetchNode();
            void refetch();
            if (hasWebSession) {
              void refetchActionState();
            }
          }}
          tintColor={colors.brand}
        />
      }
      renderItem={({ item }) => (
        <TopicCard
          topic={item}
          selected={selectedTopicId === item.id}
          onPress={handleOpenTopic}
          onPressMember={handleOpenMember}
        />
      )}
      onEndReached={() => {
        if (hasNextPage && !isFetchingNextPage) {
          void fetchNextPage();
        }
      }}
      onEndReachedThreshold={0.4}
      ListEmptyComponent={<EmptyState icon="albums-outline" title="该节点暂无主题" />}
      ListFooterComponent={
        <ListFooter
          isLoadingMore={isFetchingNextPage}
          hasMore={Boolean(hasNextPage)}
          hasItems={topics.length > 0}
          endLabel="已加载全部主题"
        />
      }
    />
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
              onPress={handleExpandFullScreen}
              accessibilityRole="button"
              accessibilityLabel="全屏查看节点"
              style={({ pressed }) => [styles.headerIconBtn, pressed && { opacity: 0.65 }]}
            >
              <Ionicons name="expand-outline" size={18} color={colors.textSecondary} />
            </Pressable>
          </View>
        </View>
        {listBody}
      </View>
    );
  }

  return (
    <SafeScreen>
      <Stack.Screen options={{ title: nodeDisplayTitle }} />
      <Stack.Toolbar placement="right">
        {Platform.OS === 'android' ? (
          <Stack.Toolbar.View>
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
                  size={20}
                  color={isFavorite ? colors.brand : colors.textPrimary}
                />
              )}
            </Pressable>
          </Stack.Toolbar.View>
        ) : (
          <Stack.Toolbar.Button
            icon={isFavorite ? 'star.fill' : 'star'}
            tintColor={isFavorite ? colors.brand : isDuo ? colors.textPrimary : undefined}
            disabled={toggleFavoriteMutation.isPending}
            accessibilityLabel={isFavorite ? '取消关注节点' : '关注节点'}
            onPress={() => void handleToggleFavorite()}
          >
            {isFavorite ? '已关注' : '关注'}
          </Stack.Toolbar.Button>
        )}
      </Stack.Toolbar>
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
});
