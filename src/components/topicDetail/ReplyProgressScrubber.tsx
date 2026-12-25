import { GlassView } from 'expo-glass-effect';
import * as Haptics from '@/utils/haptics';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, {
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import type { ReplyQuickPaginationState } from '@/components/topicDetail/ReplyPageJumpPopover';
import { useAppTheme } from '@/theme/ThemeProvider';
import { spacing } from '@/theme/tokens';
import {
  computeFloorProgress,
  computeToolbarScrubberWidth,
  SCRUB_TOP_PROGRESS_THRESHOLD,
} from '@/utils/replyPagination';

const LONG_PRESS_SCRUB_MS = 120;
const DIRECT_PAN_ACTIVE_OFFSET_X = 4;
const SCRUB_SPRING_CONFIG = { damping: 22, stiffness: 360, mass: 0.65 };
const SCRUB_HAPTIC_THROTTLE_MS = 45;

let lastScrubHapticAt = 0;

interface ReplyProgressScrubberProps {
  pagination: ReplyQuickPaginationState;
  useLiquidGlass: boolean;
  glassColorScheme: 'dark' | 'light';
  scrubPreviewPercent: number | null;
  containerStyle?: StyleProp<ViewStyle>;
  onTap: () => void;
  onTouchActiveChange?: (active: boolean) => void;
  onScrubStart: (percent: number) => void;
  onScrubProgress: (progress: number) => void;
  onScrubPercentChange: (percent: number) => void;
  onScrubEnd: (finalProgress: number, shouldCommit: boolean) => void;
}

export function ReplyProgressScrubber({
  pagination,
  useLiquidGlass,
  glassColorScheme,
  scrubPreviewPercent,
  containerStyle,
  onTap,
  onTouchActiveChange,
  onScrubStart,
  onScrubProgress,
  onScrubPercentChange,
  onScrubEnd,
}: ReplyProgressScrubberProps) {
  const { colors } = useAppTheme();
  const {
    totalFloors,
    scrollProgress,
    sortOrder = 'default',
    jumpingTargetFloor,
  } = pagination;
  const isLatestSort = sortOrder === 'latest';
  const isJumping = jumpingTargetFloor !== null;
  const isScrubbing = scrubPreviewPercent !== null;

  const committedProgress =
    jumpingTargetFloor !== null
      ? isLatestSort
        ? 1 - computeFloorProgress(jumpingTargetFloor, totalFloors)
        : computeFloorProgress(jumpingTargetFloor, totalFloors)
      : Math.min(1, Math.max(0, Number.isFinite(scrollProgress) ? scrollProgress : 0));

  const displayPercent = scrubPreviewPercent ?? Math.round(committedProgress * 100);

  const progressSV = useSharedValue(committedProgress);
  const startProgressSV = useSharedValue(committedProgress);
  const trackWidthSV = useSharedValue(110);
  const lastPercentSV = useSharedValue(Math.round(committedProgress * 100));
  const lastSentProgressSV = useSharedValue(committedProgress);
  const isScrubbingSV = useSharedValue(0);
  const scrubOwnerSV = useSharedValue<0 | 1 | 2>(0);
  const didMoveSV = useSharedValue(0);
  const scrubActiveAnimSV = useSharedValue(0);

  useEffect(() => {
    if (isScrubbingSV.get() === 0) {
      progressSV.set(withTiming(committedProgress, { duration: 120 }));
      lastPercentSV.set(Math.round(committedProgress * 100));
    }
  }, [committedProgress, isScrubbingSV, lastPercentSV, progressSV]);

  useEffect(() => {
    return () => {
      onTouchActiveChange?.(false);
    };
  }, [onTouchActiveChange]);

  const notifyTouchActive = useCallback(
    (active: boolean) => {
      onTouchActiveChange?.(active);
    },
    [onTouchActiveChange],
  );

  const handleTrackLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const width = event.nativeEvent.layout.width;
      if (width > 0) {
        trackWidthSV.set(width);
      }
    },
    [trackWidthSV],
  );

  /* eslint-disable react-hooks/immutability */
  const gesture = useMemo(() => {
    const resolvePercentForProgress = (nextProgress: number) => {
      'worklet';
      if (nextProgress <= SCRUB_TOP_PROGRESS_THRESHOLD) return 0;
      if (nextProgress >= 1 - SCRUB_TOP_PROGRESS_THRESHOLD) return 100;
      return Math.min(99, Math.max(1, Math.round(nextProgress * 100)));
    };

    const startScrub = (owner: 1 | 2) => {
      'worklet';
      if (isScrubbingSV.value === 1) return;
      isScrubbingSV.value = 1;
      scrubOwnerSV.value = owner;
      didMoveSV.value = 0;
      startProgressSV.value = progressSV.value;
      lastSentProgressSV.value = progressSV.value;
      const initialPercent = resolvePercentForProgress(progressSV.value);
      lastPercentSV.value = initialPercent;
      scrubActiveAnimSV.value = withSpring(1, SCRUB_SPRING_CONFIG);
      scheduleOnRN(onScrubStart, initialPercent);
    };

    const updateScrub = (translationX: number) => {
      'worklet';
      if (Math.abs(translationX) > 2) {
        didMoveSV.value = 1;
      }
      const span = Math.max(trackWidthSV.value, 90);
      const nextProgress = Math.min(Math.max(startProgressSV.value + translationX / span, 0), 1);
      progressSV.value = nextProgress;
      if (
        nextProgress === 0 ||
        nextProgress === 1 ||
        Math.abs(nextProgress - lastSentProgressSV.value) >= 0.0025
      ) {
        lastSentProgressSV.value = nextProgress;
        scheduleOnRN(onScrubProgress, nextProgress);
      }
      const nextPercent = resolvePercentForProgress(nextProgress);
      if (nextPercent !== lastPercentSV.value) {
        lastPercentSV.value = nextPercent;
        scheduleOnRN(onScrubPercentChange, nextPercent);
      }
    };

    const finishScrub = (owner: 1 | 2, success: boolean) => {
      'worklet';
      // Ignore the losing sibling finalized by Gesture.Race while the winning pan is actively scrubbing.
      if (isScrubbingSV.value === 1 && scrubOwnerSV.value !== owner) {
        return;
      }
      scheduleOnRN(notifyTouchActive, false);
      if (isScrubbingSV.value !== 1) return;
      const finalProgress = progressSV.value;
      const shouldCommit = success && didMoveSV.value === 1;
      isScrubbingSV.value = 0;
      scrubOwnerSV.value = 0;
      scrubActiveAnimSV.value = withSpring(0, SCRUB_SPRING_CONFIG);
      scheduleOnRN(onScrubEnd, finalProgress, shouldCommit);
    };

    const directPan = Gesture.Pan()
      .enabled(!isJumping)
      .activeOffsetX([-DIRECT_PAN_ACTIVE_OFFSET_X, DIRECT_PAN_ACTIVE_OFFSET_X])
      .shouldCancelWhenOutside(false)
      .onBegin(() => {
        scheduleOnRN(notifyTouchActive, true);
      })
      .onStart(() => {
        startScrub(1);
      })
      .onUpdate((e) => {
        updateScrub(e.translationX);
      })
      .onFinalize((_e, success) => {
        finishScrub(1, success);
      });

    const longPressPan = Gesture.Pan()
      .enabled(!isJumping)
      .activateAfterLongPress(LONG_PRESS_SCRUB_MS)
      .minDistance(0)
      .shouldCancelWhenOutside(false)
      .onBegin(() => {
        scheduleOnRN(notifyTouchActive, true);
      })
      .onStart(() => {
        startScrub(2);
      })
      .onUpdate((e) => {
        updateScrub(e.translationX);
      })
      .onFinalize((_e, success) => {
        finishScrub(2, success);
      });

    const tap = Gesture.Tap()
      .maxDuration(200)
      .onEnd((_e, success) => {
        if (success) {
          scheduleOnRN(onTap);
        }
      })
      .onFinalize(() => {
        if (isScrubbingSV.value === 0) {
          scheduleOnRN(notifyTouchActive, false);
        }
      });

    return Gesture.Exclusive(Gesture.Race(directPan, longPressPan), tap);
  }, [
    didMoveSV,
    isJumping,
    isScrubbingSV,
    lastPercentSV,
    lastSentProgressSV,
    notifyTouchActive,
    onScrubEnd,
    onScrubPercentChange,
    onScrubProgress,
    onScrubStart,
    onTap,
    progressSV,
    scrubActiveAnimSV,
    scrubOwnerSV,
    startProgressSV,
    trackWidthSV,
  ]);
  /* eslint-enable react-hooks/immutability */

  const containerScaleStyle = useAnimatedStyle(() => ({
    transform: [{ scale: interpolate(scrubActiveAnimSV.value, [0, 1], [1, 1.04]) }],
  }));

  const trackHeightStyle = useAnimatedStyle(() => ({
    height: interpolate(scrubActiveAnimSV.value, [0, 1], [4, 7]),
  }));

  const fillStyle = useAnimatedStyle(() => ({
    width: `${Math.round(progressSV.value * 1000) / 10}%`,
  }));

  const thumbStyle = useAnimatedStyle(() => {
    const thumbSize = interpolate(scrubActiveAnimSV.value, [0, 1], [8, 13]);
    const x = progressSV.value * trackWidthSV.value;
    return {
      width: thumbSize,
      height: thumbSize,
      borderRadius: thumbSize / 2,
      transform: [{ translateX: x - thumbSize / 2 }],
    };
  });

  const innerContent = (
    <View
      style={styles.inner}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={
        isJumping
          ? `正在前往 #${jumpingTargetFloor} 楼，点击取消`
          : `当前阅读进度 ${displayPercent}%，滑动快速浏览，轻点展开楼层定位`
      }
    >
      <View style={styles.trackArea} onLayout={handleTrackLayout}>
        <Animated.View
          style={[
            styles.trackBg,
            { backgroundColor: colors.divider },
            trackHeightStyle,
          ]}
        >
          <Animated.View
            style={[
              styles.trackFill,
              { backgroundColor: colors.brand },
              fillStyle,
            ]}
          />
        </Animated.View>
        <Animated.View
          pointerEvents="none"
          style={[
            styles.thumb,
            {
              backgroundColor: colors.brand,
              borderColor: colors.card,
            },
            thumbStyle,
          ]}
        />
      </View>

      {isJumping ? (
        <View style={styles.spinnerWrap}>
          <ActivityIndicator size="small" color={colors.brand} style={styles.spinner} />
        </View>
      ) : null}
    </View>
  );

  const showGlassBackground = useLiquidGlass && (isScrubbing || isJumping);
  const showSolidActiveBackground = !useLiquidGlass && (isScrubbing || isJumping);
  const idleMicroPillBg = colors.isDark ? 'rgba(28, 28, 30, 0.86)' : 'rgba(255, 255, 255, 0.88)';

  return (
    <GestureDetector gesture={gesture}>
      <Animated.View style={[styles.outerWrap, containerStyle, containerScaleStyle]}>
        {showGlassBackground ? (
          <GlassView
            glassEffectStyle="regular"
            isInteractive
            colorScheme={glassColorScheme}
            style={styles.glassPill}
          >
            {innerContent}
          </GlassView>
        ) : showSolidActiveBackground ? (
          <View style={[styles.solidPill, { backgroundColor: colors.surface2 }]}>
            {innerContent}
          </View>
        ) : (
          <View style={styles.idleTouchZone}>
            <View
              style={[
                styles.idleMicroPill,
                {
                  backgroundColor: idleMicroPillBg,
                  borderColor: colors.divider,
                },
              ]}
            >
              {innerContent}
            </View>
          </View>
        )}
      </Animated.View>
    </GestureDetector>
  );
}

