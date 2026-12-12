import { Stack } from 'expo-router';
import React from 'react';
import { StyleSheet, View } from 'react-native';

import { SafeScreen } from '@/components/SafeScreen';
import { SplitTabBar } from '@/components/SplitTabBar.android';
import { SplitDetailPlaceholder } from '@/components/SplitDetailPlaceholder';
import { useAppTheme } from '@/theme/ThemeProvider';

interface Props {
  tab: 'home' | 'nodes';
  split: boolean;
  primaryWidth: number;
  primary: React.ReactElement;
  children: React.ReactElement | null;
}

export function FoldableBrowser({ tab, split, primaryWidth, primary, children }: Props) {
  const { colors } = useAppTheme();
  // Keep both subtrees at stable positions through resize so the editor and lists survive.
  return (
    <SafeScreen includeTop style={{ backgroundColor: colors.card }}>
      <Stack.Screen options={{ title: tab === 'home' ? '首页' : '节点', headerShown: false }} />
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
          {split && <SplitTabBar active={tab} />}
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
