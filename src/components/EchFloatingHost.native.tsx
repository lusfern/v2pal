import Ionicons from '@react-native-vector-icons/ionicons';
import { GlassView, isLiquidGlassAvailable } from 'expo-glass-effect';
import * as Haptics from '@/utils/haptics';
import { router, usePathname } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Keyboard,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, {
  FadeIn,
  FadeOut,
  SlideInDown,
  SlideOutDown,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FullWindowOverlay } from 'react-native-screens';
import { scheduleOnRN } from 'react-native-worklets';

import {
  computeFloatingSnapBounds,
  FLOATING_PILL_METRICS,
  formatFloatingPillLabel,
  isModalPathForEchFloating,
  resolveFloatingPosition,
  shouldHideEchFloatingForPath,
  type FloatingAnchor,
  type FloatingEdge,
  type FloatingPillSize,
} from '@/services/ech/floatingState';
import type { EchNode } from '@/services/ech/request';
import {
  canSelectNode,
  echAvailable,
  echEnabled,
  echStatus,
  getEchFloatingAnchor,
  getEchFloatingEnabled,
  getEchFloatingSize,
  getLastKnownEchNode,
  hydrateEchFloatingEnabled,
  selectNode,
  setEchEnabled,
  setEchFloatingAnchor,
  subscribeEchState,
} from '@/services/ech/transport.native';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing, typography } from '@/theme/tokens';
import { toastError, toastSuccess } from '@/utils/toast';

const EDGE_MARGIN = 6;
const SPRING_CONFIG = { damping: 22, stiffness: 280, mass: 0.85 };

export function EchFloatingHost() {
  const [active, setActive] = useState(() => echAvailable && getEchFloatingEnabled());

  useEffect(() => {
    if (!echAvailable) return;
    const sync = () => {
      setActive(getEchFloatingEnabled());
    };
    void hydrateEchFloatingEnabled().then(sync);
    sync();
    return subscribeEchState(sync);
  }, []);

  if (!echAvailable || !active) return null;
  return <EchFloatingOverlay />;
}

