import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from '@/utils/haptics';
import React, { useCallback, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { ReplySortOrder } from '@/api/replySortUtils';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing } from '@/theme/tokens';
import { getReplySortMeta, REPLY_SORT_OPTIONS } from '@/utils/replySortMeta';

export interface ReplySortMenuButtonProps {
  currentSort: ReplySortOrder;
  isSwitching?: boolean;
  onSelect: (sortOrder: ReplySortOrder) => void;
}

/**
 * Android / Web 评论排序选择按钮（点击弹出排序选择器，风格与 `ReplyStyleMenuButton` 一致）。
 */
export function ReplySortMenuButton({
  currentSort,
  isSwitching = false,
  onSelect,
}: ReplySortMenuButtonProps) {
  const { colors, typography } = useAppTheme();
  const insets = useSafeAreaInsets();
  const [pickerOpen, setPickerOpen] = useState(false);

  const currentMeta = getReplySortMeta(currentSort);
  const isCustomSort = currentSort !== 'default';
  const tintColor = isCustomSort ? colors.brand : colors.textSecondary;

  const handleSelect = useCallback(
    (nextSort: ReplySortOrder) => {
      setPickerOpen(false);
      if (nextSort === currentSort) return;
      onSelect(nextSort);
    },
    [currentSort, onSelect],
  );

  return (
    <>
      <Pressable
        hitSlop={8}
        onPress={() => {
          void Haptics.selectionAsync();
          setPickerOpen(true);
        }}
        accessibilityRole="button"
        accessibilityState={{ selected: isCustomSort }}
        accessibilityLabel={`当前${currentMeta.label}，点击切换排序方式`}
        style={({ pressed }) => [
          styles.button,
          {
            backgroundColor: isCustomSort ? `${colors.brand}16` : colors.surface2,
            opacity: pressed ? 0.65 : 1,
          },
        ]}
      >
        <Text style={[styles.buttonText, { color: tintColor }]} allowFontScaling={false}>
          {currentMeta.shortLabel}
        </Text>
        {isSwitching ? (
          <ActivityIndicator size="small" color={tintColor} style={styles.spinner} />
        ) : (
          <Ionicons name="swap-vertical-outline" size={13} color={tintColor} />
        )}
      </Pressable>

      <Modal
        visible={pickerOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setPickerOpen(false)}
        statusBarTranslucent
      >
        <Pressable
          style={[
            styles.backdrop,
            {
              paddingTop: insets.top + spacing.lg,
              paddingBottom: insets.bottom + spacing.lg,
            },
          ]}
          onPress={() => setPickerOpen(false)}
        >
          <Pressable
            onPress={(e) => e.stopPropagation()}
            style={[
              styles.sheet,
              {
                backgroundColor: colors.card,
                borderColor: colors.divider,
              },
            ]}
          >
            <View style={[styles.header, { borderBottomColor: colors.divider }]}>
              <Text style={[typography.navTitle, { color: colors.textPrimary }]}>评论排序</Text>
              <Pressable
                hitSlop={10}
                onPress={() => setPickerOpen(false)}
                accessibilityRole="button"
                accessibilityLabel="关闭排序选择"
                style={({ pressed }) => [styles.closeBtn, pressed && { opacity: 0.65 }]}
              >
                <Ionicons name="close" size={20} color={colors.textSecondary} />
              </Pressable>
            </View>

            <View style={styles.listContent}>
              {REPLY_SORT_OPTIONS.map((opt) => {
                const active = opt.order === currentSort;
                return (
                  <Pressable
                    key={opt.order}
                    onPress={() => handleSelect(opt.order)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    style={({ pressed }) => [
                      styles.optionRow,
                      {
                        backgroundColor: active ? `${colors.brand}12` : colors.surface2,
                        borderColor: active ? `${colors.brand}45` : 'transparent',
                        opacity: pressed ? 0.72 : 1,
                      },
                    ]}
                  >
                    <View
                      style={[
                        styles.iconWrap,
                        { backgroundColor: active ? `${colors.brand}20` : colors.card },
                      ]}
                    >
                      <Ionicons
                        name={opt.icon}
                        size={18}
                        color={active ? colors.brand : colors.textSecondary}
                      />
                    </View>
                    <View style={styles.optionTextWrap}>
                      <Text
                        style={[
                          typography.username,
                          { color: active ? colors.brand : colors.textPrimary },
                        ]}
                      >
                        {opt.label}
                      </Text>
                      <Text style={[typography.metadata, { color: colors.textSecondary }]}>
                        {opt.description}
                      </Text>
                    </View>
                    {active ? (
                      <Ionicons name="checkmark-circle" size={20} color={colors.brand} />
                    ) : null}
                  </Pressable>
                );
              })}
            </View>
          </Pressable>
        </Pressable>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: 26,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 6,
  },
  buttonText: {
    fontSize: 12,
    fontWeight: '600',
    lineHeight: 16,
  },
  spinner: {
    transform: [{ scale: 0.65 }],
    width: 13,
    height: 13,
  },
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.42)',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
  },
  sheet: {
    width: '100%',
    maxWidth: 420,
    borderRadius: radius.card,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.18,
    shadowRadius: 20,
    elevation: 10,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: spacing.sm,
  },
  closeBtn: {
    padding: 2,
  },
  listContent: {
    padding: spacing.md,
    gap: spacing.sm,
  },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
    borderRadius: radius.md,
    borderWidth: 1,
  },
  iconWrap: {
    width: 34,
    height: 34,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  optionTextWrap: {
    flex: 1,
    gap: 2,
  },
});
