import { useQueryClient } from '@tanstack/react-query';
import {
  Button as SwiftUIButton,
  Host as SwiftUIHost,
  Image as SwiftUIImage,
  Menu as SwiftUIMenu,
  Section as SwiftUISection,
} from '@expo/ui/swift-ui';
import {
  accessibilityLabel,
  contentShape,
  frame,
  menuOrder,
  shapes,
} from '@expo/ui/swift-ui/modifiers';
import { GlassView, isLiquidGlassAvailable } from 'expo-glass-effect';
import * as Haptics from '@/utils/haptics';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Keyboard, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FullWindowOverlay } from 'react-native-screens';
import { scheduleOnRN } from 'react-native-worklets';

import {
  getDevLocateBannerPreviewEnabled,
  subscribeDevLocateBannerPreview,
  toggleDevLocateBannerPreview,
  triggerDevMockHomeFeedUpdate,
  triggerDevMockTopicRepliesUpdate,
} from '@/dev/mockUpdates';
import { useDevFloatingVisible } from '@/dev/useDevFloatingVisible';
import {
  computeFloatingSnapBounds,
  resolveFloatingPosition,
  type FloatingAnchor,
  type FloatingEdge,
} from '@/services/ech/floatingState';
import { useAppTheme } from '@/theme/ThemeProvider';
import { clearOtherCache, clearQueryCache } from '@/utils/storageCache';
import { toastError, toastInfo, toastSuccess } from '@/utils/toast';

const PILL_DIAMETER = 42;
const EDGE_MARGIN = 6;
const SPRING_CONFIG = { damping: 22, stiffness: 280, mass: 0.85 };
const DEFAULT_ANCHOR: FloatingAnchor = { edge: 'right', yRatio: 0.36 };
const MENU_MODIFIERS = [menuOrder('fixed'), accessibilityLabel('开发调试菜单')];
const ICON_MODIFIERS = [
  frame({ width: PILL_DIAMETER, height: PILL_DIAMETER }),
  contentShape(shapes.circle()),
];

export function DevFloatingHost() {
  if (!__DEV__) return null;
  return <DevFloatingHostGate />;
}

function DevFloatingHostGate() {
  const { visible } = useDevFloatingVisible();
  if (!visible) return null;
  return <DevFloatingOverlay />;
}