function EchFloatingOverlay() {
  const { colors } = useAppTheme();
  const pathname = usePathname();
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();

  const [echOn, setEchOn] = useState(() => echEnabled());
  const [floatingSize, setFloatingSize] = useState<FloatingPillSize>(() => getEchFloatingSize());
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [overlayKey, setOverlayKey] = useState(0);
  const [busyAction, setBusyAction] = useState<'reselect' | 'select' | null>(null);
  const [node, setNode] = useState<EchNode | null>(() => (echEnabled() ? getLastKnownEchNode() : null));
  const metrics = FLOATING_PILL_METRICS[floatingSize];
  const [pillSize, setPillSize] = useState({
    width: metrics.diameter,
    height: metrics.diameter,
  });

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPillSize({ width: metrics.diameter, height: metrics.diameter });
  }, [metrics.diameter]);

  const anchorRef = useRef<FloatingAnchor>(getEchFloatingAnchor());
  const initializedRef = useRef(false);
  const busyActionRef = useRef<'reselect' | 'select' | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const updateBusyAction = useCallback((next: 'reselect' | 'select' | null) => {
    busyActionRef.current = next;
    setBusyAction(next);
  }, []);

  const bounds = useMemo(
    () =>
      computeFloatingSnapBounds({
        width: screenWidth,
        height: screenHeight,
        insets,
        pillWidth: pillSize.width,
        pillHeight: pillSize.height,
        edgeMargin: EDGE_MARGIN,
      }),
    [screenWidth, screenHeight, insets, pillSize.width, pillSize.height],
  );

  const initialPos = useMemo(
    () => resolveFloatingPosition(getEchFloatingAnchor(), bounds),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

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
    } else {
      translateX.value = withSpring(target.x, SPRING_CONFIG);
      translateY.value = withSpring(target.y, SPRING_CONFIG);
    }
  }, [bounds, leftBound, rightBound, minYBound, maxYBound, translateX, translateY]);

  useEffect(() => {
    const syncState = () => {
      const nextOn = echEnabled();
      setEchOn(nextOn);
      setFloatingSize(getEchFloatingSize());
      setNode(nextOn ? getLastKnownEchNode() : null);
    };
    syncState();
    const unsub = subscribeEchState(syncState);
    if (echEnabled() && !getLastKnownEchNode()) {
      void echStatus('read').catch(() => {});
    }
    return unsub;
  }, []);

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const showSub = Keyboard.addListener(showEvent, () => {
      setKeyboardVisible(true);
      setMenuOpen(false);
    });
    const hideSub = Keyboard.addListener(hideEvent, () => {
      setKeyboardVisible(false);
    });
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  const hiddenByPath = shouldHideEchFloatingForPath(pathname);

  useEffect(() => {
    if (hiddenByPath) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setMenuOpen(false);
    }
  }, [hiddenByPath]);

  // iOS FullWindowOverlay only calls addSubview once on mount, so native modals presented later
  // insert their UITransitionView above it. Remount FullWindowOverlay after modal entry to bring
  // the floating button back to the top of the window without losing shared-value position.
  useEffect(() => {
    if (Platform.OS !== 'ios' || hiddenByPath || !isModalPathForEchFloating(pathname)) return;
    const timer = setTimeout(() => {
      setOverlayKey((prev) => prev + 1);
    }, 120);
    return () => clearTimeout(timer);
  }, [pathname, hiddenByPath]);

  const closeMenu = useCallback(() => {
    setMenuOpen(false);
  }, []);

  const commitAnchor = useCallback((edge: FloatingEdge, yRatio: number) => {
    const next = { edge, yRatio };
    anchorRef.current = next;
    void setEchFloatingAnchor(next);
  }, []);

  const refreshNodesOnOpen = useCallback(async () => {
    if (!echEnabled()) return;
    const current = await echStatus('read').catch(() => null);
    if (!mountedRef.current || !echEnabled()) return;
    if (current?.nodes?.length || busyActionRef.current) return;
    updateBusyAction('reselect');
    try {
      await echStatus('reselect');
    } catch {
      void echStatus('read').catch(() => {});
    } finally {
      if (mountedRef.current) {
        updateBusyAction(null);
      }
    }
  }, [updateBusyAction]);

  const handleToggleMenu = useCallback(() => {
    void Haptics.selectionAsync();
    setMenuOpen((prev) => {
      const next = !prev;
      if (next && echEnabled()) {
        void refreshNodesOnOpen();
      }
      return next;
    });
  }, [refreshNodesOnOpen]);

  const handleToggleEch = useCallback(
    async (nextValue: boolean) => {
      if (busyActionRef.current) return;
      void Haptics.selectionAsync();
      try {
        setEchEnabled(nextValue);
      } catch {
        toastError('无法保存 ECH 设置');
        return;
      }
      if (!nextValue) {
        toastSuccess('已关闭 ECH');
        return;
      }
      toastSuccess('已开启 ECH');
      updateBusyAction('reselect');
      try {
        await echStatus('reselect');
      } catch {
        toastError('测速失败，请稍后重试');
        void echStatus('read').catch(() => {});
      } finally {
        if (mountedRef.current) {
          updateBusyAction(null);
        }
      }
    },
    [updateBusyAction],
  );

  const handleSelectNode = useCallback(
    async (ip: string) => {
      if (busyActionRef.current) return;
      void Haptics.selectionAsync();
      updateBusyAction('select');
      try {
        await selectNode(ip);
        setMenuOpen(false);
        toastSuccess(ip ? '已切换到手动节点' : '已恢复自动优选');
      } catch {
        toastError('节点切换失败，请重新测速');
        void echStatus('read').catch(() => {});
      } finally {
        if (mountedRef.current) {
          updateBusyAction(null);
        }
      }
    },
    [updateBusyAction],
  );

  const handleReselect = useCallback(async () => {
    if (busyActionRef.current) return;
    void Haptics.selectionAsync();
    updateBusyAction('reselect');
    try {
      const next = await echStatus('reselect');
      const count = next.nodes?.length;
      toastSuccess('测速完成', {
        message: count ? `${count}/${next.total ?? count} 个节点可用` : undefined,
      });
    } catch {
      toastError('测速失败，请稍后重试');
      void echStatus('read').catch(() => {});
    } finally {
      if (mountedRef.current) {
        updateBusyAction(null);
      }
    }
  }, [updateBusyAction]);

  const handleOpenSettings = useCallback(() => {
    void Haptics.selectionAsync();
    setMenuOpen(false);
    if (pathname?.replace(/\/+$/, '') === '/settings/ech') return;
    router.push('/settings/ech');
  }, [pathname]);

  /* eslint-disable react-hooks/immutability, react-hooks/refs */
  const gesture = useMemo(() => {
    const pan = Gesture.Pan()
      .minDistance(6)
      .onBegin(() => {
        dragStartX.value = translateX.value;
        dragStartY.value = translateY.value;
      })
      .onStart(() => {
        scheduleOnRN(closeMenu);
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
        const edge: FloatingEdge = projectedX <= midX ? 'left' : 'right';
        const targetX = edge === 'left' ? leftBound.value : rightBound.value;
        const targetY = Math.min(Math.max(translateY.value, minYBound.value), maxYBound.value);
        const spanY = maxYBound.value - minYBound.value;
        const yRatio = spanY > 0 ? Math.min(Math.max((targetY - minYBound.value) / spanY, 0), 1) : 0;

        translateX.value = withSpring(targetX, SPRING_CONFIG);
        translateY.value = withSpring(targetY, SPRING_CONFIG);
        scheduleOnRN(commitAnchor, edge, yRatio);
      });

    const tap = Gesture.Tap()
      .maxDuration(260)
      .onEnd((_e, success) => {
        if (success) {
          scheduleOnRN(handleToggleMenu);
        }
      });

    return Gesture.Exclusive(pan, tap);
  }, [
    closeMenu,
    commitAnchor,
    dragStartX,
    dragStartY,
    handleToggleMenu,
    leftBound,
    maxYBound,
    minYBound,
    rightBound,
    translateX,
    translateY,
  ]);
  /* eslint-enable react-hooks/immutability, react-hooks/refs */

  const pillAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: translateX.value }, { translateY: translateY.value }],
  }));

  if (hiddenByPath || keyboardVisible) return null;

  const nodes = echOn ? (node?.nodes ?? []) : [];
  const isWideScreen = screenWidth > 520;
  const useLiquidGlass = Platform.OS === 'ios' && isLiquidGlassAvailable();
  const pillLabel = formatFloatingPillLabel(node);
  const pillIcon = busyAction ? (
    <ActivityIndicator
      size="small"
      color={colors.success}
      style={{ transform: [{ scale: metrics.spinnerScale }] }}
    />
  ) : (
    <>
      <Ionicons
        name={echOn ? 'shield-checkmark' : 'shield-outline'}
        size={metrics.iconSize}
        color={echOn ? colors.success : colors.textPrimary}
      />
      {!echOn && (
        <View
          style={[
            styles.offStatusDot,
            {
              right: metrics.dotOffset,
              bottom: metrics.dotOffset,
              width: metrics.dotSize,
              height: metrics.dotSize,
              borderRadius: metrics.dotSize / 2,
              backgroundColor: colors.warning,
              borderColor: colors.isDark ? 'rgba(28, 28, 30, 0.85)' : 'rgba(255, 255, 255, 0.9)',
            },
          ]}
        />
      )}
    </>
  );
  const sheetSubtitle = !echOn
    ? '已关闭'
    : node?.ip
      ? [
          node.manual ? '手动节点' : '自动优选',
          node.ip,
          node.latency != null ? `${node.latency} ms` : '',
        ]
          .filter(Boolean)
          .join(' · ')
      : node?.manual
        ? '手动节点'
        : '自动优选';

  const content = (
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
      {menuOpen && (
        <View style={styles.sheetHost} pointerEvents="box-none">
          <Animated.View
            entering={FadeIn.duration(160)}
            exiting={FadeOut.duration(140)}
            style={styles.sheetBackdrop}
          >
            <Pressable
              accessibilityLabel="关闭 ECH 快捷面板"
              style={StyleSheet.absoluteFill}
              onPress={closeMenu}
            />
          </Animated.View>

          <Animated.View
            entering={SlideInDown.duration(220)}
            exiting={SlideOutDown.duration(180)}
            style={[
              styles.sheetCard,
              isWideScreen
                ? [
                    styles.sheetCardWide,
                    {
                      marginBottom: Math.max(insets.bottom, spacing.lg),
                    },
                  ]
                : {
                    paddingBottom: Math.max(insets.bottom, spacing.lg),
                  },
              {
                backgroundColor: colors.card,
                borderColor: colors.divider,
              },
            ]}
          >
            <View style={styles.sheetHandleWrap}>
              <View style={[styles.sheetHandle, { backgroundColor: colors.divider }]} />
            </View>

            <View style={[styles.sheetHeader, { borderBottomColor: colors.divider }]}>
              <View
                style={[
                  styles.sheetIconWrap,
                  {
                    backgroundColor: echOn ? `${colors.success}1C` : colors.surface2,
                  },
                ]}
              >
                <Ionicons
                  name={echOn ? 'shield-checkmark' : 'shield-outline'}
                  size={18}
                  color={echOn ? colors.success : colors.textSecondary}
                />
              </View>
              <View style={styles.flex1}>
                <Text style={[typography.body, styles.sheetTitle, { color: colors.textPrimary }]}>
                  ECH
                </Text>
                <Text
                  numberOfLines={1}
                  ellipsizeMode="middle"
                  style={[typography.metadata, styles.tabular, { color: colors.textSecondary }]}
                >
                  {sheetSubtitle}
                </Text>
              </View>
              <Switch
                accessibilityLabel="快速开关 ECH"
                value={echOn}
                disabled={!!busyAction}
                onValueChange={(val) => void handleToggleEch(val)}
                trackColor={{ false: colors.surface2, true: colors.success }}
                ios_backgroundColor={colors.surface2}
              />
            </View>

            {echOn && (
              <ScrollView
                style={[styles.sheetList, { maxHeight: Math.min(260, screenHeight * 0.38) }]}
                bounces={false}
              >
                {canSelectNode && (
                  <Pressable
                    accessibilityRole="radio"
                    accessibilityState={{ checked: !node?.manual, disabled: !!busyAction }}
                    disabled={!!busyAction || !node?.manual}
                    style={({ pressed }) => [styles.sheetRow, pressed && { opacity: 0.6 }]}
                    onPress={() => void handleSelectNode('')}
                  >
                    <Ionicons
                      name={!node?.manual ? 'checkmark-circle' : 'ellipse-outline'}
                      size={20}
                      color={!node?.manual ? colors.brand : colors.textTertiary}
                    />
                    <Text
                      numberOfLines={1}
                      style={[typography.body, styles.flex1, { color: colors.textPrimary }]}
                    >
                      自动优选
                    </Text>
                  </Pressable>
                )}

                {canSelectNode && nodes.length > 0 ? (
                  nodes.map((candidate) => {
                    const selected = Boolean(node?.manual && node.ip === candidate.ip);
                    return (
                      <Pressable
                        key={candidate.ip}
                        accessibilityRole="radio"
                        accessibilityState={{ checked: selected, disabled: !!busyAction }}
                        disabled={!!busyAction || selected}
                        style={({ pressed }) => [styles.sheetRow, pressed && { opacity: 0.6 }]}
                        onPress={() => void handleSelectNode(candidate.ip)}
                      >
                        <Ionicons
                          name={selected ? 'checkmark-circle' : 'ellipse-outline'}
                          size={20}
                          color={selected ? colors.brand : colors.textTertiary}
                        />
                        <Text
                          numberOfLines={1}
                          ellipsizeMode="middle"
                          style={[typography.body, styles.flex1, { color: colors.textPrimary }]}
                        >
                          {candidate.ip}
                        </Text>
                        <Text
                          style={[
                            typography.metadata,
                            styles.tabular,
                            { color: colors.textSecondary },
                          ]}
                        >
                          {candidate.latency} ms
                        </Text>
                      </Pressable>
                    );
                  })
                ) : busyAction === 'reselect' ? (
                  <View style={styles.loadingRow}>
                    <ActivityIndicator size="small" color={colors.brand} />
                    <Text style={[typography.metadata, { color: colors.textSecondary }]}>
                      正在获取可用节点…
                    </Text>
                  </View>
                ) : (
                  <Text style={[typography.metadata, styles.emptyHint, { color: colors.textSecondary }]}>
                    暂无可用节点，可点击下方重新测速
                  </Text>
                )}
              </ScrollView>
            )}

            <View
              style={[
                styles.sheetActions,
                echOn && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.divider },
              ]}
            >
              {echOn && (
                <Pressable
                  accessibilityRole="button"
                  disabled={!!busyAction}
                  style={({ pressed }) => [
                    styles.sheetActionButton,
                    {
                      backgroundColor: colors.surface2,
                      opacity: pressed || !!busyAction ? 0.65 : 1,
                    },
                  ]}
                  onPress={() => void handleReselect()}
                >
                  {busyAction === 'reselect' ? (
                    <ActivityIndicator size="small" color={colors.brand} />
                  ) : (
                    <Ionicons name="pulse-outline" size={16} color={colors.textPrimary} />
                  )}
                  <Text
                    style={[
                      typography.metadata,
                      styles.sheetActionText,
                      { color: colors.textPrimary },
                    ]}
                  >
                    {busyAction === 'reselect' ? '正在测速…' : '重新测速'}
                  </Text>
                </Pressable>
              )}
              <Pressable
                accessibilityRole="button"
                style={({ pressed }) => [
                  styles.sheetActionButton,
                  {
                    backgroundColor: colors.surface2,
                    opacity: pressed ? 0.65 : 1,
                  },
                ]}
                onPress={handleOpenSettings}
              >
                <Ionicons name="settings-outline" size={16} color={colors.textPrimary} />
                <Text
                  style={[
                    typography.metadata,
                    styles.sheetActionText,
                    { color: colors.textPrimary },
                  ]}
                >
                  {echOn ? 'ECH 设置' : '打开 ECH 设置'}
                </Text>
              </Pressable>
            </View>
          </Animated.View>
        </View>
      )}

      {!menuOpen && (
        <GestureDetector gesture={gesture}>
          <Animated.View
            accessibilityRole="button"
            accessibilityLabel={
              echOn
                ? pillLabel
                  ? `ECH 已开启，当前延迟 ${pillLabel} 毫秒`
                  : 'ECH 已开启'
                : 'ECH 已关闭'
            }
            onLayout={(event) => {
              const { width, height } = event.nativeEvent.layout;
              if (
                width > 0 &&
                height > 0 &&
                (Math.abs(width - pillSize.width) > 1 || Math.abs(height - pillSize.height) > 1)
              ) {
                setPillSize({ width, height });
              }
            }}
            style={[
              styles.pillWrap,
              {
                width: metrics.diameter,
                height: metrics.diameter,
                borderRadius: metrics.diameter / 2,
              },
              !useLiquidGlass && [
                styles.solidPill,
                {
                  backgroundColor: colors.isDark
                    ? 'rgba(38, 38, 42, 0.92)'
                    : 'rgba(255, 255, 255, 0.92)',
                  borderColor: echOn
                    ? `${colors.success}88`
                    : colors.isDark
                      ? 'rgba(255, 255, 255, 0.22)'
                      : 'rgba(0, 0, 0, 0.14)',
                },
              ],
              pillAnimatedStyle,
            ]}
          >
            {useLiquidGlass ? (
              <GlassView
                glassEffectStyle="regular"
                isInteractive
                colorScheme={colors.isDark ? 'dark' : 'light'}
                style={[
                  styles.glassPill,
                  {
                    width: metrics.diameter,
                    height: metrics.diameter,
                    borderRadius: metrics.diameter / 2,
                  },
                ]}
              >
                {pillIcon}
              </GlassView>
            ) : (
              pillIcon
            )}
          </Animated.View>
        </GestureDetector>
      )}
    </View>
  );

  if (Platform.OS === 'ios') {
    return (
      <FullWindowOverlay key={overlayKey}>
        <GestureHandlerRootView style={StyleSheet.absoluteFill} pointerEvents="box-none">
          {content}
        </GestureHandlerRootView>
      </FullWindowOverlay>
    );
  }

  return (
    <View style={styles.androidOverlay} pointerEvents="box-none">
      {content}
    </View>
  );
}

