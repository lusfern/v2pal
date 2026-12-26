import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from '@/utils/haptics';
import { router, Stack } from 'expo-router';
import React from 'react';
import { Linking, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { HeaderToolbar } from '@/components/HeaderToolbar';
import { SafeScreen } from '@/components/SafeScreen';
import { SettingsDivider, SettingsSection } from '@/components/settings/SettingsSectionUi';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing, typography } from '@/theme/tokens';
import { openExternalUrl } from '@/utils/externalLink';
import { openAndroidOpenByDefaultSettings } from '../../modules/v2pal-android-update';

const IOS_TUTORIAL_URL = 'https://github.com/lusfern/v2pal/issues/38';

const IOS_STEPS = [
  {
    title: '在 Safari 中打开 V2EX',
    detail: '点击下方入口进入 v2ex.com',
  },
  {
    title: '开启 V2Pal 扩展并允许访问',
    detail: '地址栏左侧图标 → 管理扩展 → 开启并始终允许',
  },
  {
    title: '刷新即可自动跳转',
    detail: '可在扩展弹窗中切换为仅横幅或暂停',
  },
];

const ANDROID_STEPS = [
  {
    title: '前往系统「默认打开」',
    detail: '开启「打开受支持的链接」',
  },
  {
    title: '勾选支持的 V2EX 网址',
    detail: '添加链接并勾选 v2ex.com、www.v2ex.com',
  },
  {
    title: '点击链接或分享即可打开',
    detail: '浏览器内也可通过「分享 → V2Pal」打开当前页',
  },
];

export default function BrowserRedirectScreen() {
  const { colors } = useAppTheme();
  const isIOS = Platform.OS === 'ios';
  const isAndroid = Platform.OS === 'android';
  const steps = isIOS ? IOS_STEPS : ANDROID_STEPS;

  const handleOpenAndroidDefaultSettings = async () => {
    void Haptics.selectionAsync();
    if (isAndroid) {
      const opened = openAndroidOpenByDefaultSettings();
      if (opened) return;
    }
    try {
      await Linking.openSettings();
    } catch {
      // Ignore if settings cannot be opened on unsupported environment
    }
  };

  const handleOpenV2exInBrowser = async () => {
    void Haptics.selectionAsync();
    try {
      await Linking.openURL('https://www.v2ex.com');
    } catch {
      // Ignore browser launch errors
    }
  };

  const handleOpenIosTutorial = async () => {
    void Haptics.selectionAsync();
    await openExternalUrl(IOS_TUTORIAL_URL);
  };

  return (
    <SafeScreen>
      <Stack.Screen options={{ title: '在 V2Pal 中打开' }} />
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
      >
        <SettingsSection title="开启步骤">
          {steps.map((step, index) => (
            <React.Fragment key={step.title}>
              {index > 0 ? <SettingsDivider /> : null}
              <View style={styles.stepRow}>
                <View style={[styles.stepBadge, { backgroundColor: colors.surface2 }]}>
                  <Text style={[styles.stepBadgeText, { color: colors.textSecondary }]}>
                    {index + 1}
                  </Text>
                </View>
                <View style={styles.stepTextWrap}>
                  <Text style={[styles.stepTitle, { color: colors.textPrimary }]}>
                    {step.title}
                  </Text>
                  <Text style={[typography.metadata, { color: colors.textSecondary }]}>
                    {step.detail}
                  </Text>
                </View>
              </View>
            </React.Fragment>
          ))}
        </SettingsSection>

        <View style={styles.actions}>
          {isIOS ? (
            <>
              <Pressable
                accessibilityRole="link"
                onPress={() => void handleOpenV2exInBrowser()}
                style={({ pressed }) => [
                  styles.primaryBtn,
                  { backgroundColor: pressed ? colors.brandPressed : colors.brand },
                ]}
              >
                <Ionicons name="compass-outline" size={18} color="#FFFFFF" />
                <Text style={[typography.button, styles.primaryBtnText]}>在 Safari 中打开</Text>
              </Pressable>

              <Pressable
                accessibilityRole="link"
                onPress={() => void handleOpenIosTutorial()}
                style={({ pressed }) => [
                  styles.secondaryBtn,
                  {
                    backgroundColor: colors.card,
                    borderColor: colors.divider,
                    opacity: pressed ? 0.7 : 1,
                  },
                ]}
              >
                <Ionicons name="book-outline" size={18} color={colors.textPrimary} />
                <Text style={[typography.button, { color: colors.textPrimary }]}>查看教程</Text>
              </Pressable>
            </>
          ) : (
            <>
              <Pressable
                accessibilityRole="button"
                onPress={() => void handleOpenAndroidDefaultSettings()}
                style={({ pressed }) => [
                  styles.primaryBtn,
                  { backgroundColor: pressed ? colors.brandPressed : colors.brand },
                ]}
              >
                <Ionicons name="settings-outline" size={18} color="#FFFFFF" />
                <Text style={[typography.button, styles.primaryBtnText]}>前往系统「默认打开」</Text>
              </Pressable>

              <Pressable
                accessibilityRole="link"
                onPress={() => void handleOpenV2exInBrowser()}
                style={({ pressed }) => [
                  styles.secondaryBtn,
                  {
                    backgroundColor: colors.card,
                    borderColor: colors.divider,
                    opacity: pressed ? 0.7 : 1,
                  },
                ]}
              >
                <Ionicons name="globe-outline" size={18} color={colors.textPrimary} />
                <Text style={[typography.button, { color: colors.textPrimary }]}>
                  在浏览器中测试
                </Text>
              </Pressable>
            </>
          )}
        </View>

        <Text style={[typography.metadata, styles.footnote, { color: colors.textTertiary }]}>
          支持首页、主题、节点、用户与 World（v2ex.com / www / global / edge）。
        </Text>
      </ScrollView>
    </SafeScreen>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  content: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.xs,
    paddingBottom: 40,
  },
  stepRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.md,
    paddingVertical: 2,
  },
  stepBadge: {
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  stepBadgeText: {
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  stepTextWrap: {
    flex: 1,
    gap: 2,
  },
  stepTitle: {
    fontSize: 15,
    fontWeight: '500',
    lineHeight: 21,
    letterSpacing: -0.1,
  },
  actions: {
    marginTop: spacing.lg,
    gap: spacing.sm,
  },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    height: 46,
    borderRadius: radius.card,
  },
  primaryBtnText: {
    color: '#FFFFFF',
  },
  secondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    height: 46,
    borderRadius: radius.card,
    borderWidth: StyleSheet.hairlineWidth,
  },
  footnote: {
    marginTop: spacing.md,
    marginHorizontal: spacing.xs,
  },
});
