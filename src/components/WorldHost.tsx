import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from '@/utils/haptics';
import { Image } from 'expo-image';
import React, {
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  Alert,
  AppState,
  BackHandler,
  Linking,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { WebView, type WebViewMessageEvent, type WebViewProps } from 'react-native-webview';
import { scheduleOnRN } from 'react-native-worklets';

import { computeFloatingSnapBounds, resolveFloatingPosition } from '@/services/ech/floatingState';
import {
  buildWorldBootstrapScript,
  buildWorldPauseScript,
  closeWorld,
  getWorldFloatingAnchor,
  getWorldKeepAudioWhenMinimized,
  getWorldMode,
  minimizeWorld,
  openWorld,
  setWorldFloatingAnchor,
  shouldPauseWorldAudio,
  shouldPauseWorldRender,
  subscribeWorldMode,
  WORLD_URL,
  type WorldFloatingEdge,
  type WorldHostMode,
} from '@/services/world/state';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing, typography } from '@/theme/tokens';
import { normalizeSafeExternalUrl, openExternalUrl } from '@/utils/externalLink';

const WORLD_ICON = require('@/assets/images/world.webp');
const WORLD_ORIGIN_WHITELIST = ['http://*', 'https://*'];
const WORLD_BACKDROP_COLOR = '#08111D';
const WORLD_BOOTSTRAP_JS = buildWorldBootstrapScript({
  blockMicrophone: Platform.OS !== 'web',
});
const MIC_ALERT_COOLDOWN_MS = 2_000;
const HEADER_HEIGHT = 48;
const FLOATING_PILL_SIZE = 48;
const FLOATING_EDGE_MARGIN = 6;
const FLOATING_SPRING_CONFIG = { damping: 22, stiffness: 280, mass: 0.85 };

interface WorldProgressBarHandle {
  setProgress: (value: number) => void;
}

const WorldProgressBar = React.forwardRef<
  WorldProgressBarHandle,
  { color: string; trackColor: string }
>(function WorldProgressBar({ color, trackColor }, ref) {
  const [progress, setProgress] = useState(0);

  useImperativeHandle(
    ref,
    () => ({
      setProgress: (value: number) => {
        setProgress((prev) => {
          if (value <= 0 || value >= 1) return value;
          return Math.abs(value - prev) >= 0.05 ? value : prev;
        });
      },
    }),
    [],
  );

  if (progress <= 0 || progress >= 1) return null;

  return (
    <View pointerEvents="none" style={[styles.progressTrack, { backgroundColor: trackColor }]}>
      <View
        style={[
          styles.progressBar,
          {
            backgroundColor: color,
            width: `${Math.max(8, Math.round(progress * 100))}%`,
          },
        ]}
      />
    </View>
  );
});

export function WorldHost() {
  const mode = useSyncExternalStore(
    subscribeWorldMode,
    getWorldMode,
    (): WorldHostMode => 'closed',
  );

  if (mode === 'closed') return null;
  return <WorldOverlay mode={mode} />;
}

