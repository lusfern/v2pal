import { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing } from '@/theme/tokens';
import type { TopicMenu } from './useTopicMenu';

// Android Alert 只显示前三个按钮，主题操作需要完整的可滚动列表。
export function useTopicMenu() {
  const [menu, showTopicMenu] = useState<TopicMenu | null>(null);
  const { colors, typography } = useAppTheme();
  const close = () => showTopicMenu(null);

  const topicMenu = menu && (
    <Modal transparent animationType="fade" onRequestClose={close}>
      <View style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} accessible={false} onPress={close} />
        <View style={[styles.dialog, { backgroundColor: colors.card }]}>
          <Text style={[styles.row, typography.navTitle, { color: colors.textPrimary }]}>
            {menu.title}
          </Text>
          <ScrollView>
            {menu.options.map(({ label, destructive, onPress }) => (
              <Pressable
                key={label}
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
                    typography.body,
                    { color: destructive ? colors.alert : colors.textPrimary },
                  ]}
                >
                  {label}
                </Text>
              </Pressable>
            ))}
          </ScrollView>
          <Pressable
            accessibilityRole="button"
            onPress={close}
            android_ripple={{ color: colors.divider }}
          >
            <Text
              style={[styles.row, typography.button, { color: colors.brand, textAlign: 'right' }]}
            >
              取消
            </Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );

  return { showTopicMenu, topicMenu };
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
    maxWidth: 360,
    maxHeight: '100%',
    borderRadius: radius.card,
    overflow: 'hidden',
  },
  row: { paddingHorizontal: spacing.xl, paddingVertical: spacing.md, minHeight: 48 },
});
