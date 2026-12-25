import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from '@/utils/haptics';
import { Image } from 'expo-image';
import React, { useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { auth, type SigninInfo } from '@/api';
import {
  SigninLegalFooter,
  signinSharedStyles,
  WebSigninEntryButton,
} from '@/components/signin/SigninSharedUi';
import { useAuth } from '@/store/AuthProvider';
import { useCloseSignin } from '@/components/signin/useCloseSignin';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing, typography } from '@/theme/tokens';

interface AccountSigninFormProps {
  signinInfo: SigninInfo | null;
  isLoadingSigninInfo: boolean;
  signinInfoError: string | null;
  loadSigninInfo: (options?: { keepError?: boolean; forceClearSession?: boolean }) => Promise<void>;
  username: string;
  onChangeUsername: (value: string) => void;
  password: string;
  onChangePassword: (value: string) => void;
  captchaCode: string;
  onChangeCaptchaCode: (value: string) => void;
  accountError: string | null;
  onChangeAccountError: (value: string | null) => void;
  submittingAccount: boolean;
  onChangeSubmittingAccount: (value: boolean) => void;
  solanaBusy: boolean;
  solanaSection: React.ReactNode;
  onClearSolanaError: () => void;
  onRequire2fa: (payload: { once: string; signinHost?: string }) => void;
  onOpenWebView: () => void;
  onOpenTokenSignin: () => void;
}

