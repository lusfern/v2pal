import { useQueryClient } from '@tanstack/react-query';
import { LegendList } from '@legendapp/list/react-native';
import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from '@/utils/haptics';
import { router, Stack } from 'expo-router';
import React, { useCallback, useEffect, useMemo } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useCurrentMember, type TopicSummary } from '@/api';
import { EmptyState } from '@/components/EmptyState';
import { HeaderToolbar } from '@/components/HeaderToolbar';
import { ListFooter } from '@/components/ListFooter';
import { MemberProfileContent } from '@/components/MemberProfileContent';
import { SafeScreen } from '@/components/SafeScreen';
import { TopicCard } from '@/components/TopicCard';
import { TopicListSkeleton } from '@/components/TopicListSkeleton';
import { USER_LISTS_SNAPSHOT_KEY_BUILDERS } from '@/components/UserListsSnapshotSync';
import { useHasVisitedScreen } from '@/hooks/useHasVisitedScreen';
import { useOpenTopic } from '@/hooks/useOpenTopic';
import { useAuth } from '@/store/AuthProvider';
import {
  MAX_HISTORY_ITEMS,
  useBrowsingHistory,
  type BrowsingHistoryItem,
} from '@/store/BrowsingHistoryProvider';
import { useModeration } from '@/store/ModerationProvider';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing, typography } from '@/theme/tokens';
import { formatViewedTime } from '@/utils/format';
import { matchMemberForUsername } from '@/utils/memberProfilePolicy';
import { showActionMenu } from '@/utils/moderationActions';
import { openTabTarget } from '@/utils/tabBarNavigation';
import { toastSuccess } from '@/utils/toast';
import { hydrateUserListsSnapshotIfNeeded } from '@/utils/userListsSnapshotCache';

