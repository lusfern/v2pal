import Ionicons from '@react-native-vector-icons/ionicons';
import { GlassView, isLiquidGlassAvailable } from 'expo-glass-effect';
import { SymbolView } from 'expo-symbols';
import React, { useEffect } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useCollapsingTabsContext } from 'react-native-collapsible-tab';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

import { useAppTheme } from '@/theme/ThemeProvider';
import { spacing } from '@/theme/tokens';
import { formatPendingUpdateMessage } from '@/utils/foregroundFeedCheck';

const PILL_HEIGHT = 32;
const ENTER_DURATION_MS = 220;

export interface PendingUpdatePillProps {
  count: number;
  onPress: () => void;
  onDismiss?: () => void;
  topOffset?: number;
  followCollapsibleHeader?: boolean;
}

function PendingUpdatePillContent({
  count,
  onPress,
  onDismiss,
}: {
  count: number;
  onPress: () => void;
  onDismiss?: () => void;
}) {
  const { colors } = useAppTheme();
  const progress = useSharedValue(0);

  useEffect(() => {
    progress.value = 0;
    progress.value = withTiming(1, {
      duration: ENTER_DURATION_MS,
      easing: Easing.out(Easing.cubic),
    });

    return () => {
      cancelAnimation(progress);
    };
  }, [progress]);

  const animatedStyle = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [
      { translateY: (1 - progress.value) * -12 },
      { scale: 0.94 + 0.06 * progress.value },
    ],
  }));

  const message = formatPendingUpdateMessage(count);
  const useLiquidGlass = Platform.OS === 'ios' && isLiquidGlassAvailable();

  const inner = (
    <View style={styles.pillRow}>
      <Pressable
        onPress={onPress}
        hitSlop={{ top: 8, bottom: 8, left: 8, right: 2 }}
        accessibilityRole="button"
        accessibilityLabel={message}
        style={({ pressed }) => [
          styles.mainAction,
          !onDismiss && styles.mainActionSolo,
          pressed && styles.pressed,
        ]}
      >
        {Platform.OS === 'ios' ? (
          <SymbolView name="arrow.up.circle.fill" size={14} tintColor={colors.brand} />
        ) : (
          <Ionicons name="arrow-up-circle" size={16} color={colors.brand} />
        )}
        <Text
          style={[styles.pillText, { color: colors.textPrimary }]}
          allowFontScaling={false}
          numberOfLines={1}
        >
          {message}
        </Text>
      </Pressable>
      {onDismiss ? (
        <>
          <View style={[styles.divider, { backgroundColor: colors.divider }]} />
          <Pressable
            onPress={onDismiss}
            hitSlop={{ top: 8, bottom: 8, left: 4, right: 8 }}
            accessibilityRole="button"
            accessibilityLabel="关闭更新提示"
            style={({ pressed }) => [styles.dismissButton, pressed && styles.pressed]}
          >
            {Platform.OS === 'ios' ? (
              <SymbolView name="xmark" size={10} weight="semibold" tintColor={colors.textSecondary} />
            ) : (
              <Ionicons name="close" size={13} color={colors.textSecondary} />
            )}
          </Pressable>
        </>
      ) : null}
    </View>
  );

  return (
    <Animated.View style={animatedStyle}>
      {useLiquidGlass ? (
        <GlassView
          glassEffectStyle="regular"
          isInteractive
          colorScheme={colors.isDark ? 'dark' : 'light'}
          style={styles.glassPill}
        >
          {inner}
        </GlassView>
      ) : (
        <View
          style={[
            styles.solidPill,
            {
              backgroundColor: colors.isDark ? colors.surface2 : colors.card,
              borderColor: colors.divider,
            },
          ]}
        >
          {inner}
        </View>
      )}
    </Animated.View>
  );
}

function CollapsibleHeaderOverlay({
  topOffset,
  children,
}: {
  topOffset: number;
  children: React.ReactNode;
}) {
  const { collapse, collapseRangeSV, paddingTop } = useCollapsingTabsContext();
  const positionStyle = useAnimatedStyle(() => ({
    top: paddingTop - Math.min(collapse.value, collapseRangeSV.value) + topOffset,
  }));

  return (
    <Animated.View pointerEvents="box-none" style={[styles.overlay, positionStyle]}>
      {children}
    </Animated.View>
  );
}

/**
 * Interactive top capsule prompting the user when new topics are detected on foreground resume
 * or stale tab return. Tapping applies the pre-fetched page and scrolls back to the top.
 */
export function PendingUpdatePill({
  count,
  onPress,
  onDismiss,
  topOffset = spacing.sm,
  followCollapsibleHeader = false,
}: PendingUpdatePillProps) {
  if (count <= 0) {
    return null;
  }

  const pill = <PendingUpdatePillContent count={count} onPress={onPress} onDismiss={onDismiss} />;

  if (followCollapsibleHeader) {
    return <CollapsibleHeaderOverlay topOffset={topOffset}>{pill}</CollapsibleHeaderOverlay>;
  }

  return (
    <View pointerEvents="box-none" style={[styles.overlay, { top: topOffset }]}>
      {pill}
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 21,
  },
  pressed: {
    opacity: 0.65,
  },
  glassPill: {
    height: PILL_HEIGHT,
    borderRadius: PILL_HEIGHT / 2,
    overflow: 'hidden',
  },
  solidPill: {
    height: PILL_HEIGHT,
    borderRadius: PILL_HEIGHT / 2,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOpacity: 0.1,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 4,
  },
  pillRow: {
    height: PILL_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
  },
  mainAction: {
    height: PILL_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 12,
    paddingRight: 9,
    gap: 6,
  },
  mainActionSolo: {
    paddingHorizontal: 14,
  },
  divider: {
    width: StyleSheet.hairlineWidth,
    height: 14,
  },
  dismissButton: {
    height: PILL_HEIGHT,
    paddingLeft: 8,
    paddingRight: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pillText: {
    fontSize: 13,
    lineHeight: 17,
    fontWeight: '600',
  },
});
