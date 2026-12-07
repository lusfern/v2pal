import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from 'expo-haptics';
import React, { useMemo, useState } from 'react';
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

/**
 * Safe UTF-8 -> Base64 encoder using btoa.
 * Produces identical output to btoa() for ASCII strings and also supports Chinese/emoji without throwing.
 */
export function encodeTextToBase64(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

interface Base64EncodeModalProps {
  visible: boolean;
  onClose: () => void;
  onConfirm: (encoded: string) => void;
}

export function Base64EncodeModal({
  visible,
  onClose,
  onConfirm,
}: Base64EncodeModalProps) {
  const { colors, typography } = useAppTheme();
  const [rawText, setRawText] = useState('');

  const encodedPreview = useMemo(() => {
    if (!rawText) return '';
    try {
      return encodeTextToBase64(rawText);
    } catch {
      return '';
    }
  }, [rawText]);

  const handleClose = () => {
    setRawText('');
    onClose();
  };

  const handleConfirm = () => {
    if (!encodedPreview) return;
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    const result = encodedPreview;
    setRawText('');
    onConfirm(result);
    onClose();
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={handleClose}
    >
      <KeyboardAvoidingView
        style={styles.backdrop}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 24 : 0}
      >
        <Pressable style={StyleSheet.absoluteFill} onPress={handleClose} />

        <View
          style={[
            styles.dialog,
            { backgroundColor: colors.card, borderColor: colors.divider },
          ]}
        >
          <View style={styles.header}>
            <Ionicons name="lock-closed-outline" size={18} color={colors.brand} />
            <Text style={[typography.navTitle, { color: colors.textPrimary, flex: 1 }]}>
              Base64 编码
            </Text>
            <Pressable hitSlop={8} onPress={handleClose}>
              <Ionicons name="close" size={20} color={colors.textSecondary} />
            </Pressable>
          </View>

          <Text style={[typography.metadata, { color: colors.textSecondary }]}>
            输入需要编码的文字（如微信号、邮箱等），将使用 Base64 编码后填入输入框。
          </Text>

          <TextInput
            value={rawText}
            onChangeText={setRawText}
            placeholder="请输入原始文字..."
            placeholderTextColor={colors.textTertiary}
            autoFocus
            autoCapitalize="none"
            autoCorrect={false}
            multiline
            style={[
              styles.input,
              {
                backgroundColor: colors.surface2,
                color: colors.textPrimary,
                borderColor: colors.divider,
              },
            ]}
          />

          {encodedPreview ? (
            <View
              style={[
                styles.previewBox,
                { backgroundColor: colors.surface2, borderColor: colors.divider },
              ]}
            >
              <Text style={[typography.metadata, { color: colors.textTertiary }]}>
                编码结果预览
              </Text>
              <Text
                style={[typography.code, { color: colors.textPrimary }]}
                selectable
                numberOfLines={3}
              >
                {encodedPreview}
              </Text>
            </View>
          ) : null}

          <View style={styles.actions}>
            <Pressable
              onPress={handleClose}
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
              disabled={!encodedPreview}
              style={({ pressed }) => [
                styles.btn,
                styles.confirmBtn,
                {
                  backgroundColor: !encodedPreview
                    ? colors.surface2
                    : pressed
                      ? colors.brandPressed
                      : colors.brand,
                },
              ]}
            >
              <Text
                style={[
                  typography.button,
                  { color: encodedPreview ? '#FFFFFF' : colors.textTertiary },
                ]}
              >
                编码并填入
              </Text>
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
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
  input: {
    minHeight: 76,
    maxHeight: 140,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    fontSize: 15,
    textAlignVertical: 'top',
  },
  previewBox: {
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    gap: 4,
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
