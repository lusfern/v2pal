import * as Haptics from '@/utils/haptics';
import React, { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { formatMinutesOfDay } from '@/services/quietHours';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing, typography } from '@/theme/tokens';

export interface QuietHoursTimePickerProps {
  startMinutes: number;
  endMinutes: number;
  onChangeStart: (minutes: number) => void;
  onChangeEnd: (minutes: number) => void;
}

type EditingTarget = 'start' | 'end' | null;

const HOURS = Array.from({ length: 24 }, (_, i) => i);
const MINUTES = Array.from({ length: 60 }, (_, i) => i);

export function QuietHoursTimePicker({
  startMinutes,
  endMinutes,
  onChangeStart,
  onChangeEnd,
}: QuietHoursTimePickerProps) {
  const { colors } = useAppTheme();
  const [editing, setEditing] = useState<EditingTarget>(null);
  const [draftHour, setDraftHour] = useState(23);
  const [draftMinute, setDraftMinute] = useState(0);

  const isOvernight = startMinutes > endMinutes;

  const openPicker = (target: 'start' | 'end') => {
    void Haptics.selectionAsync();
    const source = target === 'start' ? startMinutes : endMinutes;
    setDraftHour(Math.floor(source / 60));
    setDraftMinute(source % 60);
    setEditing(target);
  };

  const handleConfirm = () => {
    void Haptics.selectionAsync();
    const next = draftHour * 60 + draftMinute;
    if (editing === 'start') {
      onChangeStart(next);
    } else if (editing === 'end') {
      onChangeEnd(next);
    }
    setEditing(null);
  };

  return (
    <>
      <View style={[styles.container, { backgroundColor: colors.surface2 }]}>
        <Pressable
          onPress={() => openPicker('start')}
          style={({ pressed }) => [styles.row, { opacity: pressed ? 0.65 : 1 }]}
        >
          <Text style={[typography.body, { color: colors.textPrimary }]}>开始时间</Text>
          <View style={[styles.timeChip, { backgroundColor: colors.card }]}>
            <Text style={[typography.body, { color: colors.brand, fontWeight: '600' }]}>
              {formatMinutesOfDay(startMinutes)}
            </Text>
          </View>
        </Pressable>

        <View style={[styles.divider, { backgroundColor: colors.divider }]} />

        <Pressable
          onPress={() => openPicker('end')}
          style={({ pressed }) => [styles.row, { opacity: pressed ? 0.65 : 1 }]}
        >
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
          <View style={[styles.timeChip, { backgroundColor: colors.card }]}>
            <Text style={[typography.body, { color: colors.brand, fontWeight: '600' }]}>
              {formatMinutesOfDay(endMinutes)}
            </Text>
          </View>
        </Pressable>
      </View>

      <Modal
        visible={editing !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setEditing(null)}
      >
        <View style={styles.modalBackdrop}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setEditing(null)} />
          <View style={[styles.modalCard, { backgroundColor: colors.card }]}>
            <Text style={[typography.sectionHeader, { color: colors.textPrimary }]}>
              {editing === 'start' ? '设置免打扰开始时间' : '设置免打扰结束时间'}
            </Text>

            <View style={styles.columns}>
              <View style={styles.columnWrap}>
                <Text
                  style={[typography.metadata, styles.columnLabel, { color: colors.textTertiary }]}
                >
                  时
                </Text>
                <ScrollView
                  style={[styles.columnScroll, { backgroundColor: colors.surface2 }]}
                  showsVerticalScrollIndicator={false}
                >
                  {HOURS.map((h) => {
                    const selected = h === draftHour;
                    return (
                      <Pressable
                        key={h}
                        onPress={() => {
                          void Haptics.selectionAsync();
                          setDraftHour(h);
                        }}
                        style={[
                          styles.optionItem,
                          selected ? { backgroundColor: colors.brand } : undefined,
                        ]}
                      >
                        <Text
                          style={[
                            typography.body,
                            {
                              color: selected ? '#FFFFFF' : colors.textPrimary,
                              fontWeight: selected ? '600' : '400',
                            },
                          ]}
                        >
                          {String(h).padStart(2, '0')}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              </View>

              <Text style={[typography.body, { color: colors.textTertiary, fontWeight: '600' }]}>
                :
              </Text>

              <View style={styles.columnWrap}>
                <Text
                  style={[typography.metadata, styles.columnLabel, { color: colors.textTertiary }]}
                >
                  分
                </Text>
                <ScrollView
                  style={[styles.columnScroll, { backgroundColor: colors.surface2 }]}
                  showsVerticalScrollIndicator={false}
                >
                  {MINUTES.map((m) => {
                    const selected = m === draftMinute;
                    return (
                      <Pressable
                        key={m}
                        onPress={() => {
                          void Haptics.selectionAsync();
                          setDraftMinute(m);
                        }}
                        style={[
                          styles.optionItem,
                          selected ? { backgroundColor: colors.brand } : undefined,
                        ]}
                      >
                        <Text
                          style={[
                            typography.body,
                            {
                              color: selected ? '#FFFFFF' : colors.textPrimary,
                              fontWeight: selected ? '600' : '400',
                            },
                          ]}
                        >
                          {String(m).padStart(2, '0')}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              </View>
            </View>

            <View style={styles.modalActions}>
              <Pressable
                onPress={() => setEditing(null)}
                style={({ pressed }) => [
                  styles.modalBtn,
                  { backgroundColor: colors.surface2, opacity: pressed ? 0.7 : 1 },
                ]}
              >
                <Text style={[typography.body, { color: colors.textSecondary }]}>取消</Text>
              </Pressable>
              <Pressable
                onPress={handleConfirm}
                style={({ pressed }) => [
                  styles.modalBtn,
                  { backgroundColor: colors.brand, opacity: pressed ? 0.8 : 1 },
                ]}
              >
                <Text style={[typography.body, { color: '#FFFFFF', fontWeight: '600' }]}>确定</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </>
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
  timeChip: {
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radius.md,
    borderCurve: 'continuous',
  },
  divider: {
    height: StyleSheet.hairlineWidth,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.45)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.xl,
  },
  modalCard: {
    width: '100%',
    maxWidth: 320,
    borderRadius: radius.card,
    borderCurve: 'continuous',
    padding: spacing.lg,
    gap: spacing.md,
  },
  columns: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  columnWrap: {
    flex: 1,
    gap: spacing.xs,
  },
  columnLabel: {
    textAlign: 'center',
  },
  columnScroll: {
    height: 180,
    borderRadius: radius.md,
    borderCurve: 'continuous',
  },
  optionItem: {
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
    marginHorizontal: 4,
    marginVertical: 2,
  },
  modalActions: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginTop: spacing.xs,
  },
  modalBtn: {
    flex: 1,
    height: 40,
    borderRadius: radius.md,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