interface ToolbarReplyProgressScrubberProps {
  pagination: ReplyQuickPaginationState | null;
  useLiquidGlass: boolean;
  glassColorScheme: 'dark' | 'light';
  onTap: () => void;
  onTouchActiveChange?: (active: boolean) => void;
  onScrubStart: (percent: number) => void;
  onScrubProgress: (progress: number) => void;
  onScrubPercentChange: (percent: number) => void;
  onScrubEnd: (finalProgress: number, shouldCommit: boolean) => void;
}

/**
 * Self-contained scrubber wrapper for iOS `Stack.Toolbar.View` (`UIBarButtonItem(customView:)`).
 * Provides an isolated `GestureHandlerRootView` (since `UIToolbar` sits outside the root RNGH
 * view hierarchy), computes explicit fixed bounds for UIKit, and keeps local scrub preview state
 * so dragging never triggers full-screen re-renders of `TopicDetailContent`.
 */
export function ToolbarReplyProgressScrubber({
  pagination,
  useLiquidGlass,
  glassColorScheme,
  onTap,
  onTouchActiveChange,
  onScrubStart,
  onScrubProgress,
  onScrubPercentChange,
  onScrubEnd,
}: ToolbarReplyProgressScrubberProps) {
  const { width: windowWidth } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [localScrubPreviewPercent, setLocalScrubPreviewPercent] = useState<number | null>(null);

  const hostWidth = computeToolbarScrubberWidth(windowWidth - insets.left - insets.right);
  // Reserve 4pt on each side so the 1.04x active scale animation isn't clipped by UIBarButtonItem.
  const innerWidth = Math.max(108, hostWidth - 8);

  const handleScrubStart = useCallback(
    (percent: number) => {
      setLocalScrubPreviewPercent(percent);
      onScrubStart(percent);
    },
    [onScrubStart],
  );

  const handleScrubPercentChange = useCallback(
    (percent: number) => {
      setLocalScrubPreviewPercent(percent);
      onScrubPercentChange(percent);
    },
    [onScrubPercentChange],
  );

  const handleScrubEnd = useCallback(
    (finalProgress: number, shouldCommit: boolean) => {
      setLocalScrubPreviewPercent(null);
      onScrubEnd(finalProgress, shouldCommit);
    },
    [onScrubEnd],
  );

  const containerStyle = useMemo<ViewStyle>(
    () => ({
      flex: 0,
      width: innerWidth,
      minWidth: undefined,
      maxWidth: undefined,
      marginHorizontal: 0,
    }),
    [innerWidth],
  );

  if (!pagination) {
    return null;
  }

  return (
    <GestureHandlerRootView style={[styles.toolbarHost, { width: hostWidth }]}>
      <ReplyProgressScrubber
        pagination={pagination}
        useLiquidGlass={useLiquidGlass}
        glassColorScheme={glassColorScheme}
        scrubPreviewPercent={localScrubPreviewPercent}
        containerStyle={containerStyle}
        onTap={onTap}
        onTouchActiveChange={onTouchActiveChange}
        onScrubStart={handleScrubStart}
        onScrubProgress={onScrubProgress}
        onScrubPercentChange={handleScrubPercentChange}
        onScrubEnd={handleScrubEnd}
      />
    </GestureHandlerRootView>
  );
}

