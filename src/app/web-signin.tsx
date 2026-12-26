import * as Haptics from '@/utils/haptics';
import { useObserve } from 'expo-observe';
import { Stack, useLocalSearchParams } from 'expo-router';
import React, { useCallback, useEffect, useRef, useState } from 'react';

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

type SigninMode = 'web' | 'token';

export default function SigninScreen() {
  const { isHydrated: isAuthHydrated } = useAuth();
  const { markInteractive } = useObserve();
  const closeSignin = useCloseSignin();
  const { mode: initialMode } = useLocalSearchParams<{ mode?: string }>();

  useEffect(() => {
    if (!isAuthHydrated) return;
    markInteractive();
  }, [isAuthHydrated, markInteractive]);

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

  const handleOpenTokenSignin = () => {
    void Haptics.selectionAsync();
    setMode('token');
  };

  const handleBackToAccountFromToken = () => {
    void Haptics.selectionAsync();
    if (!signinInfo) {
      clearSigninInfoError();
      setAccountError(null);
    }
    setMode('web');
  };

  const handleBackFrom2fa = () => {
    setTwoStepState(null);
    setCaptchaCode('');
    void loadSigninInfo();
  };

  const screenTitle = showWebView ? '网页登录' : mode === 'token' ? 'API Token' : '登录 V2EX';

  return (
    <SafeScreen fullWidth={showWebView}>
      <Stack.Screen options={{ title: screenTitle }} />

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
      ) : mode === 'token' ? (
        <TokenSigninPanel
          onBackToAccount={initialMode === 'token' ? undefined : handleBackToAccountFromToken}
        />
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
          onOpenTokenSignin={handleOpenTokenSignin}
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
    </SafeScreen>
  );
}
