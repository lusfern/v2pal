import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import {
  DrawerContentScrollView,
  getDrawerStatusFromState,
  type DrawerContentComponentProps,
} from 'expo-router/drawer';
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  ENABLE_MULTI_ACCOUNT,
  useCurrentMember,
  useDailyCheckin,
  useDailyCheckinStatus,
  useMyBalance,
} from '@/api';
import { BalanceBadge } from '@/components/BalanceBadge';
import { ProBadge } from '@/components/ProBadge';
import { markDailyCheckinCompleted } from '@/services/autoCheckin';
import { useAuth } from '@/store/AuthProvider';
import { useAppTheme, type ThemeMode } from '@/theme/ThemeProvider';
import { radius, spacing, typography } from '@/theme/tokens';
import { toastError, toastInfo, toastSuccess } from '@/utils/toast';
import { syncDailyCheckinWidget } from '@/widgets';

const AUTH_MODE_BADGE = {
  hybrid: '网页 + Token',
  token: 'API Token',
  web: '网页会话',
  guest: '游客模式',
} as const;

const THEME_OPTIONS: { key: ThemeMode; label: string }[] = [
  { key: 'system', label: '跟随系统' },
  { key: 'light', label: '浅色' },
  { key: 'dark', label: '深色' },
];

export function AppDrawerContent(props: DrawerContentComponentProps) {
  const { colors, themeMode, setThemeMode } = useAppTheme();
  const {
    isAuthenticated,
    isHydrated,
    hasWebSession,
    webSession,
    hasToken,
    authMode,
    accountKey,
    logout,
  } = useAuth();
  const { data: member } = useCurrentMember();
  const { data: myBalance } = useMyBalance();
  const isDrawerOpen = getDrawerStatusFromState(props.state, 'closed') === 'open';
  const { data: checkinStatus, refetch: refetchCheckinStatus } =
    useDailyCheckinStatus(isDrawerOpen);
  const checkinMutation = useDailyCheckin();
  const [isRechecking, setIsRechecking] = useState(false);
  const insets = useSafeAreaInsets();

  const isCheckedIn = Boolean(hasWebSession && checkinStatus?.checkedIn);
  const isCheckinBusy = checkinMutation.isPending || isRechecking;

  useEffect(() => {
    if (!hasWebSession || !checkinStatus) return;
    syncDailyCheckinWidget({
      status: checkinStatus.checkedIn ? 'checked_in' : 'not_checked_in',
      streakDays: checkinStatus.streakDays,
      balance: myBalance,
      username: webSession?.username,
      avatarUrl: member?.avatar ?? webSession?.avatar,
    });
  }, [
    hasWebSession,
    checkinStatus,
    myBalance,
    member?.avatar,
    webSession?.avatar,
    webSession?.username,
  ]);

  const closeAndRun = (action: () => void) => {
    props.navigation.closeDrawer();
    action();
  };

  const performCheckin = async () => {
    try {
      const result = await checkinMutation.mutateAsync();
      if (result.checkedIn) {
        markDailyCheckinCompleted(accountKey, {
          alreadyCheckedIn: result.alreadyCheckedIn,
        });
      }
      syncDailyCheckinWidget({
        status: result.checkedIn ? 'checked_in' : 'not_checked_in',
        streakDays: result.streakDays,
        amount: result.amount > 0 ? result.amount : undefined,
        balance: result.balance ?? myBalance,
        username: webSession?.username,
        avatarUrl: member?.avatar ?? webSession?.avatar,
      });
      if (result.alreadyCheckedIn) {
        toastInfo(
          '今日已签到',
          result.streakDays ? `已连续登录 ${result.streakDays} 天` : '今日登录奖励已领取',
        );
        return;
      }

      const parts: string[] = [];
      if (result.amount > 0) {
        parts.push(`已领取 ${result.amount} 铜币`);
      }
      if (result.streakDays) {
        parts.push(`已连续登录 ${result.streakDays} 天`);
      }
      toastSuccess('签到成功', {
        message: parts.length > 0 ? parts.join(' · ') : '今日登录奖励已领取',
        iosIcon: 'checkmark.circle.fill',
        iosIconColor: colors.success,
      });
    } catch (err) {
      toastError('签到失败', err instanceof Error ? err.message : '请稍后重试');
    }
  };

  const handleCheckin = async () => {
    if (isCheckinBusy) return;
    void Haptics.selectionAsync();

    if (!hasWebSession) {
      Alert.alert('需要网页登录', '每日签到依赖 V2EX 网页会话，是否前往完成网页登录？', [
        { text: '取消', style: 'cancel' },
        {
          text: '前往登录',
          onPress: () =>
            closeAndRun(() => router.push({ pathname: '/web-signin', params: { mode: 'web' } })),
        },
      ]);
      return;
    }

    if (isCheckedIn) {
      setIsRechecking(true);
      try {
        const refreshed = await refetchCheckinStatus();
        if (refreshed.data && !refreshed.data.checkedIn) {
          setIsRechecking(false);
          await performCheckin();
          return;
        }
        const streakDays = refreshed.data?.streakDays ?? checkinStatus?.streakDays;
        toastInfo('今日已签到', streakDays ? `已连续登录 ${streakDays} 天` : '今日登录奖励已领取');
      } finally {
        setIsRechecking(false);
      }
      return;
    }

    await performCheckin();
  };

  const handlePromptApiToken = () => {
    void Haptics.selectionAsync();
    closeAndRun(() => router.push({ pathname: '/web-signin', params: { mode: 'token' } }));
  };

  const handleLogout = () => {
    Alert.alert('退出登录', '确定要退出当前账号并清除本地登录态与缓存吗？', [
      { text: '取消', style: 'cancel' },
      {
        text: '退出登录',
        style: 'destructive',
        onPress: async () => {
          props.navigation.closeDrawer();
          await logout();
          void Haptics.selectionAsync();
        },
      },
    ]);
  };

  return (
    <View style={[styles.root, { backgroundColor: colors.card }]}>
      <DrawerContentScrollView
        {...props}
        contentContainerStyle={[
          styles.scrollContent,
          { paddingTop: Math.max(insets.top, spacing.lg) + spacing.sm },
        ]}
      >
        {/* User Profile & Management Header */}
        <View style={[styles.profileSection, { borderBottomColor: colors.divider }]}>
          {isAuthenticated ? (
            <Pressable
              onPress={() => {
                void Haptics.selectionAsync();
                closeAndRun(() => router.navigate('/me'));
              }}
              style={({ pressed }) => [styles.userHeaderRow, pressed && { opacity: 0.7 }]}
            >
              {member?.avatar ? (
                <Image
                  source={{ uri: member.avatar }}
                  style={[styles.avatar, { backgroundColor: colors.surface2 }]}
                  contentFit="cover"
                  transition={150}
                />
              ) : (
                <View
                  style={[
                    styles.avatar,
                    styles.avatarPlaceholder,
                    { backgroundColor: colors.surface2 },
                  ]}
                >
                  <Ionicons name="person" size={24} color={colors.textSecondary} />
                </View>
              )}

              <View style={styles.userMeta}>
                <View style={styles.usernameRow}>
                  <Text
                    style={[typography.navTitle, { color: colors.textPrimary, flexShrink: 1 }]}
                    numberOfLines={1}
                  >
                    {member?.username ?? '已登录'}
                  </Text>
                  {member?.isPro ? <ProBadge /> : null}
                  <View style={[styles.modeBadge, { backgroundColor: colors.surface2 }]}>
                    <Text
                      style={[styles.modeBadgeText, { color: colors.textSecondary }]}
                      allowFontScaling={false}
                    >
                      {AUTH_MODE_BADGE[authMode]}
                    </Text>
                  </View>
                </View>
                {member?.tagline || member?.bio ? (
                  <Text
                    style={[typography.metadata, { color: colors.textSecondary }]}
                    numberOfLines={1}
                  >
                    {member.tagline || member.bio}
                  </Text>
                ) : member?.id ? (
                  <Text
                    style={[typography.metadata, { color: colors.textTertiary }]}
                    allowFontScaling={false}
                  >
                    第 {member.id} 号会员
                  </Text>
                ) : null}
                {myBalance ? (
                  <View style={styles.drawerBalanceWrap}>
                    <BalanceBadge balance={myBalance} compact />
                  </View>
                ) : null}
              </View>
            </Pressable>
          ) : (
            <View style={styles.guestWrap}>
              <View style={styles.userHeaderRow}>
                <View
                  style={[
                    styles.avatar,
                    styles.avatarPlaceholder,
                    { backgroundColor: colors.surface2 },
                  ]}
                >
                  <Ionicons name="person-outline" size={24} color={colors.textSecondary} />
                </View>
                <View style={styles.userMeta}>
                  <Text style={[typography.navTitle, { color: colors.textPrimary }]}>
                    未登录 V2EX
                  </Text>
                  <Text style={[typography.metadata, { color: colors.textSecondary }]}>
                    登录后可回复主题与查看提醒
                  </Text>
                </View>
              </View>

              <Pressable
                onPress={() => {
                  void Haptics.selectionAsync();
                  closeAndRun(() => router.push('/web-signin'));
                }}
                style={({ pressed }) => [
                  styles.loginBtn,
                  { backgroundColor: pressed ? colors.brandPressed : colors.brand },
                ]}
              >
                <Ionicons name="log-in-outline" size={17} color="#FFFFFF" />
                <Text style={[typography.button, { color: '#FFFFFF' }]}>登录 V2EX</Text>
              </Pressable>
            </View>
          )}

          {isAuthenticated ? (
            <Pressable
              onPress={() => {
                void handleCheckin();
              }}
              disabled={isCheckinBusy}
              accessibilityRole="button"
              accessibilityLabel={isCheckedIn ? '今日已签到' : '每日签到'}
              style={({ pressed }) => [
                styles.checkinCard,
                {
                  backgroundColor: isCheckedIn ? `${colors.success}14` : colors.surface2,
                  borderColor: isCheckedIn ? `${colors.success}38` : colors.divider,
                  opacity: pressed && !isCheckinBusy ? 0.78 : 1,
                },
              ]}
            >
              <View
                style={[
                  styles.checkinIconWrap,
                  {
                    backgroundColor: isCheckedIn
                      ? `${colors.success}22`
                      : hasWebSession
                        ? `${colors.brand}1A`
                        : colors.card,
                  },
                ]}
              >
                {isCheckinBusy ? (
                  <ActivityIndicator
                    size="small"
                    color={isCheckedIn ? colors.success : colors.brand}
                  />
                ) : (
                  <Ionicons
                    name={isCheckedIn ? 'checkmark-circle' : 'gift-outline'}
                    size={17}
                    color={
                      isCheckedIn
                        ? colors.success
                        : hasWebSession
                          ? colors.brand
                          : colors.textSecondary
                    }
                  />
                )}
              </View>

              <View style={styles.checkinTextWrap}>
                <Text
                  style={[typography.metadata, { color: colors.textPrimary, fontWeight: '600' }]}
                  numberOfLines={1}
                >
                  {checkinMutation.isPending
                    ? '正在签到…'
                    : isRechecking
                      ? '正在检查状态…'
                      : isCheckedIn
                        ? '今日已签到'
                        : '每日签到'}
                </Text>
                <Text
                  style={[styles.checkinDesc, { color: colors.textSecondary }]}
                  numberOfLines={1}
                >
                  {!hasWebSession
                    ? '需先完成网页登录后签到'
                    : checkinMutation.isPending
                      ? '正在领取今日登录铜币奖励'
                      : isRechecking
                        ? '正在刷新今日签到状态'
                        : isCheckedIn
                          ? checkinStatus?.streakDays
                            ? `已连续登录 ${checkinStatus.streakDays} 天`
                            : '今日登录奖励已领取'
                          : checkinStatus?.streakDays
                            ? `已连续登录 ${checkinStatus.streakDays} 天 · 领铜币`
                            : '领取今日登录铜币奖励'}
                </Text>
              </View>

              {!hasWebSession ? (
                <Ionicons name="chevron-forward" size={15} color={colors.textTertiary} />
              ) : isCheckedIn ? (
                <View style={[styles.checkinPill, { backgroundColor: `${colors.success}22` }]}>
                  <Text
                    style={[styles.checkinPillText, { color: colors.success }]}
                    allowFontScaling={false}
                  >
                    已签到
                  </Text>
                </View>
              ) : (
                <View style={[styles.checkinPill, { backgroundColor: colors.brand }]}>
                  <Text
                    style={[styles.checkinPillText, { color: '#FFFFFF' }]}
                    allowFontScaling={false}
                  >
                    {isCheckinBusy ? '签到中' : '签到'}
                  </Text>
                </View>
              )}
            </Pressable>
          ) : null}

          {isHydrated && !hasToken ? (
            <Pressable
              onPress={handlePromptApiToken}
              accessibilityRole="button"
              accessibilityLabel={
                hasWebSession
                  ? '开启高速浏览，配置官方令牌加载更稳更快'
                  : '仅绑定官方令牌，不登录账号绑定即可提速浏览'
              }
              style={({ pressed }) => [
                styles.tokenPromoBtn,
                {
                  backgroundColor: colors.surface2,
                  borderColor: colors.divider,
                  opacity: pressed ? 0.72 : 1,
                },
              ]}
            >
              <View
                style={[
                  styles.tokenPromoIcon,
                  { backgroundColor: colors.card, borderColor: colors.divider },
                ]}
              >
                <Ionicons name="flash-outline" size={16} color={colors.textPrimary} />
              </View>
              <View style={styles.tokenPromoText}>
                <Text
                  style={[typography.metadata, { color: colors.textPrimary, fontWeight: '600' }]}
                  numberOfLines={1}
                >
                  {hasWebSession ? '开启高速浏览（可选）' : '仅绑定官方令牌（可选）'}
                </Text>
                <Text
                  style={[styles.tokenPromoDesc, { color: colors.textSecondary }]}
                  numberOfLines={2}
                >
                  {hasWebSession ? '配置官方令牌，加载更稳更快' : '不登录账号，绑定即可提速浏览'}
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={15} color={colors.textTertiary} />
            </Pressable>
          ) : null}
        </View>

        {/* User Management Menu (only shown when signed in) */}
        {isAuthenticated ? (
          <>
            <View style={styles.menuSection}>
              <Text
                style={[
                  typography.sectionHeader,
                  styles.sectionLabel,
                  { color: colors.textTertiary },
                ]}
              >
                用户管理
              </Text>
              <DrawerMenuRow
                icon="person-outline"
                label="个人主页"
                onPress={() => closeAndRun(() => router.navigate('/me'))}
              />
              <DrawerMenuRow
                icon="swap-horizontal-outline"
                label={ENABLE_MULTI_ACCOUNT ? '切换账号 / 重新登录' : '重新登录'}
                onPress={() => closeAndRun(() => router.push('/web-signin'))}
              />
              <DrawerMenuRow
                icon="log-out-outline"
                label="退出登录"
                destructive
                onPress={handleLogout}
              />
            </View>

            <View style={[styles.divider, { backgroundColor: colors.divider }]} />
          </>
        ) : null}

        {/* Browsing History & Settings */}
        <View style={styles.menuSection}>
          <DrawerMenuRow
            icon="time-outline"
            label="浏览历史"
            onPress={() => closeAndRun(() => router.push('/history'))}
          />
          <DrawerMenuRow
            icon="settings-outline"
            label="设置"
            onPress={() => closeAndRun(() => router.push('/settings'))}
          />
        </View>
      </DrawerContentScrollView>

      {/* Bottom Dark Mode Toggle Section */}
      <View
        style={[
          styles.footerSection,
          {
            borderTopColor: colors.divider,
            paddingBottom: Math.max(insets.bottom, spacing.md) + spacing.xs,
          },
        ]}
      >
        <View style={styles.darkModeRow}>
          <View style={styles.darkModeLabelWrap}>
            <Ionicons
              name={colors.isDark ? 'moon' : 'sunny-outline'}
              size={18}
              color={colors.textSecondary}
            />
            <Text style={[typography.body, styles.menuLabel, { color: colors.textPrimary }]}>
              夜间模式
            </Text>
          </View>
        </View>

        <View style={[styles.themeSegment, { backgroundColor: colors.surface2 }]}>
          {THEME_OPTIONS.map((opt) => {
            const active = themeMode === opt.key;
            return (
              <Pressable
                key={opt.key}
                onPress={() => {
                  if (!active) {
                    void Haptics.selectionAsync();
                    setThemeMode(opt.key);
                  }
                }}
                style={[styles.themeSegmentItem, active && { backgroundColor: colors.card }]}
              >
                <Text
                  style={[
                    styles.themeSegmentText,
                    {
                      color: active ? colors.textPrimary : colors.textSecondary,
                      fontWeight: active ? '600' : '400',
                    },
                  ]}
                  allowFontScaling={false}
                >
                  {opt.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>
    </View>
  );
}

interface DrawerMenuRowProps {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  label: string;
  badge?: string;
  destructive?: boolean;
  onPress: () => void;
}

function DrawerMenuRow({ icon, label, badge, destructive, onPress }: DrawerMenuRowProps) {
  const { colors } = useAppTheme();
  const tint = destructive ? colors.brand : colors.textPrimary;
  const iconColor = destructive ? colors.brand : colors.textSecondary;

  return (
    <Pressable
      onPress={() => {
        void Haptics.selectionAsync();
        onPress();
      }}
      style={({ pressed }) => [styles.menuRow, pressed && { backgroundColor: colors.surface2 }]}
    >
      <Ionicons name={icon} size={19} color={iconColor} />
      <Text style={[typography.body, styles.menuLabel, { color: tint }]} numberOfLines={1}>
        {label}
      </Text>
      {badge ? (
        <View style={[styles.badge, { backgroundColor: colors.brand }]}>
          <Text style={styles.badgeText} allowFontScaling={false}>
            {badge}
          </Text>
        </View>
      ) : null}
      {!destructive ? (
        <Ionicons name="chevron-forward" size={15} color={colors.textTertiary} />
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.lg,
  },
  profileSection: {
    paddingBottom: spacing.lg,
    marginBottom: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  userHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  avatar: {
    width: 48,
    height: 48,
    borderRadius: 24,
  },
  avatarPlaceholder: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  userMeta: {
    flex: 1,
    gap: 3,
  },
  usernameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  modeBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: radius.soft,
  },
  modeBadgeText: {
    fontSize: 10,
    fontWeight: '600',
  },
  drawerBalanceWrap: {
    marginTop: 2,
  },
  checkinCard: {
    marginTop: spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: spacing.sm,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
  },
  checkinIconWrap: {
    width: 30,
    height: 30,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkinTextWrap: {
    flex: 1,
    gap: 2,
  },
  checkinDesc: {
    fontSize: 11,
    lineHeight: 15,
  },
  checkinPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radius.pill,
  },
  checkinPillText: {
    fontSize: 12,
    fontWeight: '600',
  },
  tokenPromoBtn: {
    marginTop: spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: spacing.sm,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
  },
  tokenPromoIcon: {
    width: 30,
    height: 30,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tokenPromoText: {
    flex: 1,
    gap: 2,
  },
  tokenPromoDesc: {
    fontSize: 11,
    lineHeight: 15,
  },
  guestWrap: {
    gap: spacing.md,
  },
  loginBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 40,
    borderRadius: radius.pill,
  },
  menuSection: {
    gap: 2,
  },
  sectionLabel: {
    marginLeft: spacing.sm,
    marginBottom: spacing.xs,
  },
  menuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.sm,
    paddingVertical: 11,
    borderRadius: radius.md,
  },
  menuLabel: {
    flex: 1,
    fontWeight: '500',
  },
  badge: {
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    paddingHorizontal: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    marginVertical: spacing.md,
  },
  footerSection: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    gap: spacing.md,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  darkModeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  darkModeLabelWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  themeSegment: {
    flexDirection: 'row',
    padding: 3,
    borderRadius: radius.md,
    gap: 2,
  },
  themeSegmentItem: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 6,
    borderRadius: 6,
  },
  themeSegmentText: {
    fontSize: 12,
  },
});
