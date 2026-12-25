import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from '@/utils/haptics';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import React, { useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from 'react-native';

import { ENABLE_MULTI_ACCOUNT, useCurrentMember, useTokenInfo } from '@/api';
import { SettingsDivider, SettingsSection } from '@/components/settings/SettingsSectionUi';
import { useAuth, type SavedTokenAccount } from '@/store/AuthProvider';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing, typography } from '@/theme/tokens';
import { formatDate } from '@/utils/format';
import { toastError, toastSuccess } from '@/utils/toast';

const AUTH_MODE_LABEL = {
  hybrid: '网页登录 + API v2 Token（完整模式）',
  token: 'API v2 Token 模式',
  web: '网页会话模式',
  guest: '游客模式（API v1 公开只读）',
} as const;

export function SettingsAccountSection() {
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
  } = useAuth();
  const { data: member } = useCurrentMember();
  const { data: tokenInfo } = useTokenInfo();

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

  const handleOpenSignin = () => {
    void Haptics.selectionAsync();
    router.push('/web-signin');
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
    <SettingsSection title="账号与登录">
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
              <Text style={[typography.navTitle, { color: colors.textPrimary }]} numberOfLines={1}>
                {member?.username ?? '已登录'}
              </Text>
              <Text style={[typography.metadata, { color: colors.brand }]} numberOfLines={1}>
                {AUTH_MODE_LABEL[authMode]}
              </Text>
              {hasToken && tokenInfo?.created ? (
                <Text
                  style={[typography.metadata, { color: colors.textTertiary }]}
                  numberOfLines={1}
                >
                  Token 创建于 {formatDate(tokenInfo.created)} • 已用 {tokenInfo.total_used} 次
                </Text>
              ) : null}
            </View>
            <Pressable
              disabled={Boolean(switchingToken)}
              accessibilityRole="button"
              accessibilityLabel={hasToken ? '管理 API Token' : '配置 API Token'}
              hitSlop={8}
              onPress={() => {
                void Haptics.selectionAsync();
                router.push({ pathname: '/web-signin', params: { mode: 'token' } });
              }}
              style={({ pressed }) => [
                styles.tokenEntryBtn,
                {
                  backgroundColor: hasToken ? `${colors.brand}14` : colors.surface2,
                  borderColor: hasToken ? `${colors.brand}38` : colors.divider,
                  opacity: Boolean(switchingToken) ? 0.5 : pressed ? 0.65 : 1,
                },
              ]}
            >
              <Ionicons
                name="key-outline"
                size={16}
                color={hasToken ? colors.brand : colors.textSecondary}
              />
            </Pressable>
          </View>

          {ENABLE_MULTI_ACCOUNT && savedTokenAccounts.length > 0 ? (
            <>
              <SettingsDivider />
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
    </SettingsSection>
  );
}

export function SettingsLogoutButtons() {
  const { colors } = useAppTheme();
  const { isAuthenticated, hasToken, hasWebSession, logoutToken, logout } = useAuth();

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

  return (
    <>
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
    </>
  );
}

const styles = StyleSheet.create({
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
  tokenEntryBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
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
});
