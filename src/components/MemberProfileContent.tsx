import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from '@/utils/haptics';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import {
  DefaultTabBar,
  Tabs,
  type CollapsingTabsRef,
  type TabBarRenderProps,
} from 'react-native-collapsible-tab';
import { TabLegendList } from 'react-native-collapsible-tab/legend-list';
import Animated, { FadeIn, useReducedMotion } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  useFavoriteNodes,
  useFavoriteTopics,
  useMemberActionState,
  useMemberProfileMeta,
  useMemberReplies,
  useMemberTopics,
  useMyBalance,
  useToggleFollowMember,
  v2exKeys,
  type Member,
  type MemberActionState,
  type MemberReplyItem,
  type NodeSummary,
  type TopicSummary,
  type BalanceInfo,
} from '@/api';
import { BalanceBadge, DIAMOND_COLOR } from '@/components/BalanceBadge';
import { EmptyState } from '@/components/EmptyState';
import { ListFooter } from '@/components/ListFooter';
import { MemberReplyRow } from '@/components/MemberReplyRow';
import { ProBadge } from '@/components/ProBadge';
import { RefreshFeedbackPill } from '@/components/RefreshFeedbackPill';
import { TopicCard } from '@/components/TopicCard';
import { TopicListSkeleton, useSkeletonPulseStyle } from '@/components/TopicListSkeleton';
import { useOpenTopic } from '@/hooks/useOpenTopic';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { useAuth } from '@/store/AuthProvider';
import {
  MAX_HISTORY_ITEMS,
  useBrowsingHistory,
  useBrowsingHistoryViewedStore,
  type BrowsingHistoryItem,
} from '@/store/BrowsingHistoryProvider';
import { useModeration } from '@/store/ModerationProvider';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing, typography } from '@/theme/tokens';
import { getErrorMessage } from '@/utils/errors';
import { formatDate, formatViewedTime } from '@/utils/format';
import {
  promptSubmitModerationReport,
  showActionMenu,
  showReportReasonSheet,
} from '@/utils/moderationActions';
import { toastError, toastSuccess } from '@/utils/toast';
import { extractQueryDataIds } from '@/utils/refreshResult';
import { scheduleTabBarScrollSync } from '@/utils/tabBarScrollSync';

const PROFILE_HEADER_HEIGHT = 116;

function updateMemberBlockedCache(queryClient: QueryClient, username: string, isBlocked: boolean) {
  queryClient.setQueryData<MemberActionState | undefined>(
    v2exKeys.memberActionState(username),
    (prev) => (prev ? { ...prev, isBlocked } : prev),
  );
}

function FavoriteNodeRow({
  node,
  onPress,
}: {
  node: NodeSummary;
  onPress: (nodeName: string) => void;
}) {
  const { colors } = useAppTheme();

  return (
    <Pressable
      onPress={() => {
        void Haptics.selectionAsync();
        onPress(node.name);
      }}
      style={({ pressed }) => [
        styles.favNodeRow,
        {
          backgroundColor: pressed ? colors.surface2 : colors.card,
          borderBottomColor: colors.divider,
        },
      ]}
    >
      {node.avatar ? (
        <Image
          source={{ uri: node.avatar }}
          style={[styles.favNodeAvatar, { backgroundColor: colors.surface2 }]}
          contentFit="cover"
        />
      ) : (
        <View
          style={[
            styles.favNodeAvatar,
            styles.favNodeAvatarPlaceholder,
            { backgroundColor: colors.surface2 },
          ]}
        >
          <Ionicons name="grid-outline" size={16} color={colors.textSecondary} />
        </View>
      )}
      <View style={styles.favNodeInfo}>
        <Text
          style={[typography.body, { color: colors.textPrimary, fontWeight: '600' }]}
          numberOfLines={1}
        >
          {node.title || node.name}
        </Text>
        <Text style={[typography.metadata, { color: colors.textTertiary }]} numberOfLines={1}>
          /go/{node.name}
        </Text>
      </View>
      {typeof node.topics === 'number' ? (
        <View style={[styles.favNodeBadge, { backgroundColor: colors.surface2 }]}>
          <Text
            style={[typography.metadata, { color: colors.textSecondary }]}
            allowFontScaling={false}
          >
            {node.topics}
          </Text>
        </View>
      ) : null}
      <Ionicons name="chevron-forward" size={16} color={colors.textTertiary} />
    </Pressable>
  );
}

interface MemberProfileContentProps {
  username?: string;
  member?: Member;
  fallbackAvatar?: string;
  isLoadingMember: boolean;
  onRefreshMember: () => void | Promise<unknown>;
  isSelf?: boolean;
  enabled?: boolean;
}

interface MemberTopicsTabProps {
  username?: string;
  memberAvatar?: string;
  enabled: boolean;
  isSelf: boolean;
  isOwnProfile: boolean;
  isBlocked: boolean;
  targetUsername: string;
  isLoadingMember: boolean;
  onRefreshMember: () => void | Promise<unknown>;
  onOpenTopic: (topic: TopicSummary) => void;
  onOpenNode: (nodeName: string) => void;
  onUnblockUser: (username: string) => Promise<void>;
  onUserScroll: () => void;
}

