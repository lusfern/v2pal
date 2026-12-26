import * as Haptics from '@/utils/haptics';
import { router } from 'expo-router';
import { Platform, StyleSheet, Switch, Text, View } from 'react-native';

import {
  PersonalizationScreen,
  PreferenceOptions,
  personalizationStyles as shared,
} from '@/components/PersonalizationScreen';
import { SettingsDivider, SettingsNavRow } from '@/components/settings/SettingsSectionUi';
import {
  useAppTheme,
  type ExternalLinkMode,
  type ReplySortOrder,
  type ReplySortScope,
} from '@/theme/ThemeProvider';
import { spacing, typography } from '@/theme/tokens';

const DEFAULT_SORT_OPTIONS: [ReplySortOrder, string][] = [
  ['default', '默认'],
  ['latest', '最新'],
  ['hot', '最热'],
];

const SORT_SCOPE_OPTIONS: [ReplySortScope, string][] = [
  ['per_topic', '跟随帖子'],
  ['global', '全局'],
];

const EXTERNAL_LINK_OPTIONS: [ExternalLinkMode, string][] = [
  ['in_app', '内置浏览器'],
  ['external', '外置浏览器'],
];

export default function HomeSettingsScreen() {
  const {
    colors,
    showHotTopics,
    setShowHotTopics,
    homeFeedUpdatePrompt,
    setHomeFeedUpdatePrompt,
    replyQuickScrubber,
    setReplyQuickScrubber,
    replyDefaultSort,
    setReplyDefaultSort,
    replySortScope,
    setReplySortScope,
    externalLinkMode,
    setExternalLinkMode,
    hapticsEnabled,
    setHapticsEnabled,
  } = useAppTheme();

  const handleToggleHaptics = (nextValue: boolean) => {
    setHapticsEnabled(nextValue);
    if (nextValue) {
      void Haptics.selectionAsync();
    }
  };

  const divider = <View style={[shared.divider, { backgroundColor: colors.divider }]} />;

  return (
    <PersonalizationScreen colors={colors}>
      <Text
        style={[
          typography.sectionHeader,
          shared.sectionTitle,
          styles.firstSectionTitle,
          { color: colors.textSecondary },
        ]}
      >
        首页
      </Text>
      <View style={[shared.card, { backgroundColor: colors.card }]}>
        <SettingsNavRow
          icon="flame-outline"
          title="显示今日热议"
          trailing={
            <Switch
              accessibilityLabel="显示今日热议"
              value={showHotTopics}
              onValueChange={setShowHotTopics}
              trackColor={{ false: colors.surface2, true: colors.brand }}
              ios_backgroundColor={colors.surface2}
            />
          }
        />
        <SettingsDivider />
        <SettingsNavRow
          icon="sparkles-outline"
          title="列表新消息提醒"
          trailing={
            <Switch
              accessibilityLabel="列表新消息提醒"
              value={homeFeedUpdatePrompt}
              onValueChange={setHomeFeedUpdatePrompt}
              trackColor={{ false: colors.surface2, true: colors.brand }}
              ios_backgroundColor={colors.surface2}
            />
          }
        />
        <SettingsDivider />
        <SettingsNavRow
          icon="options-outline"
          title="编辑首页标签"
          onPress={() => {
            void Haptics.selectionAsync();
            router.push('/edit-tabs');
          }}
        />
      </View>
      <Text style={[typography.metadata, styles.hint, { color: colors.textTertiary }]}>
        关闭“列表新消息提醒”后，首页列表不再在启动或切回时自动检测更新，仅在手动下拉刷新时更新。
      </Text>

      <Text
        style={[
          typography.sectionHeader,
          shared.sectionTitle,
          { color: colors.textSecondary },
        ]}
      >
        评论排序
      </Text>
      <View style={[shared.card, { backgroundColor: colors.card }]}>
        <PreferenceOptions
          title="默认排序规则"
          colors={colors}
          options={DEFAULT_SORT_OPTIONS}
          value={replyDefaultSort}
          onChange={setReplyDefaultSort}
        />
        {divider}
        <PreferenceOptions
          title="排序保存方式"
          colors={colors}
          options={SORT_SCOPE_OPTIONS}
          value={replySortScope}
          onChange={setReplySortScope}
        />
      </View>

      <Text style={[typography.metadata, styles.hint, { color: colors.textTertiary }]}>
        {replySortScope === 'global'
          ? '所有帖子统一使用同一排序方式；在任意帖子内切换排序时，将同步更新为全局默认排序。'
          : '新打开的帖子将按默认排序规则展示；在某个帖子内手动切换排序后，仅对该帖子生效并自动记住。'}
      </Text>

      <Text
        style={[
          typography.sectionHeader,
          shared.sectionTitle,
          { color: colors.textSecondary },
        ]}
      >
        评论浏览
      </Text>
      <View style={[shared.card, { backgroundColor: colors.card }]}>
        <SettingsNavRow
          icon="swap-horizontal-outline"
          title="评论快速滑动条"
          trailing={
            <Switch
              accessibilityLabel="评论快速滑动条"
              value={replyQuickScrubber}
              onValueChange={setReplyQuickScrubber}
              trackColor={{ false: colors.surface2, true: colors.brand }}
              ios_backgroundColor={colors.surface2}
            />
          }
        />
      </View>
      <Text style={[typography.metadata, styles.hint, { color: colors.textTertiary }]}>
        帖子回复超过 10 楼时，在底部显示快速滑动条，支持左右拖拽定位楼层或轻点快速跳楼。
      </Text>

      <Text
        style={[
          typography.sectionHeader,
          shared.sectionTitle,
          { color: colors.textSecondary },
        ]}
      >
        外链
      </Text>
      <View style={[shared.card, { backgroundColor: colors.card }]}>
        <PreferenceOptions
          title="外链打开方式"
          colors={colors}
          options={EXTERNAL_LINK_OPTIONS}
          value={externalLinkMode}
          onChange={setExternalLinkMode}
        />
      </View>

      {Platform.OS !== 'web' ? (
        <>
          <Text
            style={[
              typography.sectionHeader,
              shared.sectionTitle,
              { color: colors.textSecondary },
            ]}
          >
            交互反馈
          </Text>
          <View style={[shared.card, { backgroundColor: colors.card }]}>
            <SettingsNavRow
              icon="pulse-outline"
              title="震动反馈"
              trailing={
                <Switch
                  accessibilityLabel="震动反馈"
                  value={hapticsEnabled}
                  onValueChange={handleToggleHaptics}
                  trackColor={{ false: colors.surface2, true: colors.brand }}
                  ios_backgroundColor={colors.surface2}
                />
              }
            />
          </View>
          <Text style={[typography.metadata, styles.hint, { color: colors.textTertiary }]}>
            点击帖子、切换选项、下拉刷新与操作提示时的触感震动。
          </Text>
        </>
      ) : null}
    </PersonalizationScreen>
  );
}

const styles = StyleSheet.create({
  firstSectionTitle: {
    marginTop: 0,
  },
  hint: {
    marginTop: spacing.sm,
    marginHorizontal: spacing.xs,
    lineHeight: 18,
  },
});
