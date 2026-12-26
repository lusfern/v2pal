import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from '@/utils/haptics';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import {
  DrawerContentScrollView,
  getDrawerStatusFromState,
  type DrawerContentComponentProps,
} from 'expo-router/drawer';
import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  ENABLE_IMAGE_UPLOAD,
  useCurrentMember,
  useDailyCheckin,
  useDailyCheckinStatus,
  useMemberProfileMeta,
  useMyBalance,
  V2exApiError,
  type BalanceInfo,
} from '@/api';
import { activeEch, echAvailable, subscribeEchState } from '@/api/ech';
import { BalanceBadge, DIAMOND_COLOR } from '@/components/BalanceBadge';
import { ProBadge } from '@/components/ProBadge';
import { ThemeColorDot } from '@/components/ThemeColorDot';
import {
  GOOGLE_PLAY_BETA_ENTRY_LABEL,
  GOOGLE_PLAY_BETA_TOPIC_ROUTE,
} from '@/constants/googlePlayBeta';
import { shouldShowGooglePlayBetaEntry } from '@/services/androidAppUpdates';
import { markDailyCheckinCompleted } from '@/services/autoCheckin';
import { useAuth } from '@/store/AuthProvider';
import { useUploadedImages } from '@/store/UploadedImagesProvider';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing, typography } from '@/theme/tokens';
import { resolveDrawerProfileState } from '@/utils/drawerProfileState';
import { getErrorMessage } from '@/utils/errors';
import { matchMemberForUsername } from '@/utils/memberProfilePolicy';
import { openTabTarget } from '@/utils/tabBarNavigation';
import { toastError, toastInfo, toastSuccess } from '@/utils/toast';
import {
  getCachedSnapshotBalance,
  subscribeUserListsSnapshot,
} from '@/utils/userListsSnapshotCache';
import {
  getWorldMode,
  openWorld,
  subscribeWorldMode,
  type WorldHostMode,
} from '@/services/world/state';
import { syncDailyCheckinWidget } from '@/widgets/syncDailyCheckinWidget';

const WORLD_ICON = require('@/assets/images/world.webp');
const DRAWER_AVATAR_TRANSITION = { duration: 150, skipOnCacheHit: 'all' } as const;
const ZERO_BALANCE_PLACEHOLDER: BalanceInfo = {
  gold: 0,
  silver: 0,
  bronze: 0,
  unreadNotifications: 0,
};

const AUTH_MODE_BADGE = {
  hybrid: '网页 + Token',
  token: 'API Token',
  web: '网页会话',
  guest: '游客模式',
} as const;

