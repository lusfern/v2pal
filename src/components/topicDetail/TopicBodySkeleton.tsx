import React from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import { useSkeletonPulseStyle } from '@/components/TopicListSkeleton';
import { useAppTheme } from '@/theme/ThemeProvider';

interface TopicBodySkeletonProps {
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
}

const PARAGRAPH_LINE_WIDTHS = [
  ['100%', '94%', '76%'],
  ['90%', '54%'],
] as const;

export function TopicBodySkeleton({
  style,
  accessibilityLabel = '正在加载主题正文',
}: TopicBodySkeletonProps) {
  const { colors } = useAppTheme();
  const animatedPulseStyle = useSkeletonPulseStyle();

  return (
    <View
      style={[styles.root, style]}
      accessibilityRole="progressbar"
      accessibilityLabel={accessibilityLabel}
    >
      <Animated.View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={[styles.paragraphs, animatedPulseStyle]}
      >
        {PARAGRAPH_LINE_WIDTHS.map((lines, paragraphIdx) => (
          <View key={paragraphIdx} style={styles.paragraph}>
            {lines.map((width, lineIdx) => (
              <View
                key={lineIdx}
                style={[styles.line, { width, backgroundColor: colors.surface2 }]}
              />
            ))}
          </View>
        ))}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    width: '100%',
    paddingVertical: 2,
  },
  paragraphs: {
    gap: 14,
  },
  paragraph: {
    gap: 9,
  },
  line: {
    height: 15,
    borderRadius: 6,
  },
});
