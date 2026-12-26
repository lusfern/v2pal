import { useQueryClient } from '@tanstack/react-query';
import * as Haptics from '@/utils/haptics';
import { router, Stack, useFocusEffect } from 'expo-router';
import React, { useCallback, useEffect, useMemo } from 'react';
import { Alert, StyleSheet } from 'react-native';
import { DefaultTabBar, Tabs, type TabBarRenderProps } from 'react-native-collapsible-tab';
import { TabLegendList } from 'react-native-collapsible-tab/legend-list';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  notificationsOptions,
  refreshFirstPage,
  useCurrentMember,
  useDeleteNotification,
  useNotifications,
  v2exKeys,
  web,
  type BalanceInfo,
  type NotificationItem,
  type NotificationKind,
} from '@/api';
import { EmptyState } from '@/components/EmptyState';
import { HeaderToolbar, type ToolbarActionItem } from '@/components/HeaderToolbar';
import { ListFooter } from '@/components/ListFooter';
import { NotificationRow } from '@/components/NotificationRow';
import { RefreshFeedbackPill } from '@/components/RefreshFeedbackPill';
import { SafeScreen } from '@/components/SafeScreen';
import { USER_LISTS_SNAPSHOT_KEY_BUILDERS } from '@/components/UserListsSnapshotSync';
import { useHasVisitedScreen } from '@/hooks/useHasVisitedScreen';
import { useOpenTopic } from '@/hooks/useOpenTopic';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import {
  clearTokenUnreadCount,
  getTokenUnreadCount,
  syncAppBadgeCount,
} from '@/services/backgroundNotifications';
import { useAuth } from '@/store/AuthProvider';
import { useModeration } from '@/store/ModerationProvider';
import { getPrefItem, setPrefItem, STORAGE_KEYS } from '@/store/storage';
import { useAppTheme } from '@/theme/ThemeProvider';
import { spacing } from '@/theme/tokens';
import { isDrawerGestureBlockingTap } from '@/utils/drawerGestureGuard';
import { buildNotificationReplyTarget } from '@/utils/notificationReplyTarget';
import { extractQueryDataIds } from '@/utils/refreshResult';
import { openTabTarget } from '@/utils/tabBarNavigation';
import { scheduleTabBarScrollSync } from '@/utils/tabBarScrollSync';
import { hydrateUserListsSnapshotIfNeeded } from '@/utils/userListsSnapshotCache';

type NotificationTabKey = 'reply' | 'collect' | 'thank';

const NOTIFICATION_FOCUS_REFETCH_COOLDOWN_MS = 30_000;

const NOTIFICATION_TABS: { key: NotificationTabKey; label: string }[] = [
  { key: 'reply', label: '回复与提及' },
  { key: 'collect', label: '收藏' },
  { key: 'thank', label: '感谢' },
];

function matchesTab(kind: NotificationKind, tab: NotificationTabKey): boolean {
  if (tab === 'reply') return kind === 'reply' || kind === 'mention' || kind === 'other';
  return kind === tab;
}

