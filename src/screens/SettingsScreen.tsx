import * as Haptics from '@/utils/haptics';
import { router, Stack, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Platform, ScrollView, StyleSheet } from 'react-native';

import { activeEch, echAvailable, subscribeEchState } from '@/api/ech';
import {
  activeProxy,
  getProxyConfigSummary,
  proxyAvailable,
  subscribeProxyState,
} from '@/api/proxy';
import { NewFeatureBadge } from '@/components/NewFeatureBadge';
import { SafeScreen } from '@/components/SafeScreen';
import { SettingsAboutSection } from '@/components/settings/SettingsAboutSection';
import {
  SettingsAccountSection,
  SettingsLogoutButtons,
} from '@/components/settings/SettingsAccountSection';
import { SettingsDataSection } from '@/components/settings/SettingsDataSection';
import { SettingsFeaturesSection } from '@/components/settings/SettingsFeaturesSection';
import {
  SettingsDivider,
  SettingsNavRow,
  SettingsSection,
} from '@/components/settings/SettingsSectionUi';
import { formatReplySortSummaryLabel } from '@/components/settings/settingsSummaryUtils';
import { ThemeColorDot } from '@/components/ThemeColorDot';
import { useAppTheme } from '@/theme/ThemeProvider';
import { spacing } from '@/theme/tokens';
import { formatHomeHeaderActionsSummary } from '@/utils/homeHeaderActions';
import {
  markNewFeatureSeen,
  NEW_FEATURE_IDS,
  useNewFeatureBadge,
} from '@/utils/newFeatureBadges';
import { formatTabBarItemsSummary, isSearchTabPositionLocked } from '@/utils/tabBarConfig';

export default function SettingsScreen() {
  const { colors, homeHeaderActions, tabBarItems, replyDefaultSort, replySortScope } =
    useAppTheme();
  const showHomeHeaderActionsNew = useNewFeatureBadge(NEW_FEATURE_IDS.SETTINGS_HOME_HEADER_ACTIONS);
  const showTabBarNew = useNewFeatureBadge(NEW_FEATURE_IDS.SETTINGS_TAB_BAR);
  const [echOn, setEchOn] = useState(() => Boolean(activeEch()));
  const [proxyOn, setProxyOn] = useState(() => Boolean(activeProxy()));
  const [proxyScheme, setProxyScheme] = useState(() => getProxyConfigSummary().scheme);

  useEffect(() => {
    const unsubs: (() => void)[] = [];
    if (echAvailable) {
      const syncEch = () => setEchOn(Boolean(activeEch()));
      syncEch();
      unsubs.push(subscribeEchState(syncEch));
    }
    if (proxyAvailable) {
      const syncProxy = () => {
        setProxyOn(Boolean(activeProxy()));
        setProxyScheme(getProxyConfigSummary().scheme);
      };
      syncProxy();
      unsubs.push(subscribeProxyState(syncProxy));
    }
    return () => {
      unsubs.forEach((fn) => fn());
    };
  }, []);

  useFocusEffect(
    useCallback(() => {
      if (echAvailable) {
        setEchOn(Boolean(activeEch()));
      }
      if (proxyAvailable) {
        setProxyOn(Boolean(activeProxy()));
        setProxyScheme(getProxyConfigSummary().scheme);
      }
    }, []),
  );

  return (
    <SafeScreen>
      <Stack.Screen options={{ title: '设置' }} />
      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.content}
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
      >
        <SettingsAccountSection />

        <SettingsSection title="外观与个性化">
          <SettingsNavRow
            icon="color-palette-outline"
            title="主题个性化"
            value={<ThemeColorDot color={colors.brand} />}
            onPress={() => {
              void Haptics.selectionAsync();
              router.push('/appearance');
            }}
          />
          <SettingsDivider />
          <SettingsNavRow
            icon="options-outline"
            title="浏览与交互"
            value={formatReplySortSummaryLabel(replyDefaultSort, replySortScope)}
            onPress={() => {
              void Haptics.selectionAsync();
              router.push('/home-settings');
            }}
          />
          <SettingsDivider />
          <SettingsNavRow
            icon="book-outline"
            title="阅读与排版"
            onPress={() => {
              void Haptics.selectionAsync();
              router.push('/reading');
            }}
          />
          <SettingsDivider />
          <SettingsNavRow
            icon="apps-outline"
            title="右上角按钮"
            badge={showHomeHeaderActionsNew ? <NewFeatureBadge /> : undefined}
            value={formatHomeHeaderActionsSummary(homeHeaderActions)}
            onPress={() => {
              void Haptics.selectionAsync();
              markNewFeatureSeen(NEW_FEATURE_IDS.SETTINGS_HOME_HEADER_ACTIONS);
              router.push('/edit-home-actions');
            }}
          />
          <SettingsDivider />
          <SettingsNavRow
            icon="browsers-outline"
            title="底部导航栏"
            badge={showTabBarNew ? <NewFeatureBadge /> : undefined}
            value={formatTabBarItemsSummary(tabBarItems, {
              pinSearchLast: isSearchTabPositionLocked(Platform.OS),
            })}
            onPress={() => {
              void Haptics.selectionAsync();
              markNewFeatureSeen(NEW_FEATURE_IDS.SETTINGS_TAB_BAR);
              router.push('/edit-tab-bar');
            }}
          />
        </SettingsSection>

        <SettingsFeaturesSection />
        {(echAvailable || proxyAvailable) && (
          <SettingsSection title="网络配置">
            {echAvailable && (
              <SettingsNavRow
                icon="shield-checkmark-outline"
                title="ECH"
                value={echOn ? '已开启' : '已关闭'}
                onPress={() => {
                  void Haptics.selectionAsync();
                  router.push('/settings/ech');
                }}
              />
            )}
            {echAvailable && proxyAvailable && <SettingsDivider />}
            {proxyAvailable && (
              <SettingsNavRow
                icon="git-network-outline"
                title="网络代理"
                value={proxyOn ? `已开启 · ${proxyScheme.toUpperCase()}` : '已关闭'}
                onPress={() => {
                  void Haptics.selectionAsync();
                  router.push('/settings/proxy');
                }}
              />
            )}
          </SettingsSection>
        )}
        <SettingsDataSection />
        <SettingsAboutSection />
        <SettingsLogoutButtons />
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
});
