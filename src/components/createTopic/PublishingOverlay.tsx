import { GlassView, isLiquidGlassAvailable } from 'expo-glass-effect';
import React from 'react';
import { ActivityIndicator, Platform, StyleSheet, Text, View } from 'react-native';

import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing, typography } from '@/theme/tokens';

export function PublishingOverlay({ visible }: { visible: boolean }) {
  const { colors } = useAppTheme();
  if (!visible) return null;

  const useLiquidGlass = Platform.OS === 'ios' && isLiquidGlassAvailable();

  return (
    <View
      accessibilityViewIsModal
      accessibilityLabel="正在发布主题"
      style={[
        StyleSheet.absoluteFill,
        styles.submittingOverlay,
        { backgroundColor: colors.isDark ? 'rgba(0, 0, 0, 0.36)' : 'rgba(0, 0, 0, 0.16)' },
      ]}
    >
      {useLiquidGlass ? (
        <GlassView
          glassEffectStyle="regular"
          colorScheme={colors.isDark ? 'dark' : 'light'}
          style={styles.submittingHudGlass}
        >
          <ActivityIndicator size="small" color={colors.textPrimary} />
          <Text style={[typography.body, styles.submittingLabel, { color: colors.textPrimary }]}>
            正在发布主题...
          </Text>
        </GlassView>
      ) : (
        <View
          style={[
            styles.submittingHudCard,
            { backgroundColor: colors.card, borderColor: colors.divider },
          ]}
        >
          <ActivityIndicator size="small" color={colors.brand} />
          <Text style={[typography.body, styles.submittingLabel, { color: colors.textPrimary }]}>
            正在发布主题...
          </Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  submittingOverlay: {
    zIndex: 50,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xl,
  },
  submittingHudGlass: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.md,
    borderRadius: radius.pill,
    overflow: 'hidden',
  },
  submittingHudCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.md,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    shadowColor: '#000',
    shadowOpacity: 0.12,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 6,
  },
  submittingLabel: {
    fontWeight: '600',
  },
});
