import Constants from 'expo-constants';
import * as Haptics from '@/utils/haptics';
import { router } from 'expo-router';
import React, { Fragment, useState } from 'react';
import { ActivityIndicator, Alert, Linking, Platform, StyleSheet, Text } from 'react-native';

import {
  SettingsDivider,
  SettingsNavRow,
  SettingsSection,
} from '@/components/settings/SettingsSectionUi';
import {
  GOOGLE_PLAY_BETA_ENTRY_LABEL,
  GOOGLE_PLAY_BETA_TOPIC_ROUTE,
} from '@/constants/googlePlayBeta';
import {
  checkAndFetchOtaUpdate,
  getCurrentUpdateLabel,
  reloadToApplyUpdate,
} from '@/services/appUpdates';
import { useAppTheme } from '@/theme/ThemeProvider';
import { spacing, typography } from '@/theme/tokens';
import { openExternalUrl } from '@/utils/externalLink';
import { toastError, toastSuccess } from '@/utils/toast';

const REPOSITORY_URL = 'https://github.com/lusfern/v2pal';
const APP_STORE_REVIEW_URL = 'https://apps.apple.com/app/id6843578318?action=write-review';
const ABOUT_LINKS = [
  { title: '开源项目仓库', icon: 'logo-github', source: 'GitHub', url: REPOSITORY_URL },
  ...(Platform.OS === 'ios'
    ? [
        {
          title: '给 V2Pal 评分',
          icon: 'star-outline',
          source: 'App Store',
          url: APP_STORE_REVIEW_URL,
        } as const,
      ]
    : []),
] as const;

export function SettingsAboutSection() {
  const { colors } = useAppTheme();
  const appVersion = Constants.expoConfig?.version ?? '1.0.0';
  const currentUpdateLabel = getCurrentUpdateLabel();
  const [checkingUpdate, setCheckingUpdate] = useState(false);

  const handleCheckUpdate = async () => {
    if (checkingUpdate) return;
    void Haptics.selectionAsync();
    setCheckingUpdate(true);
    try {
      const outcome = await checkAndFetchOtaUpdate();
      if (outcome.status === 'downloaded') {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        Alert.alert('发现新版本', '最新更新已下载完成，是否立即重启应用生效？', [
          { text: '稍后重启', style: 'cancel' },
          {
            text: '立即重启',
            onPress: () => void reloadToApplyUpdate(),
          },
        ]);
      } else if (outcome.status === 'up_to_date') {
        toastSuccess('当前已是最新版本');
      } else {
        Alert.alert('暂无法检查更新', outcome.reason);
      }
    } catch (err) {
      toastError(err instanceof Error ? err.message : '检查更新失败，请稍后重试');
    } finally {
      setCheckingUpdate(false);
    }
  };

  return (
    <>
      <SettingsSection title="关于">
        <SettingsNavRow
          icon="compass-outline"
          title="新手引导"
          value="重新配置"
          onPress={() => {
            void Haptics.selectionAsync();
            router.push({ pathname: '/onboarding', params: { source: 'settings' } });
          }}
        />

        {ABOUT_LINKS.map(({ title, icon, source, url }) => (
          <Fragment key={url}>
            <SettingsDivider />
            <SettingsNavRow
              icon={icon}
              title={title}
              value={source}
              trailingIcon="open-outline"
              accessibilityRole="link"
              accessibilityLabel={`${title}，${source}`}
              onPress={() => {
                void Haptics.selectionAsync();
                if (url === APP_STORE_REVIEW_URL) {
                  void Linking.openURL(url).catch(() => toastError('无法打开 App Store'));
                  return;
                }
                void openExternalUrl(url);
              }}
            />
          </Fragment>
        ))}

        <SettingsDivider />

        <SettingsNavRow
          icon="lock-closed-outline"
          title="隐私政策"
          onPress={() => {
            void Haptics.selectionAsync();
            router.push({ pathname: '/legal', params: { tab: 'privacy' } });
          }}
        />

        <SettingsDivider />

        <SettingsNavRow
          icon="document-text-outline"
          title="用户协议与社区规范"
          onPress={() => {
            void Haptics.selectionAsync();
            router.push({ pathname: '/legal', params: { tab: 'terms' } });
          }}
        />

        {Platform.OS === 'android' ? (
          <>
            <SettingsDivider />
            <SettingsNavRow
              icon="logo-google-playstore"
              title={GOOGLE_PLAY_BETA_ENTRY_LABEL}
              value="加入内测"
              onPress={() => {
                void Haptics.selectionAsync();
                router.push(GOOGLE_PLAY_BETA_TOPIC_ROUTE);
              }}
            />
            <SettingsDivider />
            <SettingsNavRow
              icon="cloud-download-outline"
              title="检查更新"
              disabled={checkingUpdate}
              dimWhenDisabled
              trailing={
                checkingUpdate ? <ActivityIndicator size="small" color={colors.brand} /> : undefined
              }
              onPress={() => void handleCheckUpdate()}
            />
          </>
        ) : null}

        <SettingsDivider />

        <SettingsNavRow
          icon="information-circle-outline"
          title="当前版本"
          value={`v${appVersion}${currentUpdateLabel ? ` (${currentUpdateLabel})` : ''}`}
          trailingIcon={null}
        />
      </SettingsSection>

      <Text style={[typography.metadata, styles.disclaimerText, { color: colors.textTertiary }]}>
        V2Pal 是独立的非官方第三方 V2EX 社区客户端，与 V2EX 官方无隶属关系。
      </Text>
    </>
  );
}

const styles = StyleSheet.create({
  disclaimerText: {
    textAlign: 'center',
    marginTop: spacing.lg,
    paddingHorizontal: spacing.md,
    lineHeight: 18,
  },
});
