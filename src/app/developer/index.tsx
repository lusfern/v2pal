import { router } from 'expo-router';

import { HeaderToolbar } from '@/components/HeaderToolbar';
import { ProBadge } from '@/components/ProBadge';
import { SettingsNavRow, SettingsSection } from '@/components/settings/SettingsSectionUi';
import { DeveloperScreen } from '@/dev/DeveloperScreen';

export default function DeveloperOptionsScreen() {
  return (
    <>
      <HeaderToolbar
        placement="left"
        items={[
          {
            label: '返回',
            sfIcon: 'chevron.left',
            androidIcon: 'arrow-back',
            onPress: () => (router.canGoBack() ? router.back() : router.replace('/')),
          },
        ]}
      />
      <DeveloperScreen title="开发者选项">
        <SettingsSection title="界面预览">
          <SettingsNavRow
            icon="ribbon-outline"
            title="PRO 徽章预览"
            value={<ProBadge tier={5} />}
            accessibilityRole="button"
            accessibilityLabel="PRO 徽章预览"
            onPress={() => router.push('/developer/pro-badges')}
          />
        </SettingsSection>
      </DeveloperScreen>
    </>
  );
}
