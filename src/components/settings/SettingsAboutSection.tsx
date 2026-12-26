import Ionicons from '@react-native-vector-icons/ionicons';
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
  checkAndroidAppUpdates,
  formatGitHubReleaseNotes,
  GOOGLE_PLAY_MARKET_URL,
  GOOGLE_PLAY_WEB_URL,
  shouldShowGooglePlayBetaEntry,
  startGooglePlayUpdate,
} from '@/services/androidAppUpdates';
import { getCurrentUpdateLabel, reloadToApplyUpdate } from '@/services/appUpdates';
import {
  APP_STORE_REVIEW_URL,
  APP_STORE_WEB_URL,
  checkIosAppUpdates,
  formatAppStoreReleaseNotes,
  openAppStoreProductPage,
} from '@/services/iosAppUpdates';
import { useAppTheme } from '@/theme/ThemeProvider';
import { spacing, typography } from '@/theme/tokens';
import { openExternalUrl } from '@/utils/externalLink';
import { toastError, toastSuccess } from '@/utils/toast';

const REPOSITORY_URL = 'https://github.com/lusfern/v2pal';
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
  const showGooglePlayBetaEntry = shouldShowGooglePlayBetaEntry();
  const [checkingUpdate, setCheckingUpdate] = useState(false);

  const openGooglePlayListing = () => {
    void Linking.openURL(GOOGLE_PLAY_MARKET_URL).catch(() => openExternalUrl(GOOGLE_PLAY_WEB_URL));
  };

  const openAppStoreListing = (webUrl: string = APP_STORE_WEB_URL) => {
    void openAppStoreProductPage(webUrl, {
      openWebFallback: (url) => openExternalUrl(url),
    }).catch(() => toastError('无法打开 App Store'));
  };

  const handleCheckIosUpdate = async () => {
    const outcome = await checkIosAppUpdates(appVersion);
    if (outcome.status === 'available') {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      Alert.alert(
        `发现新版本 v${outcome.version}`,
        formatAppStoreReleaseNotes(outcome.releaseNotes),
        [
          { text: '稍后再说', style: 'cancel' },
          {
            text: '前往 App Store',
            onPress: () => openAppStoreListing(outcome.webUrl),
          },
        ],
      );
    } else if (outcome.status === 'up_to_date') {
      toastSuccess('当前已是最新版本');
    } else if (outcome.status === 'incompatible_os') {
      Alert.alert(
        '当前系统暂不支持新版本',
        `App Store 最新版本为 v${outcome.version}，需要 iOS ${outcome.minimumOsVersion} 或更高版本。`,
      );
    } else if (outcome.status === 'unsupported') {
      Alert.alert('暂无法检查更新', outcome.reason);
    } else {
      Alert.alert('暂无法检查更新', outcome.reason, [
        { text: '知道了', style: 'cancel' },
        {
          text: '前往 App Store',
          onPress: () => openAppStoreListing(outcome.fallbackUrl),
        },
      ]);
    }
  };

  const handleCheckUpdate = async () => {
    if (checkingUpdate) return;
    void Haptics.selectionAsync();
    setCheckingUpdate(true);
    try {
      if (Platform.OS === 'ios') {
        await handleCheckIosUpdate();
        return;
      }

      const outcome = await checkAndroidAppUpdates(appVersion);
      if (outcome.status === 'play_update_available') {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        Alert.alert(
          '发现新版本',
          outcome.downloaded
            ? 'Google Play 新版本已下载完成，是否立即安装？'
            : 'Google Play 有新版本可用，是否立即更新？',
          [
            { text: '稍后再说', style: 'cancel' },
            {
              text: outcome.downloaded ? '立即安装' : '立即更新',
              onPress: () => {
                void startGooglePlayUpdate().then((result) => {
                  if (result === 'failed' || result === 'unavailable') {
                    openGooglePlayListing();
                  }
                });
              },
            },
          ],
        );
      } else if (outcome.status === 'github_update_available') {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        const hasDirectApk = outcome.downloadUrl !== outcome.releaseUrl;
        Alert.alert(
          `发现新版本 v${outcome.version}`,
          formatGitHubReleaseNotes(outcome.notes),
          hasDirectApk
            ? [
                { text: '稍后再说', style: 'cancel' },
                {
                  text: '查看发布页',
                  onPress: () => void openExternalUrl(outcome.releaseUrl),
                },
                {
                  text: '下载 APK',
                  onPress: () => {
                    void Linking.openURL(outcome.downloadUrl).catch(() =>
                      openExternalUrl(outcome.releaseUrl),
                    );
                  },
                },
              ]
            : [
                { text: '稍后再说', style: 'cancel' },
                {
                  text: '前往下载',
                  onPress: () => void openExternalUrl(outcome.releaseUrl),
                },
              ],
        );
      } else if (outcome.status === 'ota_downloaded') {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        Alert.alert('发现新版本', '最新热更新已下载完成，是否立即重启应用生效？', [
          { text: '稍后重启', style: 'cancel' },
          {
            text: '立即重启',
            onPress: () => void reloadToApplyUpdate(),
          },
        ]);
      } else if (outcome.status === 'up_to_date') {
        toastSuccess('当前已是最新版本');
      } else if (outcome.status === 'native_check_failed') {
        const isPlay = outcome.channel === 'play';
        Alert.alert(
          '暂无法检查安装包更新',
          isPlay
            ? '当前热更新已是最新，但无法连接 Google Play 检查新版本。'
            : '当前热更新已是最新，但无法连接 GitHub 检查新版本。',
          [
            { text: '知道了', style: 'cancel' },
            {
              text: isPlay ? '打开 Google Play' : '打开 GitHub Releases',
              onPress: () => {
                if (isPlay) {
                  openGooglePlayListing();
                } else {
                  void openExternalUrl(outcome.fallbackUrl);
                }
              },
            },
          ],
        );
      } else if (outcome.status === 'unsupported') {
        Alert.alert('暂无法检查更新', outcome.reason);
      } else {
        toastError(outcome.reason);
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

        {showGooglePlayBetaEntry ? (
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
          </>
        ) : null}

        {Platform.OS === 'android' ? (
          <>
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
          disabled={Platform.OS === 'ios' ? checkingUpdate : undefined}
          dimWhenDisabled={Platform.OS === 'ios'}
          accessibilityRole={Platform.OS === 'ios' ? 'button' : undefined}
          accessibilityLabel={
            Platform.OS === 'ios' ? `当前版本 v${appVersion}，点击检查更新` : undefined
          }
          trailing={
            Platform.OS === 'ios' ? (
              checkingUpdate ? (
                <ActivityIndicator size="small" color={colors.brand} />
              ) : (
                <Ionicons name="refresh-outline" size={15} color={colors.textTertiary} />
              )
            ) : undefined
          }
          trailingIcon={null}
          onPress={Platform.OS === 'ios' ? () => void handleCheckUpdate() : undefined}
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
