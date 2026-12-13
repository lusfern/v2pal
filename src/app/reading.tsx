import { ActivityIndicator, Platform, StyleSheet, Text, View } from 'react-native';

import {
  useUpdateWebReplyThreadStyle,
  useWebReplyThreadStyle,
  type ReplyThreadStyle,
} from '@/api';
import {
  PersonalizationScreen,
  PreferenceOptions,
  personalizationStyles as shared,
} from '@/components/PersonalizationScreen';
import { SplitLayoutSettings } from '@/components/SplitLayoutSettings';
import { useAuth } from '@/store/AuthProvider';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing } from '@/theme/tokens';
import { getReplyThreadStyleMeta, REPLY_THREAD_STYLE_OPTIONS } from '@/utils/replyThreadMeta';
import { toastError, toastSuccess } from '@/utils/toast';

const WEB_REPLY_STYLE_OPTIONS: [ReplyThreadStyle, string][] = REPLY_THREAD_STYLE_OPTIONS.map(
  (opt) => [opt.style, opt.shortLabel],
);

export default function ReadingSettingsScreen() {
  const {
    colors,
    typography,
    viewMode,
    setViewMode,
    showHotTopics,
    setShowHotTopics,
    fullWidthImages,
    setFullWidthImages,
    replyQuoteMode,
    setReplyQuoteMode,
    fontSizeMode,
    setFontSizeMode,
    externalLinkMode,
    setExternalLinkMode,
  } = useAppTheme();
  const { hasWebSession } = useAuth();
  const { data: webThreadStyle, isLoading: isLoadingThreadStyle } = useWebReplyThreadStyle();
  const updateWebThreadStyle = useUpdateWebReplyThreadStyle();

  const handleChangeWebThreadStyle = async (nextStyle: ReplyThreadStyle) => {
    if (updateWebThreadStyle.isPending || nextStyle === webThreadStyle) return;
    try {
      await updateWebThreadStyle.mutateAsync(nextStyle);
      toastSuccess(`已同步为「${getReplyThreadStyleMeta(nextStyle).shortLabel}」`, {
        iosIcon: 'checkmark.circle.fill',
        iosIconColor: colors.brand,
      });
    } catch (err) {
      toastError('同步楼中楼样式失败', err instanceof Error ? err.message : '请稍后重试');
    }
  };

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
          value={viewMode}
          onChange={setViewMode}
        />
        {divider}

        {hasWebSession ? (
          <View style={styles.webReplySection}>
            <PreferenceOptions
              title="V2EX 楼中楼样式"
              colors={colors}
              options={WEB_REPLY_STYLE_OPTIONS}
              value={webThreadStyle ?? 'off'}
              onChange={(next) => void handleChangeWebThreadStyle(next)}
            />
            <View style={styles.syncHintRow}>
              <Text style={[typography.metadata, { color: colors.textSecondary, flex: 1 }]}>
                {webThreadStyle
                  ? `与 V2EX 网页设置双向同步 · ${getReplyThreadStyleMeta(webThreadStyle).description}`
                  : '与 V2EX 网页设置双向同步'}
              </Text>
              {isLoadingThreadStyle || updateWebThreadStyle.isPending ? (
                <ActivityIndicator size="small" color={colors.brand} />
              ) : null}
            </View>
          </View>
        ) : (
          <View style={styles.webReplySection}>
            <PreferenceOptions
              title="回复样式"
              colors={colors}
              options={[
                [true, '引用'],
                [false, '平铺'],
              ]}
              value={replyQuoteMode}
              onChange={setReplyQuoteMode}
            />
            <Text style={[typography.metadata, { color: colors.textSecondary }]}>
              完成网页登录后可同步 V2EX 官方全部 6 种楼中楼样式
            </Text>
          </View>
        )}
        {divider}
        {Platform.OS === 'android' && <SplitLayoutSettings />}

        <PreferenceOptions
          title="图文设置"
          colors={colors}
          options={[
            [false, '默认'],
            [true, '占满宽度'],
          ]}
          value={fullWidthImages}
          onChange={setFullWidthImages}
        />
        {divider}

        <PreferenceOptions
          title="今日热议"
          colors={colors}
          options={[
            [true, '显示'],
            [false, '隐藏'],
          ]}
          value={showHotTopics}
          onChange={setShowHotTopics}
        />
        {divider}

        <PreferenceOptions
          title="外链打开方式"
          colors={colors}
          options={[
            ['in_app', '内置浏览器'],
            ['external', '外置浏览器'],
          ]}
          value={externalLinkMode}
          onChange={setExternalLinkMode}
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
          value={fontSizeMode}
          onChange={setFontSizeMode}
        />
        <View
          style={[
            styles.fontPreviewBox,
            { backgroundColor: colors.surface2, borderColor: colors.divider },
          ]}
        >
          <Text style={[typography.postTitle, { color: colors.textPrimary }]} numberOfLines={1}>
            V2EX 创意工作者们的社区
          </Text>
          <Text style={[typography.body, { color: colors.textSecondary }]} numberOfLines={2}>
            这里预览帖子标题与正文在不同文字大小下的阅读效果，设置会实时生效并自动保存。
          </Text>
        </View>
      </View>
    </PersonalizationScreen>
  );
}

const styles = StyleSheet.create({
  webReplySection: {
    gap: spacing.sm,
  },
  syncHintRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  fontPreviewBox: {
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    gap: 4,
  },
});
