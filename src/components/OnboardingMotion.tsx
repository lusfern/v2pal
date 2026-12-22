import Ionicons from '@react-native-vector-icons/ionicons';
import {
  Canvas,
  Circle,
  Group,
  LinearGradient,
  RadialGradient,
  Rect,
  vec,
} from '@shopify/react-native-skia';
import { useFocusEffect } from 'expo-router';
import React, { useCallback, useEffect, useState } from 'react';
import {
  AppState,
  type AppStateStatus,
  Platform,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  interpolate,
  useAnimatedStyle,
  useDerivedValue,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

import { useTransitionSettled } from '@/hooks/useTransitionSettled';

type RgbTuple = [number, number, number];

function parseHexRgb(hex: string): RgbTuple {
  const raw = hex.startsWith('#') ? hex.slice(1) : hex;
  if (raw.length !== 6) return [255, 69, 0];
  return [
    parseInt(raw.slice(0, 2), 16),
    parseInt(raw.slice(2, 4), 16),
    parseInt(raw.slice(4, 6), 16),
  ];
}

function rgbaOf(r: number, g: number, b: number, alpha: number): string {
  'worklet';
  return `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, ${alpha})`;
}

const WASH_POSITIONS = [0, 0.18, 0.4, 0.65, 0.85, 1];
const WASH_CURVE = [1, 0.68, 0.36, 0.14, 0.035, 0];

const PRIMARY_RADIAL_POSITIONS = [0, 0.2, 0.42, 0.64, 0.84, 1];
const PRIMARY_RADIAL_CURVE = [1, 0.72, 0.42, 0.18, 0.045, 0];

const SECONDARY_RADIAL_POSITIONS = [0, 0.28, 0.56, 0.82, 1];
const SECONDARY_RADIAL_CURVE = [1, 0.58, 0.24, 0.055, 0];
const AMBIENT_DRIFT_START_DELAY_MS = 380;
const AMBIENT_FADE_IN_MS = 220;

/**
 * 顶部主题色细腻氛围渐变：
 * - 开启 Skia dither 抖动，消除低透明度 8-bit 色带；
 * - 所有透明收尾均使用同色相 rgba(r, g, b, 0)，避免浅色模式下发灰脏边；
 * - 画布高度大于光晕最大半径，彻底避免底部被裁切出硬边界；
 * - 线性顶层微光 + 双层多段缓动径向光晕，切换主题色时平滑插值过渡。
 * - `deferMount` 为 true 时等待页面入场转场结束后再挂载 Skia Canvas 并柔和淡入，
 *   避免 Modal 弹出首帧同步初始化 Skia Metal/Shader 造成掉帧。
 */
export function AmbientBrandGlow({
  brandColor,
  isDark,
  deferMount = false,
}: {
  brandColor: string;
  isDark: boolean;
  deferMount?: boolean;
}) {
  const transitionSettled = useTransitionSettled({ enabled: deferMount });
  if (deferMount && !transitionSettled) {
    return null;
  }
  return <AmbientBrandGlowCanvas brandColor={brandColor} isDark={isDark} fadeIn={deferMount} />;
}

function AmbientBrandGlowCanvas({
  brandColor,
  isDark,
  fadeIn,
}: {
  brandColor: string;
  isDark: boolean;
  fadeIn: boolean;
}) {
  const [isFocused, setIsFocused] = useState(true);
  useFocusEffect(
    useCallback(() => {
      setIsFocused(true);
      return () => {
        setIsFocused(false);
      };
    }, []),
  );
  const reducedMotion = useReducedMotion();
  const [isAppActive, setIsAppActive] = useState(AppState.currentState === 'active');
  const { width: windowWidth } = useWindowDimensions();
  // iPad sheets can be much narrower than their parent window.
  const [sheetWidth, setSheetWidth] = useState<number>();
  const width = sheetWidth ?? windowWidth;
  const canvasHeight = 320;
  const washHeight = 270;

  const initialRgb = parseHexRgb(brandColor);
  const widthSv = useSharedValue(width);
  const fromRgb = useSharedValue<RgbTuple>(initialRgb);
  const toRgb = useSharedValue<RgbTuple>(initialRgb);
  const colorProgress = useSharedValue(1);
  const drift = useSharedValue(0);
  const mountOpacity = useSharedValue(fadeIn && !reducedMotion ? 0 : 1);

  useEffect(() => {
    if (!fadeIn || reducedMotion) {
      mountOpacity.value = 1;
      return;
    }
    mountOpacity.value = withTiming(1, {
      duration: AMBIENT_FADE_IN_MS,
      easing: Easing.out(Easing.cubic),
    });
  }, [fadeIn, mountOpacity, reducedMotion]);

  const fadeStyle = useAnimatedStyle(() => ({
    opacity: mountOpacity.value,
  }));

  useEffect(() => {
    widthSv.value = width;
  }, [width, widthSv]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      setIsAppActive(nextState === 'active');
    });
    return () => {
      subscription.remove();
    };
  }, []);

  useEffect(() => {
    if (!isFocused || !isAppActive || reducedMotion) {
      cancelAnimation(drift);
      return;
    }
    const timerId = setTimeout(() => {
      drift.value = withRepeat(
        withTiming(1, {
          duration: 6000,
          easing: Easing.inOut(Easing.sin),
        }),
        -1,
        true,
      );
    }, AMBIENT_DRIFT_START_DELAY_MS);
    return () => {
      clearTimeout(timerId);
      cancelAnimation(drift);
    };
  }, [drift, isAppActive, isFocused, reducedMotion]);

  useEffect(() => {
    const nextRgb = parseHexRgb(brandColor);
    const cur = toRgb.value;
    if (cur[0] === nextRgb[0] && cur[1] === nextRgb[1] && cur[2] === nextRgb[2]) return;
    fromRgb.value = cur;
    toRgb.value = nextRgb;
    colorProgress.value = 0;
    colorProgress.value = withTiming(1, {
      duration: 340,
      easing: Easing.out(Easing.cubic),
    });
  }, [brandColor, colorProgress, fromRgb, toRgb]);

  const primaryCenter = useDerivedValue(() =>
    vec(widthSv.value * 0.48 + interpolate(drift.value, [0, 1], [-18, 18]), -24),
  );
  const secondaryCenter = useDerivedValue(() =>
    vec(widthSv.value * 0.68 + interpolate(drift.value, [0, 1], [16, -16]), 16),
  );
  const primaryRadius = useDerivedValue(
    () => Math.min(widthSv.value * 0.72, 275) + interpolate(drift.value, [0, 1], [-6, 10]),
  );
  const secondaryRadius = useDerivedValue(
    () => Math.min(widthSv.value * 0.48, 190) + interpolate(drift.value, [0, 1], [8, -6]),
  );

  const washPeak = isDark ? 0.16 : 0.11;
  const primaryPeak = isDark ? 0.19 : 0.13;
  const secondaryPeak = isDark ? 0.11 : 0.08;

  const washColors = useDerivedValue(() => {
    const t = colorProgress.value;
    const f = fromRgb.value;
    const to = toRgb.value;
    const r = f[0] + (to[0] - f[0]) * t;
    const g = f[1] + (to[1] - f[1]) * t;
    const b = f[2] + (to[2] - f[2]) * t;
    return WASH_CURVE.map((factor) => rgbaOf(r, g, b, washPeak * factor));
  });

  const primaryColors = useDerivedValue(() => {
    const t = colorProgress.value;
    const f = fromRgb.value;
    const to = toRgb.value;
    const r = f[0] + (to[0] - f[0]) * t;
    const g = f[1] + (to[1] - f[1]) * t;
    const b = f[2] + (to[2] - f[2]) * t;
    return PRIMARY_RADIAL_CURVE.map((factor) => rgbaOf(r, g, b, primaryPeak * factor));
  });

  const secondaryColors = useDerivedValue(() => {
    const t = colorProgress.value;
    const f = fromRgb.value;
    const to = toRgb.value;
    // 略微提亮副光斑色阶，增加层次通透感
    const r = Math.min(255, f[0] + (to[0] - f[0]) * t + (isDark ? 18 : 12));
    const g = Math.min(255, f[1] + (to[1] - f[1]) * t + (isDark ? 18 : 12));
    const b = Math.min(255, f[2] + (to[2] - f[2]) * t + (isDark ? 18 : 12));
    return SECONDARY_RADIAL_CURVE.map((factor) => rgbaOf(r, g, b, secondaryPeak * factor));
  });

  if (Platform.OS === 'web') {
    const [r, g, b] = parseHexRgb(brandColor);
    return (
      <View
        pointerEvents="none"
        style={[
          styles.glowFallback,
          { backgroundColor: `rgba(${r}, ${g}, ${b}, ${isDark ? 0.14 : 0.09})` },
        ]}
      />
    );
  }

  return (
    <Animated.View
      pointerEvents="none"
      style={[styles.glowWrap, { height: canvasHeight }, fadeStyle]}
      onLayout={
        Platform.OS === 'ios' && Platform.isPad
          ? (event) => setSheetWidth(event.nativeEvent.layout.width)
          : undefined
      }
    >
      <Canvas style={{ width, height: canvasHeight }}>
        <Group dither>
          <Rect x={0} y={0} width={width} height={washHeight}>
            <LinearGradient
              start={vec(0, 0)}
              end={vec(0, washHeight)}
              positions={WASH_POSITIONS}
              colors={washColors}
            />
          </Rect>
          <Circle c={primaryCenter} r={primaryRadius}>
            <RadialGradient
              c={primaryCenter}
              r={primaryRadius}
              positions={PRIMARY_RADIAL_POSITIONS}
              colors={primaryColors}
            />
          </Circle>
          <Circle c={secondaryCenter} r={secondaryRadius}>
            <RadialGradient
              c={secondaryCenter}
              r={secondaryRadius}
              positions={SECONDARY_RADIAL_POSITIONS}
              colors={secondaryColors}
            />
          </Circle>
        </Group>
      </Canvas>
    </Animated.View>
  );
}

