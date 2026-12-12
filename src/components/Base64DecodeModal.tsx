import Ionicons from '@react-native-vector-icons/ionicons';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import React, { useEffect, useMemo, useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { openRichContentLink } from '@/components/rich-content/linkHandler';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing } from '@/theme/tokens';
import { canDecodeBase64Again, decodeBase64Text } from '@/utils/base64';
import { normalizeSafeExternalUrl } from '@/utils/externalLink';
import { toastError, toastSuccess } from '@/utils/toast';

type DecodeListener = (initialText: string) => void;

const decodeListeners = new Set<DecodeListener>();

export function openBase64Decode(initialText: string): void {
  for (const listener of decodeListeners) {
    listener(initialText);
  }
}

export function Base64DecodeHost() {
  const [state, setState] = useState<{ visible: boolean; initialText: string }>({
    visible: false,
    initialText: '',
  });

  useEffect(() => {
    const listener: DecodeListener = (initialText) => {
      setState({ visible: true, initialText });
    };
    decodeListeners.add(listener);
    return () => {
      decodeListeners.delete(listener);
    };
  }, []);

  if (!state.visible) {
    return null;
  }

  return (
    <Base64DecodeModal
      visible={state.visible}
      initialText={state.initialText}
      onClose={() => setState({ visible: false, initialText: '' })}
    />
  );
}

interface Base64DecodeModalProps {
  visible: boolean;
  initialText: string;
  onClose: () => void;
}

export function Base64DecodeModal({ visible, initialText, onClose }: Base64DecodeModalProps) {
  const { colors, typography } = useAppTheme();
  const [rawText, setRawText] = useState(initialText);

  useEffect(() => {
    if (visible) {
      setRawText(initialText);
    }
  }, [visible, initialText]);

  const result = useMemo(() => decodeBase64Text(rawText), [rawText]);
  const safeUrl = useMemo(
    () => (result.ok ? normalizeSafeExternalUrl(result.decoded) : null),
    [result],
  );
  const canDecodeAgain = useMemo(
    () => (result.ok ? canDecodeBase64Again(result.decoded) : false),
    [result],
  );

  const handleClose = () => {
    onClose();
  };

  const handleDecodeAgain = () => {
    if (!result.ok) return;
    void Haptics.selectionAsync();
    setRawText(result.decoded.trim());
  };

  const handleOpenLink = () => {
    if (!safeUrl) return;
    onClose();
    openRichContentLink(safeUrl);
  };

  const handleCopy = async () => {
    if (!result.ok) return;
    try {
      await Clipboard.setStringAsync(result.decoded);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      toastSuccess('已复制解码结果', {
        iosIcon: 'doc.on.doc.fill',
        iosIconColor: colors.brand,
      });
      onClose();
    } catch {
      toastError('复制失败', '当前原生包尚未包含剪贴板模块，请长按结果文本手动复制');
    }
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
          style={[styles.dialog, { backgroundColor: colors.card, borderColor: colors.divider }]}
        >
          <View style={styles.header}>
            <Ionicons name="lock-open-outline" size={18} color={colors.brand} />
            <Text style={[typography.navTitle, { color: colors.textPrimary, flex: 1 }]}>
              Base64 解码
            </Text>
            <Pressable hitSlop={8} onPress={handleClose} accessibilityLabel="关闭">
              <Ionicons name="close" size={20} color={colors.textSecondary} />
            </Pressable>
          </View>

          <TextInput
            value={rawText}
            onChangeText={setRawText}
            placeholder="请输入或粘贴 Base64 字符串..."
            placeholderTextColor={colors.textTertiary}
            autoFocus={false}
            autoCapitalize="none"
            autoCorrect={false}
            multiline
            style={[
              styles.input,
              typography.code,
              {
                backgroundColor: colors.surface2,
                color: colors.textPrimary,
                borderColor: colors.divider,
              },
            ]}
          />

          {result.ok ? (
            <View
              style={[
                styles.resultBox,
                { backgroundColor: colors.surface2, borderColor: colors.divider },
              ]}
            >
              <View style={styles.resultHeader}>
                <Text style={[typography.metadata, { color: colors.textTertiary }]}>解码结果</Text>
                {canDecodeAgain ? (
                  <Pressable
                    onPress={handleDecodeAgain}
                    hitSlop={6}
                    style={({ pressed }) => [
                      styles.decodeAgainBtn,
                      {
                        backgroundColor: `${colors.brand}18`,
                        opacity: pressed ? 0.7 : 1,
                      },
                    ]}
                  >
                    <Ionicons name="refresh-outline" size={12} color={colors.brand} />
                    <Text
                      style={[typography.nodePill, { color: colors.brand }]}
                      allowFontScaling={false}
                    >
                      再次解码
                    </Text>
                  </Pressable>
                ) : null}
              </View>

              <ScrollView style={styles.resultScroll} showsVerticalScrollIndicator>
                <Text selectable style={[typography.body, { color: colors.textPrimary }]}>
                  {result.decoded}
                </Text>
              </ScrollView>
            </View>
          ) : rawText.trim().length > 0 ? (
            <View
              style={[
                styles.errorBox,
                {
                  backgroundColor: `${colors.alert}14`,
                  borderColor: `${colors.alert}40`,
                },
              ]}
            >
              <Ionicons name="alert-circle-outline" size={16} color={colors.alert} />
              <Text style={[typography.metadata, { color: colors.alert, flex: 1 }]}>
                {result.error}
              </Text>
            </View>
          ) : null}

          <View style={styles.actions}>
            {safeUrl ? (
              <Pressable
                onPress={handleOpenLink}
                style={({ pressed }) => [
                  styles.btn,
                  styles.btnContent,
                  {
                    backgroundColor: colors.surface2,
                    opacity: pressed ? 0.7 : 1,
                  },
                ]}
              >
                <Ionicons name="open-outline" size={16} color={colors.link} />
                <Text style={[typography.button, { color: colors.link }]}>打开链接</Text>
              </Pressable>
            ) : (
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
                <Text style={[typography.button, { color: colors.textSecondary }]}>关闭</Text>
              </Pressable>
            )}

            <Pressable
              onPress={() => void handleCopy()}
              disabled={!result.ok}
              style={({ pressed }) => [
                styles.btn,
                styles.confirmBtn,
                styles.btnContent,
                {
                  backgroundColor: !result.ok
                    ? colors.surface2
                    : pressed
                      ? colors.brandPressed
                      : colors.brand,
                },
              ]}
            >
              <Ionicons
                name="copy-outline"
                size={16}
                color={result.ok ? '#FFFFFF' : colors.textTertiary}
              />
              <Text
                style={[typography.button, { color: result.ok ? '#FFFFFF' : colors.textTertiary }]}
              >
                复制结果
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
  input: {
    minHeight: 68,
    maxHeight: 120,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    textAlignVertical: 'top',
  },
  resultBox: {
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    gap: 6,
  },
  resultHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  decodeAgainBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.pill,
  },
  resultScroll: {
    maxHeight: 160,
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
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
  btnContent: {
    flexDirection: 'row',
    gap: 6,
  },
  confirmBtn: {
    flex: 1.4,
  },
});
