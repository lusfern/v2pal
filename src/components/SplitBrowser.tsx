import { Stack } from 'expo-router';
import React from 'react';
import { StyleSheet, View } from 'react-native';

import { SafeScreen } from '@/components/SafeScreen';
import { SplitDetailPlaceholder } from '@/components/SplitDetailPlaceholder';
import { useHeaderlessScreenOptions } from '@/hooks/useHeaderlessScreenOptions';
import { useAppTheme } from '@/theme/ThemeProvider';

export interface SplitBrowserProps {
  tab: 'home' | 'nodes';
  split: boolean;
  primaryWidth: number;
  primary: React.ReactElement;
  children: React.ReactElement | null;
}

export function SplitBrowser({ tab, split, primaryWidth, primary, children }: SplitBrowserProps) {
  const { colors } = useAppTheme();
  const screenOptions = useHeaderlessScreenOptions(tab === 'home' ? '首页' : '节点');
  return (
    <SafeScreen includeTop fullWidth={split} style={{ backgroundColor: colors.card }}>
      <Stack.Screen options={screenOptions} />
      <View style={[styles.row, { backgroundColor: colors.canvas }]}>
        <View
          style={
            split
              ? {
                  width: primaryWidth,
                  borderRightWidth: StyleSheet.hairlineWidth,
                  borderRightColor: colors.divider,
                }
              : children
                ? styles.hidden
                : styles.fill
          }
        >
          {primary}
        </View>
        <View style={split || children ? styles.fill : styles.hidden}>
          {children ?? (split ? <SplitDetailPlaceholder tab={tab} /> : null)}
        </View>
      </View>
    </SafeScreen>
  );
}

const styles = StyleSheet.create({
  row: { flex: 1, flexDirection: 'row' },
  fill: { flex: 1 },
  hidden: { display: 'none' },
});
