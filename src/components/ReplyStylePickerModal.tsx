import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from '@/utils/haptics';
import React from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { ReplyThreadStyle } from '@/api';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing } from '@/theme/tokens';
import { REPLY_THREAD_STYLE_OPTIONS } from '@/utils/replyThreadMeta';

export interface ReplyStylePickerModalProps {
  visible: boolean;
  currentStyle: ReplyThreadStyle;
  isSaving?: boolean;
  onSelect: (style: ReplyThreadStyle) => void;
  onClose: () => void;
}

/**
 * V2EX 7 种官方楼中楼样式选择器弹层（同步保存至 V2EX `/settings`）。
 */
export function ReplyStylePickerModal({
  visible,
  currentStyle,
  isSaving = false,
  onSelect,
  onClose,
}: ReplyStylePickerModalProps) {
  const { colors, typography } = useAppTheme();
  const insets = useSafeAreaInsets();

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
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
        onPress={onClose}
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
            <View style={styles.headerTitles}>
              <Text style={[typography.navTitle, { color: colors.textPrimary }]}>
                楼中楼显示方式
              </Text>
              <Text style={[typography.metadata, { color: colors.textSecondary }]}>
                切换后将同步保存至 V2EX 网页设置
              </Text>
            </View>
            {isSaving ? (
              <ActivityIndicator size="small" color={colors.brand} />
            ) : (
              <Pressable
                hitSlop={10}
                onPress={onClose}
                accessibilityRole="button"
                accessibilityLabel="关闭样式选择"
                style={({ pressed }) => [styles.closeBtn, pressed && { opacity: 0.65 }]}
              >
                <Ionicons name="close" size={20} color={colors.textSecondary} />
              </Pressable>
            )}
          </View>

          <ScrollView
            style={styles.list}
            contentContainerStyle={styles.listContent}
            showsVerticalScrollIndicator={false}
          >
            {REPLY_THREAD_STYLE_OPTIONS.map((opt) => {
              const active = opt.style === currentStyle;
              return (
                <Pressable
                  key={opt.style}
                  disabled={isSaving}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    onSelect(opt.style);
                  }}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  style={({ pressed }) => [
                    styles.optionRow,
                    {
                      backgroundColor: active ? `${colors.brand}12` : colors.surface2,
                      borderColor: active ? `${colors.brand}45` : 'transparent',
                      opacity: pressed && !isSaving ? 0.72 : 1,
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
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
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
    maxHeight: '85%',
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
  headerTitles: {
    flex: 1,
    gap: 2,
  },
  closeBtn: {
    padding: 2,
  },
  list: {
    flexGrow: 0,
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
