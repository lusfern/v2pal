import * as Haptics from '@/utils/haptics';
import React, { useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';

import { auth } from '@/api';
import {
  SigninLegalFooter,
  signinSharedStyles,
  WebSigninEntryButton,
} from '@/components/signin/SigninSharedUi';
import { useAuth } from '@/store/AuthProvider';
import { useCloseSignin } from '@/components/signin/useCloseSignin';
import { useAppTheme } from '@/theme/ThemeProvider';
import { typography } from '@/theme/tokens';

interface TwoStepSigninFormProps {
  initialOnce: string;
  signinHost?: string;
  onBackToAccount: () => void;
  onOpenWebView: () => void;
}

export function TwoStepSigninForm({
  initialOnce,
  signinHost,
  onBackToAccount,
  onOpenWebView,
}: TwoStepSigninFormProps) {
  const closeSignin = useCloseSignin();
  const { colors } = useAppTheme();
  const { loginWithWebSession } = useAuth();

  const [onceOverride, setOnceOverride] = useState<{ base: string; current: string } | null>(null);
  const twoStepOnce = onceOverride?.base === initialOnce ? onceOverride.current : initialOnce;
  const [twoStepCode, setTwoStepCode] = useState('');
  const [twoStepError, setTwoStepError] = useState<string | null>(null);
  const [submitting2fa, setSubmitting2fa] = useState(false);

  const handleSubmit2fa = async () => {
    if (submitting2fa) return;
    const trimmedCode = twoStepCode.trim();
    if (!trimmedCode) {
      setTwoStepError('请输入两步验证码');
      return;
    }

    setTwoStepError(null);
    setSubmitting2fa(true);
    try {
      const result = await auth.twoStepSignin({
        code: trimmedCode,
        once: twoStepOnce,
        signinHost,
      });

      if (!result.ok) {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
        if (result.nextOnce) {
          setOnceOverride({ base: initialOnce, current: result.nextOnce });
        }
        setTwoStepError(result.message);
        return;
      }

      await loginWithWebSession({
        username: result.session.username,
        avatar: result.session.avatar,
        once: result.session.once,
        cookie: result.session.cookie,
      });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      closeSignin();
    } catch (err) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      setTwoStepError(err instanceof Error ? err.message : '两步验证失败，请重试');
    } finally {
      setSubmitting2fa(false);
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
        <View
          style={[
            signinSharedStyles.formCard,
            { backgroundColor: colors.card, borderColor: colors.divider },
          ]}
        >
          <Text style={[typography.navTitle, { color: colors.textPrimary }]}>两步验证</Text>
          <Text style={[typography.metadata, { color: colors.textSecondary }]}>
            你的 V2EX 账号已开启两步验证，请输入 6 位动态验证码继续。
          </Text>

          <TextInput
            value={twoStepCode}
            onChangeText={(text) => {
              setTwoStepCode(text);
              if (twoStepError) setTwoStepError(null);
            }}
            placeholder="请输入 6 位动态验证码"
            placeholderTextColor={colors.textTertiary}
            keyboardType="number-pad"
            textContentType="oneTimeCode"
            autoComplete="one-time-code"
            autoFocus
            returnKeyType="done"
            onSubmitEditing={() => void handleSubmit2fa()}
            style={[
              signinSharedStyles.input,
              {
                backgroundColor: colors.surface2,
                color: colors.textPrimary,
                borderColor: twoStepError ? colors.alert : colors.divider,
              },
            ]}
          />

          {twoStepError ? (
            <Text style={[typography.metadata, { color: colors.alert }]}>{twoStepError}</Text>
          ) : null}

          <Pressable
            onPress={() => void handleSubmit2fa()}
            disabled={submitting2fa}
            style={({ pressed }) => [
              signinSharedStyles.primaryBtn,
              {
                backgroundColor: pressed ? colors.brandPressed : colors.brand,
                opacity: submitting2fa ? 0.7 : 1,
              },
            ]}
          >
            {submitting2fa ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <Text style={[typography.button, { color: '#FFFFFF' }]}>验证并登录</Text>
            )}
          </Pressable>

          <Pressable
            onPress={() => {
              void Haptics.selectionAsync();
              onBackToAccount();
            }}
            style={({ pressed }) => [
              signinSharedStyles.secondaryBtn,
              { borderColor: colors.divider, opacity: pressed ? 0.7 : 1 },
            ]}
          >
            <Text style={[typography.button, { color: colors.textSecondary }]}>
              返回账号密码登录
            </Text>
          </Pressable>

          <Text style={[typography.metadata, { color: colors.textTertiary }]}>
            出于安全考虑，开启两步验证后需每两周输入一次两步验证码。
          </Text>
        </View>

        <WebSigninEntryButton onPress={onOpenWebView} />
      </ScrollView>
      <SigninLegalFooter />
    </KeyboardAvoidingView>
  );
}
