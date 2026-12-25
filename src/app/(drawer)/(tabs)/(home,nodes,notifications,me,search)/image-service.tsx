import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from '@/utils/haptics';
import { Image } from 'expo-image';
import { Stack } from 'expo-router';
import { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';

import { SafeScreen } from '@/components/SafeScreen';
import {
  buildTopicImageUrl,
  IMAGE_SERVICE_FORMAT_NOTES,
  TOPIC_ID_PLACEHOLDER,
  useImageService,
  validateImageServiceTemplate,
} from '@/store/ImageServiceProvider';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing, typography } from '@/theme/tokens';
import { toastError, toastSuccess } from '@/utils/toast';

const DEFAULT_SAMPLE_TOPIC_ID = '1262166';

export default function ImageServiceSettingsScreen() {
  const { colors } = useAppTheme();
  const {
    enabled,
    useCustomServer,
    urlTemplate,
    hasBuiltInService,
    setEnabled,
    setUseCustomServer,
    setUrlTemplate,
  } = useImageService();

  const [templateDraft, setTemplateDraft] = useState<{ base: string; value: string } | null>(null);
  const draftTemplate =
    templateDraft && templateDraft.base === urlTemplate ? templateDraft.value : urlTemplate;
  const [sampleTopicId, setSampleTopicId] = useState(DEFAULT_SAMPLE_TOPIC_ID);
  const [previewImageUrl, setPreviewImageUrl] = useState<string | null>(null);
  const [previewStatus, setPreviewStatus] = useState<'idle' | 'loading' | 'loaded' | 'error'>(
    'idle',
  );

  const validation = validateImageServiceTemplate(draftTemplate);
  const effectiveSampleId = sampleTopicId.trim() || DEFAULT_SAMPLE_TOPIC_ID;
  const resolvedPreviewUrl = buildTopicImageUrl(draftTemplate, effectiveSampleId);
  const hasUnsavedChanges = draftTemplate.trim() !== urlTemplate;

  const handleToggleEnabled = async (next: boolean) => {
    void Haptics.selectionAsync();
    await setEnabled(next);
  };

  const handleToggleCustomServer = async (next: boolean) => {
    void Haptics.selectionAsync();
    await setUseCustomServer(next);
    if (!next) {
      setPreviewImageUrl(null);
      setPreviewStatus('idle');
    }
  };

  const handleInsertPlaceholder = () => {
    void Haptics.selectionAsync();
    setTemplateDraft({
      base: urlTemplate,
      value: `${draftTemplate}${TOPIC_ID_PLACEHOLDER}`,
    });
  };

  const handleClearTemplate = () => {
    void Haptics.selectionAsync();
    setTemplateDraft({ base: urlTemplate, value: '' });
    setPreviewImageUrl(null);
    setPreviewStatus('idle');
  };

  const handleSave = async () => {
    const check = validateImageServiceTemplate(draftTemplate);
    if (!check.valid) {
      Alert.alert('取图地址格式无效', check.error ?? '请检查地址格式');
      return;
    }
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    await setUrlTemplate(check.normalized);
    toastSuccess('生图服务配置已保存', {
      iosIcon: 'checkmark.circle.fill',
      iosIconColor: colors.brand,
    });
  };

  const handleTestPreview = () => {
    if (!resolvedPreviewUrl) {
      toastError('无法预览图片', validation.error ?? '请先输入有效的取图地址模板');
      return;
    }
    void Haptics.selectionAsync();
    setPreviewStatus('loading');
    setPreviewImageUrl(resolvedPreviewUrl);
  };

  return (
    <SafeScreen>
      <Stack.Screen options={{ title: '生图服务' }} />
      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.content}
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
      >
        {/* Enable switch */}
        <Text
          style={[typography.sectionHeader, styles.sectionTitle, { color: colors.textSecondary }]}
        >
          服务开关
        </Text>
        <View style={[styles.card, { backgroundColor: colors.card }]}>
          <View style={styles.switchRow}>
            <View style={styles.switchMeta}>
              <Text style={[typography.body, { color: colors.textPrimary, fontWeight: '600' }]}>
                启用生图服务
              </Text>
              <Text style={[typography.metadata, { color: colors.textSecondary }]}>
                默认开启，关闭后今日热议卡片仅展示文字样式
              </Text>
            </View>
            <Switch
              value={enabled}
              onValueChange={(next) => {
                void handleToggleEnabled(next);
              }}
              trackColor={{ false: colors.surface2, true: colors.brand }}
              thumbColor="#FFFFFF"
            />
          </View>

          {enabled ? (
            <>
              <View style={[styles.divider, { backgroundColor: colors.divider }]} />
              <View style={styles.switchRow}>
                <View style={styles.switchMeta}>
                  <Text style={[typography.body, { color: colors.textPrimary, fontWeight: '600' }]}>
                    自定义取图地址
                  </Text>
                  <Text style={[typography.metadata, { color: colors.textSecondary }]}>
                    {useCustomServer
                      ? '已开启，将使用下方自定义的服务器地址取图'
                      : hasBuiltInService
                        ? '关闭时默认使用内置生图服务，无需手动配置'
                        : '当前未内置默认服务，开启下方开关并填写 HTTPS 模板即可启用自定义封面，否则自动展示纯文字卡片'}
                  </Text>
                </View>
                <Switch
                  value={useCustomServer}
                  onValueChange={(next) => {
                    void handleToggleCustomServer(next);
                  }}
                  trackColor={{ false: colors.surface2, true: colors.brand }}
                  thumbColor="#FFFFFF"
                />
              </View>
            </>
          ) : null}
        </View>

        {enabled && useCustomServer ? (
          <>
            {/* Server URL template */}
            <Text
              style={[
                typography.sectionHeader,
                styles.sectionTitle,
                { color: colors.textSecondary },
              ]}
            >
              自定义服务器与取图地址
            </Text>
            <View style={[styles.card, { backgroundColor: colors.card }]}>
              <View style={styles.fieldHeader}>
                <Text style={[typography.body, { color: colors.textPrimary, fontWeight: '600' }]}>
                  取图地址模板
                </Text>
                <View style={styles.chipActions}>
                  <Pressable
                    onPress={handleInsertPlaceholder}
                    style={({ pressed }) => [
                      styles.miniChip,
                      { backgroundColor: colors.surface2, opacity: pressed ? 0.65 : 1 },
                    ]}
                  >
                    <Text style={[typography.nodePill, { color: colors.brand }]}>
                      插入 {TOPIC_ID_PLACEHOLDER}
                    </Text>
                  </Pressable>
                  {draftTemplate.length > 0 ? (
                    <Pressable
                      onPress={handleClearTemplate}
                      style={({ pressed }) => [
                        styles.miniChip,
                        { backgroundColor: colors.surface2, opacity: pressed ? 0.65 : 1 },
                      ]}
                    >
                      <Text style={[typography.nodePill, { color: colors.textSecondary }]}>
                        清空
                      </Text>
                    </Pressable>
                  ) : null}
                </View>
              </View>

              <TextInput
                value={draftTemplate}
                onChangeText={(text) => {
                  setTemplateDraft({ base: urlTemplate, value: text });
                  if (previewImageUrl) {
                    setPreviewImageUrl(null);
                    setPreviewStatus('idle');
                  }
                }}
                placeholder={`https://your-domain.com/images/${TOPIC_ID_PLACEHOLDER}`}
                placeholderTextColor={colors.textTertiary}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
                multiline
                style={[
                  styles.urlInput,
                  {
                    color: colors.textPrimary,
                    backgroundColor: colors.surface2,
                    borderColor: !validation.valid ? colors.alert : colors.divider,
                  },
                ]}
              />

              <Text style={[typography.metadata, { color: colors.textSecondary }]}>
                使用{' '}
                <Text style={[typography.code, { color: colors.brand, fontSize: 12 }]}>
                  {TOPIC_ID_PLACEHOLDER}
                </Text>{' '}
                代表固定参数「帖子 ID」，可自由拼接路径与查询参数（iOS 远程地址需使用 https://）。
              </Text>

              {!validation.valid && validation.error ? (
                <View style={styles.errorRow}>
                  <Ionicons name="alert-circle-outline" size={15} color={colors.alert} />
                  <Text style={[typography.metadata, { color: colors.alert, flex: 1 }]}>
                    {validation.error}
                  </Text>
                </View>
              ) : null}

              <View style={[styles.divider, { backgroundColor: colors.divider }]} />

              {/* Live URL Preview */}
              <View style={styles.previewSection}>
                <View style={styles.sampleIdRow}>
                  <Text style={[typography.metadata, { color: colors.textSecondary }]}>
                    预览帖子 ID
                  </Text>
                  <TextInput
                    value={sampleTopicId}
                    onChangeText={setSampleTopicId}
                    placeholder={DEFAULT_SAMPLE_TOPIC_ID}
                    placeholderTextColor={colors.textTertiary}
                    keyboardType="number-pad"
                    style={[
                      styles.sampleIdInput,
                      {
                        color: colors.textPrimary,
                        backgroundColor: colors.surface2,
                        borderColor: colors.divider,
                      },
                    ]}
                  />
                </View>

                <View
                  style={[
                    styles.previewUrlBox,
                    { backgroundColor: colors.surface2, borderColor: colors.divider },
                  ]}
                >
                  <Text style={[typography.metadata, { color: colors.textTertiary }]}>
                    最终取图地址预览
                  </Text>
                  <Text
                    selectable
                    style={[
                      typography.code,
                      {
                        fontSize: 13,
                        color: resolvedPreviewUrl ? colors.textPrimary : colors.textTertiary,
                      },
                    ]}
                  >
                    {resolvedPreviewUrl ?? '输入包含 {id} 的取图地址后显示预览'}
                  </Text>
                </View>
              </View>

              <View style={styles.buttonRow}>
                <Pressable
                  onPress={() => {
                    void handleSave();
                  }}
                  style={({ pressed }) => [
                    styles.primaryButton,
                    {
                      backgroundColor: colors.brand,
                      opacity: pressed ? 0.85 : 1,
                    },
                  ]}
                >
                  <Text style={[typography.button, { color: '#FFFFFF' }]}>
                    {hasUnsavedChanges ? '保存配置' : '已保存'}
                  </Text>
                </Pressable>

                <Pressable
                  onPress={handleTestPreview}
                  disabled={!resolvedPreviewUrl}
                  style={({ pressed }) => [
                    styles.secondaryButton,
                    {
                      borderColor: colors.divider,
                      backgroundColor: colors.surface2,
                      opacity: !resolvedPreviewUrl ? 0.45 : pressed ? 0.7 : 1,
                    },
                  ]}
                >
                  <Ionicons name="image-outline" size={16} color={colors.textPrimary} />
                  <Text style={[typography.button, { color: colors.textPrimary }]}>预览取图</Text>
                </Pressable>
              </View>

              {previewImageUrl ? (
                <View
                  style={[
                    styles.imagePreviewWrap,
                    { backgroundColor: colors.surface2, borderColor: colors.divider },
                  ]}
                >
                  <Image
                    source={{ uri: previewImageUrl }}
                    style={styles.previewImage}
                    contentFit="contain"
                    cachePolicy="none"
                    onLoad={() => setPreviewStatus('loaded')}
                    onError={() => setPreviewStatus('error')}
                  />
                  {previewStatus === 'loading' ? (
                    <View style={[StyleSheet.absoluteFill, styles.previewOverlay]}>
                      <ActivityIndicator color={colors.brand} />
                      <Text style={[typography.metadata, { color: colors.textSecondary }]}>
                        正在请求图片...
                      </Text>
                    </View>
                  ) : null}
                  {previewStatus === 'error' ? (
                    <View style={[StyleSheet.absoluteFill, styles.previewOverlay]}>
                      <Ionicons name="cloud-offline-outline" size={24} color={colors.alert} />
                      <Text style={[typography.metadata, { color: colors.alert }]}>
                        图片加载失败，请检查服务器地址与网络连通性
                      </Text>
                    </View>
                  ) : null}
                </View>
              ) : null}
            </View>

            {/* Format Notes */}
            <Text
              style={[
                typography.sectionHeader,
                styles.sectionTitle,
                { color: colors.textSecondary },
              ]}
            >
              地址模板格式说明
            </Text>
            <View style={[styles.card, { backgroundColor: colors.card }]}>
              {IMAGE_SERVICE_FORMAT_NOTES.map((note, index) => (
                <View key={note}>
                  {index > 0 ? (
                    <View
                      style={[
                        styles.divider,
                        { backgroundColor: colors.divider, marginBottom: spacing.md },
                      ]}
                    />
                  ) : null}
                  <View style={styles.exampleMeta}>
                    <Text style={[typography.code, { fontSize: 13, color: colors.textPrimary }]}>
                      {note}
                    </Text>
                  </View>
                </View>
              ))}
              <View style={[styles.divider, { backgroundColor: colors.divider }]} />
              <Text style={[typography.metadata, { color: colors.textSecondary, lineHeight: 19 }]}>
                请求时客户端会将地址中的 {TOPIC_ID_PLACEHOLDER}（也支持 {'{topicId}'} 或
                :id）替换为当前主题的纯数字 ID，不会携带任何账号 Cookie 或 Token。
              </Text>
            </View>
          </>
        ) : null}
      </ScrollView>
    </SafeScreen>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  content: {
    padding: spacing.lg,
    paddingBottom: 40,
  },
  sectionTitle: {
    marginTop: spacing.md,
    marginBottom: spacing.sm,
    marginLeft: spacing.xs,
  },
  card: {
    borderRadius: radius.card,
    padding: spacing.lg,
    gap: spacing.md,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  switchMeta: {
    flex: 1,
    gap: 4,
  },
  fieldHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  chipActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  miniChip: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
    borderRadius: radius.soft,
  },
  urlInput: {
    minHeight: 72,
    borderRadius: radius.md,
    borderWidth: 1,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    fontSize: 14,
    lineHeight: 20,
    textAlignVertical: 'top',
  },
  errorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
  },
  previewSection: {
    gap: spacing.sm,
  },
  sampleIdRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  sampleIdInput: {
    width: 128,
    height: 34,
    borderRadius: radius.md,
    borderWidth: 1,
    paddingHorizontal: spacing.sm,
    fontSize: 13,
    textAlign: 'right',
  },
  previewUrlBox: {
    borderRadius: radius.md,
    borderWidth: 1,
    padding: spacing.md,
    gap: 4,
  },
  buttonRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  primaryButton: {
    flex: 1,
    height: 42,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 42,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  imagePreviewWrap: {
    height: 200,
    borderRadius: radius.md,
    borderWidth: 1,
    overflow: 'hidden',
    position: 'relative',
  },
  previewImage: {
    width: '100%',
    height: '100%',
  },
  previewOverlay: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    padding: spacing.lg,
  },
  exampleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  exampleMeta: {
    flex: 1,
    gap: 4,
  },
});
