import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from '@/utils/haptics';
import { router } from 'expo-router';
import React from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing, typography } from '@/theme/tokens';

export function SigninLegalFooter() {
  const { colors } = useAppTheme();
  const insets = useSafeAreaInsets();

  const handleOpenLegal = (tab: 'terms' | 'privacy') => {
    void Haptics.selectionAsync();
    router.push({ pathname: '/legal', params: { tab } });
  };

  return (
    <View
      style={[
        signinSharedStyles.legalBar,
        {
          backgroundColor: colors.card,
          borderTopColor: colors.divider,
          paddingBottom: Math.max(insets.bottom, spacing.sm),
        },
      ]}
    >
      <Text style={[signinSharedStyles.legalText, { color: colors.textSecondary }]}>
        继续登录即表示你已阅读并同意
        <Text style={{ color: colors.link }} onPress={() => handleOpenLegal('terms')}>
          《用户协议与社区规范》
        </Text>
        与
        <Text style={{ color: colors.link }} onPress={() => handleOpenLegal('privacy')}>
          《隐私政策》
        </Text>
      </Text>
    </View>
  );
}

export function WebSigninEntryButton({ onPress }: { onPress: () => void }) {
  const { colors } = useAppTheme();
  if (Platform.OS === 'web') return null;

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => [
        signinSharedStyles.webSigninEntryBtn,
        { opacity: pressed ? 0.65 : 1 },
      ]}
    >
      <Ionicons name="globe-outline" size={16} color={colors.textSecondary} />
      <Text style={[typography.button, { color: colors.textSecondary }]}>网页登录</Text>
    </Pressable>
  );
}

export const signinSharedStyles = StyleSheet.create({
  webFallback: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
  },
  formWrap: {
    flex: 1,
  },
  formScroll: {
    flex: 1,
  },
  formContent: {
    padding: spacing.lg,
    gap: spacing.md,
  },
  formCard: {
    borderRadius: radius.card,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    padding: spacing.lg,
    gap: spacing.md,
  },
  errorBox: {
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  errorText: {
    lineHeight: 20,
  },
  webSigninEntryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 44,
    marginTop: spacing.xs,
  },
  input: {
    height: 44,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing.md,
    fontSize: 14,
  },
  primaryBtn: {
    height: 44,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 42,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  legalBar: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    alignItems: 'center',
  },
  legalText: {
    fontSize: 12,
    lineHeight: 18,
    textAlign: 'center',
  },
});
