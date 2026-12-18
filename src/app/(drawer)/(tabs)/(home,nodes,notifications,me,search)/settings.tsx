import * as Haptics from 'expo-haptics';
import { router, Stack } from 'expo-router';
import { ScrollView, StyleSheet } from 'react-native';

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
import { ThemeColorDot } from '@/components/ThemeColorDot';
import { useAppTheme } from '@/theme/ThemeProvider';
import { spacing } from '@/theme/tokens';

export default function SettingsScreen() {
  const { colors } = useAppTheme();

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
            icon="home-outline"
            title="首页设置"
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
        </SettingsSection>

        <SettingsFeaturesSection />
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