interface ReplyScrubPreviewBubbleProps {
  previewPercent: number;
  isLoaded: boolean;
  bottomOffset: number;
}

export function ReplyScrubPreviewBubble({
  previewPercent,
  isLoaded,
  bottomOffset,
}: ReplyScrubPreviewBubbleProps) {
  const { colors } = useAppTheme();
  const label =
    previewPercent <= 0 ? '返回顶部' : previewPercent >= 100 ? '底部' : `${previewPercent}%`;

  return (
    <View pointerEvents="none" style={[styles.previewWrap, { bottom: bottomOffset }]}>
      <View
        style={[
          styles.previewSolid,
          {
            backgroundColor: colors.card,
            borderColor: colors.divider,
          },
        ]}
      >
        <View style={styles.previewInner}>
          <Text style={[styles.previewFloorText, { color: colors.textPrimary }]} numberOfLines={1}>
            {label}
          </Text>
          {previewPercent > 0 && !isLoaded ? (
            <Text style={[styles.previewHintText, { color: colors.textSecondary }]} numberOfLines={1}>
              松手加载
            </Text>
          ) : null}
        </View>
      </View>
    </View>
  );
}

export function triggerScrubStartHaptic() {
  lastScrubHapticAt = Date.now();
  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
}

export function triggerScrubTickHaptic(percent: number) {
  const now = Date.now();
  const isEdge = percent <= 0 || percent >= 100;
  if (!isEdge && now - lastScrubHapticAt < SCRUB_HAPTIC_THROTTLE_MS) {
    return;
  }
  lastScrubHapticAt = now;
  void Haptics.selectionAsync();
}

