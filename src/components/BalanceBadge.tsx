import Ionicons from '@react-native-vector-icons/ionicons';
import React from 'react';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import type { BalanceInfo } from '@/api/parsers';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius } from '@/theme/tokens';

interface BalanceBadgeProps {
  balance: BalanceInfo;
  compact?: boolean;
  showDiamond?: boolean;
  style?: StyleProp<ViewStyle>;
}

type CoinKey = 'gold' | 'silver' | 'bronze';

export const DIAMOND_COLOR = '#38BDF8';

const COIN_ITEMS: { key: CoinKey; color: string; label: string }[] = [
  { key: 'gold', color: '#F5A623', label: '金币' },
  { key: 'silver', color: '#A7B0BA', label: '银币' },
  { key: 'bronze', color: '#C87D4B', label: '铜币' },
];

export function BalanceBadge({
  balance,
  compact = false,
  showDiamond = true,
  style,
}: BalanceBadgeProps) {
  const { colors } = useAppTheme();

  const diamondCount = showDiamond ? (balance.diamond ?? 0) : 0;
  const hasDiamond = diamondCount > 0;
  const hasStandardCoins = balance.gold > 0 || balance.silver > 0 || balance.bronze > 0;
  const visibleCoins =
    hasDiamond && !hasStandardCoins
      ? []
      : COIN_ITEMS.filter((coin) => balance[coin.key] > 0 || coin.key === 'bronze');

  const accessibilityParts = [
    ...(hasDiamond ? [`${diamondCount} 钻石`] : []),
    `${balance.gold} 金币`,
    `${balance.silver} 银币`,
    `${balance.bronze} 铜币`,
  ];

  return (
    <View
      style={[
        styles.pill,
        compact ? styles.pillCompact : null,
        { backgroundColor: colors.surface2 },
        style,
      ]}
      accessibilityLabel={`余额：${accessibilityParts.join(' ')}`}
    >
      {hasDiamond ? (
        <View style={styles.coinItem}>
          <Text
            style={[
              styles.countText,
              compact ? styles.countTextCompact : null,
              { color: colors.textPrimary },
            ]}
            numberOfLines={1}
            allowFontScaling={false}
          >
            {diamondCount}
          </Text>
          <Ionicons
            name="diamond"
            size={compact ? 10 : 11}
            color={DIAMOND_COLOR}
            allowFontScaling={false}
          />
        </View>
      ) : null}
      {visibleCoins.map((coin) => (
        <View key={coin.key} style={styles.coinItem}>
          <Text
            style={[
              styles.countText,
              compact ? styles.countTextCompact : null,
              { color: colors.textPrimary },
            ]}
            numberOfLines={1}
            allowFontScaling={false}
          >
            {balance[coin.key]}
          </Text>
          <View style={[styles.coinDot, { backgroundColor: coin.color }]} />
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 0,
    gap: 8,
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: radius.pill,
  },
  pillCompact: {
    gap: 6,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  coinItem: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 0,
    gap: 3,
  },
  countText: {
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  countTextCompact: {
    fontSize: 11,
  },
  coinDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
});
