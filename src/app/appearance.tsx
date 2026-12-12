import { ColorPicker as SwiftUIColorPicker, Host as SwiftUIHost } from '@expo/ui/swift-ui';
import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from 'expo-haptics';
import { router, Stack } from 'expo-router';
import { useEffect, useState } from 'react';
import {
  Alert,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';

import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { SplitLayoutSettings } from '@/components/SplitLayoutSettings';
import { HeaderToolbar } from '@/components/HeaderToolbar';
import { AmbientBrandGlow } from '@/components/OnboardingMotion';
import { SafeScreen } from '@/components/SafeScreen';
import {
  useAppTheme,
  useDeferredAccentColor,
  type ExternalLinkMode,
  type FontSizeMode,
  type ThemeMode,
  type ViewMode,
} from '@/theme/ThemeProvider';
import {
  ACCENT_COLOR_PRESETS,
  normalizeHexColor,
  radius,
  spacing,
  typography,
} from '@/theme/tokens';

export default function AppearanceSettingsScreen() {
  const {
    typography: scaledTypography,
    themeMode,
    setThemeMode,
    viewMode,
    setViewMode,
    showHotTopics,
    setShowHotTopics,
    replyQuoteMode,
    setReplyQuoteMode,
    fontSizeMode,
    setFontSizeMode,
    externalLinkMode,
    setExternalLinkMode,
  } = useAppTheme();
  const { colors, accentColor, setAccentColor } = useDeferredAccentColor();
  const insets = useSafeAreaInsets();

  const [hexInput, setHexInput] = useState(colors.brand);

  useEffect(() => {
    setHexInput(colors.brand.toUpperCase());
  }, [colors.brand]);

  const parsedHexPreview = normalizeHexColor(hexInput);

  const handleApplyHexColor = () => {
    const normalized = normalizeHexColor(hexInput);
    if (!normalized) {
      Alert.alert('颜色格式无效', '请输入 6 位十六进制颜色代码，例如 #2E8B57');
      return;
    }
    void Haptics.selectionAsync();
    setAccentColor(normalized);
  };

  const handleNativeColorPick = (value: string) => {
    const normalized = normalizeHexColor(value);
    if (normalized) {
      setAccentColor(normalized);
    }
  };

  return (
    <SafeScreen>
      <Stack.Screen
        options={{
          title: '主题个性化',
          headerTransparent: true,
          headerStyle: { backgroundColor: 'transparent' },
          headerShadowVisible: false,
        }}
      />
      {Platform.OS === 'ios' ? (
        <HeaderToolbar
          placement="right"
          items={[
            {
              key: 'close',
              label: '完成',
              sfIcon: 'xmark',
              accessibilityLabel: '关闭',
              onPress: () => router.back(),
            },
          ]}
        />
      ) : null}
      <View style={styles.container}>
        <AmbientBrandGlow brandColor={colors.brand} isDark={colors.isDark} />
        <ScrollView
          style={styles.container}
          contentContainerStyle={[
            styles.content,
            Platform.OS === 'android' ? { paddingTop: insets.top + 56 } : null,
          ]}
          contentInsetAdjustmentBehavior="automatic"
          keyboardShouldPersistTaps="handled"
        >
          <Text
            style={[typography.sectionHeader, styles.sectionTitle, { color: colors.textSecondary }]}
          >
            主题外观
          </Text>
          <View style={[styles.card, { backgroundColor: colors.card }]}>
            <Text style={[typography.metadata, { color: colors.textSecondary }]}>主题模式</Text>
            <View style={styles.optionRow}>
              {(
                [
                  { key: 'system', label: '跟随系统' },
                  { key: 'light', label: '浅色' },
                  { key: 'dark', label: '深色' },
                ] as { key: ThemeMode; label: string }[]
              ).map((opt) => {
                const active = themeMode === opt.key;
                return (
                  <Pressable
                    key={opt.key}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setThemeMode(opt.key);
                    }}
                    style={[
                      styles.optionPill,
                      {
                        backgroundColor: active ? colors.brand : colors.surface2,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        typography.nodePill,
                        styles.optionText,
                        { color: active ? '#FFFFFF' : colors.textPrimary },
                      ]}
                    >
                      {opt.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <View style={[styles.divider, { backgroundColor: colors.divider }]} />

            <Text style={[typography.metadata, { color: colors.textSecondary }]}>主题色</Text>
            <View style={styles.accentRow}>
              {ACCENT_COLOR_PRESETS.map((preset) => {
                const active = accentColor === preset.key;
                const swatch = colors.isDark ? preset.dark : preset.light;
                return (
                  <Pressable
                    key={preset.key}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setAccentColor(preset.key);
                    }}
                    accessibilityRole="radio"
                    accessibilityLabel={preset.label}
                    accessibilityState={{ selected: active }}
                    style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
                  >
                    <View
                      style={[styles.accentRing, { borderColor: active ? swatch : 'transparent' }]}
                    >
                      <View style={[styles.accentCircle, { backgroundColor: swatch }]}>
                        {active ? <Ionicons name="checkmark" size={14} color="#FFFFFF" /> : null}
                      </View>
                    </View>
                  </Pressable>
                );
              })}

              {Platform.OS === 'ios' ? (
                <SwiftUIHost matchContents colorScheme={colors.isDark ? 'dark' : 'light'}>
                  <SwiftUIColorPicker
                    selection={colors.brand}
                    supportsOpacity={false}
                    onSelectionChange={handleNativeColorPick}
                  />
                </SwiftUIHost>
              ) : null}
            </View>

            <View style={styles.hexRow}>
              <View
                style={[
                  styles.hexInputWrap,
                  {
                    backgroundColor: colors.surface2,
                    borderColor: colors.divider,
                  },
                ]}
              >
                <View
                  style={[
                    styles.hexDot,
                    {
                      backgroundColor: parsedHexPreview ?? colors.brand,
                      borderColor: colors.divider,
                    },
                  ]}
                />
                <TextInput
                  value={hexInput}
                  onChangeText={setHexInput}
                  placeholder="#FF4500"
                  placeholderTextColor={colors.textTertiary}
                  autoCapitalize="characters"
                  autoCorrect={false}
                  maxLength={7}
                  returnKeyType="done"
                  onSubmitEditing={handleApplyHexColor}
                  style={[styles.hexInput, { color: colors.textPrimary }]}
                />
              </View>
              <Pressable
                onPress={handleApplyHexColor}
                disabled={!parsedHexPreview || parsedHexPreview === colors.brand.toUpperCase()}
                style={({ pressed }) => [
                  styles.hexApplyBtn,
                  {
                    backgroundColor:
                      parsedHexPreview && parsedHexPreview !== colors.brand.toUpperCase()
                        ? pressed
                          ? colors.brandPressed
                          : colors.brand
                        : colors.surface2,
                  },
                ]}
              >
                <Text
                  style={[
                    typography.nodePill,
                    {
                      color:
                        parsedHexPreview && parsedHexPreview !== colors.brand.toUpperCase()
                          ? '#FFFFFF'
                          : colors.textTertiary,
                    },
                  ]}
                >
                  应用
                </Text>
              </Pressable>
            </View>
          </View>

          <Text
            style={[typography.sectionHeader, styles.sectionTitle, { color: colors.textSecondary }]}
          >
            阅读与排版
          </Text>
          <View style={[styles.card, { backgroundColor: colors.card }]}>
            <Text style={[typography.metadata, { color: colors.textSecondary }]}>列表样式</Text>
            <View style={styles.optionRow}>
              {(
                [
                  { key: 'card', label: '卡片视图' },
                  { key: 'classic', label: '经典紧凑' },
                ] as { key: ViewMode; label: string }[]
              ).map((opt) => {
                const active = viewMode === opt.key;
                return (
                  <Pressable
                    key={opt.key}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setViewMode(opt.key);
                    }}
                    style={[
                      styles.optionPill,
                      {
                        backgroundColor: active ? colors.brand : colors.surface2,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        typography.nodePill,
                        styles.optionText,
                        { color: active ? '#FFFFFF' : colors.textPrimary },
                      ]}
                    >
                      {opt.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <View style={[styles.divider, { backgroundColor: colors.divider }]} />

            <View style={styles.switchRow}>
              <Text style={[scaledTypography.body, styles.switchLabel, { color: colors.textPrimary }]}>
                显示今日热议
              </Text>
              <Switch
                accessibilityLabel="显示今日热议"
                value={showHotTopics}
                onValueChange={setShowHotTopics}
                trackColor={{ true: colors.brand }}
              />
            </View>

            <View style={[styles.divider, { backgroundColor: colors.divider }]} />

            {Platform.OS === 'android' && <SplitLayoutSettings />}

            <Text style={[typography.metadata, { color: colors.textSecondary }]}>回复样式</Text>
            <View style={styles.optionRow}>
              {(
                [
                  { key: true, label: '引用' },
                  { key: false, label: '平铺' },
                ] as { key: boolean; label: string }[]
              ).map((opt) => {
                const active = replyQuoteMode === opt.key;
                return (
                  <Pressable
                    key={opt.label}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setReplyQuoteMode(opt.key);
                    }}
                    style={[
                      styles.optionPill,
                      {
                        backgroundColor: active ? colors.brand : colors.surface2,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        typography.nodePill,
                        styles.optionText,
                        { color: active ? '#FFFFFF' : colors.textPrimary },
                      ]}
                    >
                      {opt.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <View style={[styles.divider, { backgroundColor: colors.divider }]} />

            <Text style={[typography.metadata, { color: colors.textSecondary }]}>外链打开方式</Text>
            <View style={styles.optionRow}>
              {(
                [
                  { key: 'in_app', label: '内置浏览器' },
                  { key: 'external', label: '外置浏览器' },
                ] as { key: ExternalLinkMode; label: string }[]
              ).map((opt) => {
                const active = externalLinkMode === opt.key;
                return (
                  <Pressable
                    key={opt.key}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setExternalLinkMode(opt.key);
                    }}
                    style={[
                      styles.optionPill,
                      {
                        backgroundColor: active ? colors.brand : colors.surface2,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        typography.nodePill,
                        styles.optionText,
                        { color: active ? '#FFFFFF' : colors.textPrimary },
                      ]}
                    >
                      {opt.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <View style={[styles.divider, { backgroundColor: colors.divider }]} />

            <Text style={[typography.metadata, { color: colors.textSecondary }]}>文字大小</Text>
            <View style={styles.optionRow}>
              {(
                [
                  { key: 'small', label: '小' },
                  { key: 'standard', label: '标准' },
                  { key: 'large', label: '大' },
                  { key: 'xlarge', label: '特大' },
                ] as { key: FontSizeMode; label: string }[]
              ).map((opt) => {
                const active = fontSizeMode === opt.key;
                return (
                  <Pressable
                    key={opt.key}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setFontSizeMode(opt.key);
                    }}
                    style={[
                      styles.optionPill,
                      {
                        backgroundColor: active ? colors.brand : colors.surface2,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        typography.nodePill,
                        styles.optionText,
                        { color: active ? '#FFFFFF' : colors.textPrimary },
                      ]}
                    >
                      {opt.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            <View
              style={[
                styles.fontPreviewBox,
                { backgroundColor: colors.surface2, borderColor: colors.divider },
              ]}
            >
              <Text
                style={[scaledTypography.postTitle, { color: colors.textPrimary }]}
                numberOfLines={1}
              >
                V2EX 创意工作者们的社区
              </Text>
              <Text
                style={[scaledTypography.body, { color: colors.textSecondary }]}
                numberOfLines={2}
              >
                这里预览帖子标题与正文在不同文字大小下的阅读效果，设置会实时生效并自动保存。
              </Text>
            </View>
          </View>
        </ScrollView>
      </View>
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
  divider: {
    height: StyleSheet.hairlineWidth,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  switchLabel: {
    flex: 1,
  },
  optionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  optionPill: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: radius.pill,
  },
  optionText: {
    fontSize: 13,
  },
  fontPreviewBox: {
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    gap: 4,
  },
  accentRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 2,
  },
  accentRing: {
    padding: 3,
    borderRadius: 999,
    borderWidth: 2,
  },
  accentCircle: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  hexRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  hexInputWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    height: 36,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing.md,
  },
  hexDot: {
    width: 16,
    height: 16,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
  },
  hexInput: {
    flex: 1,
    fontSize: 13,
    fontFamily: Platform.select({
      ios: 'Menlo',
      android: 'monospace',
      default: 'monospace',
    }),
    paddingVertical: 0,
  },
  hexApplyBtn: {
    height: 36,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