function WorldOverlay({ mode }: { mode: Exclude<WorldHostMode, 'closed'> }) {
  const { colors } = useAppTheme();
  const insets = useSafeAreaInsets();
  const webViewRef = useRef<WebView<WebViewProps>>(null);
  const progressBarRef = useRef<WorldProgressBarHandle>(null);
  const canGoBackRef = useRef(false);
  const currentUrlRef = useRef(WORLD_URL);
  const pendingCrashReloadRef = useRef(false);
  const lastMicAlertAtRef = useRef(0);
  const [webViewKey, setWebViewKey] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [appState, setAppState] = useState(() => AppState.currentState || 'active');

  const keepAudioWhenMinimized = useSyncExternalStore(
    subscribeWorldMode,
    getWorldKeepAudioWhenMinimized,
    () => true,
  );
  const isExpanded = mode === 'expanded';
  const isMinimized = mode === 'minimized';
  const isRenderPaused = shouldPauseWorldRender(mode, appState);
  const isAudioPaused = shouldPauseWorldAudio(mode, appState, keepAudioWhenMinimized);
  const pauseStateRef = useRef({ render: isRenderPaused, audio: isAudioPaused });
  const isForegroundActiveRef = useRef(isExpanded && appState === 'active');

  useEffect(() => {
    pauseStateRef.current = { render: isRenderPaused, audio: isAudioPaused };
  }, [isRenderPaused, isAudioPaused]);

  useEffect(() => {
    const activeNow = isExpanded && appState === 'active';
    isForegroundActiveRef.current = activeNow;
    if (activeNow && pendingCrashReloadRef.current) {
      pendingCrashReloadRef.current = false;
      setLoadError(null);
      setWebViewKey((k) => k + 1);
    }
  }, [isExpanded, appState]);

  const syncPausedState = useCallback((renderPaused: boolean, audioPaused: boolean) => {
    webViewRef.current?.injectJavaScript(buildWorldPauseScript(renderPaused, audioPaused));
  }, []);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState) => {
      setAppState(nextState);
    });
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    if (Platform.OS === 'web') return;
    syncPausedState(isRenderPaused, isAudioPaused);
  }, [isRenderPaused, isAudioPaused, syncPausedState]);

  useEffect(() => {
    if (Platform.OS !== 'android' || !isExpanded) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (canGoBackRef.current && webViewRef.current) {
        webViewRef.current.goBack();
        return true;
      }
      minimizeWorld();
      return true;
    });
    return () => subscription.remove();
  }, [isExpanded]);

  const handleMinimize = useCallback(() => {
    void Haptics.selectionAsync();
    Alert.alert('挂机模式', '挂机时仅暂停 3D 画面，可选择是否继续播放声音。', [
      { text: '取消', style: 'cancel' },
      { text: '静音挂机', onPress: () => minimizeWorld(false) },
      { text: '继续听声音', onPress: () => minimizeWorld(true) },
    ]);
  }, []);

  const handleResume = useCallback(() => {
    void Haptics.selectionAsync();
    openWorld();
  }, []);

  const handleClose = useCallback(() => {
    void Haptics.selectionAsync();
    Alert.alert(
      '关闭 V2EX World？',
      '关闭后将释放内存，下次进入需重新加载。如果想保留进度并最小化，可以点左侧「挂机」。',
      [
        { text: '取消', style: 'cancel' },
        { text: '挂机', onPress: () => minimizeWorld(true) },
        { text: '关闭', style: 'destructive', onPress: closeWorld },
      ],
    );
  }, []);

  const handleReload = useCallback(() => {
    void Haptics.selectionAsync();
    setLoadError(null);
    progressBarRef.current?.setProgress(0);
    if (loadError) {
      setWebViewKey((k) => k + 1);
      return;
    }
    webViewRef.current?.reload();
  }, [loadError]);

  const handleOpenExternal = useCallback(() => {
    void Haptics.selectionAsync();
    const safeUrl = normalizeSafeExternalUrl(currentUrlRef.current);
    if (!safeUrl) return;
    void Linking.openURL(safeUrl).catch(() => openExternalUrl(safeUrl));
  }, []);

  const handleWebViewMessage = useCallback(
    (event: WebViewMessageEvent) => {
      try {
        const data = JSON.parse(event.nativeEvent.data) as { type?: string } | null;
        if (data?.type === 'mic-unavailable') {
          const now = Date.now();
          if (now - lastMicAlertAtRef.current < MIC_ALERT_COOLDOWN_MS) return;
          lastMicAlertAtRef.current = now;
          Alert.alert(
            'V2Pal 暂不支持麦克风',
            '如需使用麦克风功能，请在系统浏览器中打开。',
            [
              { text: '知道了', style: 'cancel' },
              { text: '系统浏览器打开', onPress: handleOpenExternal },
            ],
          );
        }
      } catch {
        // Ignore non-JSON messages from the page
      }
    },
    [handleOpenExternal],
  );

  const topPad = insets.top;
  const bottomPad = insets.bottom;
  const leftPad = insets.left;
  const rightPad = insets.right;

  return (
    <>
      <View
        pointerEvents={isExpanded ? 'auto' : 'none'}
        style={[
          styles.overlayRoot,
          {
            backgroundColor: WORLD_BACKDROP_COLOR,
            opacity: isExpanded ? 1 : 0,
            zIndex: isExpanded ? 1000 : -1,
            elevation: isExpanded ? 1000 : -1,
            paddingTop: topPad,
            paddingBottom: bottomPad,
            paddingLeft: leftPad,
            paddingRight: rightPad,
          },
        ]}
      >
        <View style={styles.headerBar}>
          <Pressable
            onPress={handleMinimize}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="最小化挂机"
            style={({ pressed }) => [styles.headerBtn, pressed && styles.headerBtnPressed]}
          >
            <Ionicons name="chevron-down" size={20} color="#FFFFFF" />
            <Text style={styles.headerBtnText}>挂机</Text>
          </Pressable>

          <Text style={styles.headerTitle} numberOfLines={1}>
            V2EX World
          </Text>

          <View style={styles.headerRightActions}>
            {Platform.OS !== 'web' ? (
              <Pressable
                onPress={handleReload}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel="刷新页面"
                style={({ pressed }) => [styles.headerIconBtn, pressed && styles.headerBtnPressed]}
              >
                <Ionicons name="refresh" size={18} color="#FFFFFF" />
              </Pressable>
            ) : null}
            <Pressable
              onPress={handleOpenExternal}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="在浏览器中打开"
              style={({ pressed }) => [styles.headerIconBtn, pressed && styles.headerBtnPressed]}
            >
              <Ionicons name="open-outline" size={18} color="#FFFFFF" />
            </Pressable>
            <Pressable
              onPress={handleClose}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="关闭并释放内存"
              style={({ pressed }) => [styles.headerIconBtn, pressed && styles.headerBtnPressed]}
            >
              <Ionicons name="close" size={21} color="#FFFFFF" />
            </Pressable>
          </View>
        </View>

        {Platform.OS === 'web' ? (
          <View style={[styles.centerPane, { backgroundColor: colors.canvas }]}>
            <Image source={WORLD_ICON} style={styles.fallbackIcon} contentFit="contain" />
            <Text style={[typography.navTitle, { color: colors.textPrimary }]}>V2EX World</Text>
            <Text style={[typography.body, styles.fallbackDesc, { color: colors.textSecondary }]}>
              Web 预览环境不支持嵌入式游戏页面，请在浏览器中打开。
            </Text>
            <Pressable
              onPress={handleOpenExternal}
              style={({ pressed }) => [
                styles.primaryButton,
                { backgroundColor: pressed ? colors.brandPressed : colors.brand },
              ]}
            >
              <Ionicons name="open-outline" size={17} color="#FFFFFF" />
              <Text style={[typography.button, { color: '#FFFFFF' }]}>打开 V2EX World</Text>
            </Pressable>
          </View>
        ) : (
          <View style={styles.webWrap}>
            <WebView<WebViewProps>
              key={webViewKey}
              ref={webViewRef}
              source={{ uri: WORLD_URL }}
              originWhitelist={WORLD_ORIGIN_WHITELIST}
              injectedJavaScriptBeforeContentLoaded={WORLD_BOOTSTRAP_JS}
              injectedJavaScriptForMainFrameOnly
              onMessage={handleWebViewMessage}
              sharedCookiesEnabled
              thirdPartyCookiesEnabled
              cacheEnabled
              cacheMode="LOAD_DEFAULT"
              androidLayerType="hardware"
              javaScriptEnabled
              domStorageEnabled
              allowsInlineMediaPlayback
              mediaPlaybackRequiresUserAction={false}
              mediaCapturePermissionGrantType={Platform.OS === 'ios' ? 'deny' : undefined}
              allowsBackForwardNavigationGestures
              decelerationRate={0.998}
              onNavigationStateChange={(navState) => {
                canGoBackRef.current = navState.canGoBack;
                if (navState.url) {
                  currentUrlRef.current = navState.url;
                }
              }}
              onLoadStart={() => {
                setLoadError(null);
              }}
              onLoadProgress={(event) => {
                progressBarRef.current?.setProgress(event.nativeEvent.progress);
              }}
              onLoadEnd={() => {
                progressBarRef.current?.setProgress(1);
                syncPausedState(pauseStateRef.current.render, pauseStateRef.current.audio);
              }}
              onError={(event) => {
                progressBarRef.current?.setProgress(1);
                setLoadError(event.nativeEvent.description || '页面加载失败，请检查网络连接。');
              }}
              onContentProcessDidTerminate={() => {
                setLoadError(null);
                if (isForegroundActiveRef.current) {
                  webViewRef.current?.reload();
                } else {
                  pendingCrashReloadRef.current = true;
                }
              }}
              onRenderProcessGone={() => {
                setLoadError(null);
                if (isForegroundActiveRef.current) {
                  setWebViewKey((k) => k + 1);
                } else {
                  pendingCrashReloadRef.current = true;
                }
              }}
              style={styles.webview}
            />

            <WorldProgressBar
              ref={progressBarRef}
              color={colors.brand}
              trackColor="rgba(255,255,255,0.16)"
            />

            {loadError ? (
              <View
                style={[
                  StyleSheet.absoluteFill,
                  styles.centerPane,
                  { backgroundColor: WORLD_BACKDROP_COLOR },
                ]}
              >
                <Image source={WORLD_ICON} style={styles.fallbackIcon} contentFit="contain" />
                <Text style={[typography.navTitle, { color: '#FFFFFF' }]}>加载失败</Text>
                <Text
                  style={[
                    typography.metadata,
                    styles.fallbackDesc,
                    { color: 'rgba(255,255,255,0.72)' },
                  ]}
                >
                  {loadError}
                </Text>
                <View style={styles.actionRow}>
                  <Pressable
                    onPress={handleReload}
                    style={({ pressed }) => [
                      styles.primaryButton,
                      { backgroundColor: pressed ? colors.brandPressed : colors.brand },
                    ]}
                  >
                    <Ionicons name="refresh" size={16} color="#FFFFFF" />
                    <Text style={[typography.button, { color: '#FFFFFF' }]}>重试</Text>
                  </Pressable>
                  <Pressable
                    onPress={handleOpenExternal}
                    style={({ pressed }) => [
                      styles.secondaryButton,
                      { opacity: pressed ? 0.72 : 1 },
                    ]}
                  >
                    <Ionicons name="open-outline" size={16} color="#FFFFFF" />
                    <Text style={[typography.button, { color: '#FFFFFF' }]}>浏览器打开</Text>
                  </Pressable>
                </View>
              </View>
            ) : null}
          </View>
        )}
      </View>

      {isMinimized ? <WorldFloatingPill onResume={handleResume} /> : null}
    </>
  );
}

