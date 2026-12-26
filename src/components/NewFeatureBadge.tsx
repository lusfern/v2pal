import React from 'react';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { useAppTheme } from '@/theme/ThemeProvider';
import { radius } from '@/theme/tokens';

interface NewFeatureBadgeProps {
  visible?: boolean;
  label?: string;
  variant?: 'pill' | 'dot';
  style?: StyleProp<ViewStyle>;
}

/**
 * 通用的「新功能」提示标志，默认渲染紧凑的 NEW 胶囊，也可切换为小红点（dot）。
 */
export function NewFeatureBadge({
  visible = true,
  label = 'NEW',
  variant = 'pill',
  style,
}: NewFeatureBadgeProps) {
  const { colors } = useAppTheme();

  if (!visible) return null;

  if (variant === 'dot') {
    return (
      <View
        accessible
        accessibilityLabel="新功能"
        style={[styles.dot, { backgroundColor: colors.alert }, style]}
      />
    );
  }

  return (
    <View
      accessible
      accessibilityLabel="新功能"
      style={[styles.pill, { backgroundColor: colors.alert }, style]}
    >
      <Text style={styles.pillText} numberOfLines={1} allowFontScaling={false}>
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  pill: {
    borderRadius: radius.pill,
    paddingHorizontal: 6,
    paddingVertical: 2,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  pillText: {
    color: '#FFFFFF',
    fontSize: 10,
    lineHeight: 12,
    fontWeight: '700',
    letterSpacing: 0.4,
    includeFontPadding: false,
  },
  dot: {
    width: 7,
    height: 7,
    borderRadius: radius.pill,
    flexShrink: 0,
  },
});
