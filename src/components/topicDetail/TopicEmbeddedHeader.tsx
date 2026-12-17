import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useAppTheme } from '@/theme/ThemeProvider';
import { spacing } from '@/theme/tokens';

interface TopicEmbeddedHeaderProps {
  topicId: number;
  nodeTitle?: string;
  showEmbeddedBack: boolean;
  onEmbeddedBack?: () => void;
  embeddedBackLabel?: string;
  embeddedSinglePane: boolean;
  isTopicModerated: boolean;
  onTopicMore: () => void;
  children: React.ReactNode;
}

export function TopicEmbeddedHeader({
  topicId,
  nodeTitle,
  showEmbeddedBack,
  onEmbeddedBack,
  embeddedBackLabel,
  embeddedSinglePane,
  isTopicModerated,
  onTopicMore,
  children,
}: TopicEmbeddedHeaderProps) {
  const { colors, typography } = useAppTheme();

  return (
    <View style={[styles.embeddedRoot, { backgroundColor: colors.canvas }]}>
      <View
        style={[
          styles.embeddedHeader,
          { backgroundColor: colors.card, borderBottomColor: colors.divider },
        ]}
      >
        {showEmbeddedBack && onEmbeddedBack ? (
          <Pressable
            hitSlop={8}
            onPress={() => {
              void Haptics.selectionAsync();
              onEmbeddedBack();
            }}
            accessibilityRole="button"
            accessibilityLabel={`返回${embeddedBackLabel || ''}`}
            style={({ pressed }) => [styles.embeddedBackBtn, pressed && { opacity: 0.65 }]}
          >
            <Ionicons name="chevron-back" size={20} color={colors.brand} />
            <Text
              style={[typography.body, styles.embeddedBackText, { color: colors.brand }]}
              numberOfLines={1}
            >
              {embeddedBackLabel || '返回'}
            </Text>
          </Pressable>
        ) : null}
        <Text
          style={[typography.navTitle, styles.embeddedTitle, { color: colors.textPrimary }]}
          numberOfLines={1}
        >
          {nodeTitle || '主题详情'}
        </Text>
        <View style={styles.embeddedActions}>
          {!embeddedSinglePane ? (
            <Pressable
              hitSlop={8}
              onPress={() => {
                void Haptics.selectionAsync();
                router.push({ pathname: '/topic/[id]', params: { id: String(topicId) } });
              }}
              accessibilityRole="button"
              accessibilityLabel="全屏阅读"
              style={({ pressed }) => [styles.embeddedActionBtn, pressed && { opacity: 0.65 }]}
            >
              <Ionicons name="expand-outline" size={18} color={colors.textSecondary} />
            </Pressable>
          ) : null}
          {!isTopicModerated ? (
            <Pressable
              hitSlop={8}
              onPress={() => {
                void Haptics.selectionAsync();
                onTopicMore();
              }}
              accessibilityRole="button"
              accessibilityLabel="更多操作"
              style={({ pressed }) => [styles.embeddedActionBtn, pressed && { opacity: 0.65 }]}
            >
              <Ionicons name="ellipsis-horizontal-circle" size={20} color={colors.textPrimary} />
            </Pressable>
          ) : null}
        </View>
      </View>
      <View style={styles.embeddedBody}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  embeddedRoot: {
    flex: 1,
  },
  embeddedHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 44,
    paddingLeft: spacing.md,
    paddingRight: spacing.xs,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: spacing.xs,
  },
  embeddedBackBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 6,
    paddingRight: 4,
    maxWidth: 120,
  },
  embeddedBackText: {
    fontWeight: '500',
  },
  embeddedTitle: {
    flex: 1,
    paddingLeft: spacing.xs,
  },
  embeddedActions: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  embeddedActionBtn: {
    width: 38,
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
  },
  embeddedBody: {
    flex: 1,
  },
});
