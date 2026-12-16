import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { WebView, type WebViewMessageEvent, type WebViewProps } from 'react-native-webview';
import type { ShouldStartLoadRequest } from 'react-native-webview/lib/WebViewTypes';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  auth,
  buildSolanaSiwsMessage,
  ENABLE_MULTI_ACCOUNT,
  V2EX_TOKEN_SETTINGS_URL,
  type SigninInfo,
} from '@/api';
import { HeaderToolbar } from '@/components/HeaderToolbar';
import { SafeScreen } from '@/components/SafeScreen';
import {
  cancelPendingPhantomRequest,
  connectPhantom,
  isPhantomInstalled,
  PHANTOM_APP_STORE_URL,
  PHANTOM_PLAY_STORE_URL,
  PhantomWalletError,
  signMessageWithPhantom,
} from '@/services/solana/phantom';
import { useAuth, type SavedTokenAccount } from '@/store/AuthProvider';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing, typography } from '@/theme/tokens';
import { openExternalUrl } from '@/utils/externalLink';
import { normalizeAvatarUrl } from '@/utils/format';
import { isTokenScannerAvailable, scanTokenWithCamera } from '@/utils/tokenScanner';

type SigninMode = 'web' | 'token';
type SigninNavigationDecision = 'allow' | 'block_signup' | 'block_google' | 'block_other';
type SolanaLoginStage = 'connecting' | 'nonce' | 'signing' | 'verifying';

const SOLANA_STAGE_LABELS: Record<SolanaLoginStage, string> = {
  connecting: '正在连接 Phantom 钱包...',
  nonce: '正在获取签名凭证...',
  signing: '请在 Phantom 中确认签名...',
  verifying: '正在验证钱包登录...',
};

const WEBVIEW_ORIGIN_WHITELIST = ['https://*', 'about:*', 'blob:*', 'data:*'];

const BLOCKED_V2EX_PAID_PATHS = ['/pro', '/balance', '/pay', '/donate', '/advertise'];

function isCloudflareHost(hostname: string): boolean {
  return hostname === 'challenges.cloudflare.com' || hostname.endsWith('.cloudflare.com');
}

function isV2exHost(hostname: string): boolean {
  return hostname === 'v2ex.com' || hostname.endsWith('.v2ex.com');
}

function classifySigninRequest(rawUrl: string, isTopFrame: boolean): SigninNavigationDecision {
  const trimmed = rawUrl.trim();
  if (!trimmed) return 'block_other';

  const lower = trimmed.toLowerCase();
  if (lower.startsWith('about:') || lower.startsWith('blob:') || lower.startsWith('data:')) {
    return 'allow';
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return 'block_other';
  }

  if (parsed.protocol !== 'https:') {
    return 'block_other';
  }

  const hostname = parsed.hostname.toLowerCase();
  const pathname = parsed.pathname.toLowerCase();

  if (!isTopFrame) {
    if (isCloudflareHost(hostname) || isV2exHost(hostname)) {
      return 'allow';
    }
    return 'block_other';
  }

  if (
    hostname === 'accounts.google.com' ||
    hostname.endsWith('.google.com') ||
    (pathname.startsWith('/auth/') && !pathname.startsWith('/auth/solana')) ||
    pathname.startsWith('/oauth/') ||
    pathname.startsWith('/google')
  ) {
    return 'block_google';
  }

  if (isV2exHost(hostname)) {
    if (pathname.startsWith('/signup')) {
      return 'block_signup';
    }
    if (BLOCKED_V2EX_PAID_PATHS.some((prefix) => pathname.startsWith(prefix))) {
      return 'block_other';
    }
    return 'allow';
  }

  if (isCloudflareHost(hostname)) {
    return 'allow';
  }

  return 'block_other';
}

const SIGNIN_CLEANUP_JS = `
(function() {
  try {
    if (window !== window.top) return;
    if (window.location.protocol !== 'https:') return;
    var host = (window.location.hostname || '').toLowerCase();
    if (host !== 'v2ex.com' && !host.endsWith('.v2ex.com')) return;
    var path = (window.location.pathname || '').toLowerCase();
    if (path.indexOf('/signin') !== 0) return;

    var styleId = 'v2pal-signin-cleanup';
    if (!document.getElementById(styleId)) {
      var style = document.createElement('style');
      style.id = styleId;
      style.textContent = [
        'a[href^="/signup"]',
        'a[href^="/pro"]',
        'a[href^="/auth/"]',
        'a[href*="/oauth/"]',
        'a[href*="google"]',
        'a[href*="accounts.google.com"]',
        '#signin_google',
        '.google-signin',
        '.oauth-login'
      ].join(', ') + ' { display: none !important; }';
      (document.head || document.documentElement).appendChild(style);
    }
  } catch (e) {}
})();
true;
`;

function isTrustedV2exUrl(rawUrl?: string): boolean {
  if (!rawUrl) return false;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const hostname = parsed.hostname.toLowerCase();
    return hostname === 'v2ex.com' || hostname.endsWith('.v2ex.com');
  } catch {
    return false;
  }
}