export function AccountSigninForm({
  signinInfo,
  isLoadingSigninInfo,
  signinInfoError,
  loadSigninInfo,
  username,
  onChangeUsername,
  password,
  onChangePassword,
  captchaCode,
  onChangeCaptchaCode,
  accountError,
  onChangeAccountError,
  submittingAccount,
  onChangeSubmittingAccount,
  solanaBusy,
  solanaSection,
  onClearSolanaError,
  onRequire2fa,
  onOpenWebView,
  onOpenTokenSignin,
}: AccountSigninFormProps) {
  const closeSignin = useCloseSignin();
  const { colors } = useAppTheme();
  const { loginWithWebSession } = useAuth();

  const passwordInputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const captchaInputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const [showPassword, setShowPassword] = useState(false);

  const handleRefreshCaptcha = () => {
    if (isLoadingSigninInfo) return;
    void Haptics.selectionAsync();
    onChangeCaptchaCode('');
    void loadSigninInfo();
  };

  const handleSubmitAccount = async () => {
    if (submittingAccount || isLoadingSigninInfo) return;

    const trimmedUser = username.trim();
    const trimmedCode = captchaCode.trim();

    if (!trimmedUser) {
      onChangeAccountError('请输入用户名或电子邮箱地址');
      return;
    }
    if (!password) {
      onChangeAccountError('请输入密码');
      return;
    }
    if (!trimmedCode) {
      onChangeAccountError('请输入图形验证码');
      captchaInputRef.current?.focus();
      return;
    }
    if (
      !signinInfo ||
      !signinInfo.once ||
      !signinInfo.usernameField ||
      !signinInfo.passwordField ||
      !signinInfo.codeField
    ) {
      onChangeAccountError('登录验证码尚未就绪，正在重新加载');
      void loadSigninInfo({ keepError: true });
      return;
    }

    onChangeAccountError(null);
    onClearSolanaError();
    onChangeSubmittingAccount(true);
    try {
      const result = await auth.signin({
        username: trimmedUser,
        password,
        code: trimmedCode,
        once: signinInfo.once,
        next: signinInfo.next,
        usernameField: signinInfo.usernameField,
        passwordField: signinInfo.passwordField,
        codeField: signinInfo.codeField,
        signinHost: signinInfo.signinHost,
      });

      if (result.requires2fa) {
        void Haptics.selectionAsync();
        onRequire2fa({ once: result.once, signinHost: result.signinHost });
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
      onChangeAccountError(err instanceof Error ? err.message : '登录失败，请重试');
      onChangeCaptchaCode('');
      void loadSigninInfo({ keepError: true });
    } finally {
      onChangeSubmittingAccount(false);
    }
  };

  if (Platform.OS === 'web') {
    return (
      <View style={[signinSharedStyles.webFallback, { backgroundColor: colors.canvas, gap: spacing.md }]}>
        <Text style={[typography.body, { color: colors.textSecondary, textAlign: 'center' }]}>
          Web 预览环境受浏览器跨域限制不支持账号直连登录，可在 iOS / Android 客户端中使用账号登录，或改用 API Token。
        </Text>
        <Pressable
          onPress={onOpenTokenSignin}
          accessibilityRole="button"
          style={({ pressed }) => [
            signinSharedStyles.secondaryBtn,
            {
              borderColor: colors.divider,
              paddingHorizontal: spacing.lg,
              opacity: pressed ? 0.7 : 1,
            },
          ]}
        >
          <Ionicons name="key-outline" size={15} color={colors.link} />
          <Text style={[typography.button, { color: colors.link }]}>使用 API Token</Text>
        </Pressable>
      </View>
    );
  }

  if (signinInfo?.alreadyLoggedIn) {
    return (
      <View style={signinSharedStyles.formWrap}>
        <ScrollView
          style={signinSharedStyles.formScroll}
          contentContainerStyle={signinSharedStyles.formContent}
          keyboardShouldPersistTaps="handled"
        >
          <View
            style={[
              signinSharedStyles.formCard,
              { backgroundColor: colors.card, borderColor: colors.divider },
            ]}
          >
            <Text style={[typography.largeTitle, { color: colors.textPrimary }]}>
              当前网页会话有效
            </Text>
            <Text style={[typography.body, { color: colors.textSecondary }]}>
              {`账号「${signinInfo.alreadyLoggedInUsername || '当前账号'}」已处于网页登录状态，无需重新登录。`}
            </Text>

            <Pressable
              onPress={() => {
                void Haptics.selectionAsync();
                closeSignin();
              }}
              style={({ pressed }) => [
                signinSharedStyles.primaryBtn,
                {
                  backgroundColor: pressed ? colors.brandPressed : colors.brand,
                },
              ]}
            >
              <Text style={[typography.button, { color: '#FFFFFF' }]}>返回</Text>
            </Pressable>

            <Pressable
              onPress={() => {
                void Haptics.selectionAsync();
                void loadSigninInfo({ forceClearSession: true });
              }}
              disabled={isLoadingSigninInfo}
              style={({ pressed }) => [
                signinSharedStyles.secondaryBtn,
                {
                  borderColor: colors.divider,
                  opacity: pressed || isLoadingSigninInfo ? 0.65 : 1,
                },
              ]}
            >
              {isLoadingSigninInfo ? (
                <ActivityIndicator size="small" color={colors.textSecondary} />
              ) : (
                <Text style={[typography.button, { color: colors.textSecondary }]}>
                  退出当前会话并切换账号
                </Text>
              )}
            </Pressable>
          </View>

          <View style={styles.secondaryEntries}>
          <WebSigninEntryButton onPress={onOpenWebView} />
          <View style={[styles.secondaryDivider, { backgroundColor: colors.divider }]} />
          <Pressable
            onPress={onOpenTokenSignin}
            accessibilityRole="button"
            style={({ pressed }) => [
              signinSharedStyles.webSigninEntryBtn,
              { opacity: pressed ? 0.65 : 1 },
            ]}
          >
            <Ionicons name="key-outline" size={15} color={colors.textSecondary} />
            <Text style={[typography.button, { color: colors.textSecondary }]}>API Token</Text>
          </Pressable>
        </View>
        </ScrollView>
        <SigninLegalFooter />
      </View>
    );
  }

  if (signinInfo?.formUnavailable || signinInfo?.isRateLimited) {
    return (
      <View style={signinSharedStyles.formWrap}>
        <ScrollView
          style={signinSharedStyles.formScroll}
          contentContainerStyle={signinSharedStyles.formContent}
          keyboardShouldPersistTaps="handled"
        >
          <View
            style={[
              signinSharedStyles.formCard,
              { backgroundColor: colors.card, borderColor: colors.divider },
            ]}
          >
            <Text style={[typography.largeTitle, { color: colors.textPrimary }]}>
              {signinInfo.isRateLimited ? '登录受限' : '暂无法加载登录表单'}
            </Text>
            <Text style={[typography.body, { color: colors.textSecondary }]}>
              {signinInfo.problem || '未能从 V2EX 登录页获取到完整的表单或验证码，请稍后重试。'}
            </Text>
            <Text style={[typography.metadata, { color: colors.textSecondary }]}>
              你可以点击下方重试，或使用底部「网页登录」。
            </Text>

            <Pressable
              onPress={() => void loadSigninInfo()}
              disabled={isLoadingSigninInfo}
              style={({ pressed }) => [
                signinSharedStyles.primaryBtn,
                {
                  backgroundColor: pressed ? colors.brandPressed : colors.brand,
                  opacity: isLoadingSigninInfo ? 0.7 : 1,
                },
              ]}
            >
              {isLoadingSigninInfo ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Text style={[typography.button, { color: '#FFFFFF' }]}>重试</Text>
              )}
            </Pressable>

            {solanaSection}
          </View>

          <View style={styles.secondaryEntries}>
          <WebSigninEntryButton onPress={onOpenWebView} />
          <View style={[styles.secondaryDivider, { backgroundColor: colors.divider }]} />
          <Pressable
            onPress={onOpenTokenSignin}
            accessibilityRole="button"
            style={({ pressed }) => [
              signinSharedStyles.webSigninEntryBtn,
              { opacity: pressed ? 0.65 : 1 },
            ]}
          >
            <Ionicons name="key-outline" size={15} color={colors.textSecondary} />
            <Text style={[typography.button, { color: colors.textSecondary }]}>API Token</Text>
          </Pressable>
        </View>
        </ScrollView>
        <SigninLegalFooter />
      </View>
    );
  }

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
          <View style={styles.fieldGroup}>
            <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>用户名</Text>
            <TextInput
              value={username}
              onChangeText={(text) => {
                onChangeUsername(text);
                if (accountError) onChangeAccountError(null);
              }}
              placeholder="用户名或电子邮箱地址"
              placeholderTextColor={colors.textTertiary}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="email-address"
              textContentType="username"
              autoComplete="username"
              returnKeyType="next"
              onSubmitEditing={() => passwordInputRef.current?.focus()}
              style={[
                signinSharedStyles.input,
                {
                  backgroundColor: colors.surface2,
                  color: colors.textPrimary,
                  borderColor: colors.divider,
                },
              ]}
            />
          </View>

          <View style={styles.fieldGroup}>
            <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>密码</Text>
            <View style={styles.passwordWrap}>
              <TextInput
                ref={passwordInputRef}
                value={password}
                onChangeText={(text) => {
                  onChangePassword(text);
                  if (accountError) onChangeAccountError(null);
                }}
                placeholder="请输入密码"
                placeholderTextColor={colors.textTertiary}
                secureTextEntry={!showPassword}
                autoCapitalize="none"
                autoCorrect={false}
                textContentType="password"
                autoComplete="password"
                returnKeyType="next"
                onSubmitEditing={() => captchaInputRef.current?.focus()}
                style={[
                  signinSharedStyles.input,
                  styles.passwordInput,
                  {
                    backgroundColor: colors.surface2,
                    color: colors.textPrimary,
                    borderColor: colors.divider,
                  },
                ]}
              />
              <Pressable
                onPress={() => setShowPassword((prev) => !prev)}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel={showPassword ? '隐藏密码' : '显示密码'}
                style={styles.passwordEyeBtn}
              >
                <Ionicons
                  name={showPassword ? 'eye-off-outline' : 'eye-outline'}
                  size={18}
                  color={colors.textSecondary}
                />
              </Pressable>
            </View>
          </View>

          <View style={styles.fieldGroup}>
            <View style={styles.captchaLabelRow}>
              <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>
                你是机器人吗？
              </Text>
              <Pressable
                onPress={handleRefreshCaptcha}
                disabled={isLoadingSigninInfo}
                hitSlop={8}
                style={({ pressed }) => [
                  styles.captchaRefreshInline,
                  { opacity: pressed || isLoadingSigninInfo ? 0.5 : 1 },
                ]}
              >
                <Ionicons name="refresh-outline" size={14} color={colors.link} />
                <Text style={[typography.metadata, { color: colors.link }]}>换一张</Text>
              </Pressable>
            </View>

            <Pressable
              onPress={handleRefreshCaptcha}
              disabled={isLoadingSigninInfo}
              accessibilityRole="button"
              accessibilityLabel="点击刷新验证码图片"
              style={({ pressed }) => [
                styles.captchaBox,
                {
                  backgroundColor: colors.surface2,
                  borderColor: signinInfoError ? colors.alert : colors.divider,
                  opacity: pressed ? 0.85 : 1,
                },
              ]}
            >
              {signinInfo?.captchaDataUri ? (
                <>
                  <Image
                    source={{ uri: signinInfo.captchaDataUri }}
                    style={styles.captchaImage}
                    contentFit="contain"
                    cachePolicy="none"
                  />
                  {isLoadingSigninInfo ? (
                    <View
                      style={[
                        StyleSheet.absoluteFill,
                        styles.captchaOverlay,
                        { backgroundColor: `${colors.surface2}B8` },
                      ]}
                    >
                      <ActivityIndicator size="small" color={colors.brand} />
                    </View>
                  ) : null}
                </>
              ) : isLoadingSigninInfo ? (
                <View style={styles.captchaPlaceholder}>
                  <ActivityIndicator size="small" color={colors.brand} />
                  <Text style={[typography.metadata, { color: colors.textSecondary }]}>
                    正在加载验证码...
                  </Text>
                </View>
              ) : (
                <View style={styles.captchaPlaceholder}>
                  <Ionicons name="refresh-circle-outline" size={20} color={colors.alert} />
                  <Text
                    style={[
                      typography.metadata,
                      { color: colors.alert, textAlign: 'center', paddingHorizontal: spacing.sm },
                    ]}
                    numberOfLines={2}
                  >
                    {signinInfoError || '验证码加载失败，点击重试'}
                  </Text>
                </View>
              )}
            </Pressable>

            <TextInput
              ref={captchaInputRef}
              value={captchaCode}
              onChangeText={(text) => {
                onChangeCaptchaCode(text);
                if (accountError) onChangeAccountError(null);
              }}
              placeholder="请输入上图中的验证码，点击图片可更换"
              placeholderTextColor={colors.textTertiary}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="done"
              onSubmitEditing={() => void handleSubmitAccount()}
              style={[
                signinSharedStyles.input,
                {
                  backgroundColor: colors.surface2,
                  color: colors.textPrimary,
                  borderColor: accountError ? colors.alert : colors.divider,
                },
              ]}
            />
          </View>

          {accountError ? (
            <View
              style={[
                signinSharedStyles.errorBox,
                {
                  backgroundColor: `${colors.alert}14`,
                  borderColor: `${colors.alert}40`,
                },
              ]}
            >
              <Text
                style={[typography.metadata, signinSharedStyles.errorText, { color: colors.alert }]}
              >
                {accountError}
              </Text>
            </View>
          ) : null}

          <Pressable
            onPress={() => void handleSubmitAccount()}
            disabled={submittingAccount || isLoadingSigninInfo || !signinInfo || solanaBusy}
            style={({ pressed }) => [
              signinSharedStyles.primaryBtn,
              {
                backgroundColor: pressed ? colors.brandPressed : colors.brand,
                opacity:
                  submittingAccount || isLoadingSigninInfo || !signinInfo || solanaBusy ? 0.7 : 1,
              },
            ]}
          >
            {submittingAccount ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <Text style={[typography.button, { color: '#FFFFFF' }]}>登录</Text>
            )}
          </Pressable>

          {solanaSection}
        </View>

        <View style={styles.secondaryEntries}>
          <WebSigninEntryButton onPress={onOpenWebView} />
          <View style={[styles.secondaryDivider, { backgroundColor: colors.divider }]} />
          <Pressable
            onPress={onOpenTokenSignin}
            accessibilityRole="button"
            style={({ pressed }) => [
              signinSharedStyles.webSigninEntryBtn,
              { opacity: pressed ? 0.65 : 1 },
            ]}
          >
            <Ionicons name="key-outline" size={15} color={colors.textSecondary} />
            <Text style={[typography.button, { color: colors.textSecondary }]}>API Token</Text>
          </Pressable>
        </View>
      </ScrollView>
      <SigninLegalFooter />
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  fieldGroup: {
    gap: spacing.xs,
  },
  fieldLabel: {
    fontSize: 13,
    fontWeight: '600',
  },
  passwordWrap: {
    position: 'relative',
    justifyContent: 'center',
  },
  passwordInput: {
    paddingRight: 42,
  },
  passwordEyeBtn: {
    position: 'absolute',
    right: spacing.md,
    height: '100%',
    justifyContent: 'center',
  },
  captchaLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  captchaRefreshInline: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  captchaBox: {
    width: '100%',
    aspectRatio: 4,
    minHeight: 74,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.xs,
  },
  captchaImage: {
    width: '100%',
    height: '100%',
  },
  captchaOverlay: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  captchaPlaceholder: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.md,
  },
  secondaryEntries: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.lg,
    marginTop: spacing.xs,
  },
  secondaryDivider: {
    width: StyleSheet.hairlineWidth,
    height: 14,
    marginTop: spacing.xs,
  },
});