function MemberTopicsTab({
  username,
  memberAvatar,
  enabled,
  isSelf,
  isOwnProfile,
  isBlocked,
  targetUsername,
  isLoadingMember,
  onRefreshMember,
  onOpenTopic,
  onOpenNode,
  onUnblockUser,
  onUserScroll,
}: MemberTopicsTabProps) {
  const { colors, viewMode } = useAppTheme();
  const { hasWebSession } = useAuth();
  const { isUserBlocked, isTopicHidden } = useModeration();
  const insets = useSafeAreaInsets();

  const {
    data: topicsData,
    isLoading: isLoadingTopics,
    isRefetching: isRefetchingTopics,
    isFetchingNextPage: isFetchingMoreTopics,
    hasNextPage: hasMoreTopics,
    error: topicsError,
    refetch: refetchTopics,
    fetchNextPage: fetchMoreTopics,
  } = useMemberTopics(username, enabled);

  const topics = useMemo<TopicSummary[]>(() => {
    if (!isOwnProfile && isBlocked) return [];
    const all = topicsData?.pages.flatMap((p) => p.items) ?? [];
    const seen = new Set<number>();
    const result: TopicSummary[] = [];
    for (const item of all) {
      if (seen.has(item.id)) continue;
      if (isTopicHidden(item.id)) continue;
      if (!isOwnProfile && isUserBlocked(item.member?.username, item.member?.id)) continue;
      seen.add(item.id);
      if (memberAvatar && !item.member?.avatar) {
        result.push({
          ...item,
          member: item.member
            ? { ...item.member, avatar: memberAvatar }
            : targetUsername
              ? { username: targetUsername, avatar: memberAvatar }
              : undefined,
        });
      } else {
        result.push(item);
      }
    }
    return result;
  }, [topicsData, isOwnProfile, isBlocked, isTopicHidden, isUserBlocked, memberAvatar, targetUsername]);

  const viewedStore = useBrowsingHistoryViewedStore();
  const topicsPullRefresh = usePullToRefresh({
    onRefresh: () => Promise.allSettled([onRefreshMember(), refetchTopics()]),
    getItemIds: () => extractQueryDataIds(topicsData),
    shouldIgnoreNewKey: (key) => typeof key === 'number' && viewedStore.isViewed(key),
  });

  const topicsPageCount = topicsData?.pages.length ?? 0;
  const firstTopicsSource = topicsData?.pages[0]?.source;
  const showTopicsV1FooterAction =
    topicsPageCount === 1 &&
    firstTopicsSource === 'v1' &&
    topics.length >= 10 &&
    Boolean(hasMoreTopics);
  const showInitialLoading =
    !enabled ||
    (!topicsData &&
      (isLoadingMember || isLoadingTopics || isRefetchingTopics || (Boolean(username) && !topicsError)));

  return (
    <>
      <TabLegendList
        data={topics}
        keyExtractor={(item) => String(item.id)}
        recycleItems
        contentInsetAdjustmentBehavior="never"
        automaticallyAdjustsScrollIndicatorInsets={false}
        onScrollBeginDrag={onUserScroll}
        estimatedItemSize={viewMode === 'card' ? 104 : 76}
        style={{ backgroundColor: colors.canvas }}
        contentContainerStyle={[
          viewMode === 'card' ? styles.cardListContent : styles.classicListContent,
          { paddingBottom: insets.bottom + spacing.xl },
        ]}
        refreshControl={topicsPullRefresh.refreshControl}
        renderItem={({ item }) => (
          <TopicCard topic={item} onPress={onOpenTopic} onPressNode={onOpenNode} />
        )}
        onEndReached={() => {
          if (
            !showTopicsV1FooterAction &&
            hasWebSession &&
            hasMoreTopics &&
            !isFetchingMoreTopics &&
            !topicsError
          ) {
            void fetchMoreTopics();
          }
        }}
        onEndReachedThreshold={0.4}
        ListEmptyComponent={
          !isOwnProfile && isBlocked ? (
            <EmptyState
              icon="ban-outline"
              title={`已屏蔽 @${targetUsername}`}
              description="你已屏蔽该用户，其发布的主题与回复均已隐藏。"
              actionLabel="取消屏蔽"
              onAction={() => {
                void onUnblockUser(targetUsername);
                toastSuccess(`已取消屏蔽 @${targetUsername}`);
              }}
            />
          ) : showInitialLoading ? (
            <TopicListSkeleton count={6} />
          ) : topicsError ? (
            <EmptyState
              icon="cloud-offline-outline"
              title="加载主题失败"
              description={topicsError instanceof Error ? topicsError.message : '请稍后重试'}
              actionLabel="重试"
              onAction={() => void refetchTopics()}
            />
          ) : (
            <EmptyState
              icon="document-text-outline"
              title="暂无发布的主题"
              description={
                isSelf
                  ? '你在 V2EX 发布的公开主题会显示在这里'
                  : '该用户暂无公开主题或已隐藏主题列表'
              }
            />
          )
        }
        ListFooterComponent={
          showTopicsV1FooterAction ? (
            hasWebSession && isFetchingMoreTopics ? (
              <TopicListSkeleton count={2} accessibilityLabel="正在加载更多主题" />
            ) : (
              <View style={styles.v1FooterContainer}>
                {hasWebSession ? (
                  <Pressable
                    onPress={() => {
                      void Haptics.selectionAsync();
                      void fetchMoreTopics();
                    }}
                    style={({ pressed }) => [
                      styles.v1FooterButton,
                      {
                        backgroundColor: colors.card,
                        borderColor: colors.divider,
                        opacity: pressed ? 0.72 : 1,
                      },
                    ]}
                  >
                    <Text style={[typography.metadata, { color: colors.brand, fontWeight: '600' }]}>
                      查看更多主题
                    </Text>
                  </Pressable>
                ) : (
                  <Pressable
                    onPress={() => {
                      void Haptics.selectionAsync();
                      router.push({ pathname: '/web-signin', params: { mode: 'web' } });
                    }}
                    style={({ pressed }) => [
                      styles.v1FooterHintCard,
                      {
                        backgroundColor: colors.card,
                        borderColor: colors.divider,
                        opacity: pressed ? 0.78 : 1,
                      },
                    ]}
                  >
                    <Ionicons name="globe-outline" size={16} color={colors.brand} />
                    <Text style={[typography.metadata, { color: colors.textSecondary, flex: 1 }]}>
                      如需查看更多主题，请使用网页登录
                    </Text>
                    <Text style={[typography.metadata, { color: colors.brand, fontWeight: '600' }]}>
                      去登录
                    </Text>
                  </Pressable>
                )}
              </View>
            )
          ) : (
            <ListFooter
              isLoadingMore={isFetchingMoreTopics}
              hasMore={Boolean(hasMoreTopics)}
              hasItems={topics.length > 0}
              loadingComponent={
                <TopicListSkeleton
                  count={2}
                  showPreview={false}
                  accessibilityLabel="正在加载更多主题"
                />
              }
              endLabel="已加载全部主题"
            />
          )
        }
      />
      <RefreshFeedbackPill
        feedback={topicsPullRefresh.feedback}
        onHidden={topicsPullRefresh.clearFeedback}
        followCollapsibleHeader
      />
    </>
  );
}

interface MemberRepliesTabProps {
  username?: string;
  enabled: boolean;
  isSelf: boolean;
  isOwnProfile: boolean;
  isBlocked: boolean;
  targetUsername: string;
  isLoadingMember: boolean;
  onRefreshMember: () => void | Promise<unknown>;
  onOpenReplyTopic: (item: MemberReplyItem) => void;
  onUnblockUser: (username: string) => Promise<void>;
  onUserScroll: () => void;
}