export default function NotificationsScreen() {
  const { colors, viewMode } = useAppTheme();
  const { isHydrated, isAuthenticated, hasWebSession, hasToken, accountKey, webSession } =
    useAuth();
  const { data: currentMember } = useCurrentMember({ enabled: !webSession?.username });
  const currentUsername = webSession?.username || currentMember?.username;
  const { isUserBlocked, isTopicHidden } = useModeration();
  const queryClient = useQueryClient();
  const insets = useSafeAreaInsets();
  const { isFocused, hasVisited } = useHasVisitedScreen(
    `${accountKey}|${hasWebSession ? 1 : 0}|${hasToken ? 1 : 0}`,
  );

  useEffect(() => {
    if (!isFocused || !isAuthenticated) return;
    scheduleTabBarScrollSync({ force: true });
  }, [isAuthenticated, isFocused]);

  useEffect(() => {
    if (!isHydrated || !isAuthenticated || accountKey === 'guest' || !hasVisited) return;
    hydrateUserListsSnapshotIfNeeded(
      queryClient,
      { accountKey, hasWebSession },
      USER_LISTS_SNAPSHOT_KEY_BUILDERS,
    );
  }, [accountKey, hasVisited, hasWebSession, isAuthenticated, isHydrated, queryClient]);

  const {
    data,
    isLoading,
    isRefetching,
    isFetchingNextPage,
    hasNextPage,
    error,
    refetch,
    fetchNextPage,
  } = useNotifications(hasVisited);

  const handlePullRefresh = useCallback(
    () => refreshFirstPage(queryClient, notificationsOptions()),
    [queryClient],
  );

  const { refreshControl, feedback, clearFeedback } = usePullToRefresh({
    onRefresh: handlePullRefresh,
    getItemIds: () => extractQueryDataIds(data),
  });

  useFocusEffect(
    useCallback(() => {
      if (!isHydrated || !isAuthenticated) return;
      let active = true;

      void (async () => {
        const notificationsKey = v2exKeys.notifications();
        const prevBalance = queryClient.getQueryData<BalanceInfo | null>(v2exKeys.balance());
        const hasUnread =
          (prevBalance?.unreadNotifications ?? 0) > 0 || getTokenUnreadCount() > 0;
        const queryState = queryClient.getQueryState(notificationsKey);
        const isFresh =
          queryState?.status === 'success' &&
          Date.now() - queryState.dataUpdatedAt < NOTIFICATION_FOCUS_REFETCH_COOLDOWN_MS;

        if (!hasUnread && isFresh) {
          clearTokenUnreadCount();
          await syncAppBadgeCount(0);
          return;
        }

        const result = await refreshFirstPage(queryClient, notificationsOptions(), {
          reuseInFlight: true,
        });
        if (!active || result.isError || result.isPaused || !result.data) return;

        clearTokenUnreadCount();
        await syncAppBadgeCount(0);
        await setPrefItem(STORAGE_KEYS.LAST_NOTIFIED_UNREAD_COUNT, '0');

        const latestId = result.data.pages[0]?.items[0]?.id;
        if (latestId) {
          const prevRaw = await getPrefItem(STORAGE_KEYS.LAST_NOTIFIED_ID);
          const prevId = prevRaw ? Number(prevRaw) : 0;
          if (!Number.isFinite(prevId) || latestId > prevId) {
            await setPrefItem(STORAGE_KEYS.LAST_NOTIFIED_ID, String(latestId));
          }
        }

        if (!hasWebSession) return;

        // API v2 不会清除网页端未读提醒计数；若当前有未读且拉取走的不是网页端，顺带触发网页端已读
        if (result.data.pages[0]?.source !== 'web' && (prevBalance?.unreadNotifications ?? 0) > 0) {
          await web.notifications.list(1).catch(() => {
            // Best-effort server-side web unread clear
          });
        }

        if (!active) return;
        queryClient.setQueryData<BalanceInfo | null>(v2exKeys.balance(), (prev) =>
          prev && (prev.unreadNotifications ?? 0) > 0 ? { ...prev, unreadNotifications: 0 } : prev,
        );
      })();

      return () => {
        active = false;
      };
    }, [isHydrated, isAuthenticated, hasWebSession, queryClient]),
  );

  const deleteMutation = useDeleteNotification();

  const allNotifications = useMemo<NotificationItem[]>(() => {
    const raw = data?.pages.flatMap((p) => p.items) ?? [];
    const seen = new Set<number>();
    return raw.filter((item) => {
      if (seen.has(item.id)) return false;
      if (isUserBlocked(item.actorUsername, item.actorMemberId)) return false;
      if (item.topicId && isTopicHidden(item.topicId)) return false;
      seen.add(item.id);
      return true;
    });
  }, [data, isUserBlocked, isTopicHidden]);

  const grouped = useMemo<Record<NotificationTabKey, NotificationItem[]>>(
    () => ({
      reply: allNotifications.filter((n) => matchesTab(n.kind, 'reply')),
      collect: allNotifications.filter((n) => matchesTab(n.kind, 'collect')),
      thank: allNotifications.filter((n) => matchesTab(n.kind, 'thank')),
    }),
    [allNotifications],
  );

  const openTopic = useOpenTopic();
  const handlePressItem = useCallback(
    (item: NotificationItem) => {
      if (isDrawerGestureBlockingTap()) return;
      if (!item.topicId) return;
      const replyTarget = buildNotificationReplyTarget(item, currentUsername);
      openTopic(item.topicId, replyTarget ? { replyTarget } : undefined);
    },
    [currentUsername, openTopic],
  );

  const handlePressMember = useCallback((username: string) => {
    if (isDrawerGestureBlockingTap()) return;
    router.push({ pathname: '/member/[username]', params: { username } });
  }, []);

  const handleDelete = useCallback(
    (item: NotificationItem) => {
      if (isDrawerGestureBlockingTap()) return;
      Alert.alert('删除提醒', '确定要删除这条提醒吗？', [
        { text: '取消', style: 'cancel' },
        {
          text: '删除',
          style: 'destructive',
          onPress: () => deleteMutation.mutate({ id: item.id, once: item.once }),
        },
      ]);
    },
    [deleteMutation],
  );

  const renderTabBar = useCallback(
    (props: TabBarRenderProps) => (
      <DefaultTabBar
        {...props}
        scrollable={false}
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
        labelStyle={styles.tabLabel}
      />
    ),
    [colors.brand, colors.textSecondary, colors.card, colors.divider],
  );

  const toolbarItems = useMemo<ToolbarActionItem[]>(
    () => [
      {
        key: 'settings',
        label: '设置',
        sfIcon: 'gearshape',
        androidIcon: 'settings-outline',
        onPress: () => {
          void Haptics.selectionAsync();
          openTabTarget('settings');
        },
      },
    ],
    [],
  );

  const toolbar = <HeaderToolbar placement="right" items={toolbarItems} />;

  if (!isAuthenticated) {
    return (
      <SafeScreen>
        <Stack.Screen options={{ title: '消息', headerBackButtonDisplayMode: 'minimal' }} />
        {toolbar}
        <EmptyState
          icon="notifications-off-outline"
          title="登录后查看提醒"
          description="支持 V2EX 网页直接登录或配置 API Token，登录后即可接收回复、收藏与感谢提醒。"
          actionLabel="登录 V2EX"
          onAction={() => router.push('/web-signin')}
        />
      </SafeScreen>
    );
  }

  return (
    <SafeScreen>
      <Stack.Screen options={{ title: '消息', headerBackButtonDisplayMode: 'minimal' }} />
      {toolbar}

      <Tabs.Container
        lazy
        renderTabBar={renderTabBar}
        headerBackgroundColor={colors.card}
        headerContainerStyle={[styles.headerContainer, { backgroundColor: colors.card }]}
        onTabChange={() => {
          void Haptics.selectionAsync();
          scheduleTabBarScrollSync();
        }}
      >
        {NOTIFICATION_TABS.map((tab) => {
          const items = grouped[tab.key];
          return (
            <Tabs.Tab key={tab.key} name={tab.key} label={tab.label}>
              <TabLegendList
                data={items}
                keyExtractor={(item) => String(item.id)}
                estimatedItemSize={120}
                recycleItems
                style={{ backgroundColor: colors.canvas }}
                contentContainerStyle={[
                  viewMode === 'card' ? styles.cardListContent : styles.classicListContent,
                  { paddingBottom: insets.bottom + spacing.lg },
                ]}
                refreshControl={refreshControl}
                renderItem={({ item }) => (
                  <NotificationRow
                    item={item}
                    hideKindBadge={tab.key === 'collect' || tab.key === 'thank'}
                    onPress={handlePressItem}
                    onPressMember={handlePressMember}
                    onDelete={() => handleDelete(item)}
                  />
                )}
                onEndReached={() => {
                  if (hasNextPage && !isFetchingNextPage && !isRefetching && !error) {
                    void fetchNextPage({ cancelRefetch: false });
                  }
                }}
                onEndReachedThreshold={0.4}
                ListEmptyComponent={
                  isLoading || !hasVisited || (!data && !error) ? (
                    <EmptyState loading title="正在加载提醒..." />
                  ) : error && allNotifications.length === 0 ? (
                    <EmptyState
                      icon="cloud-offline-outline"
                      title="加载提醒失败"
                      description={error instanceof Error ? error.message : '请稍后重试'}
                      actionLabel="重试"
                      onAction={() => void refetch()}
                    />
                  ) : (
                    <EmptyState
                      icon="checkmark-done-outline"
                      title="暂无提醒"
                      description={`暂无${tab.label}提醒`}
                    />
                  )
                }
                ListFooterComponent={
                  <ListFooter
                    isLoadingMore={isFetchingNextPage}
                    hasMore={Boolean(hasNextPage)}
                    hasItems={items.length > 0}
                    endLabel="已加载全部提醒"
                  />
                }
              />
              <RefreshFeedbackPill
                feedback={feedback}
                onHidden={clearFeedback}
                followCollapsibleHeader
              />
            </Tabs.Tab>
          );
        })}
      </Tabs.Container>
    </SafeScreen>
  );
}

const styles = StyleSheet.create({
  headerContainer: {
    shadowOpacity: 0,
    elevation: 0,
  },
  tabLabel: {
    fontSize: 14,
    fontWeight: '600',
  },
  cardListContent: {
    paddingVertical: spacing.sm,
  },
  classicListContent: {
    paddingBottom: spacing.lg,
  },
});