function buildDetectLoginJs(secret: string): string {
  return `
(function() {
  try {
    if (window !== window.top) return;
    if (window.location.protocol !== 'https:') return;
    var host = (window.location.hostname || '').toLowerCase();
    if (host !== 'v2ex.com' && !host.endsWith('.v2ex.com')) return;

    var secret = ${JSON.stringify(secret)};
    var path = window.location.pathname || '';
    var titleText = document.title || '';
    var bodyText = (document.body && document.body.innerText) || '';
    var has2faForm = Boolean(document.querySelector('form[action*="/2fa"], input[name="code"]'));
    var isCloudflarePage =
      titleText.indexOf('Just a moment') !== -1 ||
      Boolean(
        document.querySelector(
          '#challenge-running, #cf-wrapper, iframe[src*="challenges.cloudflare.com"]'
        )
      );
    var isAuthStepPage =
      isCloudflarePage ||
      path.indexOf('/signin') === 0 ||
      path.indexOf('/2fa') === 0 ||
      path.indexOf('/cdn-cgi/') === 0 ||
      titleText.indexOf('两步验证') !== -1 ||
      has2faForm ||
      bodyText.indexOf('请输入两步验证码') !== -1;

    if (isAuthStepPage) {
      window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'status', secret: secret, loggedIn: false }));
      return;
    }

    var signoutLink = document.querySelector('a[href*="/signout"]');
    var isLoggedIn = Boolean(signoutLink);
    if (!isLoggedIn) {
      window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'status', secret: secret, loggedIn: false }));
      return;
    }

    var memberLink =
      document.querySelector('#Top a[href^="/member/"]') ||
      document.querySelector('a.top[href^="/member/"]') ||
      document.querySelector('span.bigger a[href^="/member/"]') ||
      document.querySelector('a[href^="/member/"]');

    var username = '';
    if (memberLink) {
      var href = memberLink.getAttribute('href') || '';
      var match = href.match(/^\\/member\\/([^\\/#?]+)/);
      if (match) username = match[1];
    }

    var avatarEl = document.querySelector('img.avatar');
    var avatar = avatarEl ? avatarEl.getAttribute('src') : '';

    var once = '';
    if (signoutLink) {
      var signoutHref = signoutLink.getAttribute('href') || '';
      var onceMatch = signoutHref.match(/once=(\\d+)/);
      if (onceMatch) once = onceMatch[1];
    }
    if (!once) {
      var onceInput = document.querySelector('input[name="once"]');
      if (onceInput) once = onceInput.value || '';
    }

    window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify({
      type: 'status',
      secret: secret,
      loggedIn: true,
      username: username,
      avatar: avatar,
      once: once
    }));
  } catch (e) {
    window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'error', secret: ${JSON.stringify(secret)}, message: String(e) }));
  }
})();
true;
`;
}

