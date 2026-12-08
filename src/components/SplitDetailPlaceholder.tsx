import Ionicons from '@react-native-vector-icons/ionicons';
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing } from '@/theme/tokens';

const PLACEHOLDER_COPY = {
  home: {
    icon: 'reader-outline' as const,
    title: '选择一篇主题开始阅读',
    description: '在左侧帖子列表中点击任意主题，即可在此分屏查看正文与回复。',
  },
  nodes: {
    icon: 'grid-outline' as const,
    title: '选择一个节点浏览主题',
    description: '在左侧节点列表中点击任意节点，即可在此查看节点下的全部帖子。',
  },
};

interface SplitDetailPlaceholderProps {
  tab: 'home' | 'nodes';
}

export function SplitDetailPlaceholder({ tab }: SplitDetailPlaceholderProps) {
  const { colors, typography } = useAppTheme();
  const copy = PLACEHOLDER_COPY[tab];

  return (
    <View style={[styles.container, { backgroundColor: colors.canvas }]}>
      <View
        style={[
          styles.card,
          {
            backgroundColor: colors.card,
            borderColor: colors.divider,
          },
        ]}
      >
        <View style={[styles.iconWrap, { backgroundColor: `${colors.brand}14` }]}>
          <Ionicons name={copy.icon} size={30} color={colors.brand} />
        </View>
        <Text style={[typography.navTitle, styles.title, { color: colors.textPrimary }]}>
          {copy.title}
        </Text>
        <Text style={[typography.body, styles.description, { color: colors.textSecondary }]}>
          {copy.description}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xxl,
  },
  card: {
    width: '100%',
    maxWidth: 340,
    alignItems: 'center',
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.xxl,
    borderRadius: radius.card,
    borderWidth: StyleSheet.hairlineWidth,
    gap: spacing.sm,
  },
  iconWrap: {
    width: 60,
    height: 60,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.xs,
  },
  title: {
    textAlign: 'center',
  },
  description: {
    textAlign: 'center',
  },
});
