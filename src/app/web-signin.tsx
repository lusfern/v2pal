import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import React, { useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  WebView,
  type WebViewMessageEvent,
  type WebViewProps,
} from 'react-native-webview';
import type { ShouldStartLoadRequest } from 'react-native-webview/lib/WebViewTypes';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ENABLE_MULTI_ACCOUNT, V2EX_TOKEN_SETTINGS_URL } from '@/api';
import { SafeScreen } from '@/components/SafeScreen';
import { PRIVACY_SECTIONS, TERMS_SECTIONS } from '@/constants/legalContent';
import { useAuth, type SavedTokenAccount } from '@/store/AuthProvider';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing, typography } from '@/theme/tokens';
import { openExternalUrl } from '@/utils/externalLink';
import { normalizeAvatarUrl } from '@/utils/format';
import { isTokenScannerAvailable, scanTokenWithCamera } from '@/utils/tokenScanner';

type SigninMode = 'web' | 'token';
type SigninNavigationDecision = 'allow' | 'block_signup' | 'block_google' | 'block_other';

const WEBVIEW_ORIGIN_WHITELIST = ['https://*', 'about:*', 'blob:*', 'data:*'];

const BLOCKED_V2EX_PAID_PATHS = ['/pro', '/balance', '/pay', '/donate', '/advertise'];

function isCloudflareHost(hostname: string): boolean {
  return hostname === 'challenges.cloudflare.com' || hostname.endsWith('.cloudflare.com');
}

function isV2exHost(hostname: string): boolean {
  return hostname === 'v2ex.com' || hostname.endsWith('.v2ex.com');
}