export default function SigninScreen() {
  const { colors } = useAppTheme();
  const insets = useSafeAreaInsets();
  const {
    host,
    savedTokenAccounts,
    quickLoginAccount,
    loginWithWebSession,
    loginWithToken,
    switchTokenAccount,
  } = useAuth();
  const webViewRef = useRef<WebView<WebViewProps>>(null);
  const passwordInputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const captchaInputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const tokenInputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const completedRef = useRef(false);
  const isMountedRef = useRef(true);
  const visitedSigninFormRef = useRef(false);
  const manualCheckRef = useRef(false);
  const staleSessionPromptedRef = useRef(false);
  const signingOutStaleWebViewRef = useRef(false);
  const lastBlockedAlertAtRef = useRef(0);
  const signinInfoReqIdRef = useRef(0);
  const signinInfoRef = useRef<SigninInfo | null>(null);
  const signinInfoAbortRef = useRef<AbortController | null>(null);
  const bridgeSecretRef = useRef('');
  const getBridgeSecret = useCallback(() => {
    if (!bridgeSecretRef.current) {
      bridgeSecretRef.current = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
    }
    return bridgeSecretRef.current;
  }, []);
  const currentWebUrlRef = useRef(`${host}/signin`);
  const canScanToken = useMemo(() => Platform.OS === 'ios' && isTokenScannerAvailable(), []);

  const { mode: initialMode } = useLocalSearchParams<{ mode?: string }>();
  const [mode, setMode] = useState<SigninMode>(initialMode === 'token' ? 'token' : 'web');
  const [showWebView, setShowWebView] = useState(initialMode === 'webview');

  // Native form signin state (liaoliao666/v2ex servicies/auth.ts style)
  const [signinInfo, setSigninInfo] = useState<SigninInfo | null>(null);
  const [loadingSigninInfo, setLoadingSigninInfo] = useState(false);
  const [signinInfoError, setSigninInfoError] = useState<string | null>(null);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [captchaCode, setCaptchaCode] = useState('');
  const [accountError, setAccountError] = useState<string | null>(null);
  const [submittingAccount, setSubmittingAccount] = useState(false);

  // Solana (Phantom) SIWS login state
  const [phantomInstalled, setPhantomInstalled] = useState(false);
  const [solanaStage, setSolanaStage] = useState<SolanaLoginStage | null>(null);
  const [solanaError, setSolanaError] = useState<string | null>(null);

  // 2FA state
  const [twoStepOnce, setTwoStepOnce] = useState('');
  const [twoStepHost, setTwoStepHost] = useState<string | undefined>(undefined);
  const [twoStepCode, setTwoStepCode] = useState('');
  const [twoStepError, setTwoStepError] = useState<string | null>(null);
  const [submitting2fa, setSubmitting2fa] = useState(false);

  // Fallback WebView state
  const [webViewKey, setWebViewKey] = useState(0);
  const [loadingWebView, setLoadingWebView] = useState(true);
  const [completingWebView, setCompletingWebView] = useState(false);

  // Token login state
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

  const signinUrl = `${host}/signin`;

  const loadSigninInfo = useCallback(
    async (options?: { keepError?: boolean; forceClearSession?: boolean }) => {
      if (Platform.OS === 'web') return;
      signinInfoAbortRef.current?.abort();
      const controller = new AbortController();
      signinInfoAbortRef.current = controller;
      const reqId = ++signinInfoReqIdRef.current;
      setLoadingSigninInfo(true);
      setSigninInfoError(null);
      if (!options?.keepError) {
        setAccountError(null);
      }

      try {
        const info = await auth.signinInfo({
          forceClearSession: options?.forceClearSession,
          signal: controller.signal,
        });
        if (controller.signal.aborted || reqId !== signinInfoReqIdRef.current) return;
        signinInfoRef.current = info;
        setSigninInfo(info);
      } catch (err) {
        if (controller.signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
          return;
        }
        if (reqId !== signinInfoReqIdRef.current) return;
        setSigninInfoError(
          err instanceof Error ? err.message : '加载登录验证码失败，请重试或使用底部网页登录',
        );
      } finally {
        if (signinInfoAbortRef.current === controller) {
          signinInfoAbortRef.current = null;
        }
        if (reqId === signinInfoReqIdRef.current) {
          setLoadingSigninInfo(false);
        }
      }
    },
    [],
  );

  useEffect(() => {
    return () => {
      isMountedRef.current = false;
      signinInfoAbortRef.current?.abort();
      cancelPendingPhantomRequest();
    };
  }, []);

  useEffect(() => {
    if (Platform.OS === 'web') return;
    let active = true;

    const refreshPhantomInstalled = () => {
      void isPhantomInstalled().then((installed) => {
        if (active) {
          setPhantomInstalled(installed);
        }
      });
    };

    refreshPhantomInstalled();
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        refreshPhantomInstalled();
      }
    });

    return () => {
      active = false;
      sub.remove();
    };
  }, []);

  const shouldAutoLoadSigninInfo =
    mode === 'web' &&
    !showWebView &&
    !twoStepOnce &&
    !signinInfo &&
    solanaStage === null &&
    Platform.OS !== 'web';
  const isLoadingSigninInfo = loadingSigninInfo || (shouldAutoLoadSigninInfo && !signinInfoError);

  useEffect(() => {
    if (!shouldAutoLoadSigninInfo) return;
    let active = true;
    signinInfoAbortRef.current?.abort();
    const controller = new AbortController();
    signinInfoAbortRef.current = controller;
    const reqId = ++signinInfoReqIdRef.current;

    void auth
      .signinInfo({ signal: controller.signal })
      .then((info) => {
        if (!active || controller.signal.aborted || reqId !== signinInfoReqIdRef.current) return;
        setSigninInfoError(null);
        signinInfoRef.current = info;
        setSigninInfo(info);
      })
      .catch((err) => {
        if (controller.signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
          return;
        }
        if (!active || reqId !== signinInfoReqIdRef.current) return;
        setSigninInfoError(
          err instanceof Error ? err.message : '加载登录验证码失败，请重试或使用底部网页登录',
        );
      })
      .finally(() => {
        if (signinInfoAbortRef.current === controller) {
          signinInfoAbortRef.current = null;
        }
      });

    return () => {
      active = false;
      controller.abort();
      if (signinInfoAbortRef.current === controller) {
        signinInfoAbortRef.current = null;
      }
    };
  }, [shouldAutoLoadSigninInfo]);

  const handleOpenWebView = () => {
    void Haptics.selectionAsync();
    completedRef.current = false;
    visitedSigninFormRef.current = false;
    manualCheckRef.current = false;
    staleSessionPromptedRef.current = false;
    signingOutStaleWebViewRef.current = false;
    currentWebUrlRef.current = signinUrl;
    setCompletingWebView(false);
    setLoadingWebView(true);
    setWebViewKey((k) => k + 1);
    setShowWebView(true);
  };

  const handleBackToAccountForm = () => {
    void Haptics.selectionAsync();
    if (!signinInfo) {
      setSigninInfoError(null);
      setAccountError(null);
    }
    setShowWebView(false);
  };

  const handleRefreshCaptcha = () => {
    if (isLoadingSigninInfo) return;
    void Haptics.selectionAsync();
    setCaptchaCode('');
    void loadSigninInfo();
  };

  const handleSubmitAccount = async () => {
    if (submittingAccount || isLoadingSigninInfo) return;

    const trimmedUser = username.trim();
    const trimmedCode = captchaCode.trim();

    if (!trimmedUser) {
      setAccountError('请输入用户名或电子邮箱地址');
      return;
    }
    if (!password) {
      setAccountError('请输入密码');
      return;
    }
    if (!trimmedCode) {
      setAccountError('请输入图形验证码');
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
      setAccountError('登录验证码尚未就绪，正在重新加载');
      void loadSigninInfo({ keepError: true });
      return;
    }

    setAccountError(null);
    setSolanaError(null);
    setSubmittingAccount(true);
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
        setTwoStepOnce(result.once);
        setTwoStepHost(result.signinHost);
        setTwoStepCode('');
        setTwoStepError(null);
        return;
      }

      await loginWithWebSession({
        username: result.session.username,
        avatar: result.session.avatar,
        once: result.session.once,
      });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      router.back();
    } catch (err) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      setAccountError(err instanceof Error ? err.message : '登录失败，请重试');
      setCaptchaCode('');
      void loadSigninInfo({ keepError: true });
    } finally {
      setSubmittingAccount(false);
    }
  };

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
        signinHost: twoStepHost,
      });

      if (!result.ok) {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
        if (result.nextOnce) {
          setTwoStepOnce(result.nextOnce);
        }
        setTwoStepError(result.message);
        return;
      }

      await loginWithWebSession({
        username: result.session.username,
        avatar: result.session.avatar,
        once: result.session.once,
      });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      router.back();
    } catch (err) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      setTwoStepError(err instanceof Error ? err.message : '两步验证失败，请重试');
    } finally {
      setSubmitting2fa(false);
    }
  };

  const handleShouldStartLoad = (request: ShouldStartLoadRequest): boolean => {
    const decision = classifySigninRequest(request.url, request.isTopFrame !== false);
    if (decision === 'allow') {
      return true;
    }

    const now = Date.now();
    if (now - lastBlockedAlertAtRef.current > 1500) {
      if (decision === 'block_google') {
        lastBlockedAlertAtRef.current = now;
        Alert.alert(
          '暂不支持 Google 登录',
          '内置网页暂不支持 Google 第三方登录，请使用 V2EX 用户名/邮箱和密码登录，或切换至「Token 登录」。',
        );
      } else if (decision === 'block_signup') {
        lastBlockedAlertAtRef.current = now;
        Alert.alert(
          '仅支持已有账号登录',
          'V2Pal 不在应用内提供账号注册，请先前往 V2EX 官网注册后再回到本应用登录。',
        );
      }
    }
    return false;
  };

  const handleOpenLegal = (tab: 'terms' | 'privacy') => {
    void Haptics.selectionAsync();
    router.push({ pathname: '/legal', params: { tab } });
  };

  const legalFooter = (
    <View
      style={[
        styles.legalBar,
        {
          backgroundColor: colors.card,
          borderTopColor: colors.divider,
          paddingBottom: Math.max(insets.bottom, spacing.sm),
        },
      ]}
    >
      <Text style={[styles.legalText, { color: colors.textSecondary }]}>
        继续登录即表示你已阅读并同意
        <Text style={{ color: colors.link }} onPress={() => handleOpenLegal('terms')}>
          《用户协议与社区规范》
        </Text>
        与
        <Text style={{ color: colors.link }} onPress={() => handleOpenLegal('privacy')}>
          《隐私政策》
        </Text>
      </Text>
    </View>
  );

  const triggerCheck = (manual = false) => {
    if (!isTrustedV2exUrl(currentWebUrlRef.current)) return;
    if (manual) {
      manualCheckRef.current = true;
    }
    webViewRef.current?.injectJavaScript(buildDetectLoginJs(getBridgeSecret()));
  };

  const handleReloadWebView = () => {
    const currentUrl = currentWebUrlRef.current || '';
    if (
      !isTrustedV2exUrl(currentUrl) ||
      currentUrl.includes('__cf_chl_') ||
      currentUrl.includes('/cdn-cgi/')
    ) {
      currentWebUrlRef.current = signinUrl;
      setLoadingWebView(true);
      setWebViewKey((k) => k + 1);
      return;
    }
    webViewRef.current?.reload();
  };

  const shouldAutoCheckUrl = (url: string) => {
    if (!isTrustedV2exUrl(url)) return false;
    try {
      const parsed = new URL(url);
      const pathname = parsed.pathname.toLowerCase();
      return (
        !pathname.startsWith('/signin') &&
        !pathname.startsWith('/2fa') &&
        !pathname.startsWith('/cdn-cgi/') &&
        !parsed.search.includes('__cf_chl_')
      );
    } catch {
      return false;
    }
  };

  const completeWebViewLogin = async (session: {
    username: string;
    avatar?: string;
    once?: string;
  }) => {
    if (completedRef.current) return;
    completedRef.current = true;
    setCompletingWebView(true);
    try {
      let resolvedUsername = session.username;
      let resolvedAvatar = normalizeAvatarUrl(session.avatar);
      let resolvedOnce = session.once || undefined;

      // iOS WKWebView 通过 WKHTTPCookieStoreObserver 异步同步 HttpOnly Cookie 到 NSHTTPCookieStorage，
      // 在卸载 WebView 前轮询原生请求确认 Cookie 已同步落盘，避免刚关闭登录页即失效。
      if (Platform.OS !== 'web') {
        const expected = session.username.trim().toLowerCase();
        const retryDelaysMs = [150, 300, 600];
        for (const delayMs of retryDelaysMs) {
          if (!isMountedRef.current) return;
          try {
            const nativeStatus = await auth.sessionStatus();
            const nativeUsername = nativeStatus.username?.trim();
            if (nativeUsername && (!expected || nativeUsername.toLowerCase() === expected)) {
              resolvedUsername = nativeUsername;
              resolvedAvatar = normalizeAvatarUrl(nativeStatus.avatar) ?? resolvedAvatar;
              resolvedOnce = nativeStatus.once || resolvedOnce;
              break;
            }
          } catch {
            // ignore transient check failures and retry after delay
          }
          await new Promise<void>((resolve) => setTimeout(resolve, delayMs));
        }
      }

      if (!isMountedRef.current) return;
      await loginWithWebSession({
        username: resolvedUsername,
        avatar: resolvedAvatar,
        once: resolvedOnce,
      });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      if (isMountedRef.current) {
        router.back();
      }
    } catch {
      completedRef.current = false;
      if (isMountedRef.current) {
        setCompletingWebView(false);
      }
    }
  };

  const handleWebViewMessage = async (event: WebViewMessageEvent) => {
    if (completedRef.current) return;
    if (!isTrustedV2exUrl(event.nativeEvent.url)) return;

    try {
      const payload = JSON.parse(event.nativeEvent.data) as {
        type?: string;
        secret?: string;
        loggedIn?: boolean;
        username?: string;
        avatar?: string;
        once?: string;
      };

      if (!bridgeSecretRef.current || payload.secret !== bridgeSecretRef.current) return;

      const parsedUsername = typeof payload.username === 'string' ? payload.username.trim() : '';
      if (
        payload.type === 'status' &&
        payload.loggedIn &&
        /^[a-zA-Z0-9_-]{1,64}$/.test(parsedUsername)
      ) {
        const isManual = manualCheckRef.current;
        manualCheckRef.current = false;

        // 若 WebView 未经过 /signin 表单就直接处于已登录态，说明 iOS WKWebView 残留了旧 Cookie，
        // 避免静默重新登录回旧账号，改为提示用户选择「退出并重新登录」或「直接使用」。
        if (!visitedSigninFormRef.current && !isManual) {
          if (staleSessionPromptedRef.current || signingOutStaleWebViewRef.current) return;
          staleSessionPromptedRef.current = true;

          const staleOnce = typeof payload.once === 'string' ? payload.once : '';
          Alert.alert(
            '检测到浏览器残留登录态',
            `内置浏览器中仍保留账号「${parsedUsername}」的会话，是否先退出再重新登录？`,
            [
              {
                text: '退出并重新登录',
                style: 'destructive',
                onPress: () => {
                  signingOutStaleWebViewRef.current = true;
                  staleSessionPromptedRef.current = false;
                  const targetPath = staleOnce
                    ? `/signout?once=${encodeURIComponent(staleOnce)}`
                    : '/signin';
                  webViewRef.current?.injectJavaScript(
                    `window.location.href = ${JSON.stringify(`${host}${targetPath}`)}; true;`,
                  );
                },
              },
              {
                text: '直接使用该账号',
                onPress: () => {
                  void completeWebViewLogin({
                    username: parsedUsername,
                    avatar: payload.avatar,
                    once: payload.once,
                  });
                },
              },
            ],
          );
          return;
        }

        await completeWebViewLogin({
          username: parsedUsername,
          avatar: payload.avatar,
          once: payload.once,
        });
      } else if (
        payload.type === 'status' &&
        !payload.loggedIn &&
        signingOutStaleWebViewRef.current
      ) {
        signingOutStaleWebViewRef.current = false;
        webViewRef.current?.injectJavaScript(
          `window.location.href = ${JSON.stringify(signinUrl)}; true;`,
        );
      }
    } catch {
      completedRef.current = false;
      setCompletingWebView(false);
    }
  };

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

  const handlePhantomLogin = async (options?: { preferUniversalLink?: boolean }) => {
    if (solanaStage !== null || submittingAccount || Platform.OS === 'web') return;
    void Haptics.selectionAsync();

    // 取消后台正在拉取验证码/登录页的并发请求，避免与 Phantom 回调或清理 Cookie 竞态
    signinInfoAbortRef.current?.abort();
    signinInfoAbortRef.current = null;
    signinInfoReqIdRef.current += 1;
    setLoadingSigninInfo(false);

    setSolanaError(null);
    setAccountError(null);
    setSolanaStage('connecting');

    try {
      const phantomSession = await connectPhantom({
        preferUniversalLink: options?.preferUniversalLink,
      });
      if (!isMountedRef.current) return;

      setSolanaStage('nonce');
      const nonceData = await auth.solanaNonce({
        signinHost: signinInfoRef.current?.signinHost,
      });
      if (!isMountedRef.current) return;

      const siwsMessage = buildSolanaSiwsMessage(nonceData, phantomSession.publicKey);

      setSolanaStage('signing');
      const { signatureHex } = await signMessageWithPhantom(phantomSession, siwsMessage, {
        preferUniversalLink: options?.preferUniversalLink,
      });
      if (!isMountedRef.current) return;

      setSolanaStage('verifying');
      const result = await auth.solanaSignin({
        publicKey: phantomSession.publicKey,
        message: siwsMessage,
        signatureHex,
        signinHost: nonceData.signinHost,
      });
      if (!isMountedRef.current) return;

      if (result.requires2fa) {
        void Haptics.selectionAsync();
        setTwoStepOnce(result.once);
        setTwoStepHost(result.signinHost);
        setTwoStepCode('');
        setTwoStepError(null);
        return;
      }

      await loginWithWebSession({
        username: result.session.username,
        avatar: result.session.avatar,
        once: result.session.once,
      });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      router.back();
    } catch (err) {
      if (!isMountedRef.current) return;
      if (err instanceof PhantomWalletError && err.cancelled) {
        return;
      }
      if (
        err instanceof PhantomWalletError &&
        err.code === 'NOT_INSTALLED' &&
        !options?.preferUniversalLink
      ) {
        Alert.alert(
          '未能唤起 Phantom 钱包',
          '请确认已安装 Phantom 并导入已绑定 V2EX 账号的 Solana 钱包。',
          [
            { text: '取消', style: 'cancel' },
            {
              text: '通过网页链接尝试',
              onPress: () => void handlePhantomLogin({ preferUniversalLink: true }),
            },
            {
              text: '下载 Phantom',
              onPress: () =>
                void openExternalUrl(
                  Platform.OS === 'ios' ? PHANTOM_APP_STORE_URL : PHANTOM_PLAY_STORE_URL,
                ),
            },
          ],
        );
        return;
      }
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      setSolanaError(err instanceof Error ? err.message : 'Phantom 钱包登录失败，请重试');
    } finally {
      if (isMountedRef.current) {
        setSolanaStage(null);
      }
    }
  };

  const renderPhantomLoginSection = () => {
    if (Platform.OS === 'web' || !phantomInstalled) return null;
    const solanaBusy = solanaStage !== null;
    const canCancelWait = solanaStage === 'connecting' || solanaStage === 'signing';

    return (
      <View style={styles.solanaSection}>
        {solanaError ? (
          <View
            style={[
              styles.errorBox,
              {
                backgroundColor: `${colors.alert}14`,
                borderColor: `${colors.alert}40`,
              },
            ]}
          >
            <Text style={[typography.metadata, styles.errorText, { color: colors.alert }]}>
              {solanaError}
            </Text>
          </View>
        ) : null}

        <Pressable
          onPress={() => void handlePhantomLogin()}
          disabled={solanaBusy || submittingAccount}
          accessibilityRole="button"
          accessibilityLabel="使用 Phantom 钱包登录"
          style={({ pressed }) => [
            styles.secondaryBtn,
            {
              borderColor: colors.divider,
              opacity: pressed || solanaBusy || submittingAccount ? 0.7 : 1,
            },
          ]}
        >
          {solanaBusy ? (
            <>
              <ActivityIndicator size="small" color={colors.textPrimary} />
              <Text style={[typography.button, { color: colors.textPrimary }]}>
                {SOLANA_STAGE_LABELS[solanaStage]}
              </Text>
            </>
          ) : (
            <>
              <Ionicons name="wallet-outline" size={16} color={colors.textPrimary} />
              <Text style={[typography.button, { color: colors.textPrimary }]}>
                使用 Phantom 钱包登录
              </Text>
            </>
          )}
        </Pressable>

        {canCancelWait ? (
          <Pressable
            onPress={() => {
              void Haptics.selectionAsync();
              cancelPendingPhantomRequest();
            }}
            hitSlop={8}
            style={({ pressed }) => [styles.solanaCancelBtn, { opacity: pressed ? 0.65 : 1 }]}
          >
            <Text style={[typography.metadata, { color: colors.textSecondary }]}>取消等待</Text>
          </Pressable>
        ) : null}
      </View>
    );
  };

  const renderWebSigninButton = () => {
    if (Platform.OS === 'web') return null;
    return (
      <Pressable
        onPress={handleOpenWebView}
        accessibilityRole="button"
        style={({ pressed }) => [styles.webSigninEntryBtn, { opacity: pressed ? 0.65 : 1 }]}
      >
        <Ionicons name="globe-outline" size={16} color={colors.textSecondary} />
        <Text style={[typography.button, { color: colors.textSecondary }]}>网页登录</Text>
      </Pressable>
    );
  };

  const renderAccountForm = () => {
    if (Platform.OS === 'web') {
      return (
        <View style={[styles.webFallback, { backgroundColor: colors.canvas }]}>
          <Text style={[typography.body, { color: colors.textSecondary, textAlign: 'center' }]}>
            Web 预览环境受浏览器跨域限制不支持账号直连登录，请切换到上方的「Token 登录」，或在 iOS /
            Android 客户端中使用账号登录。
          </Text>
        </View>
      );
    }

    if (signinInfo?.alreadyLoggedIn && !twoStepOnce) {
      return (
        <View style={styles.formWrap}>
          <ScrollView
            style={styles.formScroll}
            contentContainerStyle={styles.formContent}
            keyboardShouldPersistTaps="handled"
          >
            <View
              style={[
                styles.formCard,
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
                  router.back();
                }}
                style={({ pressed }) => [
                  styles.primaryBtn,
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
                  styles.secondaryBtn,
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

            {renderWebSigninButton()}
          </ScrollView>
          {legalFooter}
        </View>
      );
    }

    if ((signinInfo?.formUnavailable || signinInfo?.isRateLimited) && !twoStepOnce) {
      return (
        <View style={styles.formWrap}>
          <ScrollView
            style={styles.formScroll}
            contentContainerStyle={styles.formContent}
            keyboardShouldPersistTaps="handled"
          >
            <View
              style={[
                styles.formCard,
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
                  styles.primaryBtn,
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

              {renderPhantomLoginSection()}
            </View>

            {renderWebSigninButton()}
          </ScrollView>
          {legalFooter}
        </View>
      );
    }

    if (twoStepOnce) {
      return (
        <KeyboardAvoidingView
          style={styles.formWrap}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <ScrollView
            style={styles.formScroll}
            contentContainerStyle={styles.formContent}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
          >
            <View
              style={[
                styles.formCard,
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
                  styles.input,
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
                  styles.primaryBtn,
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
                  setTwoStepOnce('');
                  setTwoStepHost(undefined);
                  setTwoStepCode('');
                  setTwoStepError(null);
                  setCaptchaCode('');
                  void loadSigninInfo();
                }}
                style={({ pressed }) => [
                  styles.secondaryBtn,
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

            {renderWebSigninButton()}
          </ScrollView>
          {legalFooter}
        </KeyboardAvoidingView>
      );
    }

    return (
      <KeyboardAvoidingView
        style={styles.formWrap}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          style={styles.formScroll}
          contentContainerStyle={styles.formContent}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
        >
          <View
            style={[styles.formCard, { backgroundColor: colors.card, borderColor: colors.divider }]}
          >
            <View style={styles.fieldGroup}>
              <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>用户名</Text>
              <TextInput
                value={username}
                onChangeText={(text) => {
                  setUsername(text);
                  if (accountError) setAccountError(null);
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
                  styles.input,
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
                    setPassword(text);
                    if (accountError) setAccountError(null);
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
                    styles.input,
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
                  setCaptchaCode(text);
                  if (accountError) setAccountError(null);
                }}
                placeholder="请输入上图中的验证码，点击图片可更换"
                placeholderTextColor={colors.textTertiary}
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="done"
                onSubmitEditing={() => void handleSubmitAccount()}
                style={[
                  styles.input,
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
                  styles.errorBox,
                  {
                    backgroundColor: `${colors.alert}14`,
                    borderColor: `${colors.alert}40`,
                  },
                ]}
              >
                <Text style={[typography.metadata, styles.errorText, { color: colors.alert }]}>
                  {accountError}
                </Text>
              </View>
            ) : null}

            <Pressable
              onPress={() => void handleSubmitAccount()}
              disabled={
                submittingAccount || isLoadingSigninInfo || !signinInfo || solanaStage !== null
              }
              style={({ pressed }) => [
                styles.primaryBtn,
                {
                  backgroundColor: pressed ? colors.brandPressed : colors.brand,
                  opacity:
                    submittingAccount || isLoadingSigninInfo || !signinInfo || solanaStage !== null
                      ? 0.7
                      : 1,
                },
              ]}
            >
              {submittingAccount ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Text style={[typography.button, { color: '#FFFFFF' }]}>登录</Text>
              )}
            </Pressable>

            {renderPhantomLoginSection()}
          </View>

          {renderWebSigninButton()}
        </ScrollView>
        {legalFooter}
      </KeyboardAvoidingView>
    );
  };

  return (
    <SafeScreen fullWidth={showWebView}>
      <Stack.Screen options={{ title: showWebView ? '网页登录' : '登录 V2EX' }} />

      {showWebView && Platform.OS !== 'web' ? (
        <HeaderToolbar
          placement="right"
          items={[
            {
              key: 'reload',
              label: '刷新',
              sfIcon: 'arrow.clockwise',
              androidIcon: 'refresh',
              onPress: handleReloadWebView,
            },
            {
              key: 'check',
              label: '检测登录',
              sfIcon: 'checkmark.circle',
              androidIcon: 'checkmark-circle-outline',
              onPress: () => triggerCheck(true),
            },
          ]}
        />
      ) : null}

      {showWebView ? (
        Platform.OS === 'web' ? (
          <View style={[styles.webFallback, { backgroundColor: colors.canvas }]}>
            <Text style={[typography.body, { color: colors.textSecondary, textAlign: 'center' }]}>
              Web 预览环境不支持嵌入式 WebView 登录，请切换至「Token 登录」。
            </Text>
          </View>
        ) : (
          <>
            <View
              style={[
                styles.webSubBar,
                { backgroundColor: colors.card, borderBottomColor: colors.divider },
              ]}
            >
              <Pressable
                onPress={handleBackToAccountForm}
                hitSlop={8}
                style={({ pressed }) => [styles.backToFormBtn, { opacity: pressed ? 0.65 : 1 }]}
              >
                <Ionicons name="chevron-back" size={16} color={colors.link} />
                <Text style={[typography.metadata, { color: colors.link, fontWeight: '600' }]}>
                  返回账号登录
                </Text>
              </Pressable>
              <Text
                style={[
                  typography.metadata,
                  { color: colors.textSecondary, flex: 1, textAlign: 'right' },
                ]}
                numberOfLines={1}
              >
                登录成功后自动同步会话
              </Text>
            </View>

            <View style={styles.webWrap}>
              <WebView<WebViewProps>
                key={webViewKey}
                ref={webViewRef}
                source={{ uri: signinUrl }}
                originWhitelist={WEBVIEW_ORIGIN_WHITELIST}
                onShouldStartLoadWithRequest={handleShouldStartLoad}
                injectedJavaScript={SIGNIN_CLEANUP_JS}
                sharedCookiesEnabled
                thirdPartyCookiesEnabled
                cacheEnabled
                injectedJavaScriptForMainFrameOnly
                javaScriptEnabled
                domStorageEnabled
                decelerationRate={0.998}
                scalesPageToFit
                startInLoadingState
                renderLoading={() => <View />}
                onContentProcessDidTerminate={() => {
                  webViewRef.current?.reload();
                }}
                onRenderProcessGone={() => {
                  setWebViewKey((k) => k + 1);
                }}
                onNavigationStateChange={(navState) => {
                  if (navState.url) {
                    currentWebUrlRef.current = navState.url;
                  }
                }}
                onLoad={(e) => {
                  const url = e.nativeEvent.url || '';
                  currentWebUrlRef.current = url;
                  if (isTrustedV2exUrl(url)) {
                    try {
                      const pathname = new URL(url).pathname.toLowerCase();
                      if (pathname.startsWith('/signin')) {
                        visitedSigninFormRef.current = true;
                        signingOutStaleWebViewRef.current = false;
                      }
                    } catch {
                      // ignore malformed URL
                    }
                  }
                  if (shouldAutoCheckUrl(url)) {
                    triggerCheck(false);
                  }
                }}
                onLoadEnd={() => {
                  setLoadingWebView(false);
                }}
                onMessage={(e: WebViewMessageEvent) => void handleWebViewMessage(e)}
                style={styles.webview}
              />

              {loadingWebView || completingWebView ? (
                <View
                  style={[
                    StyleSheet.absoluteFill,
                    styles.loadingOverlay,
                    { backgroundColor: `${colors.canvas}B0` },
                  ]}
                >
                  <ActivityIndicator size="small" color={colors.brand} />
                  <Text
                    style={[
                      typography.metadata,
                      { color: colors.textSecondary, marginTop: spacing.xs },
                    ]}
                  >
                    {completingWebView ? '正在同步登录状态...' : '正在加载登录页...'}
                  </Text>
                </View>
              ) : null}
            </View>
            {legalFooter}
          </>
        )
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
                        setSigninInfoError(null);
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

          {mode === 'web' ? (
            renderAccountForm()
          ) : (
            <KeyboardAvoidingView
              style={styles.formWrap}
              behavior={Platform.OS === 'ios' ? 'padding' : undefined}
            >
              <ScrollView
                style={styles.formScroll}
                contentContainerStyle={styles.formContent}
                keyboardShouldPersistTaps="handled"
                keyboardDismissMode="on-drag"
              >
                {loginAccounts.length > 0 ? (
                  <View
                    style={[
                      styles.formCard,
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
                              <Text style={[typography.metadata, { color: colors.brand }]}>
                                一键登录
                              </Text>
                            )}
                          </Pressable>
                        );
                      })}
                    </View>
                  </View>
                ) : null}

                <View
                  style={[
                    styles.formCard,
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
                        canScanToken
                          ? '粘贴或扫描 Personal Access Token'
                          : '粘贴 Personal Access Token'
                      }
                      placeholderTextColor={colors.textTertiary}
                      autoCapitalize="none"
                      autoCorrect={false}
                      returnKeyType="done"
                      onSubmitEditing={() => void handleSubmitToken()}
                      style={[
                        styles.input,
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
                      styles.primaryBtn,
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
                      styles.secondaryBtn,
                      { borderColor: colors.divider, opacity: pressed ? 0.7 : 1 },
                    ]}
                  >
                    <Ionicons name="open-outline" size={15} color={colors.link} />
                    <Text style={[typography.button, { color: colors.link }]}>
                      前往 V2EX 生成 Token
                    </Text>
                  </Pressable>
                </View>
              </ScrollView>
              {legalFooter}
            </KeyboardAvoidingView>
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
  webSubBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  backToFormBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  webWrap: {
    flex: 1,
  },
  webview: {
    flex: 1,
  },
  loadingOverlay: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  webFallback: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
  },
  formWrap: {
    flex: 1,
  },
  formScroll: {
    flex: 1,
  },
  formContent: {
    padding: spacing.lg,
    gap: spacing.md,
  },
  formCard: {
    borderRadius: radius.card,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    padding: spacing.lg,
    gap: spacing.md,
  },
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
  errorBox: {
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  errorText: {
    lineHeight: 20,
  },
  webSigninEntryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 44,
    marginTop: spacing.xs,
  },
  tokenInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  input: {
    height: 44,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing.md,
    fontSize: 14,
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
  primaryBtn: {
    height: 44,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 42,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  solanaSection: {
    gap: spacing.sm,
  },
  solanaCancelBtn: {
    alignSelf: 'center',
    paddingVertical: 2,
    paddingHorizontal: spacing.sm,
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
  legalBar: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    alignItems: 'center',
  },
  legalText: {
    fontSize: 12,
    lineHeight: 18,
    textAlign: 'center',
  },
});
