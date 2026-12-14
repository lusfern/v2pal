import Ionicons from '@react-native-vector-icons/ionicons';
import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing, typography } from '@/theme/tokens';

interface ListFooterProps {
  isLoadingMore: boolean;
  hasMore: boolean;
  hasItems: boolean;
  endLabel?: string;
  actionLabel?: string;
  onAction?: () => void;
  loadingComponent?: React.ReactNode;
}

export function ListFooter({
  isLoadingMore,
  hasMore,
  hasItems,
  endLabel = '已加载全部内容',
  actionLabel,
  onAction,
  loadingComponent,
}: ListFooterProps) {
  const { colors, typography: appTypography } = useAppTheme();

  if (isLoadingMore) {
    if (loadingComponent !== undefined) {
      return <>{loadingComponent}</>;
    }
    return (
      <View style={styles.container}>
        <ActivityIndicator size="small" color={colors.brand} />
        <Text style={[typography.metadata, { color: colors.textTertiary }]}>正在加载更多...</Text>
      </View>
    );
  }

  if (!hasMore && hasItems) {
    if (actionLabel && onAction) {
      return (
        <View style={styles.container}>
          <Pressable
            onPress={onAction}
            hitSlop={6}
            accessibilityRole="button"
            accessibilityLabel={actionLabel}
            style={({ pressed }) => [
              styles.actionButton,
              {
                borderColor: colors.divider,
                backgroundColor: pressed ? colors.surface2 : colors.card,
                opacity: pressed ? 0.85 : 1,
              },
            ]}
          >
            <Text style={[appTypography.metadata, styles.actionText, { color: colors.brand }]}>
              {actionLabel}
            </Text>
            <Ionicons name="arrow-forward" size={14} color={colors.brand} />
          </Pressable>
        </View>
      );
    }

    return (
      <View style={styles.container}>
        <Text style={[typography.metadata, { color: colors.textTertiary }]}>— {endLabel} —</Text>
      </View>
    );
  }

  return null;
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.lg,
  },
  actionButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.lg,
    paddingVertical: 10,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
  },
  actionText: {
    fontSize: 14,
    fontWeight: '600',
  },
});
