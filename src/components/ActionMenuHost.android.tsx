import { useEffect, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { useAppTheme } from '@/theme/ThemeProvider';
import { spacing } from '@/theme/tokens';
import { registerActionMenuPresenter, type ActionMenuRequest } from '@/utils/moderationActions';

/**
 * Android 专属全局操作菜单弹窗：
 * Android 原生 AlertDialog 最多仅支持 3 个按钮，超过时会自动丢弃后续选项与「取消」按钮。
 * 统一通过可滚动 Modal 承载 showActionMenu / showReportReasonSheet，确保展示完整选项与取消按钮。
 */
export function ActionMenuHost() {
  const [menu, setMenu] = useState<ActionMenuRequest | null>(null);
  const { colors } = useAppTheme();

  useEffect(() => {
    return registerActionMenuPresenter((request) => {
      setMenu(request);
    });
  }, []);

  if (!menu) return null;

  const close = () => setMenu(null);

  return (
    <Modal transparent animationType="fade" onRequestClose={close}>
      <View style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} accessible={false} onPress={close} />
        <View style={[styles.dialog, { backgroundColor: colors.card }]}>
          {menu.title || menu.message ? (
            <View style={styles.header}>
              {menu.title ? (
                <Text style={[styles.titleText, { color: colors.textPrimary }]}>{menu.title}</Text>
              ) : null}
              {menu.message ? (
                <Text style={[styles.message, { color: colors.textSecondary }]}>
                  {menu.message}
                </Text>
              ) : null}
            </View>
          ) : null}

          <ScrollView bounces={false}>
            {menu.options.map(({ label, destructive, onPress }, index) => (
              <Pressable
                key={`${index}-${label}`}
                accessibilityRole="button"
                android_ripple={{ color: colors.divider }}
                onPress={() => {
                  close();
                  onPress();
                }}
              >
                <Text
                  style={[
                    styles.row,
                    styles.optionText,
                    { color: destructive ? colors.alert : colors.textPrimary },
                  ]}
                >
                  {label}
                </Text>
              </Pressable>
            ))}
          </ScrollView>

          <View style={[styles.divider, { backgroundColor: colors.divider }]} />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="取消"
            onPress={close}
            android_ripple={{ color: colors.divider }}
          >
            <Text style={[styles.row, styles.cancelText, { color: colors.brand }]}>取消</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.45)',
    padding: spacing.xxl,
  },
  dialog: {
    width: '100%',
    maxWidth: 320,
    maxHeight: '85%',
    borderRadius: 14,
    overflow: 'hidden',
  },
  header: {
    paddingHorizontal: spacing.lg,
    paddingTop: 14,
    paddingBottom: 6,
    gap: 3,
  },
  titleText: {
    fontSize: 15,
    fontWeight: '600',
    lineHeight: 20,
  },
  message: {
    fontSize: 12,
    lineHeight: 17,
  },
  row: {
    paddingHorizontal: spacing.lg,
    paddingVertical: 10,
    minHeight: 42,
  },
  optionText: {
    fontSize: 14,
    fontWeight: '400',
    lineHeight: 20,
  },
  cancelText: {
    fontSize: 14,
    fontWeight: '600',
    lineHeight: 20,
    textAlign: 'right',
  },
  divider: {
    height: StyleSheet.hairlineWidth,
  },
});
