import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from 'expo-haptics';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ENABLE_IMAGE_UPLOAD, useAppendTopic } from '@/api';
import { Base64EncodeModal } from '@/components/Base64EncodeModal';
import { EmptyState } from '@/components/EmptyState';
import { HeaderToolbar } from '@/components/HeaderToolbar';
import { SafeScreen } from '@/components/SafeScreen';
import { UploadedImageStrip } from '@/components/UploadedImageStrip';
import {
  formatUploadedImageSnippet,
  insertImageAtSelection,
  removeUploadedImageFromContent,
  type TextSelection,
  type UploadedImageItem,
  useImgurImageUpload,
} from '@/hooks/useImgurImageUpload';
import { useAuth } from '@/store/AuthProvider';
import { useModeration } from '@/store/ModerationProvider';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing } from '@/theme/tokens';
import { promptEulaConsent } from '@/utils/moderationActions';
import { toastError, toastSuccess } from '@/utils/toast';

function firstParam(value?: string | string[]): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default function AppendTopicScreen() {
  const params = useLocalSearchParams<{
    topicId?: string | string[];
    title?: string | string[];
    supplementCount?: string | string[];
    canAppend?: string | string[];
  }>();

  const topicId = Number(firstParam(params.topicId));
  const topicTitle = firstParam(params.title)?.trim() || '';
  const supplementCount = Number(firstParam(params.supplementCount)) || 0;
  const canAppendParam = firstParam(params.canAppend);

  const { colors, typography } = useAppTheme();
  const { hasWebSession } = useAuth();
  const { eulaAccepted, acceptEula } = useModeration();
  const insets = useSafeAreaInsets();

  const [content, setContent] = useState('');
  const [uploadedImages, setUploadedImages] = useState<UploadedImageItem[]>([]);
  const [encodeModalOpen, setEncodeModalOpen] = useState(false);

  const appendTopicMutation = useAppendTopic(
    Number.isInteger(topicId) && topicId > 0 ? topicId : 0,
  );
  const submittingRef = useRef(false);
  const bodySelectionRef = useRef<TextSelection | null>(null);

  const handleImageUploaded = useCallback((image: UploadedImageItem) => {
    const snippet = formatUploadedImageSnippet(image.url, 'markdown');
    setContent((prev) => {
      const { nextText, nextCursor } = insertImageAtSelection(
        prev,
        bodySelectionRef.current,
        snippet,
      );
      bodySelectionRef.current = { start: nextCursor, end: nextCursor };
      return nextText;
    });
    setUploadedImages((prev) => [...prev, image]);
  }, []);

  const handleRemoveUploadedImage = useCallback(
    (id: string) => {
      const target = uploadedImages.find((item) => item.id === id);
      if (target) {
        setContent((text) => removeUploadedImageFromContent(text, target.url));
      }
      setUploadedImages((prev) => prev.filter((item) => item.id !== id));
    },
    [uploadedImages],
  );

  const visibleUploadedImages = useMemo(
    () => uploadedImages.filter((item) => content.includes(item.url)),
    [uploadedImages, content],
  );

  const { isUploading: isUploadingImage, pickAndUpload: pickAndUploadImage } = useImgurImageUpload({
    onUploaded: handleImageUploaded,
  });

  const hasValidTopicId = Number.isInteger(topicId) && topicId > 0;
  const hasUnsavedDraft = content.trim().length > 0 || uploadedImages.length > 0;
  const canSubmit =
    hasValidTopicId && hasWebSession && content.trim().length > 0 && !appendTopicMutation.isPending;

  const handleClose = () => {
    if (submittingRef.current || appendTopicMutation.isPending) return;
    if (hasUnsavedDraft) {
      Alert.alert('放弃草稿？', '当前编辑的附言内容尚未提交，确定要关闭吗？', [
        { text: '继续编辑', style: 'cancel' },
        {
          text: '放弃',
          style: 'destructive',
          onPress: () => router.back(),
        },
      ]);
      return;
    }
    router.back();
  };

  const submitAppendNow = async () => {
    if (submittingRef.current || appendTopicMutation.isPending) return;
    submittingRef.current = true;
    try {
      await appendTopicMutation.mutateAsync({
        content,
        syntax: 'markdown',
      });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      toastSuccess('附言已添加', {
        iosIcon: 'checkmark.circle.fill',
        iosIconColor: colors.brand,
      });
      router.back();
    } catch (err) {
      submittingRef.current = false;
      toastError('添加附言失败', err instanceof Error ? err.message : '请稍后重试');
    }
  };

  const handleSubmit = async () => {
    if (submittingRef.current || appendTopicMutation.isPending) return;
    if (!hasValidTopicId) {
      Alert.alert('提示', '主题参数无效');
      return;
    }
    if (!content.trim()) {
      Alert.alert('提示', '请输入附言内容');
      return;
    }
    if (!hasWebSession) {
      Alert.alert('需要网页登录', '添加附言需要使用 V2EX 网页登录，请先完成网页登录。', [
        { text: '取消', style: 'cancel' },
        {
          text: '去登录',
          onPress: () => router.push({ pathname: '/web-signin', params: { mode: 'web' } }),
        },
      ]);
      return;
    }

    if (!eulaAccepted) {
      promptEulaConsent(
        () => {
          void acceptEula()
            .then(() => submitAppendNow())
            .catch(() => {
              submittingRef.current = false;
            });
        },
        () => {
          router.push({ pathname: '/legal', params: { tab: 'terms' } });
        },
      );
      return;
    }

    await submitAppendNow();
  };

  if (!hasValidTopicId) {
    return (
      <SafeScreen>
        <Stack.Screen options={{ title: '添加附言' }} />
        {Platform.OS === 'ios' ? (
          <HeaderToolbar
            placement="left"
            items={[
              {
                key: 'close',
                label: '取消',
                sfIcon: 'xmark',
                accessibilityLabel: '关闭',
                onPress: () => router.back(),
              },
            ]}
          />
        ) : null}
        <EmptyState
          icon="alert-circle-outline"
          title="主题参数无效"
          description="未能识别要添加附言的主题，请返回重试。"
          actionLabel="返回"
          onAction={() => router.back()}
        />
      </SafeScreen>
    );
  }

  if (!hasWebSession) {
    return (
      <SafeScreen>
        <Stack.Screen options={{ title: '添加附言' }} />
        {Platform.OS === 'ios' ? (
          <HeaderToolbar
            placement="left"
            items={[
              {
                key: 'close',
                label: '取消',
                sfIcon: 'xmark',
                accessibilityLabel: '关闭',
                onPress: () => router.back(),
              },
            ]}
          />
        ) : null}
        <EmptyState
          icon="add-circle-outline"
          title="添加附言需要 V2EX 网页登录"
          description="由于 V2EX 官方 API v2 暂不提供附言接口，完成网页登录后即可直接在 App 内为主题添加附言。"
          actionLabel="V2EX 网页登录"
          onAction={() => router.push({ pathname: '/web-signin', params: { mode: 'web' } })}
        />
      </SafeScreen>
    );
  }

  return (
    <SafeScreen>
      <Stack.Screen options={{ title: '添加附言', gestureEnabled: !hasUnsavedDraft }} />
      {Platform.OS === 'ios' ? (
        <HeaderToolbar
          placement="left"
          items={[
            {
              key: 'cancel',
              label: '取消',
              sfIcon: 'xmark',
              accessibilityLabel: '关闭',
              onPress: handleClose,
            },
          ]}
        />
      ) : null}
      <HeaderToolbar
        placement="right"
        items={[
          {
            key: 'submit',
            label: '提交',
            sfIcon: 'paperplane.fill',
            androidIcon: 'send',
            disabled: !canSubmit,
            onPress: () => void handleSubmit(),
          },
        ]}
      />

      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 92 : 0}
      >
        <ScrollView
          style={styles.flex}
          contentContainerStyle={[
            styles.scrollContent,
            { paddingBottom: Math.max(insets.bottom, spacing.xl) + spacing.lg },
          ]}
          keyboardShouldPersistTaps="handled"
        >
          {/* Topic Context Card */}
          <View style={[styles.card, styles.contextCard, { backgroundColor: colors.card }]}>
            <View style={styles.rowBetween}>
              <Text style={[typography.metadata, { color: colors.brand, fontWeight: '600' }]}>
                主题 #{topicId}
              </Text>
              {supplementCount > 0 ? (
                <Text style={[typography.metadata, { color: colors.textTertiary }]}>
                  已有 {supplementCount} 条附言
                </Text>
              ) : null}
            </View>
            {topicTitle ? (
              <Text
                style={[typography.body, { color: colors.textPrimary, fontWeight: '600' }]}
                numberOfLines={2}
              >
                {topicTitle}
              </Text>
            ) : null}
          </View>

          {/* Supplement Editor Card */}
          <View style={[styles.card, { backgroundColor: colors.card }]}>
            <View style={styles.rowBetween}>
              <Text style={[typography.sectionHeader, { color: colors.textSecondary }]}>
                附言内容
              </Text>
              <View style={styles.contentActions}>
                {ENABLE_IMAGE_UPLOAD ? (
                  <Pressable
                    onPress={() => void pickAndUploadImage()}
                    disabled={isUploadingImage}
                    hitSlop={6}
                    accessibilityRole="button"
                    accessibilityLabel="上传图片"
                    style={({ pressed }) => [
                      styles.encodeIconBtn,
                      {
                        backgroundColor: `${colors.brand}16`,
                        opacity: isUploadingImage ? 0.6 : pressed ? 0.7 : 1,
                      },
                    ]}
                  >
                    {isUploadingImage ? (
                      <ActivityIndicator size="small" color={colors.brand} />
                    ) : (
                      <Ionicons name="image-outline" size={15} color={colors.brand} />
                    )}
                  </Pressable>
                ) : null}

                <Pressable
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setEncodeModalOpen(true);
                  }}
                  hitSlop={6}
                  accessibilityRole="button"
                  accessibilityLabel="Base64 编码插入"
                  style={({ pressed }) => [
                    styles.encodeIconBtn,
                    {
                      backgroundColor: `${colors.brand}16`,
                      opacity: pressed ? 0.7 : 1,
                    },
                  ]}
                >
                  <Ionicons name="lock-closed-outline" size={15} color={colors.brand} />
                </Pressable>
              </View>
            </View>

            <TextInput
              value={content}
              onChangeText={setContent}
              onSelectionChange={(e) => {
                bodySelectionRef.current = e.nativeEvent.selection;
              }}
              placeholder="输入要追加的附言内容（支持 Markdown 语法）..."
              placeholderTextColor={colors.textTertiary}
              autoFocus
              multiline
              textAlignVertical="top"
              style={[styles.bodyInput, { color: colors.textPrimary }]}
            />

            {visibleUploadedImages.length > 0 ? (
              <View style={[styles.uploadedStripWrap, { borderTopColor: colors.divider }]}>
                <UploadedImageStrip
                  images={visibleUploadedImages}
                  onRemove={handleRemoveUploadedImage}
                />
              </View>
            ) : null}
          </View>

          {/* V2EX Append Notice */}
          <View style={[styles.noticeBox, { backgroundColor: colors.surface2 }]}>
            <Ionicons
              name="information-circle-outline"
              size={16}
              color={colors.textSecondary}
              style={styles.noticeIcon}
            />
            <View style={styles.flex}>
              <Text style={[typography.metadata, { color: colors.textSecondary, lineHeight: 18 }]}>
                附言提交后不可修改或删除；普通主题最多可添加 3 条附言，提交将按 V2EX
                规则消耗相应铜币。
              </Text>
              {canAppendParam === '0' ? (
                <Text
                  style={[
                    typography.metadata,
                    { color: colors.alert, lineHeight: 18, marginTop: 4 },
                  ]}
                >
                  当前主题页未检测到附言入口（可能仍在发布冷却期或已达上限），仍可尝试提交以服务端结果为准。
                </Text>
              ) : null}
            </View>
          </View>

          {/* Submit Button */}
          <Pressable
            onPress={() => void handleSubmit()}
            disabled={!canSubmit}
            style={({ pressed }) => [
              styles.submitBtn,
              {
                backgroundColor: !canSubmit
                  ? colors.surface2
                  : pressed
                    ? colors.brandPressed
                    : colors.brand,
              },
            ]}
          >
            {appendTopicMutation.isPending ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <>
                <Ionicons
                  name="paper-plane-outline"
                  size={17}
                  color={canSubmit ? '#FFFFFF' : colors.textTertiary}
                />
                <Text
                  style={[
                    typography.button,
                    { color: canSubmit ? '#FFFFFF' : colors.textTertiary },
                  ]}
                >
                  提交附言
                </Text>
              </>
            )}
          </Pressable>
        </ScrollView>

        <Base64EncodeModal
          visible={encodeModalOpen}
          onClose={() => setEncodeModalOpen(false)}
          onConfirm={(encoded) => {
            setContent((prev) => {
              const sel = bodySelectionRef.current;
              if (!sel) {
                return prev && !/\s$/.test(prev) ? `${prev} ${encoded}` : `${prev}${encoded}`;
              }
              const start = Math.max(0, Math.min(prev.length, Math.min(sel.start, sel.end)));
              const end = Math.max(0, Math.min(prev.length, Math.max(sel.start, sel.end)));
              const before = prev.slice(0, start);
              const after = prev.slice(end);
              const prefix = before && !/\s$/.test(before) ? ' ' : '';
              const suffix = after && !/^\s/.test(after) ? ' ' : '';
              const nextCursor = before.length + prefix.length + encoded.length;
              bodySelectionRef.current = { start: nextCursor, end: nextCursor };
              return `${before}${prefix}${encoded}${suffix}${after}`;
            });
          }}
        />
      </KeyboardAvoidingView>
    </SafeScreen>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  scrollContent: {
    padding: spacing.lg,
    gap: spacing.md,
  },
  card: {
    borderRadius: radius.card,
    padding: spacing.lg,
    gap: spacing.md,
  },
  contextCard: {
    gap: spacing.xs,
    paddingVertical: spacing.md,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  contentActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  encodeIconBtn: {
    width: 28,
    height: 24,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bodyInput: {
    fontSize: 15,
    lineHeight: 22,
    minHeight: 180,
    paddingTop: spacing.xs,
  },
  uploadedStripWrap: {
    paddingTop: spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  noticeBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.md,
  },
  noticeIcon: {
    marginTop: 1,
  },
  submitBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    height: 46,
    borderRadius: radius.pill,
    marginTop: spacing.xs,
  },
});
