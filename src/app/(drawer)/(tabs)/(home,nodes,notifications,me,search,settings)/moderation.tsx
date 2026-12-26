import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from '@/utils/haptics';
import { Image } from 'expo-image';
import { router, Stack } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { members } from '@/api';
import { EmptyState } from '@/components/EmptyState';
import { SafeScreen } from '@/components/SafeScreen';
import { useAuth } from '@/store/AuthProvider';
import {
  useModeration,
  useModerationSyncStatus,
  type SyncedBlockedMemberProfile,
} from '@/store/ModerationProvider';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing, typography } from '@/theme/tokens';
import { formatDate, formatRelativeTime } from '@/utils/format';
import { toastError, toastSuccess } from '@/utils/toast';

const PAGE_SIZE = 10;
const PROFILE_RESOLVE_CONCURRENCY = 2;

export default function ModerationScreen() {
  const { colors } = useAppTheme();
  const { hasWebSession } = useAuth();
  const {
    blockedUsers,
    hiddenTopics,
    hiddenReplyIds,
    syncedBlockedMemberIds,
    syncedIgnoredTopicIds,
    syncedAt,
    blockedMemberProfiles,
    unblockUser,
    unhideTopic,
    syncRemoteBlacklist,
    resetRemoteBlockedUsers,
    cacheBlockedMemberProfiles,
    clearAllModeration,
  } = useModeration();
  const isSyncingRemote = useModerationSyncStatus();

  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [resolvingIds, setResolvingIds] = useState<Set<number>>(() => new Set());
  const [unblockingKey, setUnblockingKey] = useState<string | null>(null);
  const [isResettingRemote, setIsResettingRemote] = useState(false);

  const attemptedIdsRef = useRef<Set<number>>(new Set());
  const inFlightIdsRef = useRef<Set<number>>(new Set());

  const visibleSyncedIds = useMemo(
    () => syncedBlockedMemberIds.slice(0, visibleCount),
    [syncedBlockedMemberIds, visibleCount],
  );

  useEffect(() => {
    const missingIds = visibleSyncedIds.filter(
      (id) =>
        !blockedMemberProfiles[id] &&
        !attemptedIdsRef.current.has(id) &&
        !inFlightIdsRef.current.has(id),
    );
    if (missingIds.length === 0) return;

    let cancelled = false;
    for (const id of missingIds) {
      inFlightIdsRef.current.add(id);
    }
    setResolvingIds(new Set(inFlightIdsRef.current));

    (async () => {
      const queue = [...missingIds];
      const resolvedBatch: SyncedBlockedMemberProfile[] = [];

      const worker = async () => {
        while (queue.length > 0 && !cancelled) {
          const id = queue.shift();
          if (!id) break;
          try {
            const member = await members.getById(id);
            if (!cancelled && member.username) {
              resolvedBatch.push({
                id,
                username: member.username,
                avatar: member.avatar,
                resolvedAt: Date.now(),
              });
            }
          } catch {
            // Avoid tight retry loops on rate-limited or deleted accounts
          } finally {
            attemptedIdsRef.current.add(id);
            inFlightIdsRef.current.delete(id);
          }
        }
      };

      await Promise.all(
        Array.from({ length: Math.min(PROFILE_RESOLVE_CONCURRENCY, missingIds.length) }, () =>
          worker(),
        ),
      );

      if (!cancelled) {
        if (resolvedBatch.length > 0) {
          await cacheBlockedMemberProfiles(resolvedBatch);
        }
        setResolvingIds(new Set(inFlightIdsRef.current));
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [visibleSyncedIds, blockedMemberProfiles, cacheBlockedMemberProfiles]);

  const syncedUsernameSet = useMemo(() => {
    const set = new Set<string>();
    for (const id of syncedBlockedMemberIds) {
      const profile = blockedMemberProfiles[id];
      if (profile?.username) {
        set.add(profile.username.toLowerCase());
      }
    }
    return set;
  }, [syncedBlockedMemberIds, blockedMemberProfiles]);

  const localOnlyBlockedUsers = useMemo(
    () => blockedUsers.filter((u) => !syncedUsernameSet.has(u.username.toLowerCase())),
    [blockedUsers, syncedUsernameSet],
  );

  const hasLocalAny =
    localOnlyBlockedUsers.length > 0 || hiddenTopics.length > 0 || hiddenReplyIds.length > 0;
  const hasAny =
    syncedBlockedMemberIds.length > 0 ||
    localOnlyBlockedUsers.length > 0 ||
    hiddenTopics.length > 0 ||
    hiddenReplyIds.length > 0 ||
    syncedIgnoredTopicIds.length > 0;

  const handleManualSync = useCallback(async () => {
    if (!hasWebSession || isSyncingRemote) return;
    void Haptics.selectionAsync();
    attemptedIdsRef.current.clear();
    const ok = await syncRemoteBlacklist({ force: true });
    if (ok) {
      toastSuccess('已同步 V2EX 账号屏蔽列表');
    } else {
      toastError('同步失败', '未能从 V2EX 页面获取到屏蔽列表，请稍后重试');
    }
  }, [hasWebSession, isSyncingRemote, syncRemoteBlacklist]);

  const handleUnblockSynced = useCallback(
    async (memberId: number, username?: string) => {
      const opKey = `synced:${memberId}`;
      if (unblockingKey === opKey) return;
      void Haptics.selectionAsync();
      setUnblockingKey(opKey);
      try {
        await unblockUser(username, { memberId });
        toastSuccess(username ? `已取消屏蔽 @${username}` : `已取消屏蔽会员 #${memberId}`);
      } catch (err) {
        toastError('解除屏蔽失败', err instanceof Error ? err.message : '请稍后重试');
      } finally {
        setUnblockingKey((curr) => (curr === opKey ? null : curr));
      }
    },
    [unblockingKey, unblockUser],
  );

  const handleUnblockLocal = useCallback(
    async (username: string) => {
      const opKey = `local:${username.toLowerCase()}`;
      if (unblockingKey === opKey) return;
      void Haptics.selectionAsync();
      setUnblockingKey(opKey);
      try {
        await unblockUser(username);
        toastSuccess(`已取消屏蔽 @${username}`);
      } catch (err) {
        toastError('解除屏蔽失败', err instanceof Error ? err.message : '请稍后重试');
      } finally {
        setUnblockingKey((curr) => (curr === opKey ? null : curr));
      }
    },
    [unblockingKey, unblockUser],
  );

  const handleResetRemote = useCallback(() => {
    if (!hasWebSession || isResettingRemote || syncedBlockedMemberIds.length === 0) return;
    Alert.alert(
      '清除 V2EX 账号屏蔽列表',
      `确定清空当前 V2EX 账号在服务器上的全部 ${syncedBlockedMemberIds.length} 个屏蔽用户吗？此操作会同步到你的 V2EX 账号。`,
      [
        { text: '取消', style: 'cancel' },
        {
          text: '确认清除',
          style: 'destructive',
          onPress: async () => {
            setIsResettingRemote(true);
            try {
              await resetRemoteBlockedUsers();
              void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
              toastSuccess('已清除 V2EX 账号屏蔽列表');
            } catch (err) {
              toastError('清除失败', err instanceof Error ? err.message : '请稍后重试');
            } finally {
              setIsResettingRemote(false);
            }
          },
        },
      ],
    );
  }, [hasWebSession, isResettingRemote, syncedBlockedMemberIds.length, resetRemoteBlockedUsers]);

  const handleClearLocal = useCallback(() => {
    Alert.alert('清空本地屏蔽记录', '确定解除所有本地已屏蔽用户、已隐藏主题和回复吗？', [
      { text: '取消', style: 'cancel' },
      {
        text: '确认清空',
        style: 'destructive',
        onPress: async () => {
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          await clearAllModeration();
          toastSuccess('已清空本地屏蔽记录');
        },
      },
    ]);
  }, [clearAllModeration]);

  return (
    <SafeScreen>
      <Stack.Screen options={{ title: '屏蔽管理' }} />

      {!hasAny && !hasWebSession ? (
        <EmptyState
          icon="shield-checkmark-outline"
          title="暂无屏蔽记录"
          description="在主题详情、回复或用户主页中，你可以随时举报不当内容或屏蔽指定用户。"
        />
      ) : (
        <ScrollView
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={styles.content}
        >
          {hasWebSession || syncedBlockedMemberIds.length > 0 ? (
            <>
              <View style={styles.sectionHeaderRow}>
                <View style={styles.sectionHeaderText}>
                  <Text
                    style={[
                      typography.sectionHeader,
                      styles.sectionTitle,
                      { color: colors.textSecondary },
                    ]}
                  >
                    V2EX 账号屏蔽列表 ({syncedBlockedMemberIds.length})
                  </Text>
                  {syncedAt ? (
                    <Text style={[typography.metadata, { color: colors.textTertiary }]}>
                      上次同步：{formatRelativeTime(Math.floor(syncedAt / 1000))}
                    </Text>
                  ) : null}
                </View>

                {hasWebSession ? (
                  <Pressable
                    onPress={() => void handleManualSync()}
                    disabled={isSyncingRemote}
                    style={({ pressed }) => [
                      styles.syncPill,
                      {
                        backgroundColor: colors.card,
                        opacity: pressed || isSyncingRemote ? 0.65 : 1,
                      },
                    ]}
                  >
                    {isSyncingRemote ? (
                      <ActivityIndicator size="small" color={colors.brand} />
                    ) : (
                      <Ionicons name="refresh" size={14} color={colors.brand} />
                    )}
                    <Text style={[typography.metadata, { color: colors.brand, fontWeight: '600' }]}>
                      {isSyncingRemote ? '同步中' : '同步'}
                    </Text>
                  </Pressable>
                ) : null}
              </View>

              {syncedBlockedMemberIds.length > 0 ? (
                <View style={[styles.card, { backgroundColor: colors.card }]}>
                  {visibleSyncedIds.map((memberId, idx) => {
                    const profile = blockedMemberProfiles[memberId];
                    const isResolving = resolvingIds.has(memberId);
                    const isUnblocking = unblockingKey === `synced:${memberId}`;
                    const displayName = profile?.username
                      ? `@${profile.username}`
                      : `会员 #${memberId}`;

                    return (
                      <React.Fragment key={memberId}>
                        {idx > 0 ? (
                          <View style={[styles.divider, { backgroundColor: colors.divider }]} />
                        ) : null}
                        <View style={styles.row}>
                          <Pressable
                            disabled={!profile?.username}
                            onPress={() => {
                              if (profile?.username) {
                                router.push({
                                  pathname: '/member/[username]',
                                  params: { username: profile.username },
                                });
                              }
                            }}
                            style={({ pressed }) => [
                              styles.memberPressable,
                              profile?.username && pressed && { opacity: 0.65 },
                            ]}
                          >
                            {profile?.avatar ? (
                              <Image
                                source={{ uri: profile.avatar }}
                                style={[styles.avatar, { backgroundColor: colors.surface2 }]}
                                contentFit="cover"
                              />
                            ) : (
                              <View
                                style={[
                                  styles.avatar,
                                  styles.avatarPlaceholder,
                                  { backgroundColor: colors.surface2 },
                                ]}
                              >
                                <Ionicons name="person" size={14} color={colors.textSecondary} />
                              </View>
                            )}

                            <View style={styles.rowInfo}>
                              <Text
                                style={[
                                  typography.body,
                                  { color: colors.textPrimary, fontWeight: '600' },
                                ]}
                                numberOfLines={1}
                              >
                                {displayName}
                              </Text>
                              <Text style={[typography.metadata, { color: colors.textTertiary }]}>
                                {isResolving ? '正在获取会员信息…' : `第 ${memberId} 号会员`}
                              </Text>
                            </View>
                          </Pressable>

                          <Pressable
                            disabled={isUnblocking}
                            onPress={() => void handleUnblockSynced(memberId, profile?.username)}
                            style={({ pressed }) => [
                              styles.actionPill,
                              {
                                backgroundColor: colors.surface2,
                                opacity: pressed || isUnblocking ? 0.65 : 1,
                              },
                            ]}
                          >
                            {isUnblocking ? (
                              <ActivityIndicator size="small" color={colors.textPrimary} />
                            ) : (
                              <Text style={[typography.metadata, { color: colors.textPrimary }]}>
                                解除屏蔽
                              </Text>
                            )}
                          </Pressable>
                        </View>
                      </React.Fragment>
                    );
                  })}

                  {syncedBlockedMemberIds.length > visibleCount ? (
                    <Pressable
                      onPress={() => setVisibleCount((curr) => curr + PAGE_SIZE)}
                      style={({ pressed }) => [
                        styles.loadMoreBtn,
                        {
                          borderTopColor: colors.divider,
                          opacity: pressed ? 0.65 : 1,
                        },
                      ]}
                    >
                      <Text
                        style={[typography.metadata, { color: colors.brand, fontWeight: '600' }]}
                      >
                        加载更多（剩余 {syncedBlockedMemberIds.length - visibleCount} 人）
                      </Text>
                    </Pressable>
                  ) : null}
                </View>
              ) : (
                <View style={[styles.infoBox, { backgroundColor: colors.card }]}>
                  <Ionicons
                    name="shield-checkmark-outline"
                    size={16}
                    color={colors.textSecondary}
                  />
                  <Text style={[typography.metadata, { color: colors.textSecondary, flex: 1 }]}>
                    {isSyncingRemote
                      ? '正在从 V2EX 同步账号屏蔽列表…'
                      : '当前 V2EX 账号暂无屏蔽用户。'}
                  </Text>
                </View>
              )}

              {hasWebSession && syncedBlockedMemberIds.length > 0 ? (
                <Pressable
                  onPress={handleResetRemote}
                  disabled={isResettingRemote}
                  style={({ pressed }) => [
                    styles.clearBtn,
                    {
                      borderColor: colors.alert,
                      opacity: pressed || isResettingRemote ? 0.65 : 1,
                    },
                  ]}
                >
                  {isResettingRemote ? (
                    <ActivityIndicator size="small" color={colors.alert} />
                  ) : (
                    <Ionicons name="trash-outline" size={16} color={colors.alert} />
                  )}
                  <Text style={[typography.body, { color: colors.alert, fontWeight: '600' }]}>
                    {isResettingRemote ? '清除中…' : '清除 V2EX 账号屏蔽列表'}
                  </Text>
                </Pressable>
              ) : null}
            </>
          ) : null}

          {localOnlyBlockedUsers.length > 0 ? (
            <>
              <Text
                style={[
                  typography.sectionHeader,
                  styles.sectionTitle,
                  { color: colors.textSecondary },
                ]}
              >
                本地已屏蔽用户 ({localOnlyBlockedUsers.length})
              </Text>
              <View style={[styles.card, { backgroundColor: colors.card }]}>
                {localOnlyBlockedUsers.map((item, idx) => {
                  const isUnblocking = unblockingKey === `local:${item.username.toLowerCase()}`;
                  return (
                    <React.Fragment key={item.username.toLowerCase()}>
                      {idx > 0 ? (
                        <View style={[styles.divider, { backgroundColor: colors.divider }]} />
                      ) : null}
                      <View style={styles.row}>
                        <Pressable
                          onPress={() =>
                            router.push({
                              pathname: '/member/[username]',
                              params: { username: item.username },
                            })
                          }
                          style={({ pressed }) => [styles.rowInfo, pressed && { opacity: 0.65 }]}
                        >
                          <Text
                            style={[
                              typography.body,
                              { color: colors.textPrimary, fontWeight: '600' },
                            ]}
                            numberOfLines={1}
                          >
                            @{item.username}
                          </Text>
                          <Text style={[typography.metadata, { color: colors.textTertiary }]}>
                            屏蔽于 {formatDate(Math.floor(item.blockedAt / 1000))}
                          </Text>
                        </Pressable>
                        <Pressable
                          disabled={isUnblocking}
                          onPress={() => void handleUnblockLocal(item.username)}
                          style={({ pressed }) => [
                            styles.actionPill,
                            {
                              backgroundColor: colors.surface2,
                              opacity: pressed || isUnblocking ? 0.65 : 1,
                            },
                          ]}
                        >
                          {isUnblocking ? (
                            <ActivityIndicator size="small" color={colors.textPrimary} />
                          ) : (
                            <Text style={[typography.metadata, { color: colors.textPrimary }]}>
                              解除屏蔽
                            </Text>
                          )}
                        </Pressable>
                      </View>
                    </React.Fragment>
                  );
                })}
              </View>
            </>
          ) : null}

          {hiddenTopics.length > 0 ? (
            <>
              <Text
                style={[
                  typography.sectionHeader,
                  styles.sectionTitle,
                  { color: colors.textSecondary },
                ]}
              >
                已隐藏主题 ({hiddenTopics.length})
              </Text>
              <View style={[styles.card, { backgroundColor: colors.card }]}>
                {hiddenTopics.map((item, idx) => (
                  <React.Fragment key={item.id}>
                    {idx > 0 ? (
                      <View style={[styles.divider, { backgroundColor: colors.divider }]} />
                    ) : null}
                    <View style={styles.row}>
                      <View style={styles.rowInfo}>
                        <Text
                          style={[typography.body, { color: colors.textPrimary }]}
                          numberOfLines={2}
                        >
                          {item.title || `主题 #${item.id}`}
                        </Text>
                        <Text style={[typography.metadata, { color: colors.textTertiary }]}>
                          #{item.id} • 隐藏于 {formatDate(Math.floor(item.hiddenAt / 1000))}
                        </Text>
                      </View>
                      <Pressable
                        onPress={async () => {
                          void Haptics.selectionAsync();
                          await unhideTopic(item.id);
                          toastSuccess('已恢复显示该主题');
                        }}
                        style={({ pressed }) => [
                          styles.actionPill,
                          {
                            backgroundColor: colors.surface2,
                            opacity: pressed ? 0.65 : 1,
                          },
                        ]}
                      >
                        <Text style={[typography.metadata, { color: colors.textPrimary }]}>
                          恢复显示
                        </Text>
                      </Pressable>
                    </View>
                  </React.Fragment>
                ))}
              </View>
            </>
          ) : null}

          {syncedIgnoredTopicIds.length > 0 ? (
            <View style={[styles.infoBox, { backgroundColor: colors.card }]}>
              <Ionicons name="eye-off-outline" size={16} color={colors.textSecondary} />
              <Text style={[typography.metadata, { color: colors.textSecondary, flex: 1 }]}>
                V2EX 账号已同步忽略 {syncedIgnoredTopicIds.length}{' '}
                个主题，相关主题已在列表中自动隐藏。
              </Text>
            </View>
          ) : null}

          {hiddenReplyIds.length > 0 ? (
            <View style={[styles.infoBox, { backgroundColor: colors.card }]}>
              <Ionicons name="eye-off-outline" size={16} color={colors.textSecondary} />
              <Text style={[typography.metadata, { color: colors.textSecondary, flex: 1 }]}>
                已隐藏 {hiddenReplyIds.length} 条已举报回复，可通过下方按钮一并重置。
              </Text>
            </View>
          ) : null}

          {hasLocalAny ? (
            <Pressable
              onPress={handleClearLocal}
              style={({ pressed }) => [
                styles.clearBtn,
                {
                  borderColor: colors.alert,
                  opacity: pressed ? 0.7 : 1,
                },
              ]}
            >
              <Ionicons name="trash-outline" size={16} color={colors.alert} />
              <Text style={[typography.body, { color: colors.alert, fontWeight: '600' }]}>
                清空本地屏蔽记录
              </Text>
            </Pressable>
          ) : null}
        </ScrollView>
      )}
    </SafeScreen>
  );
}

const styles = StyleSheet.create({
  content: {
    padding: spacing.lg,
    paddingBottom: 40,
    gap: spacing.md,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    marginTop: spacing.xs,
  },
  sectionHeaderText: {
    flex: 1,
    gap: 2,
    marginLeft: spacing.xs,
  },
  sectionTitle: {
    marginTop: spacing.xs,
    marginLeft: spacing.xs,
  },
  syncPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radius.pill,
  },
  card: {
    borderRadius: radius.card,
    padding: spacing.lg,
    gap: spacing.md,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  memberPressable: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  avatar: {
    width: 34,
    height: 34,
    borderRadius: 17,
  },
  avatarPlaceholder: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowInfo: {
    flex: 1,
    gap: 2,
  },
  actionPill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radius.pill,
    minWidth: 72,
    alignItems: 'center',
  },
  divider: {
    height: StyleSheet.hairlineWidth,
  },
  loadMoreBtn: {
    paddingTop: spacing.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
  },
  infoBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radius.card,
  },
  clearBtn: {
    marginTop: spacing.sm,
    height: 44,
    borderRadius: radius.pill,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
});
