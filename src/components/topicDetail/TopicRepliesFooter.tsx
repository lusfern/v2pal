import Ionicons from '@react-native-vector-icons/ionicons';
import React from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, View } from 'react-native';

import { ListFooter } from '@/components/ListFooter';
import { ReplyListSkeleton } from '@/components/ReplyListSkeleton';
import type { ReplySortOrder } from '@/api/replySortUtils';
import type { TopicBottomRefreshState } from '@/hooks/useTopicReplyRefresh';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing, typography } from '@/theme/tokens';

interface TopicRepliesFooterProps {
  isLoadingMore: boolean;
  hasMore: boolean;
  hasItems: boolean;
  hasError: boolean;
  pullUpReady: boolean;
  bottomRefreshState: TopicBottomRefreshState;
  sortOrder?: ReplySortOrder;
  onRetryError: () => void;
  onManualRefresh: () => void;
}

export function TopicRepliesFooter({
  isLoadingMore,
  hasMore,
  hasItems,
  hasError,
  pullUpReady,
  bottomRefreshState,
  sortOrder = 'default',
  onRetryError,
  onManualRefresh,
}: TopicRepliesFooterProps) {
  const { colors } = useAppTheme();

  if (isLoadingMore) {
    return <ReplyListSkeleton count={2} accessibilityLabel="正在加载更多回复" />;
  }

  if (hasError) {
    return (
      <ListFooter
        isLoadingMore={false}
        hasMore={false}
        hasItems={hasItems}
        actionLabel="加载失败，点击刷新"
        onAction={onRetryError}
      />
    );
  }

  if (hasMore || !hasItems) {
    return null;
  }

  if (sortOrder === 'latest') {
    return (
      <View style={styles.container}>
        <Text style={[typography.metadata, { color: colors.textTertiary }]}>— 已加载全部回复 —</Text>
      </View>
    );
  }

  if (bottomRefreshState.kind === 'checking' && bottomRefreshState.source === 'manual') {
    return (
      <View style={styles.container}>
        <ActivityIndicator size="small" color={colors.brand} />
        <Text style={[typography.metadata, { color: colors.textTertiary }]}>正在检查新回复...</Text>
      </View>
    );
  }

  if (pullUpReady) {
    return (
      <View style={styles.container}>
        <Ionicons name="arrow-up-circle" size={16} color={colors.brand} />
        <Text style={[typography.metadata, styles.readyText, { color: colors.brand }]}>
          松开检查新回复
        </Text>
      </View>
    );
  }

  if (bottomRefreshState.kind === 'updated') {
    return (
      <View style={styles.container}>
        <Ionicons name="checkmark-circle" size={15} color={colors.brand} />
        <Text style={[typography.metadata, styles.readyText, { color: colors.brand }]}>
          已加载 {bottomRefreshState.count} 条新回复
        </Text>
      </View>
    );
  }

  if (bottomRefreshState.kind === 'upToDate') {
    return (
      <View style={styles.container}>
        <Text style={[typography.metadata, { color: colors.textTertiary }]}>— 已是最新回复 —</Text>
      </View>
    );
  }

  if (bottomRefreshState.kind === 'error') {
    return (
      <View style={styles.container}>
        <Pressable
          onPress={onManualRefresh}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel="检查新回复失败，点击重试"
          style={({ pressed }) => [
            styles.interactiveHint,
            {
              backgroundColor: pressed ? colors.surface2 : 'transparent',
              opacity: pressed ? 0.8 : 1,
            },
          ]}
        >
          <Ionicons name="refresh-outline" size={14} color={colors.brand} />
          <Text style={[typography.metadata, { color: colors.brand }]}>检查失败，点击重试</Text>
        </Pressable>
      </View>
    );
  }

  const idleHint =
    Platform.OS === 'ios' ? '已加载全部回复 · 上拉或点击刷新' : '已加载全部回复 · 点击检查新回复';

  return (
    <View style={styles.container}>
      <Pressable
        onPress={onManualRefresh}
        hitSlop={8}
        accessibilityRole="button"
        accessibilityLabel="检查新回复"
        style={({ pressed }) => [
          styles.interactiveHint,
          {
            backgroundColor: pressed ? colors.surface2 : 'transparent',
            opacity: pressed ? 0.72 : 1,
          },
        ]}
      >
        <Ionicons name="refresh-outline" size={13} color={colors.textTertiary} />
        <Text style={[typography.metadata, { color: colors.textTertiary }]}>{idleHint}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    paddingVertical: spacing.lg,
  },
  readyText: {
    fontWeight: '600',
  },
  interactiveHint: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    borderRadius: radius.pill,
  },
});