export default function MeScreen() {
  const { isAuthenticated, accountKey, hasWebSession, hasToken, token, savedTokenAccounts, webSession } =
    useAuth();
  const {
    items: rawHistoryItems,
    isLoaded: isHistoryLoaded,
    removeHistoryItem,
    clearHistory,
  } = useBrowsingHistory();
  const { isTopicHidden, isUserBlocked } = useModeration();
  const { colors, viewMode } = useAppTheme();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();

  const { hasVisited } = useHasVisitedScreen(
    `${accountKey}|${hasWebSession ? 1 : 0}|${hasToken ? 1 : 0}`,
  );
  const cachedTokenAccount = token
    ? savedTokenAccounts.find((account) => account.token === token)
    : undefined;
  const activeUsername = cachedTokenAccount?.username ?? webSession?.username;
  const localAvatar = cachedTokenAccount?.avatar ?? webSession?.avatar;

  const {
    data: rawMember,
    isLoading: isLoadingMe,
    refetch: refetchMe,
  } = useCurrentMember({ enabled: hasVisited });
  const member = matchMemberForUsername(rawMember, activeUsername);
  const resolvedUsername = member?.username ?? activeUsername;

  useEffect(() => {
    if (!isAuthenticated || accountKey === 'guest' || !hasVisited) return;
    hydrateUserListsSnapshotIfNeeded(
      queryClient,
      { accountKey, username: resolvedUsername, hasWebSession },
      USER_LISTS_SNAPSHOT_KEY_BUILDERS,
    );
  }, [accountKey, hasVisited, hasWebSession, isAuthenticated, queryClient, resolvedUsername]);

  const historyItems = useMemo<BrowsingHistoryItem[]>(
    () =>
      rawHistoryItems.filter(
        (item) => !isTopicHidden(item.id) && !isUserBlocked(item.member?.username, item.member?.id),
      ),
    [rawHistoryItems, isTopicHidden, isUserBlocked],
  );

  const handleOpenTopic = useOpenTopic();

  const handleOpenNode = useCallback((nodeName: string) => {
    router.push({ pathname: '/node/[name]', params: { name: nodeName } });
  }, []);

  const handleOpenMember = useCallback((username: string) => {
    router.push({ pathname: '/member/[username]', params: { username } });
  }, []);

  const handleLongPressHistoryItem = useCallback(
    (topic: TopicSummary) => {
      showActionMenu(topic.title, undefined, [
        {
          label: '打开主题',
          onPress: () => handleOpenTopic(topic),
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
    [handleOpenTopic, removeHistoryItem],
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

  const toolbar = (
    <HeaderToolbar
      placement="right"
      items={[
        {
          key: 'settings',
          label: '设置',
          sfIcon: 'gearshape',
          androidIcon: 'settings-outline',
          onPress: () => openTabTarget('settings'),
        },
      ]}
    />
  );

  if (!isAuthenticated) {
    return (
      <SafeScreen>
        <Stack.Screen options={{ title: '我的' }} />
        {toolbar}
        <LegendList
          data={historyItems}
          keyExtractor={(item) => String(item.id)}
          recycleItems
          estimatedItemSize={viewMode === 'card' ? 104 : 76}
          style={{ flex: 1, backgroundColor: colors.canvas }}
          contentContainerStyle={{ paddingBottom: insets.bottom + spacing.xl }}
          ListHeaderComponent={
            <View>
              <View
                style={[
                  styles.guestHeaderCard,
                  { backgroundColor: colors.card, borderBottomColor: colors.divider },
                ]}
              >
                <View style={[styles.guestAvatar, { backgroundColor: colors.surface2 }]}>
                  <Ionicons name="person-outline" size={26} color={colors.textSecondary} />
                </View>
                <View style={styles.guestInfo}>
                  <Text style={[typography.navTitle, { color: colors.textPrimary }]}>游客模式</Text>
                  <Text
                    style={[typography.metadata, { color: colors.textSecondary }]}
                    numberOfLines={2}
                  >
                    登录后可查看个人资料、主题、回复与收藏
                  </Text>
                </View>
                <Pressable
                  onPress={() => {
                    void Haptics.selectionAsync();
                    router.push('/web-signin');
                  }}
                  style={({ pressed }) => [
                    styles.guestLoginBtn,
                    { backgroundColor: pressed ? colors.brandPressed : colors.brand },
                  ]}
                >
                  <Text style={[typography.button, { color: '#FFFFFF' }]}>登录</Text>
                </Pressable>
              </View>

              <View
                style={[
                  styles.historySectionBar,
                  viewMode === 'classic' && {
                    borderBottomWidth: StyleSheet.hairlineWidth,
                    borderBottomColor: colors.divider,
                  },
                ]}
              >
                <View style={styles.historyTitleRow}>
                  <Ionicons name="time-outline" size={16} color={colors.textSecondary} />
                  <Text style={[typography.body, { color: colors.textPrimary, fontWeight: '600' }]}>
                    浏览历史
                  </Text>
                  {historyItems.length > 0 ? (
                    <Text
                      style={[typography.metadata, { color: colors.textTertiary }]}
                      allowFontScaling={false}
                    >
                      共 {historyItems.length} 条 · 长按删除
                    </Text>
                  ) : null}
                </View>
                {historyItems.length > 0 ? (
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
                ) : null}
              </View>
            </View>
          }
          renderItem={({ item }) => (
            <TopicCard
              topic={item}
              onPress={handleOpenTopic}
              onLongPress={handleLongPressHistoryItem}
              onPressNode={handleOpenNode}
              onPressMember={handleOpenMember}
              showPreview={false}
              dimWhenViewed={false}
              timestampLabel={formatViewedTime(item.viewedAt)}
            />
          )}
          ListEmptyComponent={
            !isHistoryLoaded ? (
              <TopicListSkeleton count={4} showPreview={false} />
            ) : (
              <View style={styles.emptyWrap}>
                <EmptyState
                  icon="time-outline"
                  title="暂无浏览历史"
                  description="浏览过的主题会自动保存在本地，未登录也可随时回看"
                />
              </View>
            )
          }
          ListFooterComponent={
            <ListFooter
              isLoadingMore={false}
              hasMore={false}
              hasItems={historyItems.length > 0}
              endLabel={`仅保留最近 ${MAX_HISTORY_ITEMS} 条本地浏览记录`}
            />
          }
        />
      </SafeScreen>
    );
  }

  return (
    <SafeScreen>
      <Stack.Screen options={{ title: resolvedUsername || '我的' }} />
      {toolbar}
      <MemberProfileContent
        key={accountKey}
        username={resolvedUsername}
        member={member}
        fallbackAvatar={localAvatar}
        isLoadingMember={isLoadingMe}
        onRefreshMember={() => refetchMe()}
        isSelf
        enabled={hasVisited}
      />
    </SafeScreen>
  );
}

const styles = StyleSheet.create({
  guestHeaderCard: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.lg,
    gap: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  guestAvatar: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: 'center',
    justifyContent: 'center',
  },
  guestInfo: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  guestLoginBtn: {
    height: 34,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  historySectionBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.xs,
  },
  historyTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    flex: 1,
    minWidth: 0,
  },
  historyClearBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 4,
    paddingHorizontal: 6,
  },
  emptyWrap: {
    paddingTop: spacing.xxl,
  },
});