const styles = StyleSheet.create({
  androidOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 9999,
    elevation: 24,
  },
  pillWrap: {
    position: 'absolute',
    top: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  glassPill: {
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  solidPill: {
    borderWidth: 1,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.16,
    shadowRadius: 6,
    elevation: 5,
  },
  offStatusDot: {
    position: 'absolute',
    borderWidth: 1,
  },
  sheetHost: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    justifyContent: 'flex-end',
  },
  sheetBackdrop: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: 'rgba(0, 0, 0, 0.36)',
  },
  sheetCard: {
    width: '100%',
    maxWidth: 480,
    alignSelf: 'center',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderLeftWidth: StyleSheet.hairlineWidth,
    borderRightWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.16,
    shadowRadius: 16,
    elevation: 14,
  },
  sheetCardWide: {
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    paddingBottom: spacing.lg,
  },
  sheetHandleWrap: {
    alignItems: 'center',
    paddingTop: 8,
    paddingBottom: 4,
  },
  sheetHandle: {
    width: 36,
    height: 4,
    borderRadius: 2,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  sheetIconWrap: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetTitle: {
    fontWeight: '600',
  },
  sheetList: {
    paddingVertical: spacing.xs,
  },
  sheetRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    minHeight: 44,
    paddingVertical: 8,
  },
  emptyHint: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  sheetActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
  },
  sheetActionButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 42,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
  },
  sheetActionText: {
    fontWeight: '600',
  },
  flex1: {
    flex: 1,
  },
  tabular: {
    fontVariant: ['tabular-nums'],
  },
});
