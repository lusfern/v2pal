// Ensure top-level TaskManager.defineTask, setNotificationHandler, and widget createWidget
// registrations run eagerly under Metro inlineRequires.
import '@/services/checkin/core';
import '@/services/notifications/polling';
import '@/services/notifications/preferences';
import '@/widgets/DailyCheckinWidget';
import '@/widgets/HotTopicPosterWidget';
import '@/widgets/HotTopicsWidget';
import '@/widgets/NodeTopicsWidget';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { isLiquidGlassAvailable } from 'expo-glass-effect';
import { Observe, ObserveRoot, type ObserveErrorBoundaryFallbackProps } from 'expo-observe';
import {
  DarkTheme,
  DefaultTheme,
  router,
  Stack,
  ThemeProvider,
  usePathname,
  useRootNavigationState,
} from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { configureReanimatedLogger, ReanimatedLogLevel } from 'react-native-reanimated';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { shouldRetryQuery, useAllNodesIdlePrefetch } from '@/api';
import CloudStartup from '@/components/CloudStartup';
import { ActionMenuHost } from '@/components/ActionMenuHost';
import { Base64DecodeHost } from '@/components/Base64DecodeModal';
import { EchFloatingHost } from '@/components/EchFloatingHost';
import { ObserveErrorFallback } from '@/components/ObserveErrorFallback';
import { WorldHost } from '@/components/WorldHost';
import { HomeSnapshotSync } from '@/components/HomeSnapshotSync';
import { UserListsSnapshotSync } from '@/components/UserListsSnapshotSync';
import { useDuo } from '@/hooks/useDuo';
import { useForegroundNotificationSync } from '@/hooks/useForegroundNotificationSync';
import { ensureNetworkOnlineListener, useNetworkRecovery } from '@/hooks/useNetworkRecovery';
import { useSilentOtaUpdates } from '@/hooks/useSilentOtaUpdates';
import { useAutoCheckin } from '@/services/autoCheckin';
import {
  syncBackgroundNotificationTasks,
  useHotTopicPushSync,
  useNotificationResponseHandler,
} from '@/services/backgroundNotifications';
import {
  captureStartupStorageSnapshot,
  shouldShowStartupOnboarding,
  waitForOnboardingReady,
} from '@/services/onboarding';
import { AuthProvider, useAuth } from '@/store/AuthProvider';
import { configureImageCache } from '@/utils/storageCache';
import { preloadHomeSnapshot } from '@/utils/homeSnapshotCache';
import { setRuntimeCurrentPathname } from '@/utils/tabBarNavigation';
import { hydrateTopicBodyReadStore } from '@/utils/topicBodyReadStore';
import { hydrateTopicReplySortStore } from '@/utils/topicReplySortStore';
import { BrowsingHistoryProvider } from '@/store/BrowsingHistoryProvider';
import { HomeTabsProvider, useHomeTabs } from '@/store/HomeTabsProvider';
import { ImageServiceProvider } from '@/store/ImageServiceProvider';
import { ImgurProvider } from '@/store/ImgurProvider';
import { ModerationProvider } from '@/store/ModerationProvider';
import { NodeHistoryProvider } from '@/store/NodeHistoryProvider';
import { UploadedImagesProvider } from '@/store/UploadedImagesProvider';
import { AppThemeProvider, useAppTheme } from '@/theme/ThemeProvider';
import { useHotTopicsWidgetSync } from '@/widgets/useHotTopicsWidgetSync';
import { useNodeTopicsWidgetSync } from '@/widgets/useNodeTopicsWidgetSync';

Observe.configure({
  integrations: {
    'expo-router': {
      filteredParams: ['username', 'replyAuthor', 'replySnippet', 'url'],
    },
  },
});

configureReanimatedLogger({
  level: ReanimatedLogLevel.warn,
  strict: false,
});

configureImageCache();
ensureNetworkOnlineListener();
void preloadHomeSnapshot();

