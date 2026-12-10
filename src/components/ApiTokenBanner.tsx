import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import React from 'react';
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { useAuth } from '@/store/AuthProvider';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing } from '@/theme/tokens';

interface ApiTokenBannerProps {
  style?: StyleProp<ViewStyle>;
}

export function ApiTokenBanner({ style }: ApiTokenBannerProps) {
  const { colors } = useAppTheme();
  const { hasToken, hasWebSession, isHydrated } = useAuth();

  if (!isHydrated || hasToken) {
    return null;
  }

  const handleBind = () => {
    void Haptics.selectionAsync();
    router.push({ pathname: '/web-signin', params: { mode: 'token' } });
  };

  const cardTitle = hasWebSession ? '开启高速浏览（可选）' : '仅绑定官方令牌（可选）';
  const cardSubtitle = hasWebSession
    ? '配置官方令牌，加载更稳更快'
    : '不登录账号，绑定即可提速浏览';
  const cardCta = hasWebSession ? '去配置' : '去绑定';

  return (
    <Pressable
      onPress={handleBind}
      accessibilityRole="button"
      accessibilityLabel={`${cardTitle}，${cardSubtitle}`}
      style={({ pressed }) => [
        styles.container,
        {
          backgroundColor: colors.surface2,
          borderColor: colors.divider,
          opacity: pressed ? 0.78 : 1,
        },
        style,
      ]}
    >
      <View
        style={[styles.iconBadge, { backgroundColor: colors.card, borderColor: colors.divider }]}
      >
        <Ionicons name="flash-outline" size={16} color={colors.textPrimary} />
      </View>

      <View style={styles.textWrap}>
        <Text
          style={[styles.title, { color: colors.textPrimary }]}
          numberOfLines={1}
          allowFontScaling={false}
        >
          {cardTitle}
        </Text>
        <Text
          style={[styles.subtitle, { color: colors.textSecondary }]}
          numberOfLines={2}
          allowFontScaling={false}
        >
          {cardSubtitle}
        </Text>
      </View>

      <View style={[styles.ctaPill, { backgroundColor: colors.card, borderColor: colors.divider }]}>
        <Text style={[styles.ctaText, { color: colors.textPrimary }]} allowFontScaling={false}>
          {cardCta}
        </Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    borderRadius: radius.md,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
  },
  iconBadge: {
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  textWrap: {
    flex: 1,
    gap: 2,
  },
  title: {
    fontSize: 13,
    fontWeight: '600',
    lineHeight: 17,
  },
  subtitle: {
    fontSize: 11.5,
    lineHeight: 15,
  },
  ctaPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
  },
  ctaText: {
    fontSize: 12,
    fontWeight: '600',
  },
});
