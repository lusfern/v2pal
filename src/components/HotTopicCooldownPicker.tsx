import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from '@/utils/haptics';
import React, { useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';

import {
  formatHotTopicCooldown,
  HOT_TOPIC_COOLDOWN_PRESETS,
} from '@/services/hotTopicNotifications';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing, typography } from '@/theme/tokens';

export interface HotTopicCooldownPickerProps {
  cooldownMinutes: number;
  onSelect: (minutes: number) => void;
}

/**
 * Android / Web 热帖推送间隔选择器：列表行样式 + 下拉选择弹窗。
 */
export function HotTopicCooldownPicker({
  cooldownMinutes,
  onSelect,
}: HotTopicCooldownPickerProps) {
  const { colors } = useAppTheme();
  const [visible, setVisible] = useState(false);

  const handleChoose = (minutes: number) => {
    setVisible(false);
    void Haptics.selectionAsync();
    onSelect(minutes);
  };

  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`推送间隔，当前 ${formatHotTopicCooldown(cooldownMinutes)}`}
        onPress={() => {
          void Haptics.selectionAsync();
          setVisible(true);
        }}
        style={({ pressed }) => [styles.row, { opacity: pressed ? 0.65 : 1 }]}
      >
        <View style={[styles.iconBadge, { backgroundColor: colors.surface2 }]}>
          <Ionicons name="time-outline" size={18} color={colors.textSecondary} />
        </View>
        <View style={styles.meta}>
          <Text style={[typography.body, { color: colors.textPrimary, fontWeight: '500' }]}>
            推送间隔
          </Text>
          <Text style={[typography.metadata, { color: colors.textTertiary }]}>
            相邻两次热帖推送的最短间隔
          </Text>
        </View>
        <View style={[styles.selectTrigger, { backgroundColor: colors.surface2 }]}>
          <Text style={[typography.metadata, { color: colors.textPrimary, fontWeight: '600' }]}>
            {formatHotTopicCooldown(cooldownMinutes)}
          </Text>
          <Ionicons name="chevron-expand-outline" size={14} color={colors.textSecondary} />
        </View>
      </Pressable>

      <Modal
        visible={visible}
        transparent
        animationType="fade"
        onRequestClose={() => setVisible(false)}
      >
        <View style={styles.modalBackdrop}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setVisible(false)} />
          <View style={[styles.modalCard, { backgroundColor: colors.card }]}>
            <View style={styles.modalHeader}>
              <Text style={[typography.sectionHeader, { color: colors.textPrimary }]}>
                选择推送间隔
              </Text>
              <Pressable
                hitSlop={10}
                accessibilityRole="button"
                accessibilityLabel="关闭"
                onPress={() => setVisible(false)}
                style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
              >
                <Ionicons name="close" size={20} color={colors.textSecondary} />
              </Pressable>
            </View>
            <View style={styles.optionList}>
              {HOT_TOPIC_COOLDOWN_PRESETS.map((preset) => {
                const selected = preset.minutes === cooldownMinutes;
                return (
                  <Pressable
                    key={preset.minutes}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    onPress={() => handleChoose(preset.minutes)}
                    style={({ pressed }) => [
                      styles.optionRow,
                      {
                        backgroundColor: selected ? `${colors.brand}14` : colors.surface2,
                        borderColor: selected ? `${colors.brand}45` : 'transparent',
                        opacity: pressed ? 0.72 : 1,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        typography.body,
                        {
                          color: selected ? colors.brand : colors.textPrimary,
                          fontWeight: selected ? '600' : '500',
                        },
                      ]}
                    >
                      {preset.label}
                    </Text>
                    {selected ? <Ionicons name="checkmark" size={18} color={colors.brand} /> : null}
                  </Pressable>
                );
              })}
            </View>
          </View>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: 2,
  },
  iconBadge: {
    width: 34,
    height: 34,
    borderRadius: 10,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  meta: {
    flex: 1,
    gap: 2,
  },
  selectTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.md,
    paddingVertical: 7,
    borderRadius: radius.md,
    borderCurve: 'continuous',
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
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  optionList: {
    gap: spacing.sm,
  },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.md,
    height: 44,
    borderRadius: radius.md,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
  },
});
