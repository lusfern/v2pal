import React, { useEffect, useRef, useSyncExternalStore } from 'react';
import { Platform, StyleSheet, Text, useWindowDimensions } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  interpolate,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';

export interface HeaderTitleModeStore {
  getSnapshot: () => boolean;
  subscribe: (listener: () => void) => () => void;
  setShowTopicTitle: (next: boolean) => void;
}

export function createHeaderTitleModeStore(): HeaderTitleModeStore {
  let showTopicTitle = false;
  const listeners = new Set<() => void>();

  return {
    getSnapshot: () => showTopicTitle,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    setShowTopicTitle: (next) => {
      if (showTopicTitle === next) return;
      showTopicTitle = next;
      for (const listener of listeners) {
        listener();
      }
    },
  };
}

interface TopicHeaderTitleProps {
  nodeTitle: string;
  topicTitle?: string;
  color: string;
  visibility: SharedValue<number>;
  modeStore: HeaderTitleModeStore;
}

export function TopicHeaderTitle({
  nodeTitle,
  topicTitle,
  color,
  visibility,
  modeStore,
}: TopicHeaderTitleProps) {
  const { width: windowWidth } = useWindowDimensions();
  const reducedMotion = useReducedMotion();
  const showTopicTitle = useSyncExternalStore(
    modeStore.subscribe,
    modeStore.getSnapshot,
    modeStore.getSnapshot,
  );
  const swapOpacity = useSharedValue(1);
  const prevModeRef = useRef<boolean | null>(null);

  useEffect(() => {
    if (prevModeRef.current === null) {
      prevModeRef.current = showTopicTitle;
      return;
    }
    if (prevModeRef.current === showTopicTitle) {
      return;
    }
    prevModeRef.current = showTopicTitle;
    if (reducedMotion) {
      cancelAnimation(swapOpacity);
      swapOpacity.value = 1;
      return;
    }
    swapOpacity.value = 0.25;
    swapOpacity.value = withTiming(1, {
      duration: 160,
      easing: Easing.out(Easing.cubic),
    });
    return () => {
      cancelAnimation(swapOpacity);
    };
  }, [reducedMotion, showTopicTitle, swapOpacity]);

  const animatedStyle = useAnimatedStyle(() => ({
    opacity: visibility.value * swapOpacity.value,
    transform: [
      {
        translateY: reducedMotion ? 0 : interpolate(visibility.value, [0, 1], [-4, 0]),
      },
    ],
  }));

  const trimmedTopicTitle = topicTitle?.trim() || '';
  const displayTitle = showTopicTitle && trimmedTopicTitle ? trimmedTopicTitle : nodeTitle;
  const maxWidthStyle =
    Platform.OS === 'ios'
      ? { maxWidth: Math.max(140, windowWidth - 156) }
      : { maxWidth: Math.max(140, windowWidth - 144) };

  return (
    <Animated.View pointerEvents="none" style={[styles.container, maxWidthStyle, animatedStyle]}>
      <Text
        style={[styles.title, Platform.OS === 'android' && styles.titleAndroid, { color }]}
        numberOfLines={1}
        ellipsizeMode="tail"
        allowFontScaling={false}
      >
        {displayTitle}
      </Text>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  container: {
    maxWidth: '100%',
    justifyContent: 'center',
  },
  title: {
    fontSize: 17,
    fontWeight: '600',
    lineHeight: 22,
    textAlign: 'center',
  },
  titleAndroid: {
    fontSize: 18,
    textAlign: 'left',
  },
});
