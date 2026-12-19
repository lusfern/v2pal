import Ionicons, { type IoniconsIconName } from '@react-native-vector-icons/ionicons';
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { useAppTheme } from '@/theme/ThemeProvider';
import { radius } from '@/theme/tokens';

interface BadgeColors {
  border: string;
  foreground: string;
  divider: string;
}

interface TierStyle {
  name: string;
  icon: IoniconsIconName;
  background: string;
  capBackground: string;
  capWidth: number;
  capBorder?: string;
  light: BadgeColors;
  dark: BadgeColors;
}

// V2EX 的 .badge.pro-tN 和 .pro-tN-cap 共用前景色，背景渐变各自独立。
const tiers: Partial<Record<number, TierStyle>> = {
  2: {
    name: '铜',
    icon: 'chevron-up',
    background: 'linear-gradient(180deg, #291c15, #1a110c)',
    capBackground: 'linear-gradient(180deg, #3b2214, #24130a)',
    capWidth: 12,
    light: { border: '#b36232', foreground: '#f6decb', divider: 'rgba(246, 200, 164, 0.24)' },
    dark: { border: '#de8a57', foreground: '#fde8d7', divider: 'rgba(246, 200, 164, 0.28)' },
  },
  3: {
    name: '银',
    icon: 'layers',
    background: 'linear-gradient(180deg, #29313b, #1a2028)',
    capBackground: 'linear-gradient(180deg, #323c49, #1d242d)',
    capWidth: 12,
    light: { border: '#8796a8', foreground: '#edf2f7', divider: 'rgba(226, 232, 240, 0.28)' },
    dark: { border: '#cbd5e1', foreground: '#f8fafc', divider: 'rgba(241, 245, 249, 0.34)' },
  },
  4: {
    name: '金',
    icon: 'star',
    background: 'linear-gradient(135deg, #291e0d, #160f06)',
    capBackground: 'linear-gradient(135deg, #2d1a07, #45290b 60%, #211206)',
    capWidth: 12,
    light: { border: '#cf9218', foreground: '#fde68a', divider: 'rgba(253, 224, 71, 0.28)' },
    dark: { border: '#f4c244', foreground: '#fef08a', divider: 'rgba(253, 224, 71, 0.32)' },
  },
  5: {
    name: '玫瑰金',
    icon: 'sparkles',
    background: 'linear-gradient(135deg, #2a171e, #170c10)',
    capBackground: 'linear-gradient(135deg, #381422, #200a14)',
    capWidth: 14,
    light: { border: '#c76b83', foreground: '#fce0e9', divider: 'rgba(251, 207, 232, 0.26)' },
    dark: { border: '#f092ac', foreground: '#fff0f5', divider: 'rgba(251, 207, 232, 0.30)' },
  },
  6: {
    name: '坦桑石',
    icon: 'diamond',
    background: 'linear-gradient(180deg, #191d3b, #101329)',
    capBackground: 'linear-gradient(135deg, #0c1642, #1d2666 60%, #131845)',
    capWidth: 14,
    light: { border: '#4b5fd6', foreground: '#eaefff', divider: 'rgba(165, 180, 252, 0.28)' },
    dark: { border: '#818cf8', foreground: '#eef2ff', divider: 'rgba(165, 180, 252, 0.32)' },
  },
  7: {
    name: '钻石',
    icon: 'prism',
    background: 'linear-gradient(135deg, #131822, #090d14)',
    capBackground: 'linear-gradient(135deg, #0b1220, #161d2e 58%, #090e18)',
    capWidth: 16,
    capBorder: '#cbd5e1',
    light: { border: '#94a3b8', foreground: '#f8fafc', divider: 'rgba(248, 250, 252, 0.30)' },
    dark: { border: '#94a3b8', foreground: '#f8fafc', divider: 'rgba(248, 250, 252, 0.35)' },
  },
};

const plain = {
  light: { border: '#323a45', background: '#323a45', foreground: '#ffffff' },
  dark: { border: '#4f6782', background: '#263445', foreground: '#d9e5f5' },
};

export function ProBadge({ tier, colorScheme }: { tier?: number; colorScheme?: 'light' | 'dark' }) {
  const { colors } = useAppTheme();
  const mode = colorScheme ?? (colors.isDark ? 'dark' : 'light');
  const variant = tier === undefined ? undefined : tiers[tier];
  const palette = variant?.[mode] ?? plain[mode];

  return (
    <View
      style={styles.badge}
      accessible
      accessibilityLabel={variant ? `V2EX Pro 会员，${tier} 级，${variant.name}` : 'V2EX Pro 会员'}
    >
      <View
        style={[
          styles.label,
          variant && styles.withCap,
          {
            borderColor: palette.border,
            backgroundColor: plain[mode].background,
            backgroundImage: variant?.background,
          },
        ]}
      >
        <Text
          style={[styles.text, { color: palette.foreground }]}
          numberOfLines={1}
          allowFontScaling={false}
        >
          PRO
        </Text>
      </View>
      {variant ? (
        <View
          style={[
            styles.cap,
            {
              width: variant.capWidth,
              backgroundImage: variant.capBackground,
              borderColor: variant.capBorder ?? palette.border,
              borderLeftColor: variant[mode].divider,
            },
          ]}
        >
          <Ionicons
            name={variant.icon}
            size={8}
            color={palette.foreground}
            style={styles.icon}
            allowFontScaling={false}
          />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    flexDirection: 'row',
    flexShrink: 0,
  },
  label: {
    borderRadius: radius.soft,
    borderWidth: 1,
    justifyContent: 'center',
  },
  withCap: {
    borderRightWidth: 0,
    borderTopRightRadius: 0,
    borderBottomRightRadius: 0,
  },
  text: {
    paddingHorizontal: 3,
    fontSize: 8,
    lineHeight: 10,
    fontWeight: '700',
    letterSpacing: 0.4,
    includeFontPadding: false,
  },
  cap: {
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderTopRightRadius: radius.soft,
    borderBottomRightRadius: radius.soft,
  },
  icon: {
    lineHeight: 10,
    includeFontPadding: false,
  },
});