void SplashScreen.preventAutoHideAsync();
SplashScreen.setOptions({
  duration: 300,
  fade: true,
});

const DevFloatingHost: React.ComponentType | null = __DEV__
  ? // eslint-disable-next-line @typescript-eslint/no-require-imports
    (require('@/dev/DevFloatingHost') as typeof import('@/dev/DevFloatingHost')).DevFloatingHost
  : null;

const AppBackgroundEffects = React.memo(function AppBackgroundEffects({
  rootReady,
}: {
  rootReady: boolean;
}) {
  useNetworkRecovery();
  useAutoCheckin();
  useHotTopicsWidgetSync();
  useNodeTopicsWidgetSync();
  useForegroundNotificationSync();
  useHotTopicPushSync();
  useNotificationResponseHandler(rootReady);
  useSilentOtaUpdates();
  useAllNodesIdlePrefetch(rootReady);
  useEffect(() => {
    if (!rootReady) return;
    void hydrateTopicBodyReadStore();
    void hydrateTopicReplySortStore();
  }, [rootReady]);
  return null;
});

function RootStartupAndEffects() {
  const { isHydrated: isThemeHydrated } = useAppTheme();
  const { isHydrated: isAuthHydrated, isAuthenticated, savedTokenAccounts } = useAuth();
  const { isLoaded: isHomeTabsLoaded } = useHomeTabs();
  const pathname = usePathname();
  const rootNavigationState = useRootNavigationState();

  const hasSavedAccounts = savedTokenAccounts.length > 0;
  const pathnameRef = useRef(pathname);
  const authSnapshotRef = useRef({
    isAuthenticated,
    hasSavedAccounts,
  });

  useEffect(() => {
    pathnameRef.current = pathname;
    setRuntimeCurrentPathname(pathname);
    authSnapshotRef.current = {
      isAuthenticated,
      hasSavedAccounts,
    };
  }, [pathname, isAuthenticated, hasSavedAccounts]);
  const startupHandledRef = useRef(false);
  const splashHiddenRef = useRef(false);
  const rootReady = Boolean(rootNavigationState?.key);

  useEffect(() => {
    const failsafeTimer = setTimeout(() => {
      if (splashHiddenRef.current) return;
      splashHiddenRef.current = true;
      void SplashScreen.hideAsync().catch(() => {});
    }, 5_000);
    return () => clearTimeout(failsafeTimer);
  }, []);

  useEffect(() => {
    if (!isAuthHydrated) return;
    void syncBackgroundNotificationTasks();
  }, [isAuthHydrated]);

  useEffect(() => {
    if (startupHandledRef.current) return;
    if (!isAuthHydrated || !isThemeHydrated || !isHomeTabsLoaded || !rootReady) return;
    startupHandledRef.current = true;

    void shouldShowStartupOnboarding(authSnapshotRef.current)
      .then((showOnboarding) => {
        if (showOnboarding && pathnameRef.current !== '/onboarding') {
          router.push('/onboarding');
          return waitForOnboardingReady(450);
        }
        return undefined;
      })
      .catch(() => {
        // Guard against unhandled startup errors before hiding splash screen
      })
      .finally(() => {
        if (splashHiddenRef.current) return;
        splashHiddenRef.current = true;
        void SplashScreen.hideAsync().catch(() => {});
      });
  }, [isAuthHydrated, isHomeTabsLoaded, isThemeHydrated, rootReady]);

  return <AppBackgroundEffects rootReady={rootReady} />;
}

