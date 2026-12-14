import Ionicons from '@react-native-vector-icons/ionicons';
import { useQueryClient } from '@tanstack/react-query';
import Constants from 'expo-constants';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { router, Stack, useFocusEffect, type Href } from 'expo-router';
import { Fragment, useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';

import { ENABLE_IMAGE_UPLOAD, ENABLE_MULTI_ACCOUNT, useCurrentMember, useTokenInfo } from '@/api';
import { CloudEnabledLabel } from '@/components/CloudStartup';
import { SafeScreen } from '@/components/SafeScreen';
import { ThemeColorDot } from '@/components/ThemeColorDot';
import {
  checkAndFetchOtaUpdate,
  getCurrentUpdateLabel,
  reloadToApplyUpdate,
} from '@/services/appUpdates';
import { useAutoCheckinPreference } from '@/services/autoCheckin';
import { useNotificationPreferences } from '@/services/backgroundNotifications';
import { useAuth, useRateLimit, type SavedTokenAccount } from '@/store/AuthProvider';
import { useImageService } from '@/store/ImageServiceProvider';
import { useImgurConfig } from '@/store/ImgurProvider';
import { useModeration } from '@/store/ModerationProvider';
import { useUploadedImages } from '@/store/UploadedImagesProvider';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing, typography } from '@/theme/tokens';
import { openExternalUrl } from '@/utils/externalLink';
import { formatDate } from '@/utils/format';
import { SUPPORT_FORM_URL } from '@/utils/moderationActions';
import { formatBytes, getLastStorageBreakdown, inspectAppStorageAsync } from '@/utils/storageCache';
import { toastError, toastSuccess } from '@/utils/toast';
import { getNodeTopicsWidgetDefaultNode } from '@/widgets';

const REPOSITORY_URL = 'https://github.com/lusfern/v2pal';
const APP_STORE_REVIEW_URL = 'https://apps.apple.com/app/id6843578318?action=write-review';
const ABOUT_LINKS = [
  { title: '开源项目仓库', icon: 'logo-github', source: 'GitHub', url: REPOSITORY_URL },
  ...(Platform.OS === 'ios'
    ? [
        {
          title: '给 V2Pal 评分',
          icon: 'star-outline',
          source: 'App Store',
          url: APP_STORE_REVIEW_URL,
        } as const,
      ]
    : []),
  {
    title: '反馈与举报',
    icon: 'chatbox-ellipses-outline',
    source: '在线表单',
    url: SUPPORT_FORM_URL,
  },
] as const;

const AUTH_MODE_LABEL = {
  hybrid: '网页登录 + API v2 Token（完整模式）',
  token: 'API v2 Token 模式',
  web: '网页会话模式',
  guest: '游客模式（API v1 公开只读）',
} as const;

