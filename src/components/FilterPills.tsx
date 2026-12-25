import * as Haptics from '@/utils/haptics';
import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing, typography } from '@/theme/tokens';

export interface FilterPillOption {
  key: string;
  label: string;
}

interface FilterPillsProps {
  options: FilterPillOption[];
  selectedKey: string;
  onSelect: (key: string) => void;
}

export function FilterPills({ options, selectedKey, onSelect }: FilterPillsProps) {
  const { colors } = useAppTheme();

  return (
    <View
      style={[
        styles.wrapper,
        {
          backgroundColor: colors.card,
          borderBottomColor: colors.divider,
        },
      ]}
    >
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.scrollContent}
      >
        {options.map((opt) => {
          const active = opt.key === selectedKey;
          return (
            <Pressable
              key={opt.key}
              onPress={() => {
                if (!active) {
                  void Haptics.selectionAsync();
                  onSelect(opt.key);
                }
              }}
              style={[
                styles.pill,
                {
                  backgroundColor: active ? colors.brand : colors.surface2,
                },
              ]}
            >
              <Text
                style={[
                  typography.nodePill,
                  styles.pillText,
                  { color: active ? '#FFFFFF' : colors.textPrimary },
                ]}
                allowFontScaling={false}
              >
                {opt.label}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  scrollContent: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    gap: spacing.sm,
  },
  pill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radius.pill,
  },
  pillText: {
    fontSize: 13,
  },
});
