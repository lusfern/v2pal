import Ionicons from '@react-native-vector-icons/ionicons';
import { router } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import {
  PersonalizationScreen,
  PreferenceOptions,
  personalizationStyles as shared,
} from '@/components/PersonalizationScreen';
import { ReadingPreview } from '@/components/ReadingPreview';
import { SplitLayoutSettings } from '@/components/SplitLayoutSettings';
import {
  useAppTheme,
  type FontSizeMode,
  type LinkPreviewMode,
  type ViewMode,
} from '@/theme/ThemeProvider';
import { spacing } from '@/theme/tokens';

function useOptimisticPreference<T>(committedValue: T, commit: (next: T) => void) {
  const [pending, setPending] = useState<{ base: T; value: T } | null>(null);
  const value = pending && pending.base === committedValue ? pending.value : committedValue;

  const onChange = useCallback(
    (next: T) => {
      setPending(next === committedValue ? null : { base: committedValue, value: next });
      commit(next);
    },
    [commit, committedValue],
  );

  return [value, onChange] as const;
}

export default function ReadingSettingsScreen() {
  const {
    colors,
    typography,
    viewMode,
    setViewMode,
    showTopicPreview,
    setShowTopicPreview,
    fullWidthImages,
    setFullWidthImages,
    linkPreviewMode,
    setLinkPreviewMode,
    fontSizeMode,
    setFontSizeMode,
    activeCustomFont,
  } = useAppTheme();

  const [activeViewMode, handleViewModeChange] = useOptimisticPreference<ViewMode>(
    viewMode,
    setViewMode,
  );
  const [activeShowTopicPreview, handleShowTopicPreviewChange] = useOptimisticPreference<boolean>(
    showTopicPreview,
    setShowTopicPreview,
  );
  const [activeFullWidthImages, handleFullWidthImagesChange] = useOptimisticPreference<boolean>(
    fullWidthImages,
    setFullWidthImages,
  );
  const [activeLinkPreviewMode, handleLinkPreviewModeChange] =
    useOptimisticPreference<LinkPreviewMode>(linkPreviewMode, setLinkPreviewMode);
  const [activeFontSizeMode, handleFontSizeModeChange] = useOptimisticPreference<FontSizeMode>(
    fontSizeMode,
    setFontSizeMode,
  );

  const divider = <View style={[shared.divider, { backgroundColor: colors.divider }]} />;

  return (
    <PersonalizationScreen colors={colors}>
      <View style={[shared.card, { backgroundColor: colors.card }]}>
        <PreferenceOptions
          title="列表样式"
          colors={colors}
          options={[
            ['classic', '经典紧凑'],
            ['card', '卡片视图'],
          ]}
          value={activeViewMode}
          onChange={handleViewModeChange}
        />
        {divider}

        <PreferenceOptions
          title="列表内容"
          colors={colors}
          options={[
            [false, '仅标题'],
            [true, '标题与摘要'],
          ]}
          value={activeShowTopicPreview}
          onChange={handleShowTopicPreviewChange}
        />
        {divider}
        <SplitLayoutSettings />

        <PreferenceOptions
          title="图片显示"
          colors={colors}
          options={[
            [false, '默认'],
            [true, '占满宽度'],
          ]}
          value={activeFullWidthImages}
          onChange={handleFullWidthImagesChange}
        />
        {divider}

        <PreferenceOptions
          title="链接预览"
          colors={colors}
          options={[
            ['all', '正文与回复'],
            ['topic_only', '仅主题正文'],
            ['off', '关闭'],
          ]}
          value={activeLinkPreviewMode}
          onChange={handleLinkPreviewModeChange}
        />
        {divider}

        <PreferenceOptions
          title="文字大小"
          colors={colors}
          options={[
            ['small', '小'],
            ['standard', '标准'],
            ['large', '大'],
            ['xlarge', '特大'],
          ]}
          value={activeFontSizeMode}
          onChange={handleFontSizeModeChange}
        />
        {divider}

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="自定义字体"
          onPress={() => router.push('/fonts')}
          style={({ pressed }) => [styles.fontEntryRow, pressed && { opacity: 0.7 }]}
        >
          <View style={styles.fontEntryLeft}>
            <Text style={[typography.metadata, { color: colors.textSecondary }]}>应用字体</Text>
            <Text
              numberOfLines={1}
              style={[typography.body, { color: colors.textPrimary }]}
            >
              {activeCustomFont ? activeCustomFont.displayName : '系统默认'}
            </Text>
          </View>
          <View style={styles.fontEntryRight}>
            <Text style={[typography.metadata, { color: colors.textSecondary }]}>导入 / 管理</Text>
            <Ionicons name="chevron-forward" size={16} color={colors.iconInactive} />
          </View>
        </Pressable>
      </View>
      <ReadingPreview
        viewMode={activeViewMode}
        showTopicPreview={activeShowTopicPreview}
        fullWidthImages={activeFullWidthImages}
        fontSizeMode={activeFontSizeMode}
      />
    </PersonalizationScreen>
  );
}

const styles = StyleSheet.create({
  fontEntryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  fontEntryLeft: {
    flex: 1,
    gap: 2,
  },
  fontEntryRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
});
