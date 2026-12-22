import { router, Stack } from 'expo-router';
import React from 'react';
import { Platform, ScrollView, StyleSheet, Text, View } from 'react-native';

import { AppIconPicker } from '@/components/app-icon-picker';
import { HeaderToolbar } from '@/components/HeaderToolbar';
import { SafeScreen } from '@/components/SafeScreen';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing, typography } from '@/theme/tokens';

export default function AppIconScreen() {
  const { colors } = useAppTheme();

  return (
    <SafeScreen>
      <Stack.Screen options={{ title: '应用图标' }} />
      {Platform.OS === 'ios' ? (
        <HeaderToolbar
          placement="right"
          items={[
            {
              key: 'close',
              label: '完成',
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
        {Platform.OS === 'android' ? (
          <Text style={[typography.navTitle, styles.sheetTitle, { color: colors.textPrimary }]}>
            应用图标
          </Text>
        ) : null}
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
    paddingHorizontal: spacing.lg,
    paddingTop: Platform.OS === 'android' ? spacing.xl : spacing.sm,
    paddingBottom: spacing.xl,
  },
  sheetTitle: {
    marginBottom: spacing.md,
    textAlign: 'center',
  },
  card: {
    borderRadius: radius.card,
    padding: spacing.lg,
  },
});
