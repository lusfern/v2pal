import {
  Host as SwiftUIHost,
  Mask as SwiftUIMask,
  Rectangle as SwiftUIRectangle,
} from '@expo/ui/swift-ui';
import { foregroundStyle } from '@expo/ui/swift-ui/modifiers';
import React, { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, type SharedValue } from 'react-native-reanimated';

const TOP_BLUR_MATERIAL_MODIFIERS = [foregroundStyle({ type: 'material', material: 'thin' })];
const TOP_BLUR_MASK_MODIFIERS = [
  foregroundStyle({
    type: 'linearGradient',
    colors: ['#000000FF', '#000000FF', '#000000E6', '#00000066', '#00000000'],
    startPoint: { x: 0.5, y: 0 },
    endPoint: { x: 0.5, y: 1 },
  }),
];

function hexToRgba(hex: string, alpha: number): string {
  const cleaned = hex.trim().replace(/^#/, '');
  const expanded =
    cleaned.length === 3
      ? cleaned
          .split('')
          .map((ch) => ch + ch)
          .join('')
      : cleaned;
  if (expanded.length !== 6) {
    return `rgba(255, 255, 255, ${alpha})`;
  }
  const r = Number.parseInt(expanded.slice(0, 2), 16);
  const g = Number.parseInt(expanded.slice(2, 4), 16);
  const b = Number.parseInt(expanded.slice(4, 6), 16);
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) {
    return `rgba(255, 255, 255, ${alpha})`;
  }
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export interface TopicHeaderBackdropProps {
  visibility: SharedValue<number>;
  isDark: boolean;
  surfaceColor: string;
  height: number;
}

export function TopicHeaderBackdrop({
  visibility,
  isDark,
  surfaceColor,
  height,
}: TopicHeaderBackdropProps) {
  const animatedStyle = useAnimatedStyle(() => ({
    opacity: visibility.value,
  }));

  const fadeGradient = useMemo(
    () =>
      `linear-gradient(to bottom, ${hexToRgba(surfaceColor, 0.88)} 0%, ${hexToRgba(surfaceColor, 0.78)} 56%, ${hexToRgba(surfaceColor, 0.42)} 78%, ${hexToRgba(surfaceColor, 0)} 100%)`,
    [surfaceColor],
  );

  return (
    <Animated.View pointerEvents="none" style={[styles.container, { height }, animatedStyle]}>
      <SwiftUIHost
        pointerEvents="none"
        ignoreSafeArea="all"
        colorScheme={isDark ? 'dark' : 'light'}
        style={StyleSheet.absoluteFill}
      >
        <SwiftUIMask>
          <SwiftUIRectangle modifiers={TOP_BLUR_MATERIAL_MODIFIERS} />
          <SwiftUIMask.Content>
            <SwiftUIRectangle modifiers={TOP_BLUR_MASK_MODIFIERS} />
          </SwiftUIMask.Content>
        </SwiftUIMask>
      </SwiftUIHost>
      <View
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, { backgroundImage: fadeGradient }]}
      />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
  },
});