/**
 * 第 2 页动态铃铛徽章：开启通知或切换子开关时轻快摇摆，并弹出角标圆点。
 */
export function NotificationHeroBadge({
  enabled,
  ringTrigger,
  brandColor,
}: {
  enabled: boolean;
  ringTrigger: number;
  brandColor: string;
}) {
  const rotation = useSharedValue(0);
  const badgeScale = useSharedValue(enabled ? 1 : 0);

  useEffect(() => {
    badgeScale.value = withSpring(enabled ? 1 : 0, {
      damping: 14,
      stiffness: 280,
    });
  }, [enabled, badgeScale]);

  useEffect(() => {
    if (ringTrigger <= 0) return;
    rotation.value = withSequence(
      withTiming(-16, { duration: 75, easing: Easing.out(Easing.quad) }),
      withTiming(14, { duration: 90, easing: Easing.inOut(Easing.quad) }),
      withTiming(-10, { duration: 85, easing: Easing.inOut(Easing.quad) }),
      withTiming(6, { duration: 80, easing: Easing.inOut(Easing.quad) }),
      withSpring(0, { damping: 12, stiffness: 240 }),
    );
  }, [ringTrigger, rotation]);

  const bellStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${rotation.value}deg` }],
  }));

  const dotStyle = useAnimatedStyle(() => ({
    transform: [{ scale: badgeScale.value }],
    opacity: badgeScale.value,
  }));

  return (
    <View style={[styles.bellBadge, { backgroundColor: `${brandColor}1A` }]}>
      <Animated.View style={bellStyle}>
        <Ionicons
          name={enabled ? 'notifications' : 'notifications-outline'}
          size={26}
          color={brandColor}
        />
      </Animated.View>
      <Animated.View style={[styles.bellDot, { backgroundColor: brandColor }, dotStyle]} />
    </View>
  );
}

/**
 * iCloud 同步页动态徽章：开启时轻快弹跳，同步中温和上下呼吸浮动。
 */
export function CloudHeroBadge({
  enabled,
  busy,
  pulseTrigger,
  brandColor,
}: {
  enabled: boolean;
  busy: boolean;
  pulseTrigger: number;
  brandColor: string;
}) {
  const scale = useSharedValue(1);
  const floatY = useSharedValue(0);

  useEffect(() => {
    if (pulseTrigger <= 0) return;
    scale.value = withSequence(
      withTiming(1.12, { duration: 110, easing: Easing.out(Easing.quad) }),
      withSpring(1, { damping: 12, stiffness: 240 }),
    );
  }, [pulseTrigger, scale]);

  useEffect(() => {
    if (busy) {
      floatY.value = withRepeat(
        withTiming(-3, {
          duration: 650,
          easing: Easing.inOut(Easing.sin),
        }),
        -1,
        true,
      );
      return;
    }
    floatY.value = withTiming(0, {
      duration: 180,
      easing: Easing.out(Easing.quad),
    });
  }, [busy, floatY]);

  const iconStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }, { translateY: floatY.value }],
  }));

  return (
    <View style={[styles.bellBadge, { backgroundColor: `${brandColor}1A` }]}>
      <Animated.View style={iconStyle}>
        <Ionicons
          name={enabled ? 'cloud-done' : 'cloud-outline'}
          size={26}
          color={brandColor}
        />
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  glowWrap: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    overflow: 'hidden',
  },
  glowFallback: {
    position: 'absolute',
    top: -60,
    alignSelf: 'center',
    width: 300,
    height: 180,
    borderRadius: 150,
  },
  bellBadge: {
    width: 54,
    height: 54,
    borderRadius: 16,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  bellDot: {
    position: 'absolute',
    top: 12,
    right: 13,
    width: 8,
    height: 8,
    borderRadius: 4,
  },
});
