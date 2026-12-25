import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from '@/utils/haptics';
import { Image } from 'expo-image';
import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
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
import { useCloseSignin } from '@/components/signin/useCloseSignin';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing, typography } from '@/theme/tokens';
import { openExternalUrl } from '@/utils/externalLink';
import { isTokenScannerAvailable, scanTokenWithCamera } from '@/utils/tokenScanner';

export function TokenSigninPanel({ onBackToAccount }: { onBackToAccount?: () => void } = {}) {
  const closeSignin = useCloseSignin();
  const { colors } = useAppTheme();
  const { savedTokenAccounts, quickLoginAccount, loginWithToken, switchTokenAccount } = useAuth();

  const tokenInputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const canScanToken = useMemo(() => Platform.OS === 'ios' && isTokenScannerAvailable(), []);

  const [tokenInput, setTokenInput] = useState('');
  const [tokenError, setTokenError] = useState<string | null>(null);
  const [pending, setPending] = useState<'manual' | 'scan' | SavedTokenAccount | null>(null);
  const attemptRef = useRef<symbol | null>(null);

  useLayoutEffect(() => {
    return () => {
      attemptRef.current = null;
    };
  }, []);

  const loginAccounts = ENABLE_MULTI_ACCOUNT
    ? savedTokenAccounts
    : quickLoginAccount
      ? [quickLoginAccount]
      : [];
  const tokenBusy = pending !== null;
  const submittingToken = pending === 'manual' || pending === 'scan';

  const submitToken = async (source: 'manual' | 'scan' | SavedTokenAccount) => {
    if (attemptRef.current) return;
    const attempt = Symbol();
    attemptRef.current = attempt;
    const isActive = () => attemptRef.current === attempt;
    setPending(source);
    setTokenError(null);
    let scanning = source === 'scan';
    try {
      if (source !== 'manual') void Haptics.selectionAsync();
      if (typeof source === 'object') {
        await switchTokenAccount(source, isActive);
      } else {
        let value = tokenInput;
        if (source === 'scan') {
          const scanned = await scanTokenWithCamera();
          if (!isActive() || !scanned) return;
          scanning = false;
          value = scanned;
          setTokenInput(scanned);
          void Haptics.selectionAsync();
        }
        if (!value.trim()) {
          setTokenError('请先粘贴或扫描 Personal Access Token');
          return;
        }
        await loginWithToken(value.trim(), undefined, undefined, isActive);
      }
      if (!isActive()) return;
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      closeSignin();
    } catch (err) {
      if (!isActive()) return;
      if (scanning) {
        setTokenError(err instanceof Error ? err.message : '当前设备暂不支持相机文字识别');
        return;
      }
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      if (typeof source === 'object') {
        Alert.alert('登录失败', err instanceof Error ? err.message : '该 Token 可能已失效');
        return;
      }
      const reason = err instanceof Error ? err.message : '请检查 Token 是否正确';
      setTokenError(
        source === 'scan' ? `自动验证失败（${reason}），可直接修改上方明文后重试` : reason,
      );
      setTimeout(() => tokenInputRef.current?.focus(), 80);
    } finally {
      if (isActive()) {
        attemptRef.current = null;
        setPending(null);
      }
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
                const isBusy = pending === acc;
                return (
                  <Pressable
                    key={acc.username}
                    accessibilityRole="button"
                    accessibilityLabel={`使用 ${acc.username} 的 Token 一键登录`}
                    disabled={tokenBusy}
                    onPress={() => void submitToken(acc)}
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
            可选配置，通过官方接口加载数据。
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
              onSubmitEditing={() => void submitToken('manual')}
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
                onPress={() => void submitToken('scan')}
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
            onPress={() => void submitToken('manual')}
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

        {onBackToAccount ? (
          <Pressable
            onPress={onBackToAccount}
            accessibilityRole="button"
            style={({ pressed }) => [
              signinSharedStyles.webSigninEntryBtn,
              { opacity: pressed ? 0.65 : 1 },
            ]}
          >
            <Ionicons name="arrow-back-outline" size={16} color={colors.textSecondary} />
            <Text style={[typography.button, { color: colors.textSecondary }]}>返回账号登录</Text>
          </Pressable>
        ) : null}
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
