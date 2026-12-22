import React, { useEffect } from 'react';
import { StyleSheet } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSequence,
  withTiming,
} from 'react-native-reanimated';

export const NEWLY_ARRIVED_HIGHLIGHT_DURATION_MS = 1000;

export interface HighlightBorderRadius {
  topLeft?: number;
  topRight?: number;
  bottomLeft?: number;
  bottomRight?: number;
}

export function NewlyArrivedHighlightOverlay({
  brandColor,
  borderRadius,
}: {
  brandColor: string;
  borderRadius?: number | HighlightBorderRadius;
}) {
  const highlightOpacity = useSharedValue(0);

  useEffect(() => {
    highlightOpacity.value = withSequence(
      withTiming(0.08, {
        duration: 100,
        easing: Easing.out(Easing.cubic),
      }),
      withDelay(
        300,
        withTiming(0, {
          duration: 500,
          easing: Easing.out(Easing.quad),
        }),
      ),
    );
  }, [highlightOpacity]);

  const highlightStyle = useAnimatedStyle(() => ({
    opacity: highlightOpacity.value,
  }));

  const radiusStyle =
    typeof borderRadius === 'number'
      ? { borderRadius }
      : {
          borderTopLeftRadius: borderRadius?.topLeft ?? 0,
          borderTopRightRadius: borderRadius?.topRight ?? 0,
          borderBottomLeftRadius: borderRadius?.bottomLeft ?? 0,
          borderBottomRightRadius: borderRadius?.bottomRight ?? 0,
        };

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        StyleSheet.absoluteFill,
        { backgroundColor: brandColor },
        radiusStyle,
        highlightStyle,
      ]}
    />
  );
}
