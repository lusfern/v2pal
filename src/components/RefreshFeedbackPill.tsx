import Ionicons from '@react-native-vector-icons/ionicons';
import { GlassView, isLiquidGlassAvailable } from 'expo-glass-effect';
import { SymbolView } from 'expo-symbols';
import React, { useEffect, useRef } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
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
import type { RefreshFeedbackState } from '@/utils/refreshResult';

const PILL_HEIGHT = 28;
const ENTER_DURATION_MS = 200;
const HOLD_DURATION_MS = 1150;
const EXIT_DURATION_MS = 220;

export interface RefreshFeedbackPillProps {
  feedback: RefreshFeedbackState | null;
  onHidden?: (id: number) => void;
  topOffset?: number;
  followCollapsibleHeader?: boolean;
}

function RefreshFeedbackPillContent({
  feedback,
  onHidden,
}: {
  feedback: RefreshFeedbackState;
  onHidden?: (id: number) => void;
}) {
  const { colors } = useAppTheme();
  const progress = useSharedValue(0);
  const onHiddenRef = useRef(onHidden);

  useEffect(() => {
    onHiddenRef.current = onHidden;
  }, [onHidden]);

  useEffect(() => {
    progress.value = 0;
    progress.value = withTiming(1, {
      duration: ENTER_DURATION_MS,
      easing: Easing.out(Easing.cubic),
    });

    const exitTimer = setTimeout(() => {
      progress.value = withTiming(0, {
        duration: EXIT_DURATION_MS,
        easing: Easing.in(Easing.quad),
      });
    }, ENTER_DURATION_MS + HOLD_DURATION_MS);

    const hideTimer = setTimeout(
      () => {
        onHiddenRef.current?.(feedback.id);
      },
      ENTER_DURATION_MS + HOLD_DURATION_MS + EXIT_DURATION_MS,
    );

    return () => {
      clearTimeout(exitTimer);
      clearTimeout(hideTimer);
      cancelAnimation(progress);
    };
  }, [feedback.id, progress]);

  const animatedStyle = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [
      { translateY: (1 - progress.value) * -10 },
      { scale: 0.94 + 0.06 * progress.value },
    ],
  }));

  const isUpdated = feedback.tone === 'updated';
  const useLiquidGlass = Platform.OS === 'ios' && isLiquidGlassAvailable();
  const iconColor = isUpdated ? colors.brand : colors.textSecondary;
  const textColor = isUpdated ? colors.textPrimary : colors.textSecondary;

  const content = (
    <View style={styles.pillInner}>
      {Platform.OS === 'ios' ? (
        <SymbolView
          name={isUpdated ? 'checkmark.circle.fill' : 'checkmark'}
          size={isUpdated ? 13 : 11}
          tintColor={iconColor}
        />
      ) : (
        <Ionicons
          name={isUpdated ? 'checkmark-circle' : 'checkmark'}
          size={isUpdated ? 14 : 13}
          color={iconColor}
        />
      )}
      <Text
        style={[styles.pillText, { color: textColor, fontWeight: isUpdated ? '600' : '500' }]}
        allowFontScaling={false}
        numberOfLines={1}
      >
        {feedback.message}
      </Text>
    </View>
  );

  return (
    <Animated.View pointerEvents="none" style={animatedStyle}>
      {useLiquidGlass ? (
        <GlassView
          glassEffectStyle="regular"
          colorScheme={colors.isDark ? 'dark' : 'light'}
          style={styles.glassPill}
        >
          {content}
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
          {content}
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
    <Animated.View pointerEvents="none" style={[styles.overlay, positionStyle]}>
      {children}
    </Animated.View>
  );
}

/**
 * Weak-intrusion inline top capsule showing pull-to-refresh results (`更新了 N 条` / `已是最新`).
 */
export function RefreshFeedbackPill({
  feedback,
  onHidden,
  topOffset = spacing.sm,
  followCollapsibleHeader = false,
}: RefreshFeedbackPillProps) {
  if (!feedback) {
    return null;
  }

  const pill = (
    <RefreshFeedbackPillContent key={feedback.id} feedback={feedback} onHidden={onHidden} />
  );

  if (followCollapsibleHeader) {
    return <CollapsibleHeaderOverlay topOffset={topOffset}>{pill}</CollapsibleHeaderOverlay>;
  }

  return (
    <View pointerEvents="none" style={[styles.overlay, { top: topOffset }]}>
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
    zIndex: 20,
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
    shadowOpacity: 0.08,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 3,
  },
  pillInner: {
    height: PILL_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    gap: 5,
  },
  pillText: {
    fontSize: 12,
    lineHeight: 16,
  },
});
