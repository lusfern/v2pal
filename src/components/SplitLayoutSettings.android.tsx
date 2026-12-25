import * as Haptics from '@/utils/haptics';
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { setSplitMode, useSplitMetrics, useSplitMode } from '@/hooks/useDeviceLayout.android';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing, typography } from '@/theme/tokens';

const options = [
  {
    key: 'auto',
    label: '自动',
    hint: '折叠屏上，首页和节点在可用宽度达到 700 dp、窗口高度达到 480 dp 时左右分栏。',
  },
  {
    key: 'wide',
    label: '宽屏开启',
    hint: '可用宽度达到 700 dp、窗口高度达到 480 dp 时左右分栏，适合未被识别的折叠屏或平板。',
  },
  { key: 'off', label: '始终关闭', hint: '首页和节点始终使用单栏。' },
] as const;

export function useReadingPreviewLayout() {
  const mode = useSplitMode();
  const { split } = useSplitMetrics();
  const option = options.find((item) => item.key === mode)!;
  return { split, label: `${option.label} · 当前${split ? '双栏' : '单栏'}` };
}

export function SplitLayoutSettings() {
  const { colors } = useAppTheme();
  const mode = useSplitMode();
  return (
    <>
      <Text style={[typography.metadata, { color: colors.textSecondary }]}>大屏布局</Text>
      <View style={styles.row}>
        {options.map(({ key, label }) => {
          const selected = key === mode;
          return (
            <Pressable
              key={key}
              accessibilityRole="radio"
              accessibilityState={{ checked: selected }}
              onPress={() => {
                if (selected) return;
                void Haptics.selectionAsync();
                setSplitMode(key);
              }}
              style={[styles.pill, { backgroundColor: selected ? colors.brand : colors.surface2 }]}
            >
              <Text
                style={[
                  typography.nodePill,
                  { fontSize: 13, color: selected ? '#FFFFFF' : colors.textPrimary },
                ]}
              >
                {label}
              </Text>
            </Pressable>
          );
        })}
      </View>
      <Text style={[typography.metadata, { color: colors.textSecondary }]}>
        {options.find((option) => option.key === mode)?.hint}
      </Text>
      <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: colors.divider }} />
    </>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  pill: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: radius.pill },
});
