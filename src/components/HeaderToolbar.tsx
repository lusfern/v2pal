import Ionicons from '@react-native-vector-icons/ionicons';
import { Stack } from 'expo-router';
import React from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, View } from 'react-native';

import { useAppTheme } from '@/theme/ThemeProvider';
import { spacing } from '@/theme/tokens';

type StackButtonProps = React.ComponentProps<typeof Stack.Toolbar.Button>;
type IoniconName = React.ComponentProps<typeof Ionicons>['name'];

export interface ToolbarActionItem {
  key?: string;
  label: string;
  sfIcon?: StackButtonProps['icon'];
  androidIcon?: IoniconName;
  variant?: StackButtonProps['variant'];
  tintColor?: string;
  disabled?: boolean;
  loading?: boolean;
  accessibilityLabel?: string;
  iconSize?: number;
  onPress: () => void;
}

interface HeaderToolbarProps {
  placement: 'left' | 'right';
  items: ToolbarActionItem[];
  tintColor?: string;
  backgroundColor?: string;
}

function renderAndroidToolbarItem(
  item: ToolbarActionItem,
  colors: ReturnType<typeof useAppTheme>['colors'],
) {
  const isDone = item.variant === 'done' || item.variant === 'prominent';
  const resolvedColor =
    item.tintColor ??
    (isDone ? colors.brand : item.androidIcon ? colors.textPrimary : colors.textSecondary);
  const isDisabled = Boolean(item.disabled || item.loading);

  return (
    <Stack.Toolbar.View key={item.key ?? item.label}>
      <Pressable
        hitSlop={8}
        disabled={isDisabled}
        onPress={item.onPress}
        accessibilityRole="button"
        accessibilityLabel={item.accessibilityLabel ?? item.label}
        style={({ pressed }) => [
          item.androidIcon ? styles.iconButton : styles.textButton,
          item.disabled && styles.disabled,
          (pressed || item.loading) && !item.disabled && styles.pressed,
        ]}
      >
        {item.loading ? (
          <ActivityIndicator size="small" color={resolvedColor} />
        ) : item.androidIcon ? (
          <Ionicons name={item.androidIcon} size={item.iconSize ?? 22} color={resolvedColor} />
        ) : (
          <Text style={[styles.textLabel, isDone && styles.doneLabel, { color: resolvedColor }]}>
            {item.label}
          </Text>
        )}
      </Pressable>
    </Stack.Toolbar.View>
  );
}

function renderIosToolbarItem(
  item: ToolbarActionItem,
  colors: ReturnType<typeof useAppTheme>['colors'],
) {
  if (item.loading) {
    return (
      <Stack.Toolbar.View key={item.key ?? item.label}>
        <View style={styles.iconButton} accessibilityLabel={item.accessibilityLabel ?? item.label}>
          <ActivityIndicator size="small" color={item.tintColor ?? colors.textPrimary} />
        </View>
      </Stack.Toolbar.View>
    );
  }

  return (
    <Stack.Toolbar.Button
      key={item.key ?? item.label}
      icon={item.sfIcon}
      variant={item.variant}
      tintColor={item.tintColor}
      disabled={item.disabled}
      accessibilityLabel={item.accessibilityLabel ?? item.label}
      onPress={item.onPress}
    >
      {item.label}
    </Stack.Toolbar.Button>
  );
}

/**
 * 跨平台原生顶栏按钮组：
 * iOS 使用原生 Stack.Toolbar.Button（支持 SF Symbols 与 variant），
 * Android 使用 Stack.Toolbar.View + Ionicons / 文本按钮。
 */
export function HeaderToolbar({
  placement,
  items,
  tintColor,
  backgroundColor,
}: HeaderToolbarProps) {
  const { colors } = useAppTheme();

  return (
    <Stack.Toolbar placement={placement} tintColor={tintColor} backgroundColor={backgroundColor}>
      {items.map((item) =>
        Platform.OS === 'android'
          ? renderAndroidToolbarItem(item, colors)
          : renderIosToolbarItem(item, colors),
      )}
    </Stack.Toolbar>
  );
}

/**
 * 用于底部 Stack.Toolbar（placement="bottom"）的跨平台按钮。
 */
export function ToolbarActionButton(item: ToolbarActionItem) {
  const { colors } = useAppTheme();
  return Platform.OS === 'android'
    ? renderAndroidToolbarItem(item, colors)
    : renderIosToolbarItem(item, colors);
}

const styles = StyleSheet.create({
  iconButton: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  textButton: {
    minHeight: 36,
    paddingHorizontal: spacing.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  textLabel: {
    fontSize: 16,
    fontWeight: '500',
  },
  doneLabel: {
    fontWeight: '600',
  },
  pressed: {
    opacity: 0.65,
  },
  disabled: {
    opacity: 0.35,
  },
});
