import Ionicons from '@react-native-vector-icons/ionicons';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from '@/utils/haptics';
import { router, Stack } from 'expo-router';
import { useState } from 'react';
import {
  Alert,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { HeaderToolbar } from '@/components/HeaderToolbar';
import { SafeScreen } from '@/components/SafeScreen';
import { useImgurConfig, validateImgurClientId } from '@/store/ImgurProvider';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing, typography } from '@/theme/tokens';
import { toastError, toastSuccess } from '@/utils/toast';

export default function ImgurConfigScreen() {
  const { colors } = useAppTheme();
  const { clientId, hasCustomClientId, hasDefaultClientIds, setClientId, clearClientId } =
    useImgurConfig();

  // Follow iCloud updates until the user starts editing, including an explicit empty draft.
  const [draft, setDraftClientId] = useState<string | null>(null);
  const draftClientId = draft ?? clientId;

  const validation = validateImgurClientId(draftClientId);
  const trimmedDraft = draftClientId.trim();
  const hasUnsavedChanges = trimmedDraft !== clientId;

  const handlePaste = async () => {
    void Haptics.selectionAsync();
    try {
      const text = (await Clipboard.getStringAsync()).trim();
      if (!text) {
        toastError('剪贴板为空');
        return;
      }
      setDraftClientId(text);
    } catch {
      toastError('读取剪贴板失败');
    }
  };

  const handleSave = async () => {
    const check = validateImgurClientId(draftClientId);
    if (!check.valid) {
      Alert.alert('Client-ID 格式无效', check.error ?? '请检查输入内容');
      return;
    }

    try {
      await setClientId(check.normalized);
    } catch {
      Alert.alert('保存失败', '暂时无法保存图床 ID，请稍后重试。');
      return;
    }
    setDraftClientId((current) => (current === draft ? null : current));
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    toastSuccess(check.normalized ? 'Imgur Client-ID 已保存' : '已清除 Imgur Client-ID', {
      iosIcon: 'checkmark.circle.fill',
      iosIconColor: colors.brand,
    });
    if (check.normalized && router.canGoBack()) {
      router.back();
    }
  };

  const handleClear = () => {
    Alert.alert('清除 Client-ID', '确定清除已保存的 Imgur Client-ID 吗？', [
      { text: '取消', style: 'cancel' },
      {
        text: '清除',
        style: 'destructive',
        onPress: async () => {
          try {
            await clearClientId();
          } catch {
            Alert.alert('清除失败', '暂时无法清除图床 ID，请稍后重试。');
            return;
          }
          setDraftClientId(null);
          void Haptics.selectionAsync();
          toastSuccess('已清除 Imgur Client-ID');
        },
      },
    ]);
  };

  return (
    <SafeScreen>
      <Stack.Screen options={{ title: 'Imgur 图床' }} />
      {Platform.OS === 'ios' ? (
        <HeaderToolbar
          placement="right"
          items={[
            {
              key: 'close',
              label: '关闭',
              sfIcon: 'xmark',
              accessibilityLabel: '关闭',
              onPress: () => router.back(),
            },
          ]}
        />
      ) : null}
      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.content}
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
      >
        <Text
          style={[typography.sectionHeader, styles.sectionTitle, { color: colors.textSecondary }]}
        >
          Imgur Client-ID 配置
        </Text>
        <View style={[styles.card, { backgroundColor: colors.card }]}>
          <View style={styles.fieldHeader}>
            <Text style={[typography.body, { color: colors.textPrimary, fontWeight: '600' }]}>
              Client-ID
            </Text>
            <View style={styles.chipActions}>
              <Pressable
                onPress={() => void handlePaste()}
                style={({ pressed }) => [
                  styles.miniChip,
                  { backgroundColor: colors.surface2, opacity: pressed ? 0.65 : 1 },
                ]}
              >
                <Text style={[typography.nodePill, { color: colors.brand }]}>粘贴</Text>
              </Pressable>
              {draftClientId.length > 0 ? (
                <Pressable
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setDraftClientId('');
                  }}
                  style={({ pressed }) => [
                    styles.miniChip,
                    { backgroundColor: colors.surface2, opacity: pressed ? 0.65 : 1 },
                  ]}
                >
                  <Text style={[typography.nodePill, { color: colors.textSecondary }]}>清空</Text>
                </Pressable>
              ) : null}
            </View>
          </View>

          <TextInput
            value={draftClientId}
            onChangeText={setDraftClientId}
            placeholder="请输入你的 Imgur Client-ID"
            placeholderTextColor={colors.textTertiary}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="off"
            returnKeyType="done"
            onSubmitEditing={() => void handleSave()}
            style={[
              styles.input,
              {
                color: colors.textPrimary,
                backgroundColor: colors.surface2,
                borderColor: !validation.valid ? colors.alert : colors.divider,
              },
            ]}
          />

          {!validation.valid && validation.error ? (
            <View style={styles.errorRow}>
              <Ionicons name="alert-circle-outline" size={15} color={colors.alert} />
              <Text style={[typography.metadata, { color: colors.alert, flex: 1 }]}>
                {validation.error}
              </Text>
            </View>
          ) : null}

          <Text style={[typography.metadata, { color: colors.textSecondary, lineHeight: 19 }]}>
            {hasDefaultClientIds
              ? '已内置默认 Imgur Client-ID，留空即可直接上传图片；如需使用个人额度，可在此填写你自己的 Client-ID，上传时直接请求 Imgur 官方接口。'
              : 'V2Pal 不内置公共 Client-ID。发帖或回复上传图片时将直接请求 Imgur 官方接口，不经过任何第三方中转。'}
            {Platform.OS === 'ios'
              ? '自定义 ID 默认保存在本机钥匙串，可在 iCloud 同步中单独开启加密同步。'
              : '自定义 ID 仅加密保存在本机。'}
          </Text>

          <View style={styles.buttonRow}>
            <Pressable
              onPress={() => void handleSave()}
              disabled={!validation.valid || (!hasUnsavedChanges && hasCustomClientId)}
              style={({ pressed }) => [
                styles.primaryButton,
                {
                  backgroundColor:
                    !validation.valid || (!hasUnsavedChanges && hasCustomClientId)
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
                  {
                    color:
                      !validation.valid || (!hasUnsavedChanges && hasCustomClientId)
                        ? colors.textTertiary
                        : '#FFFFFF',
                  },
                ]}
              >
                {hasUnsavedChanges ? '保存配置' : hasCustomClientId ? '已保存' : '保存配置'}
              </Text>
            </Pressable>

            {hasCustomClientId ? (
              <Pressable
                onPress={handleClear}
                style={({ pressed }) => [
                  styles.secondaryButton,
                  {
                    borderColor: colors.divider,
                    backgroundColor: colors.surface2,
                    opacity: pressed ? 0.7 : 1,
                  },
                ]}
              >
                <Ionicons name="trash-outline" size={15} color={colors.alert} />
                <Text style={[typography.button, { color: colors.alert }]}>清除</Text>
              </Pressable>
            ) : null}
          </View>
        </View>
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
  input: {
    height: 44,
    borderRadius: radius.md,
    borderWidth: 1,
    paddingHorizontal: spacing.md,
    fontSize: 14,
    fontFamily: Platform.select({
      ios: 'Menlo',
      android: 'monospace',
      default: 'monospace',
    }),
  },
  errorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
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
    gap: 5,
    height: 42,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
});