function MemberRepliesTab({
  username,
  enabled,
  isSelf,
  isOwnProfile,
  isBlocked,
  targetUsername,
  isLoadingMember,
  onRefreshMember,
  onOpenReplyTopic,
  onUnblockUser,
  onUserScroll,
}: MemberRepliesTabProps) {
  const { colors, viewMode } = useAppTheme();
  const { isTopicHidden } = useModeration();
  const insets = useSafeAreaInsets();

  const {
    data: repliesData,
    isLoading: isLoadingReplies,
    isFetchingNextPage: isFetchingMoreReplies,
    hasNextPage: hasMoreReplies,
    error: repliesError,
    refetch: refetchReplies,
    fetchNextPage: fetchMoreReplies,
  } = useMemberReplies(username, enabled);

  const replies = useMemo<MemberReplyItem[]>(() => {
    if (!isOwnProfile && isBlocked) return [];
    const all = repliesData?.pages.flatMap((p) => p.items) ?? [];
    return all.filter((item) => !isTopicHidden(item.topicId));
  }, [repliesData, isOwnProfile, isBlocked, isTopicHidden]);
  const repliesPrivate = Boolean(repliesData?.pages[0]?.isPrivate);

  const repliesPullRefresh = usePullToRefresh({
    onRefresh: () => Promise.allSettled([onRefreshMember(), refetchReplies()]),
    getItemIds: () => extractQueryDataIds(repliesData),
  });

  const showInitialLoading =
    !enabled ||
    (!repliesData &&
      (isLoadingMember || isLoadingReplies || (Boolean(username) && !repliesError)));

  return (
    <>
      <TabLegendList
        data={replies}
        keyExtractor={(item) => item.id}
        recycleItems
        contentInsetAdjustmentBehavior="never"
        automaticallyAdjustsScrollIndicatorInsets={false}
        onScrollBeginDrag={onUserScroll}
        estimatedItemSize={108}
        style={{ backgroundColor: colors.canvas }}
        contentContainerStyle={[
          viewMode === 'card' ? styles.cardListContent : styles.classicListContent,
          { paddingBottom: insets.bottom + spacing.xl },
        ]}
        refreshControl={repliesPullRefresh.refreshControl}
        renderItem={({ item }) => <MemberReplyRow item={item} onPress={onOpenReplyTopic} />}
        onEndReached={() => {
          if (hasMoreReplies && !isFetchingMoreReplies) {
            void fetchMoreReplies();
          }
        }}
        onEndReachedThreshold={0.4}
        ListEmptyComponent={
          !isOwnProfile && isBlocked ? (
            <EmptyState
              icon="ban-outline"
              title={`已屏蔽 @${targetUsername}`}
              description="你已屏蔽该用户，其发布的主题与回复均已隐藏。"
              actionLabel="取消屏蔽"
              onAction={() => {
                void onUnblockUser(targetUsername);
                toastSuccess(`已取消屏蔽 @${targetUsername}`);
              }}
            />
          ) : showInitialLoading ? (
            <EmptyState loading title="正在加载回复..." />
          ) : repliesPrivate ? (
            <EmptyState
              icon="lock-closed-outline"
              title="回复列表已隐藏"
              description={
                isSelf
                  ? '当前账号在 V2EX 隐私设置中隐藏了公开回复列表。'
                  : '该用户在 V2EX 隐私设置中隐藏了公开回复列表。'
              }
            />
          ) : repliesError ? (
            <EmptyState
              icon="cloud-offline-outline"
              title="加载回复失败"
              description={repliesError instanceof Error ? repliesError.message : '请稍后重试'}
              actionLabel="重试"
              onAction={() => void refetchReplies()}
            />
          ) : (
            <EmptyState
              icon="chatbubbles-outline"
              title="暂无回复记录"
              description={
                isSelf ? '你在 V2EX 发布的公开回复会显示在这里' : '该用户暂无公开回复记录'
              }
            />
          )
        }
        ListFooterComponent={
          <ListFooter
            isLoadingMore={isFetchingMoreReplies}
            hasMore={Boolean(hasMoreReplies)}
            hasItems={replies.length > 0}
            endLabel="已加载全部回复"
          />
        }
      />
      <RefreshFeedbackPill
        feedback={repliesPullRefresh.feedback}
        onHidden={repliesPullRefresh.clearFeedback}
        followCollapsibleHeader
      />
    </>
  );
}

interface FavoriteTopicsTabProps {
  enabled: boolean;
  onOpenTopic: (topic: TopicSummary) => void;
  onOpenNode: (nodeName: string) => void;
  onUserScroll: () => void;
}

function FavoriteTopicsTab({
  enabled,
  onOpenTopic,
  onOpenNode,
  onUserScroll,
}: FavoriteTopicsTabProps) {
  const { colors, viewMode } = useAppTheme();
  const { hasWebSession } = useAuth();
  const { isUserBlocked, isTopicHidden } = useModeration();
  const insets = useSafeAreaInsets();

  const {
    data: favTopicsData,
    isLoading: isLoadingFavTopics,
    isRefetching: isRefetchingFavTopics,
    isFetchingNextPage: isFetchingMoreFavTopics,
    hasNextPage: hasMoreFavTopics,
    error: favTopicsError,
    refetch: refetchFavTopics,
    fetchNextPage: fetchMoreFavTopics,
  } = useFavoriteTopics(enabled);

  const favTopics = useMemo<TopicSummary[]>(() => {
    const all = favTopicsData?.pages.flatMap((p) => p.items) ?? [];
    const seen = new Set<number>();
    return all.filter((item) => {
      if (seen.has(item.id)) return false;
      if (isTopicHidden(item.id)) return false;
      if (isUserBlocked(item.member?.username, item.member?.id)) return false;
      seen.add(item.id);
      return true;
    });
  }, [favTopicsData, isTopicHidden, isUserBlocked]);

  const viewedStore = useBrowsingHistoryViewedStore();
  const favTopicsPullRefresh = usePullToRefresh({
    enabled: hasWebSession,
    onRefresh: () => refetchFavTopics(),
    getItemIds: () => extractQueryDataIds(favTopicsData),
    shouldIgnoreNewKey: (key) => typeof key === 'number' && viewedStore.isViewed(key),
  });

  const showInitialLoading =
    hasWebSession &&
    (!enabled ||
      (!favTopicsData && (isLoadingFavTopics || isRefetchingFavTopics || !favTopicsError)));

  return (
    <>
      <TabLegendList
        data={hasWebSession ? favTopics : []}
        keyExtractor={(item) => String(item.id)}
        recycleItems
        contentInsetAdjustmentBehavior="never"
        automaticallyAdjustsScrollIndicatorInsets={false}
        onScrollBeginDrag={onUserScroll}
        estimatedItemSize={viewMode === 'card' ? 104 : 76}
        style={{ backgroundColor: colors.canvas }}
        contentContainerStyle={[
          viewMode === 'card' ? styles.cardListContent : styles.classicListContent,
          { paddingBottom: insets.bottom + spacing.xl },
        ]}
        refreshControl={favTopicsPullRefresh.refreshControl}
        renderItem={({ item }) => (
          <TopicCard
            topic={item}
            onPress={onOpenTopic}
            onPressNode={onOpenNode}
            showPreview={false}
          />
        )}
        onEndReached={() => {
          if (hasWebSession && hasMoreFavTopics && !isFetchingMoreFavTopics) {
            void fetchMoreFavTopics();
          }
        }}
        onEndReachedThreshold={0.4}
        ListEmptyComponent={
          !hasWebSession ? (
            <EmptyState
              icon="globe-outline"
              title="需要网页登录"
              description="查看收藏的主题需要使用 V2EX 网页登录"
              actionLabel="前往网页登录"
              onAction={() => router.push({ pathname: '/web-signin', params: { mode: 'web' } })}
            />
          ) : showInitialLoading ? (
            <TopicListSkeleton count={6} showPreview={false} />
          ) : favTopicsError ? (
            <EmptyState
              icon="cloud-offline-outline"
              title="加载主题收藏失败"
              description={
                favTopicsError instanceof Error ? favTopicsError.message : '请稍后重试'
              }
              actionLabel="重试"
              onAction={() => void refetchFavTopics()}
            />
          ) : (
            <EmptyState
              icon="bookmark-outline"
              title="暂无收藏的主题"
              description="在帖子底部点击收藏后，会显示在这里"
            />
          )
        }
        ListFooterComponent={
          hasWebSession ? (
            <ListFooter
              isLoadingMore={isFetchingMoreFavTopics}
              hasMore={Boolean(hasMoreFavTopics)}
              hasItems={favTopics.length > 0}
              loadingComponent={
                <TopicListSkeleton
                  count={2}
                  showPreview={false}
                  accessibilityLabel="正在加载更多收藏主题"
                />
              }
              endLabel="已加载全部收藏主题"
            />
          ) : null
        }
      />
      <RefreshFeedbackPill
        feedback={favTopicsPullRefresh.feedback}
        onHidden={favTopicsPullRefresh.clearFeedback}
        followCollapsibleHeader
      />
    </>
  );
}

