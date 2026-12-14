import React, { useEffect } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';

import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing } from '@/theme/tokens';

interface TopicListSkeletonProps {
  count?: number;
  showPreview?: boolean;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
}

interface HotTopicListSkeletonProps {
  count?: number;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
}

const TITLE_SECOND_LINE_WIDTHS = ['68%', '46%', '78%', '55%', '62%', '42%'] as const;
const HOT_TITLE_WIDTHS = ['78%', '64%', '86%', '58%', '72%'] as const;

export function useSkeletonPulseStyle() {
  const reducedMotion = useReducedMotion();
  const pulse = useSharedValue(reducedMotion ? 0.72 : 1);

  useEffect(() => {
    if (reducedMotion) {
      cancelAnimation(pulse);
      pulse.value = 0.72;
      return;
    }
    pulse.value = 1;
    pulse.value = withRepeat(
      withTiming(0.45, {
        duration: 850,
        easing: Easing.inOut(Easing.ease),
      }),
      -1,
      true,
    );
    return () => {
      cancelAnimation(pulse);
    };
  }, [pulse, reducedMotion]);

  return useAnimatedStyle(() => ({
    opacity: pulse.value,
  }));
}

export function TopicListSkeleton({
  count = 6,
  showPreview = true,
  style,
  accessibilityLabel = '正在加载主题列表',
}: TopicListSkeletonProps) {
  const { colors, viewMode } = useAppTheme();
  const isCard = viewMode === 'card';
  const animatedPulseStyle = useSkeletonPulseStyle();

  const items = Array.from({ length: count }, (_, idx) => idx);

  return (
    <View
      style={[styles.list, style]}
      accessibilityRole="progressbar"
      accessibilityLabel={accessibilityLabel}
    >
      {items.map((idx) => {
        const secondLineWidth = TITLE_SECOND_LINE_WIDTHS[idx % TITLE_SECOND_LINE_WIDTHS.length];
        return (
          <View
            key={idx}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            style={[
              styles.base,
              isCard ? styles.cardContainer : styles.classicContainer,
              {
                backgroundColor: colors.card,
                borderBottomColor: colors.divider,
              },
            ]}
          >
            <Animated.View style={[styles.inner, animatedPulseStyle]}>
              {/* Header row */}
              <View style={styles.header}>
                <View style={[styles.avatar, { backgroundColor: colors.surface2 }]} />
                <View style={[styles.authorBar, { backgroundColor: colors.surface2 }]} />
                <View style={[styles.timeBar, { backgroundColor: colors.surface2 }]} />
                <View style={styles.spacer} />
                <View style={[styles.nodePill, { backgroundColor: colors.surface2 }]} />
              </View>

              {/* Title lines */}
              <View style={styles.titleBlock}>
                <View style={[styles.titleLineFull, { backgroundColor: colors.surface2 }]} />
                <View
                  style={[
                    styles.titleLineShort,
                    { width: secondLineWidth, backgroundColor: colors.surface2 },
                  ]}
                />
              </View>

              {/* Preview line (card mode) */}
              {isCard && showPreview ? (
                <View style={[styles.previewLine, { backgroundColor: colors.surface2 }]} />
              ) : null}

              {/* Footer row */}
              <View style={styles.footer}>
                <View style={[styles.footerBarSmall, { backgroundColor: colors.surface2 }]} />
                <View style={[styles.footerBarMedium, { backgroundColor: colors.surface2 }]} />
              </View>
            </Animated.View>
          </View>
        );
      })}
    </View>
  );
}

export function HotTopicListSkeleton({
  count = 5,
  style,
  accessibilityLabel = '正在加载今日热帖',
}: HotTopicListSkeletonProps) {
  const { colors } = useAppTheme();
  const animatedPulseStyle = useSkeletonPulseStyle();
  const items = Array.from({ length: count }, (_, idx) => idx);

  return (
    <View
      style={[
        styles.hotCard,
        { backgroundColor: colors.card, borderColor: colors.divider },
        style,
      ]}
      accessibilityRole="progressbar"
      accessibilityLabel={accessibilityLabel}
    >
      {items.map((idx) => {
        const titleWidth = HOT_TITLE_WIDTHS[idx % HOT_TITLE_WIDTHS.length];
        return (
          <View
            key={idx}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            style={[
              styles.hotRow,
              idx < items.length - 1 && {
                borderBottomWidth: StyleSheet.hairlineWidth,
                borderBottomColor: colors.divider,
              },
            ]}
          >
            <Animated.View style={[styles.hotRowInner, animatedPulseStyle]}>
              <View style={[styles.hotRankBar, { backgroundColor: colors.surface2 }]} />
              <View style={styles.hotTitleWrap}>
                <View
                  style={[
                    styles.hotTitleBar,
                    { width: titleWidth, backgroundColor: colors.surface2 },
                  ]}
                />
              </View>
              <View style={[styles.hotReplyBar, { backgroundColor: colors.surface2 }]} />
            </Animated.View>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  list: {
    width: '100%',
  },
  base: {},
  inner: {
    gap: spacing.sm,
  },
  cardContainer: {
    marginHorizontal: spacing.lg,
    marginVertical: spacing.xs,
    padding: spacing.md,
    borderRadius: radius.card,
    borderCurve: 'continuous',
  },
  classicContainer: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderRadius: radius.none,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  avatar: {
    width: 20,
    height: 20,
    borderRadius: 10,
  },
  authorBar: {
    width: 68,
    height: 12,
    borderRadius: 6,
  },
  timeBar: {
    width: 44,
    height: 11,
    borderRadius: 5,
  },
  spacer: {
    flex: 1,
  },
  nodePill: {
    width: 52,
    height: 20,
    borderRadius: radius.soft,
  },
  titleBlock: {
    gap: 7,
    marginTop: 2,
  },
  titleLineFull: {
    width: '94%',
    height: 15,
    borderRadius: 6,
  },
  titleLineShort: {
    height: 15,
    borderRadius: 6,
  },
  previewLine: {
    width: '82%',
    height: 12,
    borderRadius: 5,
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    marginTop: 2,
  },
  footerBarSmall: {
    width: 34,
    height: 11,
    borderRadius: 5,
  },
  footerBarMedium: {
    width: 88,
    height: 11,
    borderRadius: 5,
  },
  hotCard: {
    borderRadius: radius.card,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  hotRow: {
    paddingHorizontal: 11,
    paddingVertical: 8,
  },
  hotRowInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  hotRankBar: {
    width: 16,
    height: 14,
    borderRadius: 4,
  },
  hotTitleWrap: {
    flex: 1,
    justifyContent: 'center',
  },
  hotTitleBar: {
    height: 14,
    borderRadius: 5,
  },
  hotReplyBar: {
    width: 26,
    height: 12,
    borderRadius: 4,
  },
});
