import React from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import { useSkeletonPulseStyle } from '@/components/TopicListSkeleton';
import { useAppTheme } from '@/theme/ThemeProvider';
import { spacing } from '@/theme/tokens';

interface ReplyListSkeletonProps {
  count?: number;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
}

const AUTHOR_WIDTHS = [68, 54, 82, 62, 74] as const;
const FIRST_LINE_WIDTHS = ['94%', '88%', '96%', '84%', '92%'] as const;
const SECOND_LINE_WIDTHS = ['72%', '46%', '82%', '58%', '38%'] as const;

export function ReplyListSkeleton({
  count = 5,
  style,
  accessibilityLabel = '正在加载回复列表',
}: ReplyListSkeletonProps) {
  const { colors } = useAppTheme();
  const animatedPulseStyle = useSkeletonPulseStyle();
  const items = Array.from({ length: count }, (_, idx) => idx);

  return (
    <View
      style={[styles.list, style]}
      accessibilityRole="progressbar"
      accessibilityLabel={accessibilityLabel}
    >
      {items.map((idx) => {
        const authorWidth = AUTHOR_WIDTHS[idx % AUTHOR_WIDTHS.length];
        const firstLineWidth = FIRST_LINE_WIDTHS[idx % FIRST_LINE_WIDTHS.length];
        const secondLineWidth = SECOND_LINE_WIDTHS[idx % SECOND_LINE_WIDTHS.length];

        return (
          <View
            key={idx}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            style={[
              styles.row,
              {
                backgroundColor: colors.card,
                borderBottomColor: colors.divider,
              },
            ]}
          >
            <Animated.View style={[styles.content, animatedPulseStyle]}>
              <View style={styles.header}>
                <View style={[styles.avatar, { backgroundColor: colors.surface2 }]} />
                <View
                  style={[
                    styles.authorBar,
                    { width: authorWidth, backgroundColor: colors.surface2 },
                  ]}
                />
                <View style={[styles.timeBar, { backgroundColor: colors.surface2 }]} />
                <View style={styles.spacer} />
                <View style={[styles.floorBar, { backgroundColor: colors.surface2 }]} />
              </View>

              <View style={styles.bodyBlock}>
                <View
                  style={[
                    styles.bodyLine,
                    { width: firstLineWidth, backgroundColor: colors.surface2 },
                  ]}
                />
                <View
                  style={[
                    styles.bodyLine,
                    { width: secondLineWidth, backgroundColor: colors.surface2 },
                  ]}
                />
              </View>

              <View style={styles.actions}>
                <View style={[styles.actionBar, { backgroundColor: colors.surface2 }]} />
                <View style={[styles.actionBar, { backgroundColor: colors.surface2 }]} />
              </View>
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
  row: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  content: {
    flex: 1,
    minWidth: 0,
    gap: 6,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  avatar: {
    width: 20,
    height: 20,
    borderRadius: 10,
  },
  authorBar: {
    height: 12,
    borderRadius: 6,
  },
  timeBar: {
    width: 38,
    height: 11,
    borderRadius: 5,
  },
  spacer: {
    flex: 1,
  },
  floorBar: {
    width: 22,
    height: 11,
    borderRadius: 5,
  },
  bodyBlock: {
    gap: 7,
    marginTop: 2,
  },
  bodyLine: {
    height: 14,
    borderRadius: 6,
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.lg,
    marginTop: 2,
  },
  actionBar: {
    width: 32,
    height: 11,
    borderRadius: 5,
  },
});
