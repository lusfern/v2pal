import { Stack } from 'expo-router';
import React from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { AppIconPicker } from '@/components/app-icon-picker';
import { SafeScreen } from '@/components/SafeScreen';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing } from '@/theme/tokens';

export default function AppIconScreen() {
  const { colors } = useAppTheme();

  return (
    <SafeScreen>
      <Stack.Screen options={{ title: '应用图标' }} />
      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.content}
        contentInsetAdjustmentBehavior="automatic"
      >
        <View style={[styles.card, { backgroundColor: colors.card }]}>
          <AppIconPicker />
        </View>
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
  card: {
    borderRadius: radius.card,
    padding: spacing.lg,
  },
});