interface FavoriteNodesTabProps {
  enabled: boolean;
  onOpenNode: (nodeName: string) => void;
  onUserScroll: () => void;
}

function FavoriteNodesTab({ enabled, onOpenNode, onUserScroll }: FavoriteNodesTabProps) {
  const { colors } = useAppTheme();
  const { hasWebSession } = useAuth();
  const insets = useSafeAreaInsets();

  const {
    data: favNodesData,
    isLoading: isLoadingFavNodes,
    error: favNodesError,
    refetch: refetchFavNodes,
  } = useFavoriteNodes(enabled);
  const favNodes = favNodesData ?? [];

  const favNodesPullRefresh = usePullToRefresh({
    enabled: hasWebSession,
    onRefresh: () => refetchFavNodes(),
    getItemIds: () => extractQueryDataIds(favNodes),
  });

  const showInitialLoading =
    hasWebSession && (!enabled || isLoadingFavNodes || (!favNodesData && !favNodesError));

  return (
    <>
      <TabLegendList
        data={hasWebSession ? favNodes : []}
        keyExtractor={(item: NodeSummary) => item.name}
        recycleItems
        contentInsetAdjustmentBehavior="never"
        automaticallyAdjustsScrollIndicatorInsets={false}
        onScrollBeginDrag={onUserScroll}
        estimatedItemSize={64}
        style={{ backgroundColor: colors.canvas }}
        contentContainerStyle={[
          styles.favNodesContent,
          { paddingBottom: insets.bottom + spacing.xl },
        ]}
        refreshControl={favNodesPullRefresh.refreshControl}
        renderItem={({ item }: { item: NodeSummary }) => (
          <FavoriteNodeRow node={item} onPress={onOpenNode} />
        )}
        ListEmptyComponent={
          !hasWebSession ? (
            <EmptyState
              icon="globe-outline"
              title="需要网页登录"
              description="查看收藏的节点需要使用 V2EX 网页登录"
              actionLabel="前往网页登录"
              onAction={() => router.push({ pathname: '/web-signin', params: { mode: 'web' } })}
            />
          ) : showInitialLoading ? (
            <EmptyState loading title="正在加载收藏的节点..." />
          ) : favNodesError ? (
            <EmptyState
              icon="cloud-offline-outline"
              title="加载节点收藏失败"
              description={favNodesError instanceof Error ? favNodesError.message : '请稍后重试'}
              actionLabel="重试"
              onAction={() => void refetchFavNodes()}
            />
          ) : (
            <EmptyState
              icon="grid-outline"
              title="暂无收藏的节点"
              description="在 V2EX 收藏的节点会显示在这里"
            />
          )
        }
      />
      <RefreshFeedbackPill
        feedback={favNodesPullRefresh.feedback}
        onHidden={favNodesPullRefresh.clearFeedback}
        followCollapsibleHeader
      />
    </>
  );
}

interface BrowsingHistoryTabProps {
  onOpenTopic: (topic: TopicSummary) => void;
  onOpenNode: (nodeName: string) => void;
  onOpenMember: (username: string) => void;
  onUserScroll: () => void;
}

function BrowsingHistoryTab({
  onOpenTopic,
  onOpenNode,
  onOpenMember,
  onUserScroll,
}: BrowsingHistoryTabProps) {
  const { colors, viewMode } = useAppTheme();
  const {
    items: rawHistoryItems,
    isLoaded: isHistoryLoaded,
    removeHistoryItem,
    clearHistory,
  } = useBrowsingHistory();
  const { isUserBlocked, isTopicHidden } = useModeration();
  const insets = useSafeAreaInsets();

  const historyItems = useMemo<BrowsingHistoryItem[]>(
    () =>
      rawHistoryItems.filter(
        (item) => !isTopicHidden(item.id) && !isUserBlocked(item.member?.username, item.member?.id),
      ),
    [rawHistoryItems, isTopicHidden, isUserBlocked],
  );

  const handleHistoryLongPress = useCallback(
    (topic: TopicSummary) => {
      showActionMenu(topic.title, undefined, [
        {
          label: '打开主题',
          onPress: () => onOpenTopic(topic),
        },
        {
          label: '删除此条记录',
          destructive: true,
          onPress: () => {
            removeHistoryItem(topic.id);
            toastSuccess('已删除该条浏览记录');
          },
        },
      ]);
    },
    [onOpenTopic, removeHistoryItem],
  );

  const handleConfirmClearHistory = useCallback(() => {
    if (historyItems.length === 0) return;
    void Haptics.selectionAsync();
    Alert.alert('清空浏览历史', `确定要清空全部 ${historyItems.length} 条本地浏览记录吗？`, [
      { text: '取消', style: 'cancel' },
      {
        text: '确认清空',
        style: 'destructive',
        onPress: () => {
          void clearHistory();
          toastSuccess('已清空浏览历史');
        },
      },
    ]);
  }, [historyItems.length, clearHistory]);

  return (
    <TabLegendList
      data={historyItems}
      keyExtractor={(item) => String(item.id)}
      recycleItems
      contentInsetAdjustmentBehavior="never"
      automaticallyAdjustsScrollIndicatorInsets={false}
      onScrollBeginDrag={onUserScroll}
      estimatedItemSize={viewMode === 'card' ? 104 : 76}
      style={{ backgroundColor: colors.canvas }}
      contentContainerStyle={[
        viewMode === 'card' ? styles.cardListContent : styles.classicListContent,
        { paddingBottom: insets.bottom + spacing.xl },
      ]}
      ListHeaderComponent={
        historyItems.length > 0 ? (
          <View style={styles.historyHeaderBar}>
            <Text
              style={[typography.metadata, { color: colors.textTertiary, flex: 1 }]}
              numberOfLines={1}
              allowFontScaling={false}
            >
              共 {historyItems.length} 条记录 · 长按单条可删除
            </Text>
            <Pressable
              hitSlop={8}
              onPress={handleConfirmClearHistory}
              style={({ pressed }) => [
                styles.historyClearBtn,
                { opacity: pressed ? 0.65 : 1 },
              ]}
            >
              <Ionicons name="trash-outline" size={13} color={colors.textSecondary} />
              <Text
                style={[typography.metadata, { color: colors.textSecondary }]}
                allowFontScaling={false}
              >
                清空
              </Text>
            </Pressable>
          </View>
        ) : null
      }
      renderItem={({ item }) => (
        <TopicCard
          topic={item}
          onPress={onOpenTopic}
          onLongPress={handleHistoryLongPress}
          onPressNode={onOpenNode}
          onPressMember={onOpenMember}
          showPreview={false}
          dimWhenViewed={false}
          timestampLabel={formatViewedTime(item.viewedAt)}
        />
      )}
      ListEmptyComponent={
        !isHistoryLoaded ? (
          <TopicListSkeleton count={6} showPreview={false} />
        ) : (
          <EmptyState
            icon="time-outline"
            title="暂无浏览历史"
            description="浏览过的主题会自动保存在本地，方便随时回看"
          />
        )
      }
      ListFooterComponent={
        <ListFooter
          isLoadingMore={false}
          hasMore={false}
          hasItems={historyItems.length > 0}
          endLabel={`仅保留最近 ${MAX_HISTORY_ITEMS} 条浏览记录`}
        />
      }
    />
  );
}