function RootNavigator() {
  const { colors } = useAppTheme();
  const { isDuo } = useDuo();
  const useImageViewerLiquidGlass = Platform.OS === 'ios' && isLiquidGlassAvailable();
  const navigationBackgroundColor = isDuo ? colors.card : colors.canvas;

  const navTheme = useMemo(
    () =>
      colors.isDark
        ? {
            ...DarkTheme,
            colors: {
              ...DarkTheme.colors,
              primary: colors.brand,
              background: navigationBackgroundColor,
              card: colors.tabBarBg,
              text: colors.textPrimary,
              border: colors.divider,
            },
          }
        : {
            ...DefaultTheme,
            colors: {
              ...DefaultTheme.colors,
              primary: colors.brand,
              background: navigationBackgroundColor,
              card: colors.tabBarBg,
              text: colors.textPrimary,
              border: colors.divider,
            },
          },
    [
      colors.isDark,
      colors.brand,
      navigationBackgroundColor,
      colors.tabBarBg,
      colors.textPrimary,
      colors.divider,
    ],
  );

  return (
    <ThemeProvider value={navTheme}>
      <StatusBar style={colors.isDark ? 'light' : 'dark'} />
      <Stack
        screenOptions={{
          headerShadowVisible: false,
          headerStyle: { backgroundColor: colors.card },
          headerTintColor: colors.textPrimary,
          contentStyle: { backgroundColor: navigationBackgroundColor },
        }}
      >
        <Stack.Screen name="(drawer)" options={{ headerShown: false }} />
        <Stack.Screen
          name="onboarding"
          options={{
            title: '',
            ...(Platform.OS === 'android'
              ? {
                  presentation: 'formSheet',
                  headerShown: false,
                  sheetAllowedDetents: [0.92],
                  sheetCornerRadius: 24,
                  sheetLargestUndimmedDetentIndex: 'none',
                  contentStyle: { backgroundColor: colors.canvas },
                }
              : {
                  presentation: 'modal',
                  headerTransparent: true,
                  headerStyle: { backgroundColor: 'transparent' },
                  headerShadowVisible: false,
                }),
          }}
        />
        <Stack.Screen
          name="create-topic"
          options={{
            title: '发布新主题',
            presentation: 'modal',
          }}
        />
        <Stack.Screen
          name="append-topic"
          options={{
            title: '添加附言',
            presentation: 'modal',
          }}
        />
        <Stack.Screen
          name="photo-editor"
          options={{
            headerShown: false,
            presentation: 'fullScreenModal',
            animation: 'slide_from_bottom',
            gestureEnabled: false,
          }}
        />
        <Stack.Screen
          name="image-viewer"
          options={{
            title: '',
            presentation: 'fullScreenModal',
            animation: 'fade',
            gestureEnabled: false,
            headerShown: true,
            headerTransparent: true,
            headerStyle: { backgroundColor: 'transparent' },
            headerShadowVisible: false,
            headerTintColor: useImageViewerLiquidGlass ? colors.textPrimary : '#FFFFFF',
            headerTitleStyle: {
              color: '#FFFFFF',
              fontSize: 15,
              fontWeight: '600',
            },
            contentStyle: { backgroundColor: '#000000' },
            statusBarStyle: 'light',
            ...(Platform.OS === 'ios'
              ? { scrollEdgeEffects: { top: 'hidden' } }
              : { statusBarTranslucent: true }),
          }}
        />
        <Stack.Screen
          name="imgur-config"
          options={{
            title: 'Imgur 图床',
            presentation: 'modal',
          }}
        />
        <Stack.Screen
          name="uploaded-image-picker"
          options={{
            title: '已上传图库',
            presentation: 'modal',
          }}
        />
        <Stack.Screen
          name="appearance"
          options={{
            title: '主题个性化',
            presentation: 'modal',
            headerTransparent: true,
            headerStyle: { backgroundColor: 'transparent' },
            headerShadowVisible: false,
          }}
        />
        <Stack.Screen
          name="home-settings"
          options={{
            title: '浏览与交互',
            presentation: 'modal',
          }}
        />
        <Stack.Screen
          name="reading"
          options={{
            title: '阅读与排版',
            presentation: 'modal',
          }}
        />
        <Stack.Screen
          name="fonts"
          options={{
            title: '字体管理',
            presentation: 'modal',
          }}
        />
        {Platform.OS === 'ios' && (
          <Stack.Screen name="icloud" options={{ title: 'iCloud 同步', presentation: 'modal' }} />
        )}
        <Stack.Screen
          name="notification-settings"
          options={{
            title: '消息通知',
            presentation: 'modal',
          }}
        />
        <Stack.Screen
          name="settings/ech"
          options={{
            title: 'ECH',
            presentation: 'modal',
          }}
        />
        <Stack.Screen
          name="settings/proxy"
          options={{
            title: '网络代理',
            presentation: 'modal',
          }}
        />
        <Stack.Screen
          name="node-widget-config"
          options={{
            title: '节点小组件',
            presentation: 'modal',
          }}
        />
        <Stack.Screen
          name="browser-redirect"
          options={{
            title: '在 V2Pal 中打开',
            presentation: 'modal',
          }}
        />
        <Stack.Screen
          name="app-icon"
          options={{
            title: '应用图标',
            ...(Platform.OS === 'ios'
              ? {
                  presentation: 'formSheet',
                  sheetAllowedDetents: [0.32],
                  sheetGrabberVisible: true,
                }
              : {
                  presentation: 'formSheet',
                  headerShown: false,
                  sheetAllowedDetents: [0.38],
                  sheetCornerRadius: 24,
                  sheetGrabberVisible: true,
                  sheetLargestUndimmedDetentIndex: 'none',
                  contentStyle: { backgroundColor: colors.canvas },
                }),
          }}
        />
        <Stack.Screen
          name="legal"
          options={{
            title: '隐私与条款',
            presentation: 'modal',
          }}
        />
        <Stack.Screen
          name="web-signin"
          options={{
            title: '登录 V2EX',
            presentation: 'modal',
          }}
        />
        <Stack.Screen
          name="edit-tabs"
          options={{
            title: '编辑首页标签',
            presentation: 'modal',
          }}
        />
        <Stack.Screen
          name="edit-home-actions"
          options={{
            title: '右上角按钮',
            presentation: 'modal',
          }}
        />
        <Stack.Screen
          name="edit-tab-bar"
          options={{
            title: '底部导航栏',
            presentation: 'modal',
          }}
        />
      </Stack>
      <Base64DecodeHost />
      {Platform.OS === 'android' ? <ActionMenuHost /> : null}
      <EchFloatingHost />
      <WorldHost />
      {DevFloatingHost ? <DevFloatingHost /> : null}
      <RootStartupAndEffects />
    </ThemeProvider>
  );
}

