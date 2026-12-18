import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { Switch, View } from 'react-native';

import {
  PersonalizationScreen,
  personalizationStyles as shared,
} from '@/components/PersonalizationScreen';
import { SettingsDivider, SettingsNavRow } from '@/components/settings/SettingsSectionUi';
import { useAppTheme } from '@/theme/ThemeProvider';

export default function HomeSettingsScreen() {
  const { colors, showHotTopics, setShowHotTopics } = useAppTheme();

  return (
    <PersonalizationScreen colors={colors}>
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
          icon="options-outline"
          title="编辑首页标签"
          onPress={() => {
            void Haptics.selectionAsync();
            router.push('/edit-tabs');
          }}
        />
      </View>
    </PersonalizationScreen>
  );
}
