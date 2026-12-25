import { DatePicker as SwiftUIDatePicker, Host as SwiftUIHost } from '@expo/ui/swift-ui';
import { datePickerStyle, labelsHidden, tint } from '@expo/ui/swift-ui/modifiers';
import * as Haptics from '@/utils/haptics';
import React, { useCallback, useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing, typography } from '@/theme/tokens';

export interface QuietHoursTimePickerProps {
  startMinutes: number;
  endMinutes: number;
  onChangeStart: (minutes: number) => void;
  onChangeEnd: (minutes: number) => void;
}

function minutesToTodayDate(minutes: number): Date {
  const now = new Date();
  const safe = Math.max(0, Math.min(1439, Math.trunc(minutes)));
  return new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
    Math.floor(safe / 60),
    safe % 60,
    0,
    0,
  );
}

export function QuietHoursTimePicker({
  startMinutes,
  endMinutes,
  onChangeStart,
  onChangeEnd,
}: QuietHoursTimePickerProps) {
  const { colors } = useAppTheme();

  const startDate = useMemo(() => minutesToTodayDate(startMinutes), [startMinutes]);
  const endDate = useMemo(() => minutesToTodayDate(endMinutes), [endMinutes]);
  const isOvernight = startMinutes > endMinutes;

  const handleStartChange = useCallback(
    (date: Date) => {
      const next = date.getHours() * 60 + date.getMinutes();
      if (next === startMinutes) return;
      void Haptics.selectionAsync();
      onChangeStart(next);
    },
    [onChangeStart, startMinutes],
  );

  const handleEndChange = useCallback(
    (date: Date) => {
      const next = date.getHours() * 60 + date.getMinutes();
      if (next === endMinutes) return;
      void Haptics.selectionAsync();
      onChangeEnd(next);
    },
    [endMinutes, onChangeEnd],
  );

  const pickerModifiers = useMemo(
    () => [datePickerStyle('compact'), labelsHidden(), tint(colors.brand)],
    [colors.brand],
  );

  return (
    <View style={[styles.container, { backgroundColor: colors.surface2 }]}>
      <View style={styles.row}>
        <Text style={[typography.body, { color: colors.textPrimary }]}>开始时间</Text>
        <SwiftUIHost matchContents colorScheme={colors.isDark ? 'dark' : 'light'}>
          <SwiftUIDatePicker
            displayedComponents={['hourAndMinute']}
            selection={startDate}
            onDateChange={handleStartChange}
            modifiers={pickerModifiers}
          />
        </SwiftUIHost>
      </View>

      <View style={[styles.divider, { backgroundColor: colors.divider }]} />

      <View style={styles.row}>
        <View style={styles.labelGroup}>
          <Text style={[typography.body, { color: colors.textPrimary }]}>结束时间</Text>
          {isOvernight ? (
            <View style={[styles.nextDayBadge, { backgroundColor: `${colors.brand}18` }]}>
              <Text style={[typography.metadata, { color: colors.brand, fontWeight: '600' }]}>
                次日
              </Text>
            </View>
          ) : null}
        </View>
        <SwiftUIHost matchContents colorScheme={colors.isDark ? 'dark' : 'light'}>
          <SwiftUIDatePicker
            displayedComponents={['hourAndMinute']}
            selection={endDate}
            onDateChange={handleEndChange}
            modifiers={pickerModifiers}
          />
        </SwiftUIHost>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    borderRadius: radius.md,
    borderCurve: 'continuous',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 44,
    gap: spacing.md,
  },
  labelGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  nextDayBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    borderCurve: 'continuous',
  },
  divider: {
    height: StyleSheet.hairlineWidth,
  },
});