function classifySigninRequest(
  rawUrl: string,
  isTopFrame: boolean,
): SigninNavigationDecision {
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
    pathname.startsWith('/auth/') ||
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
    loginWithWebSession,
    loginWithToken,
    switchTokenAccount,
  } = useAuth();
  const webViewRef = useRef<WebView<WebViewProps>>(null);
  const tokenInputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const completedRef = useRef(false);
  const lastBlockedAlertAtRef = useRef(0);
  const bridgeSecretRef = useRef(
    `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`,
  );
  const currentWebUrlRef = useRef(`${host}/signin`);
  const canScanToken = useMemo(() => Platform.OS === 'ios' && isTokenScannerAvailable(), []);

  const { mode: initialMode } = useLocalSearchParams<{ mode?: string }>();
  const [mode, setMode] = useState<SigninMode>(initialMode === 'token' ? 'token' : 'web');
  const [webViewKey, setWebViewKey] = useState(0);
  const [loading, setLoading] = useState(true);
  const [completing, setCompleting] = useState(false);

  const [tokenInput, setTokenInput] = useState('');
  const [tokenError, setTokenError] = useState<string | null>(null);
  const [submittingToken, setSubmittingToken] = useState(false);
  const [switchingToken, setSwitchingToken] = useState<string | null>(null);
  const [legalSheetTab, setLegalSheetTab] = useState<'terms' | 'privacy' | null>(null);

  const signinUrl = `${host}/signin`;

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
    setLegalSheetTab(tab);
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
        <Text
          style={{ color: colors.link }}
          onPress={() => handleOpenLegal('terms')}
        >
          《用户协议与社区规范》
        </Text>
        与
        <Text
          style={{ color: colors.link }}
          onPress={() => handleOpenLegal('privacy')}
        >
          《隐私政策》
        </Text>
      </Text>
    </View>
  );

  const triggerCheck = () => {
    if (!isTrustedV2exUrl(currentWebUrlRef.current)) return;
    webViewRef.current?.injectJavaScript(buildDetectLoginJs(bridgeSecretRef.current));
  };

  const handleReload = () => {
    const currentUrl = currentWebUrlRef.current || '';
    if (
      !isTrustedV2exUrl(currentUrl) ||
      currentUrl.includes('__cf_chl_') ||
      currentUrl.includes('/cdn-cgi/')
    ) {
      currentWebUrlRef.current = signinUrl;
      setLoading(true);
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

  const handleMessage = async (event: WebViewMessageEvent) => {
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

      if (payload.secret !== bridgeSecretRef.current) return;

      const username = typeof payload.username === 'string' ? payload.username.trim() : '';
      if (
        payload.type === 'status' &&
        payload.loggedIn &&
        /^[a-zA-Z0-9_-]{1,64}$/.test(username)
      ) {
        completedRef.current = true;
        setCompleting(true);

        await loginWithWebSession({
          username,
          avatar: normalizeAvatarUrl(payload.avatar),
          once: payload.once || undefined,
        });

        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        router.back();
      }
    } catch {
      completedRef.current = false;
      setCompleting(false);
    }
  };

  const verifyAndLoginToken = async (rawToken: string, fromScan = false) => {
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
      setTokenError(
        fromScan ? `自动验证失败（${reason}），可直接修改上方明文后重试` : reason,
      );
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
    if (switchingToken) return;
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
    <SafeScreen>
      <Stack.Screen options={{ title: '登录 V2EX' }} />

      {mode === 'web' && Platform.OS !== 'web' ? (
        <Stack.Toolbar placement="right">
          <Stack.Toolbar.Button icon="arrow.clockwise" onPress={handleReload}>
            刷新
          </Stack.Toolbar.Button>
          <Stack.Toolbar.Button icon="checkmark.circle" onPress={triggerCheck}>
            检测登录
          </Stack.Toolbar.Button>
        </Stack.Toolbar>
      ) : null}

      {/* Mode Switcher: Web Login vs Token Login */}
      <View
        style={[
          styles.modeBar,
          { backgroundColor: colors.card, borderBottomColor: colors.divider },
        ]}
      >
        <View style={[styles.segmented, { backgroundColor: colors.surface2 }]}>
          {(
            [
              { key: 'web', label: '网页登录', icon: 'globe-outline' },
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
        Platform.OS === 'web' ? (
          <View style={[styles.webFallback, { backgroundColor: colors.canvas }]}>
            <Text style={[typography.body, { color: colors.textSecondary, textAlign: 'center' }]}>
              Web 预览环境不支持嵌入式 WebView 登录，请切换到上方的「Token 登录」，或在 iOS / Android 客户端中使用网页登录。
            </Text>
          </View>
        ) : (
          <>
            <View
              style={[
                styles.tipBar,
                { backgroundColor: colors.surface2, borderBottomColor: colors.divider },
              ]}
            >
              <Text style={[typography.metadata, { color: colors.textSecondary }]}>
                支持发帖、回复及验证码/两步验证，登录成功后将自动同步会话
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
                  if (shouldAutoCheckUrl(url)) {
                    triggerCheck();
                  }
                }}
                onLoadEnd={() => {
                  setLoading(false);
                }}
                onMessage={(e: WebViewMessageEvent) => void handleMessage(e)}
                style={styles.webview}
              />

              {loading || completing ? (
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
                    {completing ? '正在同步登录状态...' : '正在加载登录页...'}
                  </Text>
                </View>
              ) : null}
            </View>
            {legalFooter}
          </>
        )
      ) : (
        <KeyboardAvoidingView
          style={styles.tokenWrap}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <ScrollView
            style={styles.tokenScroll}
            contentContainerStyle={styles.tokenContent}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
          >
            <View
              style={[
                styles.tokenCard,
                { backgroundColor: colors.card, borderColor: colors.divider },
              ]}
            >
              <Text style={[typography.navTitle, { color: colors.textPrimary }]}>
                Personal Access Token
              </Text>
              <Text style={[typography.metadata, { color: colors.textSecondary }]}>
                使用官方 API v2 接口，支持完整分页、提醒管理与更快更稳定的数据加载（注：发新主题仍需网页登录）。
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
                    disabled={submittingToken}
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
                <Text style={[typography.metadata, { color: colors.alert }]}>
                  {tokenError}
                </Text>
              ) : null}

              <Pressable
                onPress={() => void handleSubmitToken()}
                disabled={submittingToken}
                style={({ pressed }) => [
                  styles.primaryBtn,
                  {
                    backgroundColor: pressed ? colors.brandPressed : colors.brand,
                    opacity: submittingToken ? 0.7 : 1,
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

            {ENABLE_MULTI_ACCOUNT && savedTokenAccounts.length > 0 ? (
              <View
                style={[
                  styles.tokenCard,
                  { backgroundColor: colors.card, borderColor: colors.divider },
                ]}
              >
                <Text style={[typography.sectionHeader, { color: colors.textSecondary }]}>
                  已保存的 Token 账号
                </Text>
                <View style={styles.savedList}>
                  {savedTokenAccounts.map((acc) => {
                    const isBusy = switchingToken === acc.token;
                    return (
                      <Pressable
                        key={acc.token}
                        disabled={Boolean(switchingToken)}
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
                          <Text style={[typography.metadata, { color: colors.brand }]}>登录</Text>
                        )}
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            ) : null}
          </ScrollView>
          {legalFooter}
        </KeyboardAvoidingView>
      )}

      <Modal
        visible={legalSheetTab !== null}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setLegalSheetTab(null)}
      >
        <View style={[styles.legalModalRoot, { backgroundColor: colors.canvas }]}>
          <View
            style={[
              styles.legalModalHeader,
              { backgroundColor: colors.card, borderBottomColor: colors.divider },
            ]}
          >
            <Text style={[typography.navTitle, { color: colors.textPrimary }]}>
              {legalSheetTab === 'privacy' ? '隐私政策' : '用户协议与社区规范'}
            </Text>
            <Pressable
              hitSlop={8}
              onPress={() => setLegalSheetTab(null)}
              accessibilityRole="button"
              accessibilityLabel="关闭"
            >
              <Ionicons name="close" size={22} color={colors.textSecondary} />
            </Pressable>
          </View>

          <ScrollView contentContainerStyle={styles.legalModalScroll}>
            <View style={[styles.legalModalCard, { backgroundColor: colors.card }]}>
              {(legalSheetTab === 'privacy' ? PRIVACY_SECTIONS : TERMS_SECTIONS).map(
                (section, idx) => (
                  <View
                    key={section.heading}
                    style={idx > 0 ? styles.legalModalSectionSpacing : undefined}
                  >
                    <Text
                      style={[
                        typography.body,
                        { color: colors.textPrimary, fontWeight: '600', marginBottom: 6 },
                      ]}
                    >
                      {section.heading}
                    </Text>
                    <Text
                      style={[
                        typography.body,
                        { color: colors.textSecondary, lineHeight: 22 },
                      ]}
                    >
                      {section.body}
                    </Text>
                  </View>
                ),
              )}
            </View>
          </ScrollView>
        </View>
      </Modal>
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
  tipBar: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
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
  tokenWrap: {
    flex: 1,
  },
  tokenScroll: {
    flex: 1,
  },
  tokenContent: {
    padding: spacing.lg,
    gap: spacing.md,
  },
  tokenCard: {
    borderRadius: radius.card,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    padding: spacing.lg,
    gap: spacing.md,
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
  legalModalRoot: {
    flex: 1,
  },
  legalModalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  legalModalScroll: {
    padding: spacing.lg,
    paddingBottom: 40,
  },
  legalModalCard: {
    borderRadius: radius.card,
    padding: spacing.lg,
  },
  legalModalSectionSpacing: {
    marginTop: spacing.lg,
  },
});
