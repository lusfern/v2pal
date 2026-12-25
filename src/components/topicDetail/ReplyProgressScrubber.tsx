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
  SCRUB_FAST_HYSTERESIS_THRESHOLD,
  SCRUB_FAST_VELOCITY_THRESHOLD,
  SCRUB_MEDIUM_VELOCITY_THRESHOLD,
  SCRUB_SLOW_CONFIRM_MS,
  SCRUB_SLOW_VELOCITY_THRESHOLD,
} from '@/utils/replyPagination';

const LONG_PRESS_SCRUB_MS = 120;
const DIRECT_PAN_ACTIVE_OFFSET_X = 4;
const SCRUB_SPRING_CONFIG = { damping: 22, stiffness: 360, mass: 0.65 };
const SCRUB_HAPTIC_THROTTLE_MS = 45;

let lastScrubHapticAt = 0;

function getWorkletNowMs(): number {
  'worklet';
  return Date.now();
}

interface ReplyProgressScrubberProps {
  pagination: ReplyQuickPaginationState;
  useLiquidGlass: boolean;
  glassColorScheme: 'dark' | 'light';
  scrubPreviewFloor: number | null;
  containerStyle?: StyleProp<ViewStyle>;
  onTap: () => void;
  onTouchActiveChange?: (active: boolean) => void;
  onScrubStart: (floor: number) => void;
  onScrubProgress: (progress: number) => void;
  onScrubFloorChange: (floor: number) => void;
  onScrubEnd: (targetFloor: number, shouldCommit: boolean) => void;
}

