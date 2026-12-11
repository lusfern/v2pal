import React from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { useAppTheme } from '@/theme/ThemeProvider';
import { radius } from '@/theme/tokens';

export function ProBadge() {
  const { colors } = useAppTheme();

  return (
    <View
      style={[
        styles.badge,
        {
          backgroundColor: colors.isDark ? `${colors.brand}28` : '#333344',
          borderColor: colors.isDark ? colors.brand : '#333344',
        },
      ]}
      accessibilityLabel="V2EX Pro 会员"
    >
      <Text
        style={[styles.text, { color: colors.isDark ? colors.brand : '#FFFFFF' }]}
        numberOfLines={1}
        allowFontScaling={false}
      >
        PRO
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderRadius: radius.soft,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  text: {
    fontSize: 9,
    lineHeight: 11,
    fontWeight: '700',
    letterSpacing: 0.4,
    includeFontPadding: false,
  },
});
