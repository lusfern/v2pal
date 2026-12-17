import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from 'expo-haptics';
import { Stack, useLocalSearchParams } from 'expo-router';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { HeaderToolbar } from '@/components/HeaderToolbar';
import { SafeScreen } from '@/components/SafeScreen';
import { AccountSigninForm } from '@/components/signin/AccountSigninForm';
import { SolanaSigninSection, useSolanaSignin } from '@/components/signin/SolanaSigninSection';
import { TokenSigninPanel } from '@/components/signin/TokenSigninPanel';
import { TwoStepSigninForm } from '@/components/signin/TwoStepSigninForm';
import { useCloseSignin } from '@/components/signin/useCloseSignin';
import { useSigninInfo } from '@/components/signin/useSigninInfo';
import { WebViewSigninPane } from '@/components/signin/WebViewSigninPane';
import { useAuth } from '@/store/AuthProvider';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing } from '@/theme/tokens';

type SigninMode = 'web' | 'token';

export default function SigninScreen() {
  const { colors } = useAppTheme();
  const { isHydrated: isAuthHydrated } = useAuth();
  const closeSignin = useCloseSignin();
  const { mode: initialMode } = useLocalSearchParams<{ mode?: string }>();

  const [mode, setMode] = useState<SigninMode>(initialMode === 'token' ? 'token' : 'web');
  const [showWebView, setShowWebView] = useState(initialMode === 'webview');
  const [twoStepState, setTwoStepState] = useState<{ once: string; signinHost?: string } | null>(
    null,
  );

  // Lifted account form state preserved across 2FA back-navigation and mode switches
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [captchaCode, setCaptchaCode] = useState('');
  const [accountError, setAccountError] = useState<string | null>(null);
  const [submittingAccount, setSubmittingAccount] = useState(false);

  const signinInfoActionsRef = useRef<{
    abort: () => void;
    getSigninHost: () => string | undefined;
  }>({
    abort: () => {},
    getSigninHost: () => undefined,
  });

  const handleClearAccountError = useCallback(() => {
    setAccountError(null);
  }, []);

  const handleSolanaBeforeStart = useCallback(() => {
    signinInfoActionsRef.current.abort();
    setAccountError(null);
  }, []);

  const handleGetSigninHost = useCallback(() => {
    return signinInfoActionsRef.current.getSigninHost();
  }, []);

  const handleRequire2fa = useCallback((payload: { once: string; signinHost?: string }) => {
    setTwoStepState(payload);
  }, []);

  const { phantomInstalled, solanaStage, solanaError, clearSolanaError, handlePhantomLogin } =
    useSolanaSignin({
      isAccountSubmitting: submittingAccount,
      getSigninHost: handleGetSigninHost,
      onBeforeStart: handleSolanaBeforeStart,
      onRequire2fa: handleRequire2fa,
    });

  const {
    signinInfo,
    signinInfoRef,
    isLoadingSigninInfo,
    signinInfoError,
    clearSigninInfoError,
    loadSigninInfo,
    abortSigninInfo,
  } = useSigninInfo({
    enabled:
      isAuthHydrated && mode === 'web' && !showWebView && !twoStepState && solanaStage === null,
    onClearAccountError: handleClearAccountError,
  });

  useEffect(() => {
    signinInfoActionsRef.current = {
      abort: abortSigninInfo,
      getSigninHost: () => signinInfoRef.current?.signinHost,
    };
  }, [abortSigninInfo, signinInfoRef]);

  const handleOpenWebView = () => {
    void Haptics.selectionAsync();
    setShowWebView(true);
  };

  const handleBackToAccountForm = () => {
    void Haptics.selectionAsync();
    if (!signinInfo) {
      clearSigninInfoError();
      setAccountError(null);
    }
    setShowWebView(false);
  };

  const handleBackFrom2fa = () => {
    setTwoStepState(null);
    setCaptchaCode('');
    void loadSigninInfo();
  };

  return (
    <SafeScreen fullWidth={showWebView}>
      <Stack.Screen options={{ title: showWebView ? '网页登录' : '登录 V2EX' }} />

      <HeaderToolbar
        placement="right"
        items={[
          {
            key: 'close',
            label: '关闭',
            sfIcon: 'xmark',
            androidIcon: 'close',
            accessibilityLabel: '关闭登录页',
            onPress: closeSignin,
          },
        ]}
      />

      {showWebView ? (
        <WebViewSigninPane onBackToAccountForm={handleBackToAccountForm} />
      ) : (
        <>
          {/* Mode Switcher: Account Login vs Token Login */}
          <View
            style={[
              styles.modeBar,
              { backgroundColor: colors.card, borderBottomColor: colors.divider },
            ]}
          >
            <View style={[styles.segmented, { backgroundColor: colors.surface2 }]}>
              {(
                [
                  { key: 'web', label: '账号登录', icon: 'person-outline' },
                  { key: 'token', label: 'Token 登录', icon: 'key-outline' },
                ] as const
              ).map((item) => {
                const active = mode === item.key;
                return (
                  <Pressable
                    key={item.key}
                    onPress={() => {
                      if (mode === item.key) return;
                      void Haptics.selectionAsync();
                      if (item.key === 'web' && !signinInfo) {
                        clearSigninInfoError();
                        setAccountError(null);
                      }
                      setMode(item.key);
                    }}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: active }}
                    style={[
                      styles.segmentItem,
                      active && [styles.segmentActive, { backgroundColor: colors.card }],
                    ]}
                  >
                    <Ionicons
                      name={item.icon}
                      size={15}
                      color={active ? colors.brand : colors.textSecondary}
                    />
                    <Text
                      style={[
                        styles.segmentText,
                        { color: active ? colors.textPrimary : colors.textSecondary },
                      ]}
                      allowFontScaling={false}
                    >
                      {item.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          {mode === 'token' ? (
            <TokenSigninPanel />
          ) : twoStepState ? (
            <TwoStepSigninForm
              initialOnce={twoStepState.once}
              signinHost={twoStepState.signinHost}
              onBackToAccount={handleBackFrom2fa}
              onOpenWebView={handleOpenWebView}
            />
          ) : (
            <AccountSigninForm
              signinInfo={signinInfo}
              isLoadingSigninInfo={isLoadingSigninInfo || !isAuthHydrated}
              signinInfoError={signinInfoError}
              loadSigninInfo={loadSigninInfo}
              username={username}
              onChangeUsername={setUsername}
              password={password}
              onChangePassword={setPassword}
              captchaCode={captchaCode}
              onChangeCaptchaCode={setCaptchaCode}
              accountError={accountError}
              onChangeAccountError={setAccountError}
              submittingAccount={submittingAccount}
              onChangeSubmittingAccount={setSubmittingAccount}
              solanaBusy={solanaStage !== null}
              onClearSolanaError={clearSolanaError}
              onRequire2fa={handleRequire2fa}
              onOpenWebView={handleOpenWebView}
              solanaSection={
                <SolanaSigninSection
                  phantomInstalled={phantomInstalled}
                  solanaStage={solanaStage}
                  solanaError={solanaError}
                  submittingAccount={submittingAccount}
                  onLogin={() => void handlePhantomLogin()}
                />
              }
            />
          )}
        </>
      )}
    </SafeScreen>
  );
}

const styles = StyleSheet.create({
  modeBar: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  segmented: {
    flexDirection: 'row',
    padding: 3,
    borderRadius: radius.md,
    gap: 4,
  },
  segmentItem: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 34,
    borderRadius: radius.md - 2,
  },
  segmentActive: {
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.08,
    shadowRadius: 2,
    elevation: 1,
  },
  segmentText: {
    fontSize: 14,
    fontWeight: '600',
  },
});
