import * as Haptics from '@/utils/haptics';
import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { HeaderToolbar } from '@/components/HeaderToolbar';
import { AmbientBrandGlow } from '@/components/OnboardingMotion';
import { SafeScreen } from '@/components/SafeScreen';
import { radius, spacing, typography, type AppColors } from '@/theme/tokens';

export function PersonalizationScreen({
  colors,
  showAmbientGlow = false,
  children,
}: {
  colors: AppColors;
  showAmbientGlow?: boolean;
  children: ReactNode;
}) {
  const insets = useSafeAreaInsets();

  return (
    <SafeScreen>
      {Platform.OS === 'ios' ? (
        <HeaderToolbar
          placement="right"
          items={[
            {
              key: 'close',
              label: '完成',
              sfIcon: 'xmark',
              accessibilityLabel: '关闭',
              onPress: () => router.back(),
            },
          ]}
        />
      ) : null}
      <View style={styles.container}>
        {showAmbientGlow ? (
          <AmbientBrandGlow brandColor={colors.brand} isDark={colors.isDark} deferMount />
        ) : null}
        <ScrollView
          style={styles.container}
          contentContainerStyle={[
            styles.content,
            showAmbientGlow && Platform.OS === 'android' ? { paddingTop: insets.top + 56 } : null,
          ]}
          contentInsetAdjustmentBehavior="automatic"
          keyboardShouldPersistTaps="handled"
        >
          {children}
        </ScrollView>
      </View>
    </SafeScreen>
  );
}

export function PreferenceOptions<T extends string | boolean>({
  title,
  options,
  value,
  onChange,
  colors,
}: {
  title: string;
  options: [T, string][];
  value: T;
  onChange: (value: T) => void;
  colors: AppColors;
}) {
  return (
    <>
      <Text style={[typography.metadata, { color: colors.textSecondary }]}>{title}</Text>
      <View style={styles.optionRow}>
        {options.map(([option, label]) => {
          const active = value === option;
          return (
            <Pressable
              key={label}
              accessibilityRole="button"
              accessibilityLabel={title + '，' + label}
              accessibilityState={{ selected: active }}
              onPress={() => {
                void Haptics.selectionAsync();
                onChange(option);
              }}
              style={[
                styles.optionPill,
                { backgroundColor: active ? colors.brand : colors.surface2 },
              ]}
            >
              <Text
                style={[
                  typography.nodePill,
                  styles.optionText,
                  { color: active ? '#FFFFFF' : colors.textPrimary },
                ]}
              >
                {label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </>
  );
}

export const personalizationStyles = StyleSheet.create({
  sectionTitle: {
    marginTop: spacing.md,
    marginBottom: spacing.sm,
    marginLeft: spacing.xs,
  },
  card: {
    borderRadius: radius.card,
    padding: spacing.lg,
    gap: spacing.md,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
  },
});

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  content: {
    padding: spacing.lg,
    paddingBottom: 40,
  },
  optionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  optionPill: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: radius.pill,
  },
  optionText: {
    fontSize: 13,
  },
});
