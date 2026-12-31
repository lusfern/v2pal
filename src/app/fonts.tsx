import Ionicons from '@react-native-vector-icons/ionicons';
import * as Font from 'expo-font';
import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import {
  PersonalizationScreen,
  personalizationStyles as shared,
} from '@/components/PersonalizationScreen';
import { ReadingPreview } from '@/components/ReadingPreview';
import {
  importFontFromLocalPicker,
  importFontFromUrl,
  type CustomFontEntry,
} from '@/services/customFonts';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing } from '@/theme/tokens';
import * as Haptics from '@/utils/haptics';
import { formatBytes } from '@/utils/storageCache';
import { toastError, toastSuccess } from '@/utils/toast';

export default function FontsScreen() {
  const {
    colors,
    typography,
    customFonts,
    activeCustomFont,
    selectCustomFont,
    refreshCustomFonts,
    removeCustomFont,
  } = useAppTheme();

  const [importingLocal, setImportingLocal] = useState(false);
  const [importingUrl, setImportingUrl] = useState(false);
  const [switchingId, setSwitchingId] = useState<string | null>(null);
  const [fontUrl, setFontUrl] = useState('');

  useEffect(() => {
    void refreshCustomFonts();
  }, [refreshCustomFonts]);

  const busy = importingLocal || importingUrl || switchingId !== null;

  const handleSelectFont = useCallback(
    async (entry: CustomFontEntry | null) => {
      if (busy) return;
      const targetId = entry?.id ?? null;
      if ((activeCustomFont?.id ?? null) === targetId) return;

      void Haptics.selectionAsync();
      setSwitchingId(targetId ?? '__system__');
      try {
        const ok = await selectCustomFont(targetId);
        if (!ok) {
          toastError('字体加载失败', '文件可能已损坏或不存在');
        }
      } finally {
        setSwitchingId(null);
      }
    },
    [activeCustomFont?.id, busy, selectCustomFont],
  );

  const handleImportLocal = useCallback(async () => {
    if (busy) return;
    setImportingLocal(true);
    try {
      const entry = await importFontFromLocalPicker();
      if (!entry) return;
      await refreshCustomFonts();
      const applied = await selectCustomFont(entry.id);
      if (applied) {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        toastSuccess('字体已导入并启用', { message: entry.displayName });
      } else {
        toastSuccess('字体已导入', { message: entry.displayName });
      }
    } catch (error) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      toastError('导入失败', error instanceof Error ? error.message : '请检查字体文件后重试');
    } finally {
      setImportingLocal(false);
    }
  }, [busy, refreshCustomFonts, selectCustomFont]);

  const handleImportUrl = useCallback(async () => {
    if (busy) return;
    const trimmed = fontUrl.trim();
    if (!trimmed) {
      toastError('请输入字体文件链接');
      return;
    }

    setImportingUrl(true);
    try {
      const entry = await importFontFromUrl(trimmed);
      setFontUrl('');
      await refreshCustomFonts();
      const applied = await selectCustomFont(entry.id);
      if (applied) {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        toastSuccess('字体已下载并启用', { message: entry.displayName });
      } else {
        toastSuccess('字体已下载', { message: entry.displayName });
      }
    } catch (error) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      toastError('下载导入失败', error instanceof Error ? error.message : '请检查链接后重试');
    } finally {
      setImportingUrl(false);
    }
  }, [busy, fontUrl, refreshCustomFonts, selectCustomFont]);

  const handleDeleteFont = useCallback(
    (entry: CustomFontEntry) => {
      if (busy) return;
      const isCurrent = activeCustomFont?.id === entry.id;
      Alert.alert(
        '删除字体',
        isCurrent
          ? `「${entry.displayName}」正在使用，删除后将恢复为系统默认字体。确定删除吗？`
          : `确定要删除已导入的「${entry.displayName}」吗？`,
        [
          { text: '取消', style: 'cancel' },
          {
            text: '删除',
            style: 'destructive',
            onPress: () => {
              void removeCustomFont(entry.id).then(() => {
                void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
                toastSuccess('已删除字体', { message: entry.displayName });
              });
            },
          },
        ],
      );
    },
    [activeCustomFont?.id, busy, removeCustomFont],
  );

  const divider = <View style={[shared.divider, { backgroundColor: colors.divider }]} />;

  return (
    <PersonalizationScreen colors={colors}>
      {/* Font Selection List */}
      <Text style={[typography.sectionHeader, shared.sectionTitle, { color: colors.textSecondary }]}>
        选择字体
      </Text>
      <View style={[shared.card, { backgroundColor: colors.card }]}>
        {/* System Default */}
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ selected: activeCustomFont === null }}
          disabled={busy}
          onPress={() => void handleSelectFont(null)}
          style={({ pressed }) => [styles.fontRow, pressed && { opacity: 0.7 }]}
        >
          <View style={styles.fontRowMain}>
            <Text style={[typography.body, { color: colors.textPrimary }]}>系统默认</Text>
            <Text style={[typography.metadata, { color: colors.textSecondary }]}>
              跟随系统原生字体与动态字重
            </Text>
          </View>
          {switchingId === '__system__' ? (
            <ActivityIndicator size="small" color={colors.brand} />
          ) : activeCustomFont === null ? (
            <Ionicons name="checkmark-circle" size={22} color={colors.brand} />
          ) : (
            <Ionicons name="ellipse-outline" size={22} color={colors.iconInactive} />
          )}
        </Pressable>

        {customFonts.map((entry) => {
          const selected = activeCustomFont?.id === entry.id;
          const isSwitching = switchingId === entry.id;
          const previewLoaded = Font.isLoaded(entry.familyName);
          const metaParts = [
            entry.format.toUpperCase(),
            formatBytes(entry.sizeBytes),
            entry.isVariable ? '可变字重' : '单字重',
            entry.source === 'url' ? '链接导入' : '本地导入',
          ];

          return (
            <View key={entry.id} style={styles.fontItemWrapper}>
              {divider}
              <View style={styles.fontRow}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  disabled={busy}
                  onPress={() => void handleSelectFont(entry)}
                  style={({ pressed }) => [styles.fontRowPressArea, pressed && { opacity: 0.7 }]}
                >
                  <View style={styles.fontRowMain}>
                    <Text
                      numberOfLines={1}
                      style={[
                        typography.body,
                        { color: colors.textPrimary },
                        previewLoaded ? { fontFamily: entry.familyName } : null,
                      ]}
                    >
                      {entry.displayName}
                    </Text>
                    <Text
                      numberOfLines={1}
                      style={[typography.metadata, { color: colors.textSecondary }]}
                    >
                      {metaParts.join(' · ')}
                    </Text>
                  </View>
                  {isSwitching ? (
                    <ActivityIndicator size="small" color={colors.brand} />
                  ) : selected ? (
                    <Ionicons name="checkmark-circle" size={22} color={colors.brand} />
                  ) : (
                    <Ionicons name="ellipse-outline" size={22} color={colors.iconInactive} />
                  )}
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`删除 ${entry.displayName}`}
                  disabled={busy}
                  hitSlop={8}
                  onPress={() => handleDeleteFont(entry)}
                  style={({ pressed }) => [styles.deleteBtn, pressed && { opacity: 0.6 }]}
                >
                  <Ionicons name="trash-outline" size={18} color={colors.textTertiary} />
                </Pressable>
              </View>
            </View>
          );
        })}
      </View>

      {/* Import Section */}
      <Text style={[typography.sectionHeader, shared.sectionTitle, { color: colors.textSecondary }]}>
        导入字体
      </Text>
      <View style={[shared.card, { backgroundColor: colors.card }]}>
        <Pressable
          accessibilityRole="button"
          disabled={busy}
          onPress={() => void handleImportLocal()}
          style={({ pressed }) => [
            styles.primaryBtn,
            {
              backgroundColor: pressed ? colors.brandPressed : colors.brand,
              opacity: busy && !importingLocal ? 0.5 : 1,
            },
          ]}
        >
          {importingLocal ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <>
              <Ionicons name="document-outline" size={18} color="#FFFFFF" />
              <Text style={[typography.button, { color: '#FFFFFF' }]}>
                从本地文件选择（.ttf / .otf）
              </Text>
            </>
          )}
        </Pressable>

        {divider}

        <View style={styles.urlSection}>
          <Text style={[typography.metadata, { color: colors.textSecondary }]}>
            从直链下载导入
          </Text>
          <View style={styles.urlRow}>
            <TextInput
              value={fontUrl}
              onChangeText={setFontUrl}
              editable={!busy}
              placeholder="https://example.com/font.ttf"
              placeholderTextColor={colors.textTertiary}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              returnKeyType="go"
              onSubmitEditing={() => void handleImportUrl()}
              style={[
                typography.metadata,
                styles.urlInput,
                {
                  color: colors.textPrimary,
                  backgroundColor: colors.surface2,
                  borderColor: colors.divider,
                },
              ]}
            />
            <Pressable
              accessibilityRole="button"
              disabled={busy || fontUrl.trim().length === 0}
              onPress={() => void handleImportUrl()}
              style={({ pressed }) => [
                styles.urlBtn,
                {
                  backgroundColor:
                    fontUrl.trim().length > 0 && !busy ? colors.brand : colors.surface2,
                  opacity: pressed ? 0.75 : 1,
                },
              ]}
            >
              {importingUrl ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Text
                  style={[
                    typography.button,
                    {
                      fontSize: 14,
                      color:
                        fontUrl.trim().length > 0 && !busy ? '#FFFFFF' : colors.textTertiary,
                    },
                  ]}
                >
                  下载
                </Text>
              )}
            </Pressable>
          </View>
        </View>

        {divider}

        <Text style={[typography.metadata, { color: colors.textSecondary, lineHeight: 19 }]}>
          支持标准 .ttf 与 .otf 字体文件（单个不超过 30 MB），暂不支持 .woff / .woff2 / .ttc。
          导入的字体仅保存在本机，不会参与 iCloud 同步；代码块保持等宽字体。
        </Text>
      </View>

      <ReadingPreview />
    </PersonalizationScreen>
  );
}

const styles = StyleSheet.create({
  fontItemWrapper: {
    gap: spacing.md,
  },
  fontRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  fontRowPressArea: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  fontRowMain: {
    flex: 1,
    gap: 2,
  },
  deleteBtn: {
    padding: spacing.xs,
    borderRadius: radius.md,
  },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    height: 44,
    borderRadius: radius.md,
  },
  urlSection: {
    gap: spacing.sm,
  },
  urlRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  urlInput: {
    flex: 1,
    height: 40,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing.md,
  },
  urlBtn: {
    height: 40,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
