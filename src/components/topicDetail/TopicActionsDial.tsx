import Ionicons from '@react-native-vector-icons/ionicons';
import { GlassView } from 'expo-glass-effect';
import { SymbolView } from 'expo-symbols';
import React, { useEffect } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

import { useAppTheme } from '@/theme/ThemeProvider';

const DIAL_OPEN_SPRING = {
  damping: 24,
  stiffness: 480,
  mass: 0.6,
};

const DIAL_CLOSE_TIMING = {
  duration: 130,
  easing: Easing.out(Easing.cubic),
};

const GLASS_BTN_SIZE = 44;
const SOLID_BTN_SIZE = 38;
const DIAL_BUTTON_GAP = 12;

export interface TopicActionsDialProps {
  isOpen: boolean;
  useLiquidGlass: boolean;
  glassColorScheme: 'dark' | 'light';
  isCollected: boolean;
  isTopicThanked: boolean;
  isTogglingFavorite: boolean;
  isThankingTopic: boolean;
  onToggleOpen: () => void;
  onToggleFavorite: () => void;
  onThankTopic: () => void;
}

export function TopicActionsDial({
  isOpen,
  useLiquidGlass,
  glassColorScheme,
  isCollected,
  isTopicThanked,
  isTogglingFavorite,
  isThankingTopic,
  onToggleOpen,
  onToggleFavorite,
  onThankTopic,
}: TopicActionsDialProps) {
  const { colors, accentColor } = useAppTheme();
  const heartColor = accentColor === 'v2ex' ? colors.alert : colors.brand;
  const progress = useSharedValue(isOpen ? 1 : 0);

  const btnSize = useLiquidGlass ? GLASS_BTN_SIZE : SOLID_BTN_SIZE;
  const stepOffset = btnSize + DIAL_BUTTON_GAP;

  useEffect(() => {
    progress.set(
      isOpen ? withSpring(1, DIAL_OPEN_SPRING) : withTiming(0, DIAL_CLOSE_TIMING),
    );
  }, [isOpen, progress]);

  const favoriteStyle = useAnimatedStyle(() => {
    const p = progress.value;
    return {
      opacity: interpolate(p, [0, 0.35, 1], [0, 0, 1]),
      transform: [
        { translateY: interpolate(p, [0, 1], [0, -stepOffset]) },
        { scale: interpolate(p, [0, 1], [0.7, 1]) },
      ],
    };
  });

  const thankStyle = useAnimatedStyle(() => {
    const p = progress.value;
    return {
      opacity: interpolate(p, [0, 0.4, 1], [0, 0, 1]),
      transform: [
        { translateY: interpolate(p, [0, 1], [0, -stepOffset * 2]) },
        { scale: interpolate(p, [0, 1], [0.65, 1]) },
      ],
    };
  });

  const hasActiveAction = isCollected || isTopicThanked;
  const triggerColor = !isOpen && hasActiveAction ? colors.brand : colors.textPrimary;
  const triggerIconNode =
    Platform.OS === 'ios' ? (
      <SymbolView
        name={isOpen ? 'xmark' : 'star'}
        size={isOpen ? 17 : 18}
        tintColor={triggerColor}
      />
    ) : (
      <Ionicons
        name={isOpen ? 'close' : 'star-outline'}
        size={isOpen ? 20 : 19}
        color={triggerColor}
      />
    );

  const renderCircleButton = (
    content: React.ReactNode,
    onPress: () => void,
    accessibilityLabel: string,
    options?: {
      disabled?: boolean;
      expanded?: boolean;
      isFloating?: boolean;
    },
  ) => {
    const isDisabled = Boolean(options?.disabled);
    const isFloating = Boolean(options?.isFloating);
    const radius = btnSize / 2;

    if (useLiquidGlass) {
      return (
        <GlassView
          glassEffectStyle="regular"
          isInteractive
          colorScheme={glassColorScheme}
          style={{
            width: btnSize,
            height: btnSize,
            borderRadius: radius,
            overflow: 'hidden',
          }}
        >
          <Pressable
            disabled={isDisabled}
            onPress={onPress}
            accessibilityRole="button"
            accessibilityLabel={accessibilityLabel}
            accessibilityState={
              options?.expanded !== undefined ? { expanded: options.expanded } : undefined
            }
            style={({ pressed }) => [
              styles.pressCenter,
              {
                width: btnSize,
                height: btnSize,
                opacity: pressed && !isDisabled ? 0.72 : 1,
              },
            ]}
          >
            {content}
          </Pressable>
        </GlassView>
      );
    }

    return (
      <Pressable
        hitSlop={6}
        disabled={isDisabled}
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        accessibilityState={
          options?.expanded !== undefined ? { expanded: options.expanded } : undefined
        }
        style={({ pressed }) => [
          styles.pressCenter,
          isFloating && styles.solidFloatingBtn,
          {
            width: btnSize,
            height: btnSize,
            borderRadius: radius,
            backgroundColor: isFloating ? colors.card : colors.surface2,
            borderColor: isFloating ? colors.divider : 'transparent',
            opacity: pressed && !isDisabled ? 0.72 : 1,
          },
        ]}
      >
        {content}
      </Pressable>
    );
  };

  return (
    <View
      pointerEvents="box-none"
      style={[styles.anchor, { width: btnSize, height: btnSize }]}
    >
      <Animated.View
        pointerEvents={isOpen ? 'auto' : 'none'}
        style={[
          styles.absoluteSlot,
          styles.thankSlot,
          { width: btnSize, height: btnSize },
          thankStyle,
        ]}
      >
        {renderCircleButton(
          <Ionicons
            name={isTopicThanked ? 'heart' : 'heart-outline'}
            size={20}
            color={isTopicThanked ? heartColor : colors.textPrimary}
          />,
          onThankTopic,
          isTopicThanked ? '已感谢' : '感谢',
          { disabled: isTopicThanked || isThankingTopic, isFloating: true },
        )}
      </Animated.View>

      <Animated.View
        pointerEvents={isOpen ? 'auto' : 'none'}
        style={[
          styles.absoluteSlot,
          styles.favoriteSlot,
          { width: btnSize, height: btnSize },
          favoriteStyle,
        ]}
      >
        {renderCircleButton(
          <Ionicons
            name={isCollected ? 'bookmark' : 'bookmark-outline'}
            size={19}
            color={isCollected ? colors.brand : colors.textPrimary}
          />,
          onToggleFavorite,
          isCollected ? '取消收藏' : '收藏',
          { disabled: isTogglingFavorite, isFloating: true },
        )}
      </Animated.View>

      <View
        style={[styles.absoluteSlot, styles.triggerSlot, { width: btnSize, height: btnSize }]}
      >
        {renderCircleButton(
          triggerIconNode,
          onToggleOpen,
          isOpen ? '关闭收藏与感谢' : '收藏与感谢',
          { expanded: isOpen },
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  anchor: {
    overflow: 'visible',
  },
  absoluteSlot: {
    position: 'absolute',
    left: 0,
    bottom: 0,
  },
  thankSlot: {
    zIndex: 1,
  },
  favoriteSlot: {
    zIndex: 2,
  },
  triggerSlot: {
    zIndex: 3,
  },
  pressCenter: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  solidFloatingBtn: {
    borderWidth: StyleSheet.hairlineWidth,
    shadowColor: '#000000',
    shadowOpacity: 0.16,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 5,
  },
});