function renderObserveErrorFallback({ error, resetError }: ObserveErrorBoundaryFallbackProps) {
  return <ObserveErrorFallback error={error} resetError={resetError} />;
}

export default function RootLayout() {
  useEffect(() => {
    void captureStartupStorageSnapshot();
  }, []);

  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            retry: shouldRetryQuery,
            refetchOnWindowFocus: false,
          },
        },
      }),
  );

  return (
    <ObserveRoot errorBoundaryFallback={renderObserveErrorFallback}>
      <GestureHandlerRootView style={{ flex: 1 }}>
        <SafeAreaProvider>
          <QueryClientProvider client={queryClient}>
            <AuthProvider>
              <BrowsingHistoryProvider>
                <NodeHistoryProvider>
                  <UploadedImagesProvider>
                    <HomeTabsProvider>
                      <ImageServiceProvider>
                        <ImgurProvider>
                          <ModerationProvider>
                            <AppThemeProvider>
                              {Platform.OS === 'ios' && <CloudStartup />}
                              <HomeSnapshotSync />
                              <UserListsSnapshotSync />
                              <RootNavigator />
                            </AppThemeProvider>
                          </ModerationProvider>
                        </ImgurProvider>
                      </ImageServiceProvider>
                    </HomeTabsProvider>
                  </UploadedImagesProvider>
                </NodeHistoryProvider>
              </BrowsingHistoryProvider>
            </AuthProvider>
          </QueryClientProvider>
        </SafeAreaProvider>
      </GestureHandlerRootView>
    </ObserveRoot>
  );
}
