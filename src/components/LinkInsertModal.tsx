import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from '@/utils/haptics';
import React, { useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing } from '@/theme/tokens';

interface LinkInsertModalProps {
  visible: boolean;
  initialLabel?: string;
  onClose: () => void;
  onConfirm: (label: string, url: string) => void;
}

interface LinkInsertDialogProps {
  initialLabel: string;
  onClose: () => void;
  onConfirm: (label: string, url: string) => void;
}

function LinkInsertDialog({ initialLabel, onClose, onConfirm }: LinkInsertDialogProps) {
  const { colors, typography } = useAppTheme();
  const [label, setLabel] = useState(initialLabel);
  const [url, setUrl] = useState('');

  const trimmedUrl = url.trim();
  const canConfirm = trimmedUrl.length > 0;

  const handleConfirm = () => {
    if (!canConfirm) return;
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    const normalizedUrl =
      /^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(trimmedUrl) || trimmedUrl.startsWith('/')
        ? trimmedUrl
        : `https://${trimmedUrl}`;
    onConfirm(label.trim(), normalizedUrl);
    onClose();
  };

  return (
    <KeyboardAvoidingView
      style={styles.backdrop}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={Platform.OS === 'ios' ? 24 : 0}
    >
      <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />

      <View style={[styles.dialog, { backgroundColor: colors.card, borderColor: colors.divider }]}>
        <View style={styles.header}>
          <Ionicons name="link-outline" size={18} color={colors.brand} />
          <Text style={[typography.navTitle, { color: colors.textPrimary, flex: 1 }]}>
            插入链接
          </Text>
          <Pressable hitSlop={8} onPress={onClose}>
            <Ionicons name="close" size={20} color={colors.textSecondary} />
          </Pressable>
        </View>

        <View style={styles.fieldGroup}>
          <Text style={[typography.metadata, { color: colors.textSecondary }]}>链接地址</Text>
          <TextInput
            value={url}
            onChangeText={setUrl}
            placeholder="https://example.com"
            placeholderTextColor={colors.textTertiary}
            autoFocus
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            returnKeyType="done"
            onSubmitEditing={handleConfirm}
            style={[
              styles.input,
              {
                backgroundColor: colors.surface2,
                color: colors.textPrimary,
                borderColor: colors.divider,
              },
            ]}
          />
        </View>

        <View style={styles.fieldGroup}>
          <Text style={[typography.metadata, { color: colors.textSecondary }]}>
            显示文本（可选）
          </Text>
          <TextInput
            value={label}
            onChangeText={setLabel}
            placeholder="留空则直接显示链接地址"
            placeholderTextColor={colors.textTertiary}
            autoCapitalize="none"
            returnKeyType="done"
            onSubmitEditing={handleConfirm}
            style={[
              styles.input,
              {
                backgroundColor: colors.surface2,
                color: colors.textPrimary,
                borderColor: colors.divider,
              },
            ]}
          />
        </View>

        <View style={styles.actions}>
          <Pressable
            onPress={onClose}
            style={({ pressed }) => [
              styles.btn,
              {
                backgroundColor: colors.surface2,
                opacity: pressed ? 0.7 : 1,
              },
            ]}
          >
            <Text style={[typography.button, { color: colors.textSecondary }]}>取消</Text>
          </Pressable>

          <Pressable
            onPress={handleConfirm}
            disabled={!canConfirm}
            style={({ pressed }) => [
              styles.btn,
              styles.confirmBtn,
              {
                backgroundColor: !canConfirm
                  ? colors.surface2
                  : pressed
                    ? colors.brandPressed
                    : colors.brand,
              },
            ]}
          >
            <Text
              style={[typography.button, { color: canConfirm ? '#FFFFFF' : colors.textTertiary }]}
            >
              插入链接
            </Text>
          </Pressable>
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

export function LinkInsertModal({
  visible,
  initialLabel = '',
  onClose,
  onConfirm,
}: LinkInsertModalProps) {
  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      {visible ? (
        <LinkInsertDialog initialLabel={initialLabel} onClose={onClose} onConfirm={onConfirm} />
      ) : null}
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.45)',
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
  },
  dialog: {
    ...(Platform.OS === 'ios' && Platform.isPad
      ? { alignSelf: 'center' as const, width: '100%' as const, maxWidth: 520 }
      : {}),
    borderRadius: radius.card,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    padding: spacing.lg,
    gap: spacing.md,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  fieldGroup: {
    gap: 6,
  },
  input: {
    height: 42,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing.md,
    fontSize: 15,
  },
  actions: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginTop: spacing.xs,
  },
  btn: {
    flex: 1,
    height: 42,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  confirmBtn: {
    flex: 1.4,
  },
});
