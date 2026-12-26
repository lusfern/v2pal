import Ionicons from '@react-native-vector-icons/ionicons';
import { useQueryClient } from '@tanstack/react-query';
import * as Haptics from '@/utils/haptics';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Keyboard, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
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
import { showActionMenu } from '@/utils/moderationActions';
import { clearOtherCache, clearQueryCache } from '@/utils/storageCache';
import { toastError, toastInfo, toastSuccess } from '@/utils/toast';

const PILL_DIAMETER = 42;
const EDGE_MARGIN = 6;
const SPRING_CONFIG = { damping: 22, stiffness: 280, mass: 0.85 };
const DEFAULT_ANCHOR: FloatingAnchor = { edge: 'right', yRatio: 0.36 };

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
    const showSub = Keyboard.addListener('keyboardDidShow', () => {
      setKeyboardVisible(true);
    });
    const hideSub = Keyboard.addListener('keyboardDidHide', () => {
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

  const handleClearCache = useCallback(() => {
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

  const handleOpenMenu = useCallback(() => {
    void Haptics.selectionAsync();
    showActionMenu('开发调试', undefined, [
      {
        label: '模拟首页 3 条新主题',
        onPress: () => {
          const handled = triggerDevMockHomeFeedUpdate(3);
          if (!handled) {
            toastInfo('未找到已加载的首页 Tab', '请先切到首页等待列表加载后再试');
          }
        },
      },
      {
        label: '帖子内容增加 2 条回复',
        onPress: () => {
          const handled = triggerDevMockTopicRepliesUpdate(2);
          if (!handled) {
            toastInfo('当前不在帖子详情页', '请先打开任意帖子后再试');
          }
        },
      },
      {
        label: locateBannerPreview ? '关闭楼层定位悬浮窗' : '常显楼层定位悬浮窗',
        onPress: () => {
          const enabled = toggleDevLocateBannerPreview();
          toastInfo(
            enabled ? '已开启楼层定位悬浮窗常显' : '已关闭楼层定位悬浮窗常显',
            enabled ? '在任意帖子详情页顶部即可查看样式' : undefined,
          );
        },
      },
      {
        label: '清空缓存',
        destructive: true,
        onPress: handleClearCache,
      },
    ]);
  }, [handleClearCache, locateBannerPreview]);

  /* eslint-disable react-hooks/immutability, react-hooks/refs */
  const gesture = useMemo(() => {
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
        const edge: FloatingEdge = projectedX <= midX ? 'left' : 'right';
        const targetX = edge === 'left' ? leftBound.value : rightBound.value;
        const targetY = Math.min(Math.max(translateY.value, minYBound.value), maxYBound.value);
        const spanY = maxYBound.value - minYBound.value;
        const yRatio =
          spanY > 0 ? Math.min(Math.max((targetY - minYBound.value) / spanY, 0), 1) : 0;

        translateX.value = withSpring(targetX, SPRING_CONFIG);
        translateY.value = withSpring(targetY, SPRING_CONFIG);
        scheduleOnRN(commitAnchor, edge, yRatio);
      });

    const tap = Gesture.Tap()
      .maxDuration(260)
      .onEnd((_e, success) => {
        if (success) {
          scheduleOnRN(handleOpenMenu);
        }
      });

    return Gesture.Exclusive(pan, tap);
  }, [
    commitAnchor,
    dragStartX,
    dragStartY,
    handleOpenMenu,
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

  if (keyboardVisible) return null;

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
      <GestureDetector gesture={gesture}>
        <Animated.View
          style={[styles.pillAnchor, pillAnimatedStyle]}
          accessibilityRole="button"
          accessibilityLabel="开发调试悬浮球"
        >
          <View
            style={[
              styles.pillCircle,
              {
                backgroundColor: colors.isDark
                  ? 'rgba(28, 28, 30, 0.9)'
                  : 'rgba(255, 255, 255, 0.94)',
                borderColor: colors.divider,
              },
            ]}
          >
            <Ionicons name="bug-outline" size={19} color={colors.brand} />
          </View>
        </Animated.View>
      </GestureDetector>
    </View>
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
    borderWidth: StyleSheet.hairlineWidth,
    elevation: 6,
  },
});
