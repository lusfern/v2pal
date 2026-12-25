import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from '@/utils/haptics';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { WebView, type WebViewMessageEvent, type WebViewProps } from 'react-native-webview';
import type { ShouldStartLoadRequest } from 'react-native-webview/lib/WebViewTypes';

import { auth } from '@/api';
import { captureAuthCookieAfterLogin } from '@/api/authCookie';
import { HeaderToolbar } from '@/components/HeaderToolbar';
import { SigninLegalFooter, signinSharedStyles } from '@/components/signin/SigninSharedUi';
import {
  buildDetectLoginJs,
  classifySigninRequest,
  isTrustedV2exUrl,
  shouldAutoCheckSigninUrl,
  SIGNIN_CLEANUP_JS,
  WEBVIEW_ORIGIN_WHITELIST,
} from '@/components/signin/webViewPolicy';
import { useAuth } from '@/store/AuthProvider';
import { useCloseSignin } from '@/components/signin/useCloseSignin';
import { useAppTheme } from '@/theme/ThemeProvider';
import { spacing, typography } from '@/theme/tokens';
import { normalizeAvatarUrl } from '@/utils/format';

interface WebViewSigninPaneProps {
  onBackToAccountForm: () => void;
}

export function WebViewSigninPane({ onBackToAccountForm }: WebViewSigninPaneProps) {
  const closeSignin = useCloseSignin();
  const { colors } = useAppTheme();
  const { host, loginWithWebSession } = useAuth();
  const signinUrl = `${host}/signin`;

  const webViewRef = useRef<WebView<WebViewProps>>(null);
  const completedRef = useRef(false);
  const isMountedRef = useRef(true);
  const visitedSigninFormRef = useRef(false);
  const manualCheckRef = useRef(false);
  const staleSessionPromptedRef = useRef(false);
  const signingOutStaleWebViewRef = useRef(false);
  const lastBlockedAlertAtRef = useRef(0);
  const bridgeSecretRef = useRef('');
  const currentWebUrlRef = useRef(signinUrl);

  const [webViewKey, setWebViewKey] = useState(0);
  const [loadingWebView, setLoadingWebView] = useState(true);
  const [completingWebView, setCompletingWebView] = useState(false);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const getBridgeSecret = useCallback(() => {
    if (!bridgeSecretRef.current) {
      bridgeSecretRef.current = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
    }
    return bridgeSecretRef.current;
  }, []);

  if (Platform.OS === 'web') {
    return (
      <View style={[signinSharedStyles.webFallback, { backgroundColor: colors.canvas }]}>
        <Text style={[typography.body, { color: colors.textSecondary, textAlign: 'center' }]}>
          Web 预览环境不支持嵌入式 WebView 登录，请切换至「Token 登录」。
        </Text>
      </View>
    );
  }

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

      if (!isMountedRef.current) return;
      const cookie = await captureAuthCookieAfterLogin();
      if (!isMountedRef.current) return;
      await loginWithWebSession({
        username: resolvedUsername,
        avatar: resolvedAvatar,
        once: resolvedOnce,
        cookie,
      });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      if (isMountedRef.current) {
        closeSignin();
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

  return (
    <>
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

      <View
        style={[
          styles.webSubBar,
          { backgroundColor: colors.card, borderBottomColor: colors.divider },
        ]}
      >
        <Pressable
          onPress={onBackToAccountForm}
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
            if (shouldAutoCheckSigninUrl(url)) {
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
              style={[typography.metadata, { color: colors.textSecondary, marginTop: spacing.xs }]}
            >
              {completingWebView ? '正在同步登录状态...' : '正在加载登录页...'}
            </Text>
          </View>
        ) : null}
      </View>

      <SigninLegalFooter />
    </>
  );
}

const styles = StyleSheet.create({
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
});