interface MemberProfileHeaderProps {
  username?: string;
  targetUsername: string;
  member?: Member;
  displayAvatar?: string;
  isLoadingMember: boolean;
  isSelf: boolean;
  isOwnProfile: boolean;
  hasWebSession: boolean;
  isLoadingFollowState: boolean;
  isLoadingDauRank: boolean;
  displayBalance?: BalanceInfo;
  dauRank?: number;
  isFollowing: boolean;
  isBlocked: boolean;
  isFollowPending: boolean;
  onToggleFollow: () => void;
  onMemberMore: () => void;
  onHeaderLayout?: (event: LayoutChangeEvent) => void;
}

function MemberProfileHeader({
  username,
  targetUsername,
  member,
  displayAvatar,
  isLoadingMember,
  isSelf,
  isOwnProfile,
  hasWebSession,
  isLoadingFollowState,
  isLoadingDauRank,
  displayBalance,
  dauRank,
  isFollowing,
  isBlocked,
  isFollowPending,
  onToggleFollow,
  onMemberMore,
  onHeaderLayout,
}: MemberProfileHeaderProps) {
  const { colors } = useAppTheme();
  const skeletonPulseStyle = useSkeletonPulseStyle();
  const reducedMotion = useReducedMotion();
  const fadeIn = reducedMotion ? undefined : FadeIn.duration(180);

  const showAvatarSkeleton = !displayAvatar && isLoadingMember;
  const showMetaSkeleton = !member && isLoadingMember;
  const showFollowSkeleton = hasWebSession && isLoadingFollowState;
  const showDauBadge = Boolean(dauRank) || isLoadingDauRank;
  const diamondCount = displayBalance?.diamond ?? 0;
  const hasStandardCoins = Boolean(
    displayBalance &&
      (displayBalance.gold > 0 || displayBalance.silver > 0 || displayBalance.bronze > 0),
  );
  const showCoinBalance = Boolean(displayBalance && (hasStandardCoins || (isSelf && !diamondCount)));
  const hasMeta = Boolean(member?.id || member?.created);

  return (
    <View
      onLayout={onHeaderLayout}
      style={[
        styles.profileCard,
        { backgroundColor: colors.card, borderBottomColor: colors.divider },
      ]}
    >
      <View style={styles.avatarColumn}>
        {displayAvatar ? (
          <Image
            source={{ uri: displayAvatar }}
            recyclingKey={targetUsername || 'member'}
            style={[styles.avatar, { backgroundColor: colors.surface2 }]}
            contentFit="cover"
            transition={200}
          />
        ) : showAvatarSkeleton ? (
          <Animated.View
            style={[styles.avatar, { backgroundColor: colors.surface2 }, skeletonPulseStyle]}
          />
        ) : (
          <View
            style={[styles.avatar, styles.avatarPlaceholder, { backgroundColor: colors.surface2 }]}
          >
            <Ionicons name="person" size={28} color={colors.textSecondary} />
          </View>
        )}

        {diamondCount > 0 ? (
          <Animated.View
            entering={fadeIn}
            style={[styles.diamondBadge, { backgroundColor: colors.surface2 }]}
            accessibilityLabel={`${diamondCount} 钻石`}
          >
            <Ionicons name="diamond" size={11} color={DIAMOND_COLOR} allowFontScaling={false} />
            <Text
              style={[styles.diamondValue, { color: colors.textPrimary }]}
              numberOfLines={1}
              allowFontScaling={false}
            >
              {diamondCount}
            </Text>
          </Animated.View>
        ) : null}
      </View>

      <View style={styles.profileInfo}>
        <View style={styles.topRow}>
          <View style={styles.nameRow}>
            <Text
              style={[typography.largeTitle, { color: colors.textPrimary, flexShrink: 1 }]}
              numberOfLines={1}
              ellipsizeMode="tail"
            >
              {member?.username ?? username ?? (isLoadingMember ? '加载中...' : 'V2EX 用户')}
            </Text>
            {member?.isPro ? (
              <Animated.View entering={fadeIn}>
                <ProBadge tier={member.proTier} />
              </Animated.View>
            ) : null}
          </View>

          {!isOwnProfile && targetUsername ? (
            <View style={styles.headerActions}>
              {showFollowSkeleton ? (
                <Animated.View
                  style={[
                    styles.followBtnSkeleton,
                    { backgroundColor: colors.surface2 },
                    skeletonPulseStyle,
                  ]}
                />
              ) : (
                <Pressable
                  disabled={isFollowPending}
                  onPress={onToggleFollow}
                  style={({ pressed }) => [
                    styles.followBtn,
                    isFollowing
                      ? {
                          backgroundColor: colors.surface2,
                          borderColor: colors.divider,
                        }
                      : {
                          backgroundColor: colors.brand,
                          borderColor: colors.brand,
                        },
                    { opacity: pressed || isFollowPending ? 0.72 : 1 },
                  ]}
                >
                  {isFollowPending ? (
                    <ActivityIndicator
                      size="small"
                      color={isFollowing ? colors.textSecondary : '#FFFFFF'}
                    />
                  ) : (
                    <Text
                      style={[
                        typography.metadata,
                        {
                          color: isFollowing ? colors.textSecondary : '#FFFFFF',
                          fontWeight: '600',
                        },
                      ]}
                      allowFontScaling={false}
                    >
                      {isFollowing ? '已关注' : '+ 关注'}
                    </Text>
                  )}
                </Pressable>
              )}

              <Pressable
                hitSlop={8}
                accessibilityLabel="更多操作"
                onPress={onMemberMore}
                style={({ pressed }) => [
                  styles.moreBtn,
                  {
                    backgroundColor: isBlocked ? `${colors.alert}18` : colors.surface2,
                    borderColor: isBlocked ? colors.alert : colors.divider,
                    opacity: pressed ? 0.72 : 1,
                  },
                ]}
              >
                <Ionicons
                  name={isBlocked ? 'ban' : 'ellipsis-horizontal'}
                  size={15}
                  color={isBlocked ? colors.alert : colors.textSecondary}
                />
              </Pressable>
            </View>
          ) : null}
        </View>

        {member?.tagline || member?.bio ? (
          <Animated.View entering={fadeIn}>
            <Text style={[styles.bioText, { color: colors.textSecondary }]} numberOfLines={2}>
              {member.tagline || member.bio}
            </Text>
          </Animated.View>
        ) : null}

        <View style={styles.metaRow}>
          {showMetaSkeleton || hasMeta ? (
            <View style={styles.metaContentRow}>
              {showMetaSkeleton || member?.id ? (
                <View style={styles.metaInlineGroup}>
                  <Text
                    style={[typography.metadata, { color: colors.textTertiary }]}
                    allowFontScaling={false}
                  >
                    第
                  </Text>
                  {member?.id ? (
                    <Animated.Text
                      entering={fadeIn}
                      style={[
                        typography.metadata,
                        styles.metaNumber,
                        { color: colors.textTertiary },
                      ]}
                      allowFontScaling={false}
                    >
                      {member.id}
                    </Animated.Text>
                  ) : (
                    <Animated.View
                      style={[
                        styles.metaValueSkeletonShort,
                        { backgroundColor: colors.surface2 },
                        skeletonPulseStyle,
                      ]}
                    />
                  )}
                  <Text
                    style={[typography.metadata, { color: colors.textTertiary }]}
                    allowFontScaling={false}
                  >
                    号会员
                  </Text>
                </View>
              ) : null}

              {showMetaSkeleton || member?.created ? (
                <View style={styles.metaInlineGroup}>
                  <Text
                    style={[typography.metadata, { color: colors.textTertiary }]}
                    allowFontScaling={false}
                  >
                    {showMetaSkeleton || member?.id ? '• 加入于' : '加入于'}
                  </Text>
                  {member?.created ? (
                    <Animated.Text
                      entering={fadeIn}
                      style={[
                        typography.metadata,
                        styles.metaNumber,
                        { color: colors.textTertiary },
                      ]}
                      allowFontScaling={false}
                    >
                      {formatDate(member.created)}
                    </Animated.Text>
                  ) : (
                    <Animated.View
                      style={[
                        styles.metaValueSkeletonDate,
                        { backgroundColor: colors.surface2 },
                        skeletonPulseStyle,
                      ]}
                    />
                  )}
                </View>
              ) : null}
            </View>
          ) : null}
        </View>

        {showDauBadge || showCoinBalance ? (
          <View style={styles.statsRow}>
            {showDauBadge ? (
              <View
                style={[styles.dauBadge, { backgroundColor: colors.surface2 }]}
                accessibilityLabel={
                  dauRank ? `今日活跃度排名第 ${dauRank} 名` : '正在加载今日活跃度排名'
                }
              >
                <Text
                  style={[styles.dauLabel, { color: colors.textSecondary }]}
                  numberOfLines={1}
                  allowFontScaling={false}
                >
                  今日活跃度排名
                </Text>
                {dauRank ? (
                  <Animated.Text
                    entering={fadeIn}
                    style={[styles.dauValue, { color: colors.textPrimary }]}
                    numberOfLines={1}
                    allowFontScaling={false}
                  >
                    {dauRank}
                  </Animated.Text>
                ) : (
                  <Animated.View
                    style={[
                      styles.dauValueSkeleton,
                      { backgroundColor: colors.divider },
                      skeletonPulseStyle,
                    ]}
                  />
                )}
              </View>
            ) : null}
            {showCoinBalance && displayBalance ? (
              <Animated.View entering={fadeIn}>
                <BalanceBadge balance={displayBalance} showDiamond={false} />
              </Animated.View>
            ) : null}
          </View>
        ) : null}
      </View>
    </View>
  );
}