export default function SettingsScreen() {
  const { colors } = useAppTheme();
  const {
    token,
    savedTokenAccounts,
    quickLoginAccount,
    isAuthenticated,
    hasToken,
    hasWebSession,
    webSessionExpired,
    authMode,
    switchTokenAccount,
    removeSavedTokenAccount,
    logoutToken,
    logout,
  } = useAuth();
  const rateLimit = useRateLimit();
  const { data: member } = useCurrentMember();
  const { data: tokenInfo } = useTokenInfo();
  const {
    enabled: imageServiceEnabled,
    useCustomServer: imageServiceCustom,
    urlTemplate: imageServiceUrl,
    hasBuiltInService: imageServiceHasBuiltIn,
  } = useImageService();
  const { hasCustomClientId: imgurCustomConfigured, hasDefaultClientIds: imgurHasDefaults } =
    useImgurConfig();
  const { items: uploadedGalleryItems } = useUploadedImages();
  const {
    blockedUsers,
    hiddenTopics,
    syncedBlockedMemberIds,
    syncedIgnoredTopicIds,
    blockedMemberProfiles,
  } = useModeration();
  const moderationCount = useMemo(() => {
    const syncedUsernames = new Set(
      syncedBlockedMemberIds
        .map((id) => blockedMemberProfiles[id]?.username?.toLowerCase())
        .filter((name): name is string => Boolean(name)),
    );
    const localOnlyBlockedCount = blockedUsers.filter(
      (u) => !syncedUsernames.has(u.username.toLowerCase()),
    ).length;
    const uniqueHiddenTopicsCount = new Set([
      ...hiddenTopics.map((t) => t.id),
      ...syncedIgnoredTopicIds,
    ]).size;
    return syncedBlockedMemberIds.length + localOnlyBlockedCount + uniqueHiddenTopicsCount;
  }, [
    blockedMemberProfiles,
    blockedUsers,
    hiddenTopics,
    syncedBlockedMemberIds,
    syncedIgnoredTopicIds,
  ]);
  const appVersion = Constants.expoConfig?.version ?? '1.0.0';
  const queryClient = useQueryClient();

  const [switchingToken, setSwitchingToken] = useState<string | null>(null);

  const handleSwitchTokenAccount = async (account: SavedTokenAccount) => {
    if (account.token === token || switchingToken) return;
    void Haptics.selectionAsync();
    setSwitchingToken(account.token);
    try {
      const user = await switchTokenAccount(account);
      toastSuccess(hasToken ? '账号已切换' : 'Token 登录成功', {
        message: user.username,
        iosIcon: 'person.crop.circle.badge.checkmark',
        iosIconColor: colors.brand,
      });
    } catch (err) {
      toastError(
        hasToken ? '切换失败' : '登录失败',
        err instanceof Error ? err.message : '该 Token 可能已失效',
      );
    } finally {
      setSwitchingToken(null);
    }
  };

  const handleRemoveSavedAccount = (account: SavedTokenAccount) => {
    Alert.alert('移除已保存账号', `确定从本机移除 ${account.username} 的 Token 吗？`, [
      { text: '取消', style: 'cancel' },
      {
        text: '移除',
        style: 'destructive',
        onPress: async () => {
          try {
            await removeSavedTokenAccount(account.token);
            void Haptics.selectionAsync();
          } catch {
            toastError('移除失败', '无法更新本机保存的 Token，请重试');
          }
        },
      },
    ]);
  };

  const handleLogoutToken = () => {
    const exit = async (choice: 'keep' | 'remove') => {
      try {
        await logoutToken(choice);
        toastSuccess(choice === 'keep' ? '已退出，Token 已保留在本机' : '已退出并移除本机 Token');
      } catch {
        toastError('退出 Token 失败', '无法更新本机登录信息，请重试');
      }
    };
    const status = hasWebSession ? '退出后仍保持网页登录。' : '退出后将以游客身份浏览。';
    Alert.alert('退出 Token 模式', status + '是否在本机保留当前 Token，方便下次一键登录？', [
      { text: '取消', style: 'cancel' },
      { text: '保留并退出', onPress: () => void exit('keep') },
      { text: '移除并退出', style: 'destructive', onPress: () => void exit('remove') },
    ]);
  };

  const handleLogout = () => {
    Alert.alert('退出登录', '确定要退出当前账号并清除本地登录态与缓存吗？', [
      { text: '取消', style: 'cancel' },
      {
        text: '退出登录',
        style: 'destructive',
        onPress: async () => {
          await logout();
          void Haptics.selectionAsync();
        },
      },
    ]);
  };

  const handleOpenSignin = () => {
    void Haptics.selectionAsync();
    router.push('/web-signin');
  };

  const [cacheSizeLabel, setCacheSizeLabel] = useState<string>(() => {
    const cached = getLastStorageBreakdown();
    return cached ? formatBytes(cached.clearableBytes) : '计算中…';
  });
  const { enabled: autoCheckinEnabled, setEnabled: setAutoCheckinEnabled } =
    useAutoCheckinPreference();
  const { preferences: notifyPrefs } = useNotificationPreferences();
  const notifySummaryLabel = useMemo(() => {
    const active: string[] = [];
    if (notifyPrefs.checkin) active.push('签到');
    if (notifyPrefs.reply) active.push('回复');
    if (notifyPrefs.collect) active.push('收藏');
    if (notifyPrefs.hotTopics) active.push('热帖');
    if (active.length === 0) return '已关闭';
    if (active.length === 4) return '已全部开启';
    return active.join(' · ');
  }, [notifyPrefs.checkin, notifyPrefs.collect, notifyPrefs.hotTopics, notifyPrefs.reply]);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [androidWidgetNodeTitle, setAndroidWidgetNodeTitle] = useState('程序员');
  const currentUpdateLabel = getCurrentUpdateLabel();

  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      let timerId: ReturnType<typeof setTimeout> | null = null;

      if (Platform.OS === 'android') {
        void getNodeTopicsWidgetDefaultNode().then(({ nodeTitle }) => {
          if (!cancelled) {
            setAndroidWidgetNodeTitle(nodeTitle);
          }
        });
      }

      const cached = getLastStorageBreakdown();
      if (cached) {
        setCacheSizeLabel(formatBytes(cached.clearableBytes));
      }

      const rafId = requestAnimationFrame(() => {
        timerId = setTimeout(() => {
          if (cancelled) return;

          void inspectAppStorageAsync(queryClient).then((breakdown) => {
            if (!cancelled) {
              setCacheSizeLabel(formatBytes(breakdown.clearableBytes));
            }
          });
        }, 160);
      });

      return () => {
        cancelled = true;
        cancelAnimationFrame(rafId);
        if (timerId !== null) {
          clearTimeout(timerId);
        }
      };
    }, [queryClient]),
  );

  const handleToggleAutoCheckin = async (nextValue: boolean) => {
    void Haptics.selectionAsync();
    await setAutoCheckinEnabled(nextValue);
  };

  const handleCheckUpdate = async () => {
    if (checkingUpdate) return;
    void Haptics.selectionAsync();
    setCheckingUpdate(true);
    try {
      const outcome = await checkAndFetchOtaUpdate();
      if (outcome.status === 'downloaded') {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        Alert.alert('发现新版本', '最新更新已下载完成，是否立即重启应用生效？', [
          { text: '稍后重启', style: 'cancel' },
          {
            text: '立即重启',
            onPress: () => void reloadToApplyUpdate(),
          },
        ]);
      } else if (outcome.status === 'up_to_date') {
        toastSuccess('当前已是最新版本');
      } else {
        Alert.alert('暂无法检查更新', outcome.reason);
      }
    } catch (err) {
      toastError(err instanceof Error ? err.message : '检查更新失败，请稍后重试');
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleOpenStorage = () => {
    void Haptics.selectionAsync();
    router.push('/storage');
  };

  const quickTokenLoginRow =
    quickLoginAccount && !ENABLE_MULTI_ACCOUNT ? (
      <View style={[styles.savedAccountRow, { borderColor: colors.divider }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`使用 ${quickLoginAccount.username} 的 Token 一键登录`}
          disabled={Boolean(switchingToken)}
          onPress={() => void handleSwitchTokenAccount(quickLoginAccount)}
          style={({ pressed }) => [styles.quickLogin, { opacity: pressed ? 0.65 : 1 }]}
        >
          <Ionicons name="key-outline" size={18} color={colors.brand} />
          <Text style={[typography.body, { flex: 1, color: colors.textPrimary }]} numberOfLines={1}>
            {quickLoginAccount.username}
          </Text>
          {switchingToken ? (
            <ActivityIndicator size="small" color={colors.brand} />
          ) : (
            <Text style={[typography.metadata, { color: colors.brand }]}>一键登录</Text>
          )}
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`移除 ${quickLoginAccount.username} 的本机 Token`}
          disabled={Boolean(switchingToken)}
          onPress={() => handleRemoveSavedAccount(quickLoginAccount)}
          style={styles.removeAccountBtn}
          hitSlop={8}
        >
          <Ionicons name="trash-outline" size={18} color={colors.textSecondary} />
        </Pressable>
      </View>
    ) : null;

  return (
    <SafeScreen>
      <Stack.Screen options={{ title: '设置' }} />
      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.content}
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
      >
        {/* Account / Login Section */}
        <Text
          style={[typography.sectionHeader, styles.sectionTitle, { color: colors.textSecondary }]}
        >
          账号与登录
        </Text>
        <View style={[styles.card, { backgroundColor: colors.card }]}>
          {isAuthenticated ? (
            <View style={styles.loggedInWrap}>
              <View style={styles.userRow}>
                {member?.avatar ? (
                  <Image
                    source={{ uri: member.avatar }}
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
                    <Ionicons name="person" size={22} color={colors.textSecondary} />
                  </View>
                )}
                <View style={styles.userMeta}>
                  <Text style={[typography.navTitle, { color: colors.textPrimary }]}>
                    {member?.username ?? '已登录'}
                  </Text>
                  <Text style={[typography.metadata, { color: colors.brand }]}>
                    {AUTH_MODE_LABEL[authMode]}
                  </Text>
                  {hasToken && tokenInfo?.created ? (
                    <Text style={[typography.metadata, { color: colors.textTertiary }]}>
                      Token 创建于 {formatDate(tokenInfo.created)} • 已用 {tokenInfo.total_used} 次
                    </Text>
                  ) : null}
                </View>
              </View>

              {ENABLE_MULTI_ACCOUNT && savedTokenAccounts.length > 0 ? (
                <>
                  <View style={[styles.divider, { backgroundColor: colors.divider }]} />
                  <Text style={[typography.metadata, { color: colors.textSecondary }]}>
                    已保存的 Token 账号（点击切换）
                  </Text>
                  <View style={styles.savedAccountList}>
                    {savedTokenAccounts.map((acc) => {
                      const isCurrent = acc.token === token;
                      const isSwitching = switchingToken === acc.token;
                      return (
                        <Pressable
                          key={acc.token}
                          disabled={isCurrent || Boolean(switchingToken)}
                          onPress={() => void handleSwitchTokenAccount(acc)}
                          style={({ pressed }) => [
                            styles.savedAccountRow,
                            {
                              backgroundColor: isCurrent
                                ? `${colors.brand}12`
                                : pressed
                                  ? colors.surface2
                                  : 'transparent',
                              borderColor: isCurrent ? colors.brand : colors.divider,
                            },
                          ]}
                        >
                          {acc.avatar ? (
                            <Image
                              source={{ uri: acc.avatar }}
                              style={[styles.savedAvatar, { backgroundColor: colors.surface2 }]}
                              contentFit="cover"
                            />
                          ) : (
                            <View
                              style={[
                                styles.savedAvatar,
                                styles.avatarPlaceholder,
                                { backgroundColor: colors.surface2 },
                              ]}
                            >
                              <Ionicons name="person" size={14} color={colors.textSecondary} />
                            </View>
                          )}
                          <Text
                            style={[
                              typography.body,
                              {
                                color: colors.textPrimary,
                                fontWeight: isCurrent ? '600' : '400',
                                flex: 1,
                              },
                            ]}
                            numberOfLines={1}
                          >
                            {acc.username}
                          </Text>
                          {isSwitching ? (
                            <ActivityIndicator size="small" color={colors.brand} />
                          ) : isCurrent ? (
                            <View style={[styles.currentBadge, { backgroundColor: colors.brand }]}>
                              <Text style={styles.currentBadgeText} allowFontScaling={false}>
                                当前
                              </Text>
                            </View>
                          ) : (
                            <Text style={[typography.metadata, { color: colors.brand }]}>切换</Text>
                          )}
                          <Pressable
                            hitSlop={8}
                            onPress={() => handleRemoveSavedAccount(acc)}
                            accessibilityLabel={`移除 ${acc.username}`}
                            style={({ pressed }) => [
                              styles.removeAccountBtn,
                              { opacity: pressed ? 0.5 : 1 },
                            ]}
                          >
                            <Ionicons name="trash-outline" size={16} color={colors.textTertiary} />
                          </Pressable>
                        </Pressable>
                      );
                    })}
                  </View>
                </>
              ) : null}

              {webSessionExpired ? (
                <Pressable
                  onPress={() => {
                    void Haptics.selectionAsync();
                    router.push({
                      pathname: '/web-signin',
                      params: { mode: 'web' },
                    });
                  }}
                  accessibilityRole="button"
                  accessibilityLabel="网页登录态已过期，点击重新登录"
                  style={({ pressed }) => [
                    styles.webPromptBanner,
                    {
                      backgroundColor: `${colors.alert}12`,
                      borderColor: `${colors.alert}38`,
                      opacity: pressed ? 0.78 : 1,
                    },
                  ]}
                >
                  <View style={[styles.webPromptIcon, { backgroundColor: `${colors.alert}1F` }]}>
                    <Ionicons name="alert-circle-outline" size={16} color={colors.alert} />
                  </View>
                  <View style={styles.webPromptText}>
                    <Text
                      style={[styles.webPromptTitle, { color: colors.textPrimary }]}
                      numberOfLines={1}
                      allowFontScaling={false}
                    >
                      网页登录态已过期
                    </Text>
                    <Text
                      style={[styles.webPromptSubtitle, { color: colors.textSecondary }]}
                      numberOfLines={1}
                      allowFontScaling={false}
                    >
                      签到、发帖、回复等操作需要重新登录网页会话
                    </Text>
                  </View>
                  <View style={[styles.webPromptCta, { backgroundColor: colors.alert }]}>
                    <Text style={styles.webPromptCtaText} allowFontScaling={false}>
                      重新登录
                    </Text>
                  </View>
                </Pressable>
              ) : hasToken && !hasWebSession ? (
                <Pressable
                  onPress={() => {
                    void Haptics.selectionAsync();
                    router.push({
                      pathname: '/web-signin',
                      params: { mode: 'web' },
                    });
                  }}
                  accessibilityRole="button"
                  accessibilityLabel="前往网页登录"
                  style={({ pressed }) => [
                    styles.webPromptBanner,
                    {
                      backgroundColor: `${colors.brand}12`,
                      borderColor: `${colors.brand}38`,
                      opacity: pressed ? 0.78 : 1,
                    },
                  ]}
                >
                  <View style={[styles.webPromptIcon, { backgroundColor: `${colors.brand}1F` }]}>
                    <Ionicons name="globe-outline" size={16} color={colors.brand} />
                  </View>
                  <View style={styles.webPromptText}>
                    <Text
                      style={[styles.webPromptTitle, { color: colors.textPrimary }]}
                      numberOfLines={1}
                      allowFontScaling={false}
                    >
                      未登录网页会话
                    </Text>
                    <Text
                      style={[styles.webPromptSubtitle, { color: colors.textSecondary }]}
                      numberOfLines={1}
                      allowFontScaling={false}
                    >
                      如需发帖、与 V 友互动，请先完成网页登录
                    </Text>
                  </View>
                  <View style={[styles.webPromptCta, { backgroundColor: colors.brand }]}>
                    <Text style={styles.webPromptCtaText} allowFontScaling={false}>
                      去登录
                    </Text>
                  </View>
                </Pressable>
              ) : null}

              {quickTokenLoginRow}
            </View>
          ) : (
            <View style={styles.loginForm}>
              <Pressable
                disabled={Boolean(switchingToken)}
                onPress={handleOpenSignin}
                style={({ pressed }) => [
                  styles.webLoginBtn,
                  {
                    backgroundColor: pressed ? colors.brandPressed : colors.brand,
                  },
                ]}
              >
                <Ionicons name="log-in-outline" size={18} color="#FFFFFF" />
                <Text style={[typography.button, { color: '#FFFFFF' }]}>登录 V2EX</Text>
              </Pressable>

              {quickTokenLoginRow}
            </View>
          )}

          <View style={[styles.divider, { backgroundColor: colors.divider }]} />

          <Pressable
            disabled={Boolean(switchingToken)}
            onPress={() => {
              void Haptics.selectionAsync();
              router.push({ pathname: '/web-signin', params: { mode: 'token' } });
            }}
            accessibilityRole="button"
            accessibilityLabel="API Token"
            style={({ pressed }) => [styles.actionRow, { opacity: pressed ? 0.6 : 1 }]}
          >
            <Ionicons name="key-outline" size={18} color={colors.textSecondary} />
            <Text style={[typography.body, { color: colors.textPrimary, flex: 1 }]}>API Token</Text>
            <Text style={[typography.metadata, { color: colors.textSecondary }]}>
              {hasToken ? '已配置' : '未配置'}
            </Text>
            <Ionicons name="chevron-forward" size={16} color={colors.textTertiary} />
          </Pressable>
        </View>

        {/* Appearance & Reading Preferences */}
        <Text
          style={[typography.sectionHeader, styles.sectionTitle, { color: colors.textSecondary }]}
        >
          外观与个性化
        </Text>
        <View style={[styles.card, { backgroundColor: colors.card }]}>
          <Pressable
            onPress={() => {
              void Haptics.selectionAsync();
              router.push('/appearance');
            }}
            style={({ pressed }) => [styles.actionRow, { opacity: pressed ? 0.6 : 1 }]}
          >
            <Ionicons name="color-palette-outline" size={18} color={colors.textSecondary} />
            <Text style={[typography.body, { color: colors.textPrimary, flex: 1 }]}>
              主题个性化
            </Text>
            <ThemeColorDot color={colors.brand} />
            <Ionicons name="chevron-forward" size={16} color={colors.textTertiary} />
          </Pressable>

          <View style={[styles.divider, { backgroundColor: colors.divider }]} />

          <Pressable
            onPress={() => {
              void Haptics.selectionAsync();
              router.push('/reading');
            }}
            style={({ pressed }) => [styles.actionRow, { opacity: pressed ? 0.6 : 1 }]}
          >
            <Ionicons name="book-outline" size={18} color={colors.textSecondary} />
            <Text style={[typography.body, { color: colors.textPrimary, flex: 1 }]}>
              阅读与排版
            </Text>
            <Ionicons name="chevron-forward" size={16} color={colors.textTertiary} />
          </Pressable>
        </View>

        {/* Features & Services */}
        <Text
          style={[typography.sectionHeader, styles.sectionTitle, { color: colors.textSecondary }]}
        >
          功能与服务
        </Text>
        <View style={[styles.card, { backgroundColor: colors.card }]}>
          <View style={styles.switchRow}>
            <Ionicons name="calendar-outline" size={18} color={colors.textSecondary} />
            <View style={styles.switchMeta}>
              <Text style={[typography.body, { color: colors.textPrimary }]}>自动签到</Text>
              <Text style={[typography.metadata, { color: colors.textTertiary }]}>
                {hasWebSession
                  ? '每日 08:00 后自动领取登录铜币'
                  : '每日 08:00 后自动领取铜币，需先网页登录'}
              </Text>
            </View>
            <Switch
              value={autoCheckinEnabled}
              onValueChange={(val) => void handleToggleAutoCheckin(val)}
              trackColor={{ false: colors.surface2, true: colors.brand }}
              ios_backgroundColor={colors.surface2}
            />
          </View>

          {Platform.OS !== 'web' ? (
            <>
              <View style={[styles.divider, { backgroundColor: colors.divider }]} />

              <Pressable
                onPress={() => {
                  void Haptics.selectionAsync();
                  router.push('/notification-settings');
                }}
                style={({ pressed }) => [styles.actionRow, { opacity: pressed ? 0.6 : 1 }]}
              >
                <Ionicons name="notifications-outline" size={18} color={colors.textSecondary} />
                <Text style={[typography.body, { color: colors.textPrimary, flex: 1 }]}>
                  消息通知
                </Text>
                <Text style={[typography.metadata, { color: colors.textSecondary }]}>
                  {notifySummaryLabel}
                </Text>
                <Ionicons name="chevron-forward" size={16} color={colors.textTertiary} />
              </Pressable>
            </>
          ) : null}

          {Platform.OS === 'android' ? (
            <>
              <View style={[styles.divider, { backgroundColor: colors.divider }]} />

              <Pressable
                onPress={() => {
                  void Haptics.selectionAsync();
                  router.push('/node-widget-config');
                }}
                style={({ pressed }) => [styles.actionRow, { opacity: pressed ? 0.6 : 1 }]}
              >
                <Ionicons name="grid-outline" size={18} color={colors.textSecondary} />
                <Text style={[typography.body, { color: colors.textPrimary, flex: 1 }]}>
                  节点小组件
                </Text>
                <Text style={[typography.metadata, { color: colors.textSecondary }]}>
                  {androidWidgetNodeTitle}
                </Text>
                <Ionicons name="chevron-forward" size={16} color={colors.textTertiary} />
              </Pressable>
            </>
          ) : null}

          <View style={[styles.divider, { backgroundColor: colors.divider }]} />

          <Pressable
            onPress={() => {
              void Haptics.selectionAsync();
              router.push('/image-service');
            }}
            style={({ pressed }) => [styles.actionRow, { opacity: pressed ? 0.6 : 1 }]}
          >
            <Ionicons name="sparkles-outline" size={18} color={colors.textSecondary} />
            <Text style={[typography.body, { color: colors.textPrimary, flex: 1 }]}>生图服务</Text>
            <Text style={[typography.metadata, { color: colors.textSecondary }]}>
              {!imageServiceEnabled
                ? '已关闭'
                : !imageServiceCustom
                  ? imageServiceHasBuiltIn
                    ? '默认服务'
                    : '纯文字模式'
                  : imageServiceUrl
                    ? '自定义'
                    : '自定义 · 未配置'}
            </Text>
            <Ionicons name="chevron-forward" size={16} color={colors.textTertiary} />
          </Pressable>

          {ENABLE_IMAGE_UPLOAD ? (
            <>
              <View style={[styles.divider, { backgroundColor: colors.divider }]} />

              <Pressable
                onPress={() => {
                  void Haptics.selectionAsync();
                  router.push('/imgur-config');
                }}
                style={({ pressed }) => [styles.actionRow, { opacity: pressed ? 0.6 : 1 }]}
              >
                <Ionicons name="cloud-upload-outline" size={18} color={colors.textSecondary} />
                <Text style={[typography.body, { color: colors.textPrimary, flex: 1 }]}>
                  Imgur 图床
                </Text>
                <Text style={[typography.metadata, { color: colors.textSecondary }]}>
                  {imgurCustomConfigured ? '已配置' : imgurHasDefaults ? '默认图床' : '未配置'}
                </Text>
                <Ionicons name="chevron-forward" size={16} color={colors.textTertiary} />
              </Pressable>
            </>
          ) : null}

          {ENABLE_IMAGE_UPLOAD || uploadedGalleryItems.length > 0 ? (
            <>
              <View style={[styles.divider, { backgroundColor: colors.divider }]} />

              <Pressable
                onPress={() => {
                  void Haptics.selectionAsync();
                  router.push('/uploaded-images' as Href);
                }}
                style={({ pressed }) => [styles.actionRow, { opacity: pressed ? 0.6 : 1 }]}
              >
                <Ionicons name="images-outline" size={18} color={colors.textSecondary} />
                <Text style={[typography.body, { color: colors.textPrimary, flex: 1 }]}>
                  已上传图库
                </Text>
                <Text style={[typography.metadata, { color: colors.textSecondary }]}>
                  {uploadedGalleryItems.length > 0 ? `${uploadedGalleryItems.length} 张` : '暂无'}
                </Text>
                <Ionicons name="chevron-forward" size={16} color={colors.textTertiary} />
              </Pressable>
            </>
          ) : null}
        </View>

        {/* Data & Safety */}
        <Text
          style={[typography.sectionHeader, styles.sectionTitle, { color: colors.textSecondary }]}
        >
          数据与安全
        </Text>
        <View style={[styles.card, { backgroundColor: colors.card }]}>
          {Platform.OS === 'ios' && (
            <>
              <Pressable
                onPress={() => {
                  void Haptics.selectionAsync();
                  router.push('/icloud');
                }}
                style={({ pressed }) => [styles.actionRow, { opacity: pressed ? 0.6 : 1 }]}
              >
                <Ionicons name="cloud-outline" size={18} color={colors.textSecondary} />
                <Text style={[typography.body, { color: colors.textPrimary, flex: 1 }]}>
                  iCloud 同步
                </Text>
                <Text style={[typography.metadata, { color: colors.textSecondary }]}>
                  <CloudEnabledLabel />
                </Text>
                <Ionicons name="chevron-forward" size={16} color={colors.textTertiary} />
              </Pressable>
              <View style={[styles.divider, { backgroundColor: colors.divider }]} />
            </>
          )}

          <Pressable
            onPress={() => {
              void Haptics.selectionAsync();
              router.push('/moderation');
            }}
            style={({ pressed }) => [styles.actionRow, { opacity: pressed ? 0.6 : 1 }]}
          >
            <Ionicons name="shield-checkmark-outline" size={18} color={colors.textSecondary} />
            <Text style={[typography.body, { color: colors.textPrimary, flex: 1 }]}>屏蔽管理</Text>
            <Text style={[typography.metadata, { color: colors.textSecondary }]}>
              {moderationCount > 0 ? `${moderationCount} 项` : '无'}
            </Text>
            <Ionicons name="chevron-forward" size={16} color={colors.textTertiary} />
          </Pressable>

          <View style={[styles.divider, { backgroundColor: colors.divider }]} />

          <Pressable
            onPress={handleOpenStorage}
            style={({ pressed }) => [styles.actionRow, { opacity: pressed ? 0.6 : 1 }]}
          >
            <Ionicons name="trash-bin-outline" size={18} color={colors.textSecondary} />
            <Text style={[typography.body, { color: colors.textPrimary, flex: 1 }]}>清理缓存</Text>
            <Text style={[typography.metadata, { color: colors.textSecondary }]}>
              {cacheSizeLabel}
            </Text>
            <Ionicons name="chevron-forward" size={16} color={colors.textTertiary} />
          </Pressable>

          {hasToken && rateLimit ? (
            <>
              <View style={[styles.divider, { backgroundColor: colors.divider }]} />
              <View style={styles.actionRow}>
                <Ionicons name="speedometer-outline" size={18} color={colors.textSecondary} />
                <Text style={[typography.body, { color: colors.textPrimary, flex: 1 }]}>
                  API 剩余配额
                </Text>
                <Text style={[typography.metadata, { color: colors.textSecondary }]}>
                  {rateLimit.remaining} / {rateLimit.limit}（每小时）
                </Text>
              </View>
            </>
          ) : null}
        </View>

        {/* About */}
        <Text
          style={[typography.sectionHeader, styles.sectionTitle, { color: colors.textSecondary }]}
        >
          关于
        </Text>
        <View style={[styles.card, { backgroundColor: colors.card }]}>
          <Pressable
            onPress={() => {
              void Haptics.selectionAsync();
              router.push({ pathname: '/onboarding', params: { source: 'settings' } });
            }}
            style={({ pressed }) => [styles.actionRow, { opacity: pressed ? 0.6 : 1 }]}
          >
            <Ionicons name="compass-outline" size={18} color={colors.textSecondary} />
            <Text style={[typography.body, { color: colors.textPrimary, flex: 1 }]}>新手引导</Text>
            <Text style={[typography.metadata, { color: colors.textSecondary }]}>重新配置</Text>
            <Ionicons name="chevron-forward" size={16} color={colors.textTertiary} />
          </Pressable>

          {ABOUT_LINKS.map(({ title, icon, source, url }) => (
            <Fragment key={url}>
              <View style={[styles.divider, { backgroundColor: colors.divider }]} />
              <Pressable
                accessibilityRole="link"
                accessibilityLabel={`${title}，${source}`}
                onPress={() => {
                  void Haptics.selectionAsync();
                  if (url === APP_STORE_REVIEW_URL) {
                    void Linking.openURL(url).catch(() => toastError('无法打开 App Store'));
                    return;
                  }
                  void openExternalUrl(url);
                }}
                style={({ pressed }) => [styles.actionRow, { opacity: pressed ? 0.6 : 1 }]}
              >
                <Ionicons name={icon} size={18} color={colors.textSecondary} />
                <Text style={[typography.body, { color: colors.textPrimary, flex: 1 }]}>
                  {title}
                </Text>
                <Text style={[typography.metadata, { color: colors.textSecondary }]}>{source}</Text>
                <Ionicons name="open-outline" size={15} color={colors.textTertiary} />
              </Pressable>
            </Fragment>
          ))}

          <View style={[styles.divider, { backgroundColor: colors.divider }]} />

          <Pressable
            onPress={() => {
              void Haptics.selectionAsync();
              router.push({ pathname: '/legal', params: { tab: 'privacy' } });
            }}
            style={({ pressed }) => [styles.actionRow, { opacity: pressed ? 0.6 : 1 }]}
          >
            <Ionicons name="lock-closed-outline" size={18} color={colors.textSecondary} />
            <Text style={[typography.body, { color: colors.textPrimary, flex: 1 }]}>隐私政策</Text>
            <Ionicons name="chevron-forward" size={16} color={colors.textTertiary} />
          </Pressable>

          <View style={[styles.divider, { backgroundColor: colors.divider }]} />

          <Pressable
            onPress={() => {
              void Haptics.selectionAsync();
              router.push({ pathname: '/legal', params: { tab: 'terms' } });
            }}
            style={({ pressed }) => [styles.actionRow, { opacity: pressed ? 0.6 : 1 }]}
          >
            <Ionicons name="document-text-outline" size={18} color={colors.textSecondary} />
            <Text style={[typography.body, { color: colors.textPrimary, flex: 1 }]}>
              用户协议与社区规范
            </Text>
            <Ionicons name="chevron-forward" size={16} color={colors.textTertiary} />
          </Pressable>

          {Platform.OS === 'android' ? (
            <>
              <View style={[styles.divider, { backgroundColor: colors.divider }]} />
              <Pressable
                onPress={() => void handleCheckUpdate()}
                disabled={checkingUpdate}
                style={({ pressed }) => [
                  styles.actionRow,
                  { opacity: pressed || checkingUpdate ? 0.6 : 1 },
                ]}
              >
                <Ionicons name="cloud-download-outline" size={18} color={colors.textSecondary} />
                <Text style={[typography.body, { color: colors.textPrimary, flex: 1 }]}>
                  检查更新
                </Text>
                {checkingUpdate ? (
                  <ActivityIndicator size="small" color={colors.brand} />
                ) : (
                  <Ionicons name="chevron-forward" size={16} color={colors.textTertiary} />
                )}
              </Pressable>
            </>
          ) : null}

          <View style={[styles.divider, { backgroundColor: colors.divider }]} />

          <View style={styles.actionRow}>
            <Ionicons name="information-circle-outline" size={18} color={colors.textSecondary} />
            <Text style={[typography.body, { color: colors.textPrimary, flex: 1 }]}>当前版本</Text>
            <Text style={[typography.metadata, { color: colors.textSecondary }]}>
              v{appVersion}
              {currentUpdateLabel ? ` (${currentUpdateLabel})` : ''}
            </Text>
          </View>
        </View>

        <Text style={[typography.metadata, styles.disclaimerText, { color: colors.textTertiary }]}>
          V2Pal 是独立的非官方第三方 V2EX 社区客户端，与 V2EX 官方无隶属关系。
        </Text>

        {hasToken ? (
          <Pressable
            accessibilityRole="button"
            onPress={handleLogoutToken}
            style={({ pressed }) => [
              styles.bottomLogoutBtn,
              { backgroundColor: colors.card, opacity: pressed ? 0.7 : 1 },
            ]}
          >
            <Ionicons name="key-outline" size={18} color={colors.alert} />
            <Text style={[typography.button, { color: colors.alert }]}>退出 Token</Text>
          </Pressable>
        ) : null}

        {isAuthenticated ? (
          <Pressable
            onPress={handleLogout}
            style={({ pressed }) => [
              styles.bottomLogoutBtn,
              {
                backgroundColor: colors.card,
                opacity: pressed ? 0.7 : 1,
              },
            ]}
          >
            <Ionicons name="log-out-outline" size={18} color={colors.alert} />
            <Text style={[typography.button, { color: colors.alert }]}>退出登录</Text>
          </Pressable>
        ) : null}
      </ScrollView>
    </SafeScreen>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  content: {
    padding: spacing.lg,
    paddingBottom: 40,
  },
  sectionTitle: {
    marginTop: spacing.md,
    marginBottom: spacing.sm,
    marginLeft: spacing.xs,
  },
  card: {
    borderRadius: radius.card,
    padding: spacing.lg,
    gap: spacing.md,
  },
  bottomLogoutBtn: {
    marginTop: spacing.lg,
    height: 48,
    borderRadius: radius.card,
    borderCurve: 'continuous',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
  },
  loggedInWrap: {
    gap: spacing.md,
  },
  webPromptBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: 9,
    borderRadius: radius.md,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
  },
  webPromptIcon: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  webPromptText: {
    flex: 1,
    gap: 1,
  },
  webPromptTitle: {
    fontSize: 13,
    fontWeight: '700',
    lineHeight: 17,
  },
  webPromptSubtitle: {
    fontSize: 11.5,
    lineHeight: 15,
  },
  webPromptCta: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radius.pill,
  },
  webPromptCtaText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '600',
  },
  userRow: {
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
    gap: 2,
  },
  loginForm: {
    gap: spacing.md,
  },
  webLoginBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    height: 44,
    borderRadius: radius.pill,
  },
  input: {
    height: 44,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing.md,
    fontSize: 14,
  },
  tokenInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  tokenInputFlex: {
    flex: 1,
  },
  scanBtn: {
    width: 44,
    height: 44,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  loginActions: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  primaryBtn: {
    flex: 1,
    height: 42,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    height: 42,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  secondaryFullBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 40,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  flexBtn: {
    flex: 1,
  },
  quickLogin: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 28,
  },
  savedAccountList: {
    gap: spacing.xs,
  },
  savedAccountRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
  },
  savedAvatar: {
    width: 28,
    height: 28,
    borderRadius: 14,
  },
  currentBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: radius.pill,
  },
  currentBadgeText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '600',
  },
  removeAccountBtn: {
    padding: 4,
    marginLeft: 2,
  },
  outlineBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 40,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: 4,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: 2,
  },
  switchMeta: {
    flex: 1,
    gap: 2,
  },
  disclaimerText: {
    textAlign: 'center',
    marginTop: spacing.lg,
    paddingHorizontal: spacing.md,
    lineHeight: 18,
  },
});
