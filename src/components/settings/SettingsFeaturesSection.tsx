import Ionicons from '@react-native-vector-icons/ionicons';
import { router, useFocusEffect, type Href } from 'expo-router';
import React, { useCallback, useMemo, useState } from 'react';
import { Platform, StyleSheet, Switch, Text, View } from 'react-native';

import { ENABLE_IMAGE_UPLOAD } from '@/api';
import { PreferenceOptions } from '@/components/PersonalizationScreen';
import {
  SettingsDivider,
  SettingsNavRow,
  SettingsSection,
} from '@/components/settings/SettingsSectionUi';
import {
  formatImageServiceStatusLabel,
  formatImgurStatusLabel,
  formatNotifySummaryLabel,
} from '@/components/settings/settingsSummaryUtils';
import { useAutoCheckinPreference } from '@/services/autoCheckin';
import { useNotificationPreferences } from '@/services/backgroundNotifications';
import { useAuth } from '@/store/AuthProvider';
import { useImageService } from '@/store/ImageServiceProvider';
import { useImgurConfig } from '@/store/ImgurProvider';
import { useUploadedImages } from '@/store/UploadedImagesProvider';
import { useAppTheme, type ExternalLinkMode } from '@/theme/ThemeProvider';
import { spacing, typography } from '@/theme/tokens';
import * as Haptics from '@/utils/haptics';
import { showActionMenu } from '@/utils/moderationActions';
import { getNodeTopicsWidgetDefaultNode } from '@/widgets/syncNodeTopicsWidget';

const linkOptions: [ExternalLinkMode, string][] = [
  ['in_app', '内置浏览器'],
  ['external', '外置浏览器'],
];

export function SettingsFeaturesSection() {
  const { colors, externalLinkMode, setExternalLinkMode } = useAppTheme();
  const { hasWebSession } = useAuth();
  const {
    enabled: imageServiceEnabled,
    useCustomServer: imageServiceCustom,
    urlTemplate: imageServiceUrl,
    hasBuiltInService: imageServiceHasBuiltIn,
  } = useImageService();
  const { hasCustomClientId: imgurCustomConfigured, hasDefaultClientIds: imgurHasDefaults } =
    useImgurConfig();
  const { items: uploadedGalleryItems } = useUploadedImages();
  const { enabled: autoCheckinEnabled, setEnabled: setAutoCheckinEnabled } =
    useAutoCheckinPreference();
  const { preferences: notifyPrefs } = useNotificationPreferences();

  const [androidWidgetNodeTitle, setAndroidWidgetNodeTitle] = useState('程序员');

  useFocusEffect(
    useCallback(() => {
      if (Platform.OS !== 'android') return;
      let cancelled = false;
      void getNodeTopicsWidgetDefaultNode().then(({ nodeTitle }) => {
        if (!cancelled) {
          setAndroidWidgetNodeTitle(nodeTitle);
        }
      });
      return () => {
        cancelled = true;
      };
    }, []),
  );

  const notifySummaryLabel = useMemo(() => formatNotifySummaryLabel(notifyPrefs), [notifyPrefs]);

  const imageServiceStatusLabel = formatImageServiceStatusLabel({
    enabled: imageServiceEnabled,
    useCustomServer: imageServiceCustom,
    urlTemplate: imageServiceUrl,
    hasBuiltInService: imageServiceHasBuiltIn,
  });

  const imgurStatusLabel = formatImgurStatusLabel({
    hasCustomClientId: imgurCustomConfigured,
    hasDefaultClientIds: imgurHasDefaults,
  });

  const handleToggleAutoCheckin = async (nextValue: boolean) => {
    void Haptics.selectionAsync();
    await setAutoCheckinEnabled(nextValue);
  };

  return (
    <SettingsSection title="功能与服务">
      <View style={styles.switchRow}>
        <Ionicons name="calendar-outline" size={18} color={colors.textSecondary} />
        <View style={styles.switchMeta}>
          <Text style={[typography.body, { color: colors.textPrimary }]}>自动签到</Text>
          <Text style={[typography.metadata, { color: colors.textTertiary }]}>
            {hasWebSession
              ? '每日 08:00 后自动领取登录铜币'
              : '每日 08:00 后自动领取铜币，需先网页登录'}
          </Text>
        </View>
        <Switch
          value={autoCheckinEnabled}
          onValueChange={(val) => void handleToggleAutoCheckin(val)}
          trackColor={{ false: colors.surface2, true: colors.brand }}
          ios_backgroundColor={colors.surface2}
        />
      </View>

      {Platform.OS !== 'web' ? (
        <>
          <SettingsDivider />
          <SettingsNavRow
            icon="notifications-outline"
            title="消息通知"
            value={notifySummaryLabel}
            onPress={() => {
              void Haptics.selectionAsync();
              router.push('/notification-settings');
            }}
          />
        </>
      ) : null}

      {Platform.OS === 'android' ? (
        <>
          <SettingsDivider />
          <SettingsNavRow
            icon="grid-outline"
            title="节点小组件"
            value={androidWidgetNodeTitle}
            onPress={() => {
              void Haptics.selectionAsync();
              router.push('/node-widget-config');
            }}
          />
        </>
      ) : null}

      <SettingsDivider />

      {Platform.OS === 'web' ? (
        <PreferenceOptions
          title="外链打开方式"
          colors={colors}
          options={linkOptions}
          value={externalLinkMode}
          onChange={setExternalLinkMode}
        />
      ) : (
        <SettingsNavRow
          icon="globe-outline"
          title="外链打开方式"
          value={linkOptions.find(([mode]) => mode === externalLinkMode)?.[1]}
          accessibilityRole="button"
          onPress={() => {
            void Haptics.selectionAsync();
            showActionMenu(
              '外链打开方式',
              undefined,
              linkOptions.map(([mode, label]) => ({
                label: mode === externalLinkMode ? `✓ ${label}` : label,
                onPress: () => setExternalLinkMode(mode),
              })),
            );
          }}
        />
      )}
      <SettingsDivider />

      <SettingsNavRow
        icon="sparkles-outline"
        title="生图服务"
        value={imageServiceStatusLabel}
        onPress={() => {
          void Haptics.selectionAsync();
          router.push('/image-service');
        }}
      />

      {ENABLE_IMAGE_UPLOAD ? (
        <>
          <SettingsDivider />
          <SettingsNavRow
            icon="cloud-upload-outline"
            title="Imgur 图床"
            value={imgurStatusLabel}
            onPress={() => {
              void Haptics.selectionAsync();
              router.push('/imgur-config');
            }}
          />
        </>
      ) : null}

      {ENABLE_IMAGE_UPLOAD || uploadedGalleryItems.length > 0 ? (
        <>
          <SettingsDivider />
          <SettingsNavRow
            icon="images-outline"
            title="已上传图库"
            value={uploadedGalleryItems.length > 0 ? `${uploadedGalleryItems.length} 张` : '暂无'}
            onPress={() => {
              void Haptics.selectionAsync();
              router.push('/uploaded-images' as Href);
            }}
          />
        </>
      ) : null}
    </SettingsSection>
  );
}

const styles = StyleSheet.create({
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: 2,
  },
  switchMeta: {
    flex: 1,
    gap: 2,
  },
});