export function MemberProfileContent({
  username,
  member,
  fallbackAvatar,
  isLoadingMember,
  onRefreshMember,
  isSelf = false,
  enabled = true,
}: MemberProfileContentProps) {
  const { colors } = useAppTheme();
  const { hasWebSession, webSession } = useAuth();
  const { isUserBlocked, blockUser, unblockUser, markRemoteMemberBlockedState } = useModeration();
  const queryClient = useQueryClient();
  const tabsRef = useRef<CollapsingTabsRef>(null);
  const hasUserScrolledRef = useRef(false);
  const prevHeaderHeightRef = useRef<number | null>(null);

  const targetUsername = member?.username ?? username ?? '';

  useEffect(() => {
    hasUserScrolledRef.current = false;
    prevHeaderHeightRef.current = null;
  }, [targetUsername]);

  const handleUserScroll = useCallback(() => {
    hasUserScrolledRef.current = true;
  }, []);

  const handleHeaderLayout = useCallback((event: LayoutChangeEvent) => {
    const height = event.nativeEvent.layout.height;
    const prev = prevHeaderHeightRef.current;
    prevHeaderHeightRef.current = height;
    if (prev === null || Math.abs(prev - height) < 1 || hasUserScrolledRef.current) {
      return;
    }
    requestAnimationFrame(() => {
      if (!hasUserScrolledRef.current) {
        tabsRef.current?.scrollAllToTop();
      }
    });
  }, []);
  const isOwnProfile =
    isSelf ||
    Boolean(
      webSession?.username &&
      targetUsername &&
      webSession.username.toLowerCase() === targetUsername.toLowerCase(),
    );

  const {
    data: memberActionState,
    isLoading: isLoadingActionState,
    refetch: refetchActionState,
  } = useMemberActionState(targetUsername, !isOwnProfile && enabled);
  const {
    data: profileMeta,
    isLoading: isLoadingProfileMeta,
    refetch: refetchProfileMeta,
  } = useMemberProfileMeta(targetUsername, enabled && (isOwnProfile || !hasWebSession));
  const { data: myBalance } = useMyBalance(isSelf && enabled);
  const toggleFollowMutation = useToggleFollowMember(targetUsername);
  const resolvedMemberId = memberActionState?.memberId ?? (member?.id || undefined);
  const dauRank = memberActionState?.dauRank ?? profileMeta?.dauRank;
  const actionBalance = memberActionState?.balance;
  const profileBalance = profileMeta?.balance;
  const displayBalance = useMemo(() => {
    const base = (isSelf ? myBalance : undefined) ?? actionBalance ?? profileBalance;
    if (!base) return undefined;
    if (base.diamond === undefined && profileBalance?.diamond) {
      return { ...base, diamond: profileBalance.diamond };
    }
    return base;
  }, [isSelf, myBalance, actionBalance, profileBalance]);

  useEffect(() => {
    const profileDiamond = profileBalance?.diamond;
    if (!isOwnProfile || !hasWebSession || !profileDiamond) return;
    queryClient.setQueryData<BalanceInfo | null>(v2exKeys.balance(), (prev) => {
      if (!prev || prev.diamond === profileDiamond) return prev;
      return { ...prev, diamond: profileDiamond };
    });
  }, [isOwnProfile, hasWebSession, profileBalance?.diamond, queryClient]);
  const isLoadingDauRank =
    !isOwnProfile && hasWebSession ? isLoadingActionState : isLoadingProfileMeta;
  const isFollowing = Boolean(memberActionState?.isFollowing);
  const isBlocked =
    isUserBlocked(targetUsername, resolvedMemberId) || Boolean(memberActionState?.isBlocked);

  const handleRefreshMember = useCallback(() => {
    const tasks: Promise<unknown>[] = [Promise.resolve(onRefreshMember())];
    if (!isOwnProfile && hasWebSession && targetUsername) {
      tasks.push(refetchActionState());
    } else if (enabled && targetUsername) {
      tasks.push(refetchProfileMeta());
    }
    return Promise.allSettled(tasks);
  }, [
    onRefreshMember,
    isOwnProfile,
    hasWebSession,
    targetUsername,
    enabled,
    refetchActionState,
    refetchProfileMeta,
  ]);

  useEffect(() => {
    if (isOwnProfile || !resolvedMemberId || !targetUsername || !memberActionState) return;
    void markRemoteMemberBlockedState(resolvedMemberId, memberActionState.isBlocked, {
      username: targetUsername,
      avatar: member?.avatar,
    });
  }, [
    isOwnProfile,
    resolvedMemberId,
    targetUsername,
    memberActionState,
    member?.avatar,
    markRemoteMemberBlockedState,
  ]);

  const handleMemberMore = useCallback(() => {
    if (!targetUsername || isOwnProfile) return;
    void Haptics.selectionAsync();
    showActionMenu(`@${targetUsername}`, undefined, [
      {
        label: '举报该用户',
        onPress: () => {
          showReportReasonSheet(`用户 @${targetUsername}`, (reason) => {
            void blockUser(targetUsername, { memberId: resolvedMemberId }).then(() => {
              queryClient.setQueryData<MemberActionState | undefined>(
                v2exKeys.memberActionState(targetUsername),
                (prev) => (prev ? { ...prev, isBlocked: true } : prev),
              );
            });
            promptSubmitModerationReport({
              targetType: 'member',
              targetId: `@${targetUsername}`,
              authorUsername: targetUsername,
              v2exUrl: `https://www.v2ex.com/member/${encodeURIComponent(targetUsername)}`,
              reason,
            });
          });
        },
      },
      isBlocked
        ? {
            label: `取消屏蔽 @${targetUsername}`,
            onPress: async () => {
              const successTitle = `已取消屏蔽 @${targetUsername}`;
              try {
                await unblockUser(targetUsername, { memberId: resolvedMemberId });
                updateMemberBlockedCache(queryClient, targetUsername, false);
                toastSuccess(successTitle, {
                  iosIcon: 'checkmark.circle.fill',
                  iosIconColor: colors.brand,
                });
              } catch (err) {
                toastError('取消屏蔽失败', getErrorMessage(err));
              }
            },
          }
        : {
            label: `屏蔽用户 @${targetUsername}`,
            destructive: true,
            onPress: () => {
              Alert.alert(
                `屏蔽 @${targetUsername}`,
                '屏蔽后将立即隐藏该用户的全部主题与回复，你可随时在「设置 → 屏蔽管理」中取消屏蔽。',
                [
                  { text: '取消', style: 'cancel' },
                  {
                    text: '确认屏蔽',
                    style: 'destructive',
                    onPress: () => {
                      void blockUser(targetUsername, { memberId: resolvedMemberId }).then(() => {
                        queryClient.setQueryData<MemberActionState | undefined>(
                          v2exKeys.memberActionState(targetUsername),
                          (prev) => (prev ? { ...prev, isBlocked: true } : prev),
                        );
                      });
                      toastSuccess(`已屏蔽 @${targetUsername}`, {
                        iosIcon: 'hand.raised.fill',
                        iosIconColor: colors.brand,
                      });
                    },
                  },
                ],
              );
            },
          },
    ]);
  }, [
    targetUsername,
    isOwnProfile,
    isBlocked,
    resolvedMemberId,
    blockUser,
    unblockUser,
    queryClient,
    colors.brand,
  ]);

  const handleToggleFollow = useCallback(async () => {
    if (!targetUsername || isOwnProfile || toggleFollowMutation.isPending) return;
    if (!hasWebSession) {
      Alert.alert('需要网页登录', '关注用户需要使用 V2EX 网页登录，是否立即前往登录？', [
        { text: '取消', style: 'cancel' },
        {
          text: '去登录',
          onPress: () => router.push({ pathname: '/web-signin', params: { mode: 'web' } }),
        },
      ]);
      return;
    }

    const nextFollowing = !isFollowing;
    const successTitle = nextFollowing ? `已关注 ${targetUsername}` : '已取消关注';
    const successIcon = nextFollowing ? 'person.badge.plus' : 'person.badge.minus';
    const failTitle = nextFollowing ? '关注失败' : '取消关注失败';
    void Haptics.selectionAsync();
    try {
      await toggleFollowMutation.mutateAsync({
        currentlyFollowing: isFollowing,
        memberId: resolvedMemberId,
      });
      toastSuccess(successTitle, {
        iosIcon: successIcon,
        iosIconColor: colors.brand,
      });
    } catch (err) {
      toastError(failTitle, getErrorMessage(err));
    }
  }, [
    targetUsername,
    isOwnProfile,
    toggleFollowMutation,
    hasWebSession,
    isFollowing,
    resolvedMemberId,
    colors.brand,
  ]);

  const handleOpenTopic = useOpenTopic();

  const handleOpenNode = useCallback((nodeName: string) => {
    router.push({ pathname: '/node/[name]', params: { name: nodeName } });
  }, []);

  const handleOpenMember = useCallback((memberUsername: string) => {
    router.push({ pathname: '/member/[username]', params: { username: memberUsername } });
  }, []);

  const handleOpenReplyTopic = useCallback(
    (item: MemberReplyItem) => handleOpenTopic(item.topicId),
    [handleOpenTopic],
  );

  const displayAvatar = member?.avatar ?? fallbackAvatar;

  const renderHeader = useCallback(
    () => (
      <MemberProfileHeader
        username={username}
        targetUsername={targetUsername}
        member={member}
        displayAvatar={displayAvatar}
        isLoadingMember={isLoadingMember}
        isSelf={isSelf}
        isOwnProfile={isOwnProfile}
        hasWebSession={hasWebSession}
        isLoadingFollowState={isLoadingActionState}
        isLoadingDauRank={isLoadingDauRank}
        displayBalance={displayBalance}
        dauRank={dauRank}
        isFollowing={isFollowing}
        isBlocked={isBlocked}
        isFollowPending={toggleFollowMutation.isPending}
        onToggleFollow={() => void handleToggleFollow()}
        onMemberMore={handleMemberMore}
        onHeaderLayout={handleHeaderLayout}
      />
    ),
    [
      username,
      targetUsername,
      member,
      displayAvatar,
      isLoadingMember,
      isSelf,
      isOwnProfile,
      hasWebSession,
      isLoadingActionState,
      isLoadingDauRank,
      displayBalance,
      dauRank,
      isFollowing,
      isBlocked,
      toggleFollowMutation.isPending,
      handleToggleFollow,
      handleMemberMore,
      handleHeaderLayout,
    ],
  );

  const renderTabBar = useCallback(
    (props: TabBarRenderProps) => (
      <DefaultTabBar
        {...props}
        scrollable={isSelf}
        activeColor={colors.brand}
        inactiveColor={colors.textSecondary}
        indicatorColor={colors.brand}
        indicatorStyle={{
          height: 2.5,
          borderRadius: 2,
        }}
        style={{
          backgroundColor: colors.card,
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: colors.divider,
        }}
        tabStyle={isSelf ? styles.selfTabItem : undefined}
        labelStyle={styles.tabLabel}
      />
    ),
    [isSelf, colors.brand, colors.textSecondary, colors.card, colors.divider],
  );

  const topicsLabel = isSelf ? '我的主题' : '主题';
  const repliesLabel = isSelf ? '我的回复' : '回复';

  return (
    <Tabs.Container
      ref={tabsRef}
      lazy
      renderHeader={renderHeader}
      renderTabBar={renderTabBar}
      headerBackgroundColor={colors.card}
      headerContainerStyle={[styles.headerContainer, { backgroundColor: colors.card }]}
      onTabChange={() => {
        void Haptics.selectionAsync();
        if (isSelf) {
          scheduleTabBarScrollSync();
        }
      }}
    >
      <Tabs.Tab name="topics" label={topicsLabel}>
        <MemberTopicsTab
          username={targetUsername || undefined}
          memberAvatar={displayAvatar}
          enabled={enabled}
          isSelf={isSelf}
          isOwnProfile={isOwnProfile}
          isBlocked={isBlocked}
          targetUsername={targetUsername}
          isLoadingMember={isLoadingMember}
          onRefreshMember={handleRefreshMember}
          onOpenTopic={handleOpenTopic}
          onOpenNode={handleOpenNode}
          onUnblockUser={(name) => unblockUser(name)}
          onUserScroll={handleUserScroll}
        />
      </Tabs.Tab>

      <Tabs.Tab name="replies" label={repliesLabel}>
        <MemberRepliesTab
          username={targetUsername || undefined}
          enabled={enabled}
          isSelf={isSelf}
          isOwnProfile={isOwnProfile}
          isBlocked={isBlocked}
          targetUsername={targetUsername}
          isLoadingMember={isLoadingMember}
          onRefreshMember={handleRefreshMember}
          onOpenReplyTopic={handleOpenReplyTopic}
          onUnblockUser={(name) => unblockUser(name)}
          onUserScroll={handleUserScroll}
        />
      </Tabs.Tab>

      {isSelf ? (
        <Tabs.Tab name="favorite-topics" label="主题收藏">
          <FavoriteTopicsTab
            enabled={enabled}
            onOpenTopic={handleOpenTopic}
            onOpenNode={handleOpenNode}
            onUserScroll={handleUserScroll}
          />
        </Tabs.Tab>
      ) : null}

      {isSelf ? (
        <Tabs.Tab name="favorite-nodes" label="节点收藏">
          <FavoriteNodesTab
            enabled={enabled}
            onOpenNode={handleOpenNode}
            onUserScroll={handleUserScroll}
          />
        </Tabs.Tab>
      ) : null}

      {isSelf ? (
        <Tabs.Tab name="history" label="浏览历史">
          <BrowsingHistoryTab
            onOpenTopic={handleOpenTopic}
            onOpenNode={handleOpenNode}
            onOpenMember={handleOpenMember}
            onUserScroll={handleUserScroll}
          />
        </Tabs.Tab>
      ) : null}
    </Tabs.Container>
  );
}