function WorldFloatingPill({ onResume }: { onResume: () => void }) {
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const anchorRef = useRef(getWorldFloatingAnchor());
  const initializedRef = useRef(false);

  const bounds = React.useMemo(
    () =>
      computeFloatingSnapBounds({
        width: screenWidth,
        height: screenHeight,
        pillWidth: FLOATING_PILL_SIZE,
        pillHeight: FLOATING_PILL_SIZE,
        insets,
        edgeMargin: FLOATING_EDGE_MARGIN,
      }),
    [screenWidth, screenHeight, insets],
  );

  const initialPos = resolveFloatingPosition(getWorldFloatingAnchor(), bounds);
  const translateX = useSharedValue(initialPos.x);
  const translateY = useSharedValue(initialPos.y);
  const dragStartX = useSharedValue(initialPos.x);
  const dragStartY = useSharedValue(initialPos.y);
  const leftBound = useSharedValue(bounds.leftX);
  const rightBound = useSharedValue(bounds.rightX);
  const minYBound = useSharedValue(bounds.minY);
  const maxYBound = useSharedValue(bounds.maxY);

  useEffect(() => {
    leftBound.value = bounds.leftX;
    rightBound.value = bounds.rightX;
    minYBound.value = bounds.minY;
    maxYBound.value = bounds.maxY;

    const target = resolveFloatingPosition(anchorRef.current, bounds);
    if (!initializedRef.current) {
      initializedRef.current = true;
      translateX.value = target.x;
      translateY.value = target.y;
      return;
    }
    translateX.value = withSpring(target.x, FLOATING_SPRING_CONFIG);
    translateY.value = withSpring(target.y, FLOATING_SPRING_CONFIG);
  }, [
    bounds,
    leftBound,
    maxYBound,
    minYBound,
    rightBound,
    translateX,
    translateY,
  ]);

  const commitAnchor = useCallback((edge: WorldFloatingEdge, yRatio: number) => {
    const next = { edge, yRatio };
    anchorRef.current = next;
    setWorldFloatingAnchor(next);
  }, []);

  /* eslint-disable react-hooks/immutability, react-hooks/refs */
  const gesture = React.useMemo(() => {
    const pan = Gesture.Pan()
      .minDistance(6)
      .onBegin(() => {
        dragStartX.value = translateX.value;
        dragStartY.value = translateY.value;
      })
      .onUpdate((e) => {
        const nextX = dragStartX.value + e.translationX;
        const nextY = dragStartY.value + e.translationY;
        translateX.value = Math.min(Math.max(nextX, leftBound.value), rightBound.value);
        translateY.value = Math.min(Math.max(nextY, minYBound.value), maxYBound.value);
      })
      .onEnd((e) => {
        const midX = (leftBound.value + rightBound.value) / 2;
        const projectedX = translateX.value + e.velocityX * 0.08;
        const edge: WorldFloatingEdge = projectedX <= midX ? 'left' : 'right';
        const targetX = edge === 'left' ? leftBound.value : rightBound.value;
        const targetY = Math.min(Math.max(translateY.value, minYBound.value), maxYBound.value);
        const spanY = maxYBound.value - minYBound.value;
        const yRatio = spanY > 0 ? Math.min(Math.max((targetY - minYBound.value) / spanY, 0), 1) : 0;

        translateX.value = withSpring(targetX, FLOATING_SPRING_CONFIG);
        translateY.value = withSpring(targetY, FLOATING_SPRING_CONFIG);
        scheduleOnRN(commitAnchor, edge, yRatio);
      });

    const tap = Gesture.Tap()
      .maxDuration(260)
      .onEnd((_e, success) => {
        if (success) {
          scheduleOnRN(onResume);
        }
      });

    return Gesture.Exclusive(pan, tap);
  }, [
    commitAnchor,
    dragStartX,
    dragStartY,
    leftBound,
    maxYBound,
    minYBound,
    onResume,
    rightBound,
    translateX,
    translateY,
  ]);
  /* eslint-enable react-hooks/immutability, react-hooks/refs */

  const pillAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: translateX.value }, { translateY: translateY.value }],
  }));

  return (
    <GestureDetector gesture={gesture}>
      <Animated.View
        accessibilityRole="button"
        accessibilityLabel="恢复 V2EX World"
        style={[styles.floatingPill, pillAnimatedStyle]}
      >
        <Image source={WORLD_ICON} style={styles.floatingIcon} contentFit="contain" />
      </Animated.View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  overlayRoot: {
    ...StyleSheet.absoluteFill,
  },
  headerBar: {
    height: HEADER_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(255,255,255,0.12)',
  },
  headerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    height: 36,
    paddingRight: spacing.xs,
  },
  headerBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '600',
  },
  headerTitle: {
    position: 'absolute',
    left: 100,
    right: 110,
    textAlign: 'center',
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '600',
  },
  headerRightActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  headerIconBtn: {
    width: 34,
    height: 34,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 17,
  },
  headerBtnPressed: {
    opacity: 0.65,
  },
  webWrap: {
    flex: 1,
    position: 'relative',
    backgroundColor: WORLD_BACKDROP_COLOR,
  },
  webview: {
    flex: 1,
    backgroundColor: WORLD_BACKDROP_COLOR,
  },
  progressTrack: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 2,
  },
  progressBar: {
    height: 2,
  },
  centerPane: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xl,
    gap: spacing.md,
  },
  fallbackIcon: {
    width: 64,
    height: 64,
    marginBottom: spacing.xs,
  },
  fallbackDesc: {
    textAlign: 'center',
    maxWidth: 320,
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginTop: spacing.xs,
  },
  primaryButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 40,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.pill,
  },
  secondaryButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 40,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.28)',
    backgroundColor: 'rgba(255,255,255,0.1)',
  },
  floatingPill: {
    position: 'absolute',
    top: 0,
    left: 0,
    zIndex: 950,
    elevation: 10,
    width: FLOATING_PILL_SIZE,
    height: FLOATING_PILL_SIZE,
    borderRadius: FLOATING_PILL_SIZE / 2,
    backgroundColor: WORLD_BACKDROP_COLOR,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.22)',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.28,
    shadowRadius: 8,
  },
  floatingIcon: {
    width: 30,
    height: 30,
  },
});
