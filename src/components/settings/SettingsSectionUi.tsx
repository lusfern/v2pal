import Ionicons from '@react-native-vector-icons/ionicons';
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing, typography } from '@/theme/tokens';

export function SettingsSection({ title, children }: { title: string; children: React.ReactNode }) {
  const { colors } = useAppTheme();
  return (
    <>
      <Text
        style={[
          typography.sectionHeader,
          settingsSharedStyles.sectionTitle,
          { color: colors.textSecondary },
        ]}
      >
        {title}
      </Text>
      <View style={[settingsSharedStyles.card, { backgroundColor: colors.card }]}>{children}</View>
    </>
  );
}

export function SettingsDivider() {
  const { colors } = useAppTheme();
  return <View style={[settingsSharedStyles.divider, { backgroundColor: colors.divider }]} />;
}

interface SettingsNavRowProps {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  title: string;
  badge?: React.ReactNode;
  value?: React.ReactNode;
  trailing?: React.ReactNode;
  trailingIcon?: 'chevron-forward' | 'open-outline' | null;
  onPress?: () => void;
  disabled?: boolean;
  dimWhenDisabled?: boolean;
  accessibilityRole?: 'button' | 'link';
  accessibilityLabel?: string;
}

export function SettingsNavRow({
  icon,
  title,
  badge,
  value,
  trailing,
  trailingIcon = 'chevron-forward',
  onPress,
  disabled,
  dimWhenDisabled = false,
  accessibilityRole,
  accessibilityLabel,
}: SettingsNavRowProps) {
  const { colors } = useAppTheme();

  const inner = (
    <>
      <Ionicons name={icon} size={18} color={colors.textSecondary} />
      {badge ? (
        <View style={settingsSharedStyles.titleWithBadge}>
          <Text
            style={[typography.body, settingsSharedStyles.titleTextShrink, { color: colors.textPrimary }]}
            numberOfLines={1}
          >
            {title}
          </Text>
          {badge}
        </View>
      ) : (
        <Text style={[typography.body, { color: colors.textPrimary, flex: 1 }]}>{title}</Text>
      )}
      {typeof value === 'string' || typeof value === 'number' ? (
        <Text style={[typography.metadata, { color: colors.textSecondary }]}>{value}</Text>
      ) : (
        value
      )}
      {trailing !== undefined ? (
        trailing
      ) : trailingIcon ? (
        <Ionicons
          name={trailingIcon}
          size={trailingIcon === 'open-outline' ? 15 : 16}
          color={colors.textTertiary}
        />
      ) : null}
    </>
  );

  if (!onPress) {
    return <View style={settingsSharedStyles.actionRow}>{inner}</View>;
  }

  return (
    <Pressable
      disabled={disabled}
      onPress={onPress}
      accessibilityRole={accessibilityRole}
      accessibilityLabel={accessibilityLabel}
      style={({ pressed }) => [
        settingsSharedStyles.actionRow,
        { opacity: pressed || (dimWhenDisabled && disabled) ? 0.6 : 1 },
      ]}
    >
      {inner}
    </Pressable>
  );
}

export const settingsSharedStyles = StyleSheet.create({
  sectionTitle: {
    marginTop: spacing.md,
    marginBottom: spacing.sm,
    marginLeft: spacing.xs,
  },
  card: {
    borderRadius: radius.card,
    padding: spacing.lg,
    gap: spacing.md,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: 4,
  },
  titleWithBadge: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  titleTextShrink: {
    flexShrink: 1,
  },
});
