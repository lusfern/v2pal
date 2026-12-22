import { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { useAppTheme } from '@/theme/ThemeProvider';
import { spacing } from '@/theme/tokens';
import type { TopicMenu } from './useTopicMenu';

// Android Alert 只显示前三个按钮，主题操作需要完整的可滚动列表。
export function useTopicMenu() {
  const [menu, showTopicMenu] = useState<TopicMenu | null>(null);
  const { colors } = useAppTheme();
  const close = () => showTopicMenu(null);

  const topicMenu = menu && (
    <Modal transparent animationType="fade" onRequestClose={close}>
      <View style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} accessible={false} onPress={close} />
        <View style={[styles.dialog, { backgroundColor: colors.card }]}>
          <Text style={[styles.headerTitle, { color: colors.textPrimary }]}>{menu.title}</Text>
          <ScrollView bounces={false}>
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
                    styles.optionText,
                    { color: destructive ? colors.alert : colors.textPrimary },
                  ]}
                >
                  {label}
                </Text>
              </Pressable>
            ))}
            {menu.secondaryOptions && menu.secondaryOptions.length > 0 ? (
              <>
                <View style={[styles.sectionDivider, { backgroundColor: colors.divider }]} />
                {menu.secondaryOptions.map(({ label, destructive, onPress }) => (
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
                        styles.optionText,
                        { color: destructive ? colors.alert : colors.textPrimary },
                      ]}
                    >
                      {label}
                    </Text>
                  </Pressable>
                ))}
              </>
            ) : null}
          </ScrollView>
          <View style={[styles.divider, { backgroundColor: colors.divider }]} />
          <Pressable
            accessibilityRole="button"
            onPress={close}
            android_ripple={{ color: colors.divider }}
          >
            <Text style={[styles.row, styles.cancelText, { color: colors.brand }]}>取消</Text>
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
    maxWidth: 320,
    maxHeight: '85%',
    borderRadius: 14,
    overflow: 'hidden',
  },
  headerTitle: {
    fontSize: 15,
    fontWeight: '600',
    lineHeight: 20,
    paddingHorizontal: spacing.lg,
    paddingTop: 14,
    paddingBottom: 6,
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
  sectionDivider: {
    height: StyleSheet.hairlineWidth,
    marginHorizontal: spacing.lg,
    marginVertical: 2,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
  },
});