const styles = StyleSheet.create({
  headerContainer: {
    shadowOpacity: 0,
    elevation: 0,
  },
  profileCard: {
    minHeight: PROFILE_HEADER_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    gap: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  avatarColumn: {
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  avatar: {
    width: 60,
    height: 60,
    borderRadius: 30,
  },
  avatarPlaceholder: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  diamondBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: radius.pill,
  },
  diamondValue: {
    fontSize: 11,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  profileInfo: {
    flex: 1,
    minWidth: 0,
    gap: 4,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  nameRow: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  bioText: {
    fontSize: 14,
    lineHeight: 20,
  },
  statsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    minHeight: 22,
    gap: 6,
    marginTop: 2,
  },
  dauBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 0,
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: radius.pill,
  },
  dauLabel: {
    fontSize: 12,
  },
  dauValue: {
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  dauValueSkeleton: {
    width: 24,
    height: 11,
    borderRadius: 4,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  followBtn: {
    minWidth: 68,
    height: 32,
    paddingHorizontal: 12,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  followBtnSkeleton: {
    width: 68,
    height: 32,
    borderRadius: radius.pill,
  },
  moreBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  metaRow: {
    minHeight: 18,
    justifyContent: 'center',
    marginTop: 2,
  },
  metaContentRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: 6,
    rowGap: 2,
  },
  metaInlineGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  metaNumber: {
    fontVariant: ['tabular-nums'],
  },
  metaValueSkeletonShort: {
    width: 38,
    height: 11,
    borderRadius: 4,
  },
  metaValueSkeletonDate: {
    width: 64,
    height: 11,
    borderRadius: 4,
  },
  selfTabItem: {
    paddingHorizontal: 11,
  },
  tabLabel: {
    fontSize: 14,
    fontWeight: '600',
  },
  historyHeaderBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.xs,
    paddingBottom: spacing.xs,
  },
  historyClearBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 4,
    paddingHorizontal: 6,
  },
  cardListContent: {
    paddingVertical: spacing.sm,
    paddingBottom: spacing.xl,
  },
  classicListContent: {
    paddingBottom: spacing.xl,
  },
  footerLoading: {
    paddingVertical: spacing.lg,
    alignItems: 'center',
  },
  v1FooterContainer: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  v1FooterButton: {
    minHeight: 42,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
  },
  v1FooterHintCard: {
    minHeight: 44,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  favNodesContent: {
    paddingTop: spacing.xs,
  },
  favNodeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  favNodeAvatar: {
    width: 36,
    height: 36,
    borderRadius: 10,
  },
  favNodeAvatarPlaceholder: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  favNodeInfo: {
    flex: 1,
    gap: 2,
  },
  favNodeBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.pill,
  },
});