function DevFloatingOverlay() {
  const { colors } = useAppTheme();
  const queryClient = useQueryClient();
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();

  const [keyboardVisible, setKeyboardVisible] = useState(false);
  const [locateBannerPreview, setLocateBannerPreview] = useState(
    getDevLocateBannerPreviewEnabled,
  );
  const anchorRef = useRef<FloatingAnchor>(DEFAULT_ANCHOR);
  const initializedRef = useRef(false);
  const clearingCacheRef = useRef(false);

  const bounds = useMemo(
    () =>
      computeFloatingSnapBounds({
        width: screenWidth,
        height: screenHeight,
        insets,
        pillWidth: PILL_DIAMETER,
        pillHeight: PILL_DIAMETER,
        edgeMargin: EDGE_MARGIN,
      }),
    [screenWidth, screenHeight, insets],
  );

  const initialPos = useMemo(
    () => resolveFloatingPosition(DEFAULT_ANCHOR, bounds),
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
    const showSub = Keyboard.addListener('keyboardWillShow', () => {
      setKeyboardVisible(true);
    });
    const hideSub = Keyboard.addListener('keyboardWillHide', () => {
      setKeyboardVisible(false);
    });
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  useEffect(() => {
    return subscribeDevLocateBannerPreview(setLocateBannerPreview);
  }, []);

  const commitAnchor = useCallback((edge: FloatingEdge, yRatio: number) => {
    anchorRef.current = { edge, yRatio };
  }, []);

  const handleMockHomeFeed = useCallback(() => {
    void Haptics.selectionAsync();
    const handled = triggerDevMockHomeFeedUpdate(3);
    if (!handled) {
      toastInfo('未找到已加载的首页 Tab', '请先切到首页等待列表加载后再试');
    }
  }, []);

  const handleMockTopicReplies = useCallback(() => {
    void Haptics.selectionAsync();
    const handled = triggerDevMockTopicRepliesUpdate(2);
    if (!handled) {
      toastInfo('当前不在帖子详情页', '请先打开任意帖子后再试');
    }
  }, []);

  const handleToggleLocateBannerPreview = useCallback(() => {
    void Haptics.selectionAsync();
    const enabled = toggleDevLocateBannerPreview();
    toastInfo(
      enabled ? '已开启楼层定位悬浮窗常显' : '已关闭楼层定位悬浮窗常显',
      enabled ? '在任意帖子详情页顶部即可查看样式' : undefined,
    );
  }, []);

  const handleClearCache = useCallback(() => {
    void Haptics.selectionAsync();
    if (clearingCacheRef.current) return;
    clearingCacheRef.current = true;
    clearQueryCache(queryClient);
    void clearOtherCache()
      .then(() => {
        toastSuccess('缓存已清空');
      })
      .catch(() => {
        toastError('清空缓存失败');
      })
      .finally(() => {
        clearingCacheRef.current = false;
      });
  }, [queryClient]);

  /* eslint-disable react-hooks/immutability, react-hooks/refs */
  const panGesture = useMemo(
    () =>
      Gesture.Pan()
        .minDistance(8)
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
          const edge: FloatingEdge = projectedX <= midX ? 'left' : 'right';
          const targetX = edge === 'left' ? leftBound.value : rightBound.value;
          const targetY = Math.min(Math.max(translateY.value, minYBound.value), maxYBound.value);
          const spanY = maxYBound.value - minYBound.value;
          const yRatio =
            spanY > 0 ? Math.min(Math.max((targetY - minYBound.value) / spanY, 0), 1) : 0;

          translateX.value = withSpring(targetX, SPRING_CONFIG);
          translateY.value = withSpring(targetY, SPRING_CONFIG);
          scheduleOnRN(commitAnchor, edge, yRatio);
        }),
    [
      commitAnchor,
      dragStartX,
      dragStartY,
      leftBound,
      maxYBound,
      minYBound,
      rightBound,
      translateX,
      translateY,
    ],
  );
  /* eslint-enable react-hooks/immutability, react-hooks/refs */

  const pillAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: translateX.value }, { translateY: translateY.value }],
  }));

  if (keyboardVisible) return null;

  const useLiquidGlass = isLiquidGlassAvailable();
  const menuTrigger = (
    <SwiftUIHost
      alignment="center"
      ignoreSafeArea="all"
      colorScheme={colors.isDark ? 'dark' : 'light'}
      style={styles.menuHost}
    >
      <SwiftUIMenu
        modifiers={MENU_MODIFIERS}
        label={
          <SwiftUIImage
            systemName="ladybug"
            size={18}
            color={colors.brand}
            modifiers={ICON_MODIFIERS}
          />
        }
      >
        <SwiftUISection title="开发调试">
          <SwiftUIButton
            label="模拟首页 3 条新主题"
            systemImage="sparkles"
            onPress={handleMockHomeFeed}
          />
          <SwiftUIButton
            label="帖子内容增加 2 条回复"
            systemImage="bubble.left.and.bubble.right"
            onPress={handleMockTopicReplies}
          />
          <SwiftUIButton
            label={locateBannerPreview ? '关闭楼层定位悬浮窗' : '常显楼层定位悬浮窗'}
            systemImage={locateBannerPreview ? 'eye.slash' : 'arrow.down.to.line'}
            onPress={handleToggleLocateBannerPreview}
          />
        </SwiftUISection>
        <SwiftUISection>
          <SwiftUIButton
            label="清空缓存"
            systemImage="trash"
            role="destructive"
            onPress={handleClearCache}
          />
        </SwiftUISection>
      </SwiftUIMenu>
    </SwiftUIHost>
  );

  return (
    <FullWindowOverlay>
      <GestureHandlerRootView style={StyleSheet.absoluteFill} pointerEvents="box-none">
        <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
          <GestureDetector gesture={panGesture}>
            <Animated.View style={[styles.pillAnchor, pillAnimatedStyle]}>
              {useLiquidGlass ? (
                <GlassView style={styles.pillCircle} glassEffectStyle="regular" isInteractive>
                  {menuTrigger}
                </GlassView>
              ) : (
                <View
                  style={[
                    styles.pillCircle,
                    styles.pillFallback,
                    {
                      backgroundColor: colors.isDark
                        ? 'rgba(28, 28, 30, 0.9)'
                        : 'rgba(255, 255, 255, 0.94)',
                      borderColor: colors.divider,
                    },
                  ]}
                >
                  {menuTrigger}
                </View>
              )}
            </Animated.View>
          </GestureDetector>
        </View>
      </GestureHandlerRootView>
    </FullWindowOverlay>
  );
}

const styles = StyleSheet.create({
  pillAnchor: {
    position: 'absolute',
    top: 0,
    left: 0,
    zIndex: 1000,
  },
  pillCircle: {
    width: PILL_DIAMETER,
    height: PILL_DIAMETER,
    borderRadius: PILL_DIAMETER / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pillFallback: {
    borderWidth: StyleSheet.hairlineWidth,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.16,
    shadowRadius: 8,
  },
  menuHost: {
    width: PILL_DIAMETER,
    height: PILL_DIAMETER,
  },
});
