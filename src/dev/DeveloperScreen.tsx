import { Stack } from 'expo-router';
import type { ReactNode } from 'react';
import { ScrollView, StyleSheet } from 'react-native';

import { SafeScreen } from '@/components/SafeScreen';
import { spacing } from '@/theme/tokens';

export function DeveloperScreen({ title, children }: { title: string; children: ReactNode }) {
  return (
    <SafeScreen includeBottom>
      <Stack.Screen options={{ title, headerBackButtonDisplayMode: 'minimal' }} />
      <ScrollView contentContainerStyle={styles.content} contentInsetAdjustmentBehavior="automatic">
        {children}
      </ScrollView>
    </SafeScreen>
  );
}

const styles = StyleSheet.create({
  content: {
    padding: spacing.lg,
    paddingBottom: spacing.xxl,
  },
});
