import Ionicons, { type IoniconsIconName } from '@react-native-vector-icons/ionicons';
import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing, typography } from '@/theme/tokens';

interface EmptyStateProps {
  icon?: IoniconsIconName;
  title: string;
  description?: string;
  actionLabel?: string;
  onAction?: () => void;
  loading?: boolean;
  align?: 'center' | 'top';
}

export function EmptyState({
  icon = 'albums-outline',
  title,
  description,
  actionLabel,
  onAction,
  loading = false,
  align = 'center',
}: EmptyStateProps) {
  const { colors } = useAppTheme();
  const containerStyle = align === 'top' ? styles.topContainer : styles.container;

  if (loading) {
    return (
      <View style={containerStyle}>
        <ActivityIndicator size="small" color={colors.brand} />
        <Text style={[typography.metadata, { color: colors.textSecondary, marginTop: spacing.sm }]}>
          {title}
        </Text>
      </View>
    );
  }

  return (
    <View style={containerStyle}>
      <View style={[styles.iconCircle, { backgroundColor: colors.surface2 }]}>
        <Ionicons name={icon} size={28} color={colors.textSecondary} />
      </View>
      <Text style={[typography.navTitle, styles.title, { color: colors.textPrimary }]}>
        {title}
      </Text>
      {description ? (
        <Text style={[typography.body, styles.desc, { color: colors.textSecondary }]}>
          {description}
        </Text>
      ) : null}
      {actionLabel && onAction ? (
        <Pressable
          onPress={onAction}
          style={({ pressed }) => [
            styles.button,
            { backgroundColor: pressed ? colors.brandPressed : colors.brand },
          ]}
        >
          <Text style={[typography.button, styles.buttonText]}>{actionLabel}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
    paddingVertical: 56,
  },
  topContainer: {
    alignItems: 'center',
    justifyContent: 'flex-start',
    paddingHorizontal: 32,
    paddingTop: 32,
    paddingBottom: 24,
  },
  iconCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.md,
  },
  title: {
    textAlign: 'center',
  },
  desc: {
    textAlign: 'center',
    marginTop: spacing.xs,
  },
  button: {
    marginTop: spacing.lg,
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: radius.pill,
  },
  buttonText: {
    color: '#FFFFFF',
  },
});