export function ReplyProgressScrubber({
  pagination,
  useLiquidGlass,
  glassColorScheme,
  scrubPreviewFloor,
  containerStyle,
  onTap,
  onTouchActiveChange,
  onScrubStart,
  onScrubProgress,
  onScrubFloorChange,
  onScrubEnd,
}: ReplyProgressScrubberProps) {
  const { colors } = useAppTheme();
  const { currentFloor, totalFloors, jumpingTargetFloor } = pagination;
  const isJumping = jumpingTargetFloor !== null;
  const isScrubbing = scrubPreviewFloor !== null;

  const displayFloor = scrubPreviewFloor ?? jumpingTargetFloor ?? currentFloor;
  const committedProgress = computeFloorProgress(
    jumpingTargetFloor ?? currentFloor,
    totalFloors,
  );

  const progressSV = useSharedValue(committedProgress);
  const startProgressSV = useSharedValue(committedProgress);
  const trackWidthSV = useSharedValue(110);
  const currentFloorSV = useSharedValue(currentFloor);
  const totalFloorsSV = useSharedValue(totalFloors);
  const lastFloorSV = useSharedValue(currentFloor);
  const lastSentProgressSV = useSharedValue(committedProgress);
  const emaVelocitySV = useSharedValue(0);
  const activeStepSV = useSharedValue<1 | 5 | 10>(1);
  const slowSinceMsSV = useSharedValue(0);
  const isScrubbingSV = useSharedValue(0);
  const scrubOwnerSV = useSharedValue<0 | 1 | 2>(0);
  const didMoveSV = useSharedValue(0);
  const scrubActiveAnimSV = useSharedValue(0);

  useEffect(() => {
    currentFloorSV.set(currentFloor);
    totalFloorsSV.set(totalFloors);
    if (isScrubbingSV.get() === 0) {
      progressSV.set(withTiming(committedProgress, { duration: 160 }));
      lastFloorSV.set(currentFloor);
    }
  }, [
    committedProgress,
    currentFloor,
    currentFloorSV,
    isScrubbingSV,
    lastFloorSV,
    progressSV,
    totalFloors,
    totalFloorsSV,
  ]);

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
    const computeNextVelocityStep = (absVelocity: number, total: number): 1 | 5 | 10 => {
      'worklet';
      const maxStep: 1 | 5 | 10 = total <= 20 ? 1 : total <= 60 ? 5 : 10;
      const prevEma = emaVelocitySV.value;
      const ema = prevEma <= 0 ? absVelocity : prevEma * 0.65 + absVelocity * 0.35;
      emaVelocitySV.value = ema;

      if (maxStep === 1) {
        activeStepSV.value = 1;
        slowSinceMsSV.value = 0;
        return 1;
      }

      if (maxStep >= 10 && ema >= SCRUB_FAST_VELOCITY_THRESHOLD) {
        activeStepSV.value = 10;
        slowSinceMsSV.value = 0;
        return 10;
      }

      if (activeStepSV.value === 10 && ema >= SCRUB_FAST_HYSTERESIS_THRESHOLD) {
        slowSinceMsSV.value = 0;
        return 10;
      }

      if (ema >= SCRUB_MEDIUM_VELOCITY_THRESHOLD) {
        activeStepSV.value = 5;
        slowSinceMsSV.value = 0;
        return 5;
      }

      if (ema < SCRUB_SLOW_VELOCITY_THRESHOLD) {
        if (activeStepSV.value === 1) {
          slowSinceMsSV.value = 0;
          return 1;
        }
        const now = getWorkletNowMs();
        if (slowSinceMsSV.value === 0) {
          slowSinceMsSV.value = now;
        } else if (now - slowSinceMsSV.value >= SCRUB_SLOW_CONFIRM_MS) {
          activeStepSV.value = 1;
          slowSinceMsSV.value = 0;
          return 1;
        }
        return activeStepSV.value;
      }

      slowSinceMsSV.value = 0;
      return activeStepSV.value;
    };

    const resolveFloorForProgress = (nextProgress: number, step: 1 | 5 | 10) => {
      'worklet';
      const total = totalFloorsSV.value;
      if (total <= 1) return 1;
      const rawFloor = Math.round(nextProgress * (total - 1)) + 1;
      if (step <= 1) {
        return Math.min(total, Math.max(1, rawFloor));
      }
      const halfStep = Math.floor(step / 2);
      if (rawFloor <= 1 + halfStep) return 1;
      if (rawFloor >= total - halfStep) return total;
      return Math.min(total, Math.max(1, Math.round(rawFloor / step) * step));
    };

    const startScrub = (owner: 1 | 2) => {
      'worklet';
      if (isScrubbingSV.value === 1) return;
      isScrubbingSV.value = 1;
      scrubOwnerSV.value = owner;
      didMoveSV.value = 0;
      emaVelocitySV.value = 0;
      activeStepSV.value = 1;
      slowSinceMsSV.value = 0;
      startProgressSV.value = progressSV.value;
      lastSentProgressSV.value = progressSV.value;
      lastFloorSV.value = currentFloorSV.value;
      scrubActiveAnimSV.value = withSpring(1, SCRUB_SPRING_CONFIG);
      scheduleOnRN(onScrubStart, currentFloorSV.value);
    };

    const updateScrub = (translationX: number, velocityX: number) => {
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
      const step = computeNextVelocityStep(Math.abs(velocityX), totalFloorsSV.value);
      const nextFloor = resolveFloorForProgress(nextProgress, step);
      if (nextFloor !== lastFloorSV.value) {
        lastFloorSV.value = nextFloor;
        scheduleOnRN(onScrubFloorChange, nextFloor);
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
      const finalFloor = lastFloorSV.value;
      const shouldCommit = success && didMoveSV.value === 1;
      isScrubbingSV.value = 0;
      scrubOwnerSV.value = 0;
      emaVelocitySV.value = 0;
      activeStepSV.value = 1;
      slowSinceMsSV.value = 0;
      scrubActiveAnimSV.value = withSpring(0, SCRUB_SPRING_CONFIG);
      scheduleOnRN(onScrubEnd, finalFloor, shouldCommit);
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
        updateScrub(e.translationX, e.velocityX);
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
        updateScrub(e.translationX, e.velocityX);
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
    activeStepSV,
    currentFloorSV,
    didMoveSV,
    emaVelocitySV,
    isJumping,
    isScrubbingSV,
    lastFloorSV,
    lastSentProgressSV,
    notifyTouchActive,
    onScrubEnd,
    onScrubFloorChange,
    onScrubProgress,
    onScrubStart,
    onTap,
    progressSV,
    scrubActiveAnimSV,
    scrubOwnerSV,
    slowSinceMsSV,
    startProgressSV,
    totalFloorsSV,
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
          ? `正在前往 #${displayFloor} 楼，点击取消`
          : `当前 #${displayFloor} 楼，共 ${totalFloors} 楼，滑动快速定位，轻点展开楼层定位`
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
  onScrubStart: (floor: number) => void;
  onScrubProgress: (progress: number) => void;
  onScrubFloorChange: (floor: number) => void;
  onScrubEnd: (targetFloor: number, shouldCommit: boolean) => void;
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
  onScrubFloorChange,
  onScrubEnd,
}: ToolbarReplyProgressScrubberProps) {
  const { width: windowWidth } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [localScrubPreviewFloor, setLocalScrubPreviewFloor] = useState<number | null>(null);

  const hostWidth = computeToolbarScrubberWidth(windowWidth - insets.left - insets.right);
  // Reserve 4pt on each side so the 1.04x active scale animation isn't clipped by UIBarButtonItem.
  const innerWidth = Math.max(108, hostWidth - 8);

  const handleScrubStart = useCallback(
    (floor: number) => {
      setLocalScrubPreviewFloor(floor);
      onScrubStart(floor);
    },
    [onScrubStart],
  );

  const handleScrubFloorChange = useCallback(
    (floor: number) => {
      setLocalScrubPreviewFloor(floor);
      onScrubFloorChange(floor);
    },
    [onScrubFloorChange],
  );

  const handleScrubEnd = useCallback(
    (targetFloor: number, shouldCommit: boolean) => {
      setLocalScrubPreviewFloor(null);
      onScrubEnd(targetFloor, shouldCommit);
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
        scrubPreviewFloor={localScrubPreviewFloor}
        containerStyle={containerStyle}
        onTap={onTap}
        onTouchActiveChange={onTouchActiveChange}
        onScrubStart={handleScrubStart}
        onScrubProgress={onScrubProgress}
        onScrubFloorChange={handleScrubFloorChange}
        onScrubEnd={handleScrubEnd}
      />
    </GestureHandlerRootView>
  );
}

interface ReplyScrubPreviewBubbleProps {
  previewFloor: number;
  totalFloors: number;
  isLoaded: boolean;
  bottomOffset: number;
}

export function ReplyScrubPreviewBubble({
  previewFloor,
  totalFloors,
  isLoaded,
  bottomOffset,
}: ReplyScrubPreviewBubbleProps) {
  const { colors } = useAppTheme();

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
            #{previewFloor}
            <Text style={[styles.previewTotalText, { color: colors.textTertiary }]}>
              {' '}/ {totalFloors}
            </Text>
          </Text>
          {!isLoaded ? (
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

export function triggerScrubTickHaptic(floor: number, totalFloors: number) {
  const now = Date.now();
  const isEdge = floor <= 1 || floor >= totalFloors;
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