export function AppDrawerContent(props: DrawerContentComponentProps) {
  const { colors } = useAppTheme();
  const {
    isAuthenticated,
    hasWebSession,
    webSessionExpired,
    webSession,
    token,
    savedTokenAccounts,
    authMode,
    accountKey,
  } = useAuth();
  const isDrawerOpen = getDrawerStatusFromState(props.state, 'closed') === 'open';
  const worldMode = useSyncExternalStore(
    subscribeWorldMode,
    getWorldMode,
    (): WorldHostMode => 'closed',
  );
  const [echStateOn, setEchStateOn] = useState(() => echAvailable && Boolean(activeEch()));

  useEffect(() => {
    if (!echAvailable) return;
    const sync = () => setEchStateOn(Boolean(activeEch()));
    sync();
    return subscribeEchState(sync);
  }, []);

  const echOn = echAvailable && isDrawerOpen ? Boolean(activeEch()) : echStateOn;
  const { data: rawMember, isError: isMemberError } = useCurrentMember({ enabled: isDrawerOpen });
  const cachedTokenAccount = token
    ? savedTokenAccounts.find((account) => account.token === token)
    : undefined;
  const activeUsername = cachedTokenAccount?.username ?? webSession?.username;
  const localAvatar = cachedTokenAccount?.avatar ?? webSession?.avatar;
  const member = matchMemberForUsername(rawMember, activeUsername);
  const { data: myBalance, isPending: isBalancePending } = useMyBalance(isDrawerOpen);
  const { data: myProfileMeta } = useMemberProfileMeta(
    activeUsername,
    isDrawerOpen && hasWebSession && Boolean(activeUsername),
  );
  const cachedBalance = useSyncExternalStore(
    subscribeUserListsSnapshot,
    () => (hasWebSession ? getCachedSnapshotBalance(accountKey, true) : null),
    () => null,
  );
  const profileDiamond = myProfileMeta?.balance?.diamond;
  const mergedLiveBalance =
    myBalance && myBalance.diamond === undefined && profileDiamond
      ? { ...myBalance, diamond: profileDiamond }
      : myBalance;
  const mergedCachedBalance =
    cachedBalance && cachedBalance.diamond === undefined && profileDiamond
      ? { ...cachedBalance, diamond: profileDiamond }
      : cachedBalance;
  const profileView = isAuthenticated
    ? resolveDrawerProfileState({
        accountKey,
        activeUsername,
        localAvatar,
        member,
        isMemberError: Boolean(isMemberError),
        hasWebSession,
        webSessionExpired,
        liveBalance: mergedLiveBalance,
        cachedBalance: mergedCachedBalance,
        isBalancePending: Boolean(isBalancePending),
      })
    : null;
  const { data: checkinStatus, refetch: refetchCheckinStatus } =
    useDailyCheckinStatus(isDrawerOpen);
  const checkinMutation = useDailyCheckin();
  const { items: uploadedGalleryItems } = useUploadedImages();
  const [isRechecking, setIsRechecking] = useState(false);
  const prevDrawerOpenRef = useRef(false);
  const insets = useSafeAreaInsets();

  const isCheckedIn = Boolean(hasWebSession && !webSessionExpired && checkinStatus?.checkedIn);
  const isCheckinBusy = checkinMutation.isPending || isRechecking;

  useEffect(() => {
    const wasOpen = prevDrawerOpenRef.current;
    prevDrawerOpenRef.current = isDrawerOpen;
    if (isDrawerOpen && !wasOpen && hasWebSession && webSessionExpired) {
      void refetchCheckinStatus();
    }
  }, [isDrawerOpen, hasWebSession, webSessionExpired, refetchCheckinStatus]);

  useEffect(() => {
    if (!isDrawerOpen || !hasWebSession || !checkinStatus) return;
    syncDailyCheckinWidget({
      status: checkinStatus.checkedIn ? 'checked_in' : 'not_checked_in',
      streakDays: checkinStatus.streakDays,
      balance: myBalance,
      username: webSession?.username,
      avatarUrl: member?.avatar ?? webSession?.avatar,
    });
  }, [
    isDrawerOpen,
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
    let result;
    try {
      result = await checkinMutation.mutateAsync();
    } catch (err) {
      toastError('签到失败', getErrorMessage(err));
      return;
    }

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
  };

  const showExpiredReloginAlert = () => {
    Alert.alert('网页登录已过期', '当前 V2EX 网页会话已失效，是否前往重新登录以继续签到？', [
      { text: '取消', style: 'cancel' },
      {
        text: '重新登录',
        onPress: () =>
          closeAndRun(() => router.push({ pathname: '/web-signin', params: { mode: 'web' } })),
      },
    ]);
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

    if (webSessionExpired) {
      setIsRechecking(true);
      const refreshed = await refetchCheckinStatus().finally(() => {
        setIsRechecking(false);
      });
      if (refreshed.data) {
        if (!refreshed.data.checkedIn) {
          await performCheckin();
          return;
        }
        const streakDays = refreshed.data.streakDays ?? checkinStatus?.streakDays;
        toastInfo('今日已签到', streakDays ? `已连续登录 ${streakDays} 天` : '今日登录奖励已领取');
        return;
      }
      if (refreshed.error instanceof V2exApiError && refreshed.error.code !== 'UNAUTHORIZED') {
        toastError('签到失败', refreshed.error.message);
        return;
      }
      if (refreshed.error && !(refreshed.error instanceof V2exApiError)) {
        toastError(
          '签到失败',
          refreshed.error instanceof Error ? refreshed.error.message : '请稍后重试',
        );
        return;
      }
      showExpiredReloginAlert();
      return;
    }

    if (isCheckedIn) {
      setIsRechecking(true);
      const refreshed = await refetchCheckinStatus().finally(() => {
        setIsRechecking(false);
      });
      if (refreshed.data && !refreshed.data.checkedIn) {
        await performCheckin();
        return;
      }
      const streakDays = refreshed.data?.streakDays ?? checkinStatus?.streakDays;
      toastInfo('今日已签到', streakDays ? `已连续登录 ${streakDays} 天` : '今日登录奖励已领取');
      return;
    }

    await performCheckin();
  };

  const handlePromptWebRelogin = () => {
    void Haptics.selectionAsync();
    closeAndRun(() => router.push({ pathname: '/web-signin', params: { mode: 'web' } }));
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
          {isAuthenticated && profileView ? (
            <Pressable
              onPress={() => {
                void Haptics.selectionAsync();
                closeAndRun(() => openTabTarget('me'));
              }}
              style={({ pressed }) => [styles.userHeaderRow, pressed && { opacity: 0.7 }]}
            >
              {profileView.avatarUri ? (
                <Image
                  source={{ uri: profileView.avatarUri }}
                  recyclingKey={profileView.avatarRecyclingKey}
                  cachePolicy="memory-disk"
                  style={[styles.avatar, { backgroundColor: colors.surface2 }]}
                  contentFit="cover"
                  transition={DRAWER_AVATAR_TRANSITION}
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
                  <View
                    style={[
                      styles.usernameSlot,
                      profileView.showUsernameSkeleton && styles.usernameSlotSkeleton,
                    ]}
                  >
                    <Text
                      style={[
                        typography.navTitle,
                        styles.singleLineText,
                        { color: colors.textPrimary },
                        !profileView.usernameText && styles.hiddenMeasure,
                      ]}
                      numberOfLines={1}
                      accessible={Boolean(profileView.usernameText)}
                    >
                      {profileView.usernameText ?? '\u00A0'}
                    </Text>
                    {profileView.showUsernameSkeleton ? (
                      <View
                        pointerEvents="none"
                        style={[styles.usernameSkeleton, { backgroundColor: colors.surface2 }]}
                      />
                    ) : null}
                  </View>
                  {member?.isPro ? <ProBadge tier={member.proTier} /> : null}
                  <View
                    style={[
                      styles.modeBadge,
                      {
                        backgroundColor: webSessionExpired ? `${colors.alert}18` : colors.surface2,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.modeBadgeText,
                        { color: webSessionExpired ? colors.alert : colors.textSecondary },
                      ]}
                      allowFontScaling={false}
                    >
                      {webSessionExpired
                        ? authMode === 'hybrid'
                          ? '网页已过期 + Token'
                          : '会话已过期'
                        : AUTH_MODE_BADGE[authMode]}
                    </Text>
                  </View>
                </View>
                <View style={styles.subtitleSlot}>
                  <Text
                    style={[
                      typography.metadata,
                      styles.singleLineText,
                      {
                        color:
                          profileView.subtitleTone === 'secondary'
                            ? colors.textSecondary
                            : colors.textTertiary,
                      },
                      !profileView.subtitleText && styles.hiddenMeasure,
                    ]}
                    numberOfLines={1}
                    accessible={Boolean(profileView.subtitleText)}
                  >
                    {profileView.subtitleText ?? '\u00A0'}
                  </Text>
                  {profileView.showSubtitleSkeleton ? (
                    <View
                      pointerEvents="none"
                      style={[styles.subtitleSkeleton, { backgroundColor: colors.surface2 }]}
                    />
                  ) : null}
                </View>
                {profileView.reserveBalanceSlot ? (
                  <View style={styles.drawerBalanceWrap}>
                    {profileView.displayBalance ? (
                      <>
                        <BalanceBadge
                          balance={profileView.displayBalance}
                          compact
                          showDiamond={false}
                        />
                        {(profileView.displayBalance.diamond ?? 0) > 0 ? (
                          <View
                            style={[styles.drawerDiamondPill, { backgroundColor: colors.surface2 }]}
                            accessibilityLabel={`${profileView.displayBalance.diamond} 钻石`}
                          >
                            <Ionicons
                              name="diamond"
                              size={10}
                              color={DIAMOND_COLOR}
                              allowFontScaling={false}
                            />
                            <Text
                              style={[styles.drawerDiamondText, { color: colors.textPrimary }]}
                              numberOfLines={1}
                              allowFontScaling={false}
                            >
                              {profileView.displayBalance.diamond}
                            </Text>
                          </View>
                        ) : null}
                      </>
                    ) : (
                      <View
                        accessible={false}
                        importantForAccessibility="no-hide-descendants"
                        pointerEvents="none"
                        style={[
                          styles.balancePlaceholderPill,
                          profileView.showBalanceSkeleton && { backgroundColor: colors.surface2 },
                        ]}
                      >
                        <BalanceBadge
                          balance={ZERO_BALANCE_PLACEHOLDER}
                          compact
                          showDiamond={false}
                          style={styles.hiddenMeasure}
                        />
                      </View>
                    )}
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

          {isAuthenticated && webSessionExpired ? (
            <Pressable
              onPress={handlePromptWebRelogin}
              accessibilityRole="button"
              accessibilityLabel="网页登录已过期，点击重新登录"
              style={({ pressed }) => [
                styles.reloginCard,
                {
                  backgroundColor: `${colors.alert}14`,
                  borderColor: `${colors.alert}3D`,
                  opacity: pressed ? 0.78 : 1,
                },
              ]}
            >
              <View style={[styles.checkinIconWrap, { backgroundColor: `${colors.alert}22` }]}>
                <Ionicons name="alert-circle-outline" size={17} color={colors.alert} />
              </View>
              <View style={styles.checkinTextWrap}>
                <Text
                  style={[typography.metadata, { color: colors.textPrimary, fontWeight: '600' }]}
                  numberOfLines={1}
                >
                  网页登录已过期
                </Text>
                <Text
                  style={[styles.checkinDesc, { color: colors.textSecondary }]}
                  numberOfLines={1}
                >
                  点击重新登录以恢复签到与互动
                </Text>
              </View>
              <View style={[styles.checkinPill, { backgroundColor: colors.alert }]}>
                <Text
                  style={[styles.checkinPillText, { color: '#FFFFFF' }]}
                  allowFontScaling={false}
                >
                  重新登录
                </Text>
              </View>
            </Pressable>
          ) : null}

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
                    : webSessionExpired
                      ? '网页会话已过期，需重新登录后签到'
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
        </View>

        {/* Menu */}
        <View style={styles.menuSection}>
          <DrawerMenuRow
            icon="color-palette-outline"
            label="主题个性化"
            rightAccessory={<ThemeColorDot color={colors.brand} />}
            onPress={() => closeAndRun(() => router.push('/appearance'))}
          />
          <DrawerMenuRow
            icon="book-outline"
            label="阅读与排版"
            onPress={() => closeAndRun(() => router.push('/reading'))}
          />
          <DrawerMenuRow
            icon="time-outline"
            label="浏览历史"
            onPress={() => closeAndRun(() => router.push('/history'))}
          />
          {ENABLE_IMAGE_UPLOAD || uploadedGalleryItems.length > 0 ? (
            <DrawerMenuRow
              icon="images-outline"
              label="已上传图库"
              onPress={() => closeAndRun(() => router.push('/uploaded-images'))}
            />
          ) : null}
          {echAvailable ? (
            <DrawerMenuRow
              icon="shield-checkmark-outline"
              label="ECH"
              rightAccessory={
                <Text
                  style={[
                    typography.metadata,
                    { color: echOn ? colors.success : colors.textTertiary },
                  ]}
                  allowFontScaling={false}
                >
                  {echOn ? '已开启' : '已关闭'}
                </Text>
              }
              onPress={() => closeAndRun(() => router.push('/settings/ech'))}
            />
          ) : null}
          {__DEV__ ? (
            <DrawerMenuRow
              icon="code-slash-outline"
              label="开发者选项"
              onPress={() => closeAndRun(() => router.push('/developer'))}
            />
          ) : null}
        </View>
      </DrawerContentScrollView>

      {/* Bottom Settings Section */}
      <View
        style={[
          styles.footerSection,
          {
            borderTopColor: colors.divider,
            paddingBottom: Math.max(insets.bottom, spacing.sm),
          },
        ]}
      >
        <DrawerMenuRow
          iconSource={WORLD_ICON}
          label="V2EX World"
          rightAccessory={
            worldMode === 'minimized' ? (
              <Text
                style={[typography.metadata, { color: colors.brand }]}
                allowFontScaling={false}
              >
                挂机中
              </Text>
            ) : null
          }
          style={styles.footerMenuRow}
          onPress={() => closeAndRun(openWorld)}
        />
        <DrawerMenuRow
          icon="chatbubbles-outline"
          label="App 讨论"
          style={styles.footerMenuRow}
          onPress={() =>
            closeAndRun(() => router.push({ pathname: '/node/[name]', params: { name: 'v2pal' } }))
          }
        />
        {shouldShowGooglePlayBetaEntry() ? (
          <DrawerMenuRow
            icon="logo-google-playstore"
            label={GOOGLE_PLAY_BETA_ENTRY_LABEL}
            style={styles.footerMenuRow}
            onPress={() => closeAndRun(() => router.push(GOOGLE_PLAY_BETA_TOPIC_ROUTE))}
          />
        ) : null}
        <DrawerMenuRow
          icon="settings-outline"
          label="设置"
          style={styles.footerMenuRow}
          onPress={() => closeAndRun(() => openTabTarget('settings'))}
        />
      </View>
    </View>
  );
}

interface DrawerMenuRowProps {
  icon?: React.ComponentProps<typeof Ionicons>['name'];
  iconSource?: React.ComponentProps<typeof Image>['source'];
  label: string;
  badge?: string;
  rightAccessory?: React.ReactNode;
  style?: React.ComponentProps<typeof Pressable>['style'];
  onPress: () => void;
}

function DrawerMenuRow({
  icon,
  iconSource,
  label,
  badge,
  rightAccessory,
  style,
  onPress,
}: DrawerMenuRowProps) {
  const { colors } = useAppTheme();

  return (
    <Pressable
      onPress={() => {
        void Haptics.selectionAsync();
        onPress();
      }}
      style={(state) => [
        styles.menuRow,
        state.pressed && { backgroundColor: colors.surface2 },
        typeof style === 'function' ? style(state) : style,
      ]}
    >
      {iconSource ? (
        <Image source={iconSource} style={styles.menuIconImage} contentFit="contain" />
      ) : icon ? (
        <Ionicons name={icon} size={19} color={colors.textSecondary} />
      ) : null}
      <Text
        style={[typography.body, styles.menuLabel, { color: colors.textPrimary }]}
        numberOfLines={1}
      >
        {label}
      </Text>
      {rightAccessory}
      {badge ? (
        <View style={[styles.badge, { backgroundColor: colors.brand }]}>
          <Text style={styles.badgeText} allowFontScaling={false}>
            {badge}
          </Text>
        </View>
      ) : null}
      <Ionicons name="chevron-forward" size={15} color={colors.textTertiary} />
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
    flexShrink: 0,
  },
  avatarPlaceholder: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  userMeta: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  usernameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  usernameSlot: {
    flexShrink: 1,
    minWidth: 0,
    justifyContent: 'center',
  },
  usernameSlotSkeleton: {
    width: 76,
  },
  usernameSkeleton: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: 15,
    borderRadius: radius.soft,
  },
  subtitleSlot: {
    justifyContent: 'center',
  },
  subtitleSkeleton: {
    position: 'absolute',
    left: 0,
    width: 92,
    height: 11,
    borderRadius: radius.soft,
  },
  singleLineText: {
    includeFontPadding: false,
  },
  hiddenMeasure: {
    opacity: 0,
  },
  modeBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: radius.soft,
    flexShrink: 0,
  },
  modeBadgeText: {
    fontSize: 10,
    fontWeight: '600',
  },
  drawerBalanceWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
    marginTop: 2,
  },
  drawerDiamondPill: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 0,
    gap: 3,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: radius.pill,
  },
  drawerDiamondText: {
    fontSize: 11,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  balancePlaceholderPill: {
    minWidth: 56,
    borderRadius: radius.pill,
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
  reloginCard: {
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
  menuIconImage: {
    width: 20,
    height: 20,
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
  footerSection: {
    gap: 2,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.xs,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  footerMenuRow: {
    marginHorizontal: -spacing.sm,
  },
});