const styles = StyleSheet.create({
  toolbarHost: {
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  outerWrap: {
    flex: 1,
    maxWidth: 196,
    minWidth: 112,
    marginHorizontal: spacing.sm,
  },
  glassPill: {
    height: 44,
    borderRadius: 22,
    overflow: 'hidden',
    justifyContent: 'center',
  },
  solidPill: {
    height: 38,
    borderRadius: 19,
    overflow: 'hidden',
    justifyContent: 'center',
  },
  idleTouchZone: {
    height: 44,
    justifyContent: 'center',
  },
  idleMicroPill: {
    height: 22,
    borderRadius: 11,
    borderWidth: StyleSheet.hairlineWidth,
    justifyContent: 'center',
    shadowColor: '#000000',
    shadowOpacity: 0.12,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 3,
  },
  inner: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    gap: 8,
  },
  trackArea: {
    flex: 1,
    height: 20,
    justifyContent: 'center',
  },
  trackBg: {
    width: '100%',
    borderRadius: 999,
    overflow: 'hidden',
  },
  trackFill: {
    height: '100%',
    borderRadius: 999,
  },
  thumb: {
    position: 'absolute',
    left: 0,
    borderWidth: 1.5,
  },
  spinnerWrap: {
    width: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  spinner: {
    transform: [{ scale: 0.68 }],
  },
  previewWrap: {
    position: 'absolute',
    left: spacing.md,
    right: spacing.md,
    alignItems: 'center',
    zIndex: 25,
  },
  previewSolid: {
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    shadowColor: '#000000',
    shadowOpacity: 0.14,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
    elevation: 5,
  },
  previewInner: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 8,
    gap: 8,
  },
  previewFloorText: {
    fontSize: 15,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  previewTotalText: {
    fontSize: 12,
    fontWeight: '500',
  },
  previewHintText: {
    fontSize: 11,
    fontWeight: '500',
  },
});
