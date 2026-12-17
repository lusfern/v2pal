import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import React, { useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { ENABLE_MULTI_ACCOUNT, V2EX_TOKEN_SETTINGS_URL } from '@/api';
import { SigninLegalFooter, signinSharedStyles } from '@/components/signin/SigninSharedUi';
import { useAuth, type SavedTokenAccount } from '@/store/AuthProvider';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing, typography } from '@/theme/tokens';
import { openExternalUrl } from '@/utils/externalLink';
import { isTokenScannerAvailable, scanTokenWithCamera } from '@/utils/tokenScanner';

export function TokenSigninPanel() {
  const { colors } = useAppTheme();
  const { savedTokenAccounts, quickLoginAccount, loginWithToken, switchTokenAccount } = useAuth();

  const tokenInputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const canScanToken = useMemo(() => Platform.OS === 'ios' && isTokenScannerAvailable(), []);

  const [tokenInput, setTokenInput] = useState('');
  const [tokenError, setTokenError] = useState<string | null>(null);
  const [submittingToken, setSubmittingToken] = useState(false);
  const [switchingToken, setSwitchingToken] = useState<string | null>(null);

  const loginAccounts = ENABLE_MULTI_ACCOUNT
    ? savedTokenAccounts
    : quickLoginAccount
      ? [quickLoginAccount]
      : [];
  const tokenBusy = submittingToken || Boolean(switchingToken);

  const verifyAndLoginToken = async (rawToken: string, fromScan = false) => {
    if (tokenBusy) return;
    const trimmed = rawToken.trim();
    if (!trimmed) {
      setTokenError('请先粘贴或扫描 Personal Access Token');
      return;
    }

    setTokenError(null);
    setSubmittingToken(true);
    try {
      await loginWithToken(trimmed);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      router.back();
    } catch (err) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      const reason = err instanceof Error ? err.message : '请检查 Token 是否正确';
      setTokenError(fromScan ? `自动验证失败（${reason}），可直接修改上方明文后重试` : reason);
      setTimeout(() => tokenInputRef.current?.focus(), 80);
    } finally {
      setSubmittingToken(false);
    }
  };

  const handleScanToken = async () => {
    void Haptics.selectionAsync();
    setTokenError(null);
    try {
      const scanned = await scanTokenWithCamera();
      if (scanned) {
        setTokenInput(scanned);
        void Haptics.selectionAsync();
        await verifyAndLoginToken(scanned, true);
      }
    } catch (err) {
      setTokenError(err instanceof Error ? err.message : '当前设备暂不支持相机文字识别');
    }
  };

  const handleSubmitToken = async () => {
    await verifyAndLoginToken(tokenInput, false);
  };

  const handleQuickTokenLogin = async (account: SavedTokenAccount) => {
    if (tokenBusy) return;
    void Haptics.selectionAsync();
    setSwitchingToken(account.token);
    try {
      await switchTokenAccount(account);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      router.back();
    } catch (err) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      Alert.alert('登录失败', err instanceof Error ? err.message : '该 Token 可能已失效');
    } finally {
      setSwitchingToken(null);
    }
  };

  return (
    <KeyboardAvoidingView
      style={signinSharedStyles.formWrap}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        style={signinSharedStyles.formScroll}
        contentContainerStyle={signinSharedStyles.formContent}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      >
        {loginAccounts.length > 0 ? (
          <View
            style={[
              signinSharedStyles.formCard,
              { backgroundColor: colors.card, borderColor: colors.divider },
            ]}
          >
            <Text style={[typography.sectionHeader, { color: colors.textSecondary }]}>
              本机保存的 Token 账号
            </Text>
            <View style={styles.savedList}>
              {loginAccounts.map((acc) => {
                const isBusy = switchingToken === acc.token;
                return (
                  <Pressable
                    key={acc.username}
                    accessibilityRole="button"
                    accessibilityLabel={`使用 ${acc.username} 的 Token 一键登录`}
                    disabled={tokenBusy}
                    onPress={() => void handleQuickTokenLogin(acc)}
                    style={({ pressed }) => [
                      styles.savedRow,
                      {
                        backgroundColor: pressed ? colors.surface2 : 'transparent',
                        borderColor: colors.divider,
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
                      style={[typography.body, { color: colors.textPrimary, flex: 1 }]}
                      numberOfLines={1}
                    >
                      {acc.username}
                    </Text>
                    {isBusy ? (
                      <ActivityIndicator size="small" color={colors.brand} />
                    ) : (
                      <Text style={[typography.metadata, { color: colors.brand }]}>一键登录</Text>
                    )}
                  </Pressable>
                );
              })}
            </View>
          </View>
        ) : null}

        <View
          style={[
            signinSharedStyles.formCard,
            { backgroundColor: colors.card, borderColor: colors.divider },
          ]}
        >
          <Text style={[typography.navTitle, { color: colors.textPrimary }]}>
            官方访问令牌（API Token）
          </Text>
          <Text style={[typography.metadata, { color: colors.textSecondary }]}>
            不绑定也可正常浏览。配置后通过官方 API v2
            加载数据，速度更快更稳，并支持完整分页与提醒管理（注：发新主题仍需账号登录）。
          </Text>

          <View style={styles.tokenInputRow}>
            <TextInput
              ref={tokenInputRef}
              value={tokenInput}
              onChangeText={(text) => {
                setTokenInput(text);
                if (tokenError) setTokenError(null);
              }}
              placeholder={
                canScanToken ? '粘贴或扫描 Personal Access Token' : '粘贴 Personal Access Token'
              }
              placeholderTextColor={colors.textTertiary}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="done"
              onSubmitEditing={() => void handleSubmitToken()}
              style={[
                signinSharedStyles.input,
                styles.tokenInputFlex,
                {
                  backgroundColor: colors.surface2,
                  color: colors.textPrimary,
                  borderColor: tokenError ? colors.alert : colors.divider,
                },
              ]}
            />
            {canScanToken ? (
              <Pressable
                onPress={() => void handleScanToken()}
                disabled={tokenBusy}
                accessibilityRole="button"
                accessibilityLabel="相机扫描识别 Token"
                style={({ pressed }) => [
                  styles.scanBtn,
                  {
                    backgroundColor: colors.surface2,
                    borderColor: colors.divider,
                    opacity: pressed ? 0.65 : 1,
                  },
                ]}
              >
                <Ionicons name="scan-outline" size={20} color={colors.brand} />
              </Pressable>
            ) : null}
          </View>

          {tokenError ? (
            <Text style={[typography.metadata, { color: colors.alert }]}>{tokenError}</Text>
          ) : null}

          <Pressable
            onPress={() => void handleSubmitToken()}
            disabled={tokenBusy}
            style={({ pressed }) => [
              signinSharedStyles.primaryBtn,
              {
                backgroundColor: pressed ? colors.brandPressed : colors.brand,
                opacity: tokenBusy ? 0.7 : 1,
              },
            ]}
          >
            {submittingToken ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <Text style={[typography.button, { color: '#FFFFFF' }]}>验证并登录</Text>
            )}
          </Pressable>

          <Pressable
            onPress={() => void openExternalUrl(V2EX_TOKEN_SETTINGS_URL)}
            style={({ pressed }) => [
              signinSharedStyles.secondaryBtn,
              { borderColor: colors.divider, opacity: pressed ? 0.7 : 1 },
            ]}
          >
            <Ionicons name="open-outline" size={15} color={colors.link} />
            <Text style={[typography.button, { color: colors.link }]}>前往 V2EX 生成 Token</Text>
          </Pressable>
        </View>
      </ScrollView>
      <SigninLegalFooter />
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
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
  savedList: {
    gap: spacing.xs,
  },
  savedRow: {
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
  avatarPlaceholder: {
    alignItems: 'center',
    justifyContent: 'center',
  },
});
