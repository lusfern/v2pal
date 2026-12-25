import {
  Host as SwiftUIHost,
  HStack as SwiftUIHStack,
  Image as SwiftUIImage,
  Menu as SwiftUIMenu,
  Text as SwiftUIText,
  Toggle as SwiftUIToggle,
} from '@expo/ui/swift-ui';
import {
  accessibilityLabel,
  background,
  contentShape,
  font,
  foregroundStyle,
  frame,
  lineLimit,
  menuOrder,
  padding,
  shapes,
} from '@expo/ui/swift-ui/modifiers';
import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from '@/utils/haptics';
import React, { useCallback, useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import {
  formatHotTopicCooldown,
  HOT_TOPIC_COOLDOWN_PRESETS,
} from '@/services/hotTopicNotifications';
import { useAppTheme } from '@/theme/ThemeProvider';
import { spacing, typography } from '@/theme/tokens';

export interface HotTopicCooldownPickerProps {
  cooldownMinutes: number;
  onSelect: (minutes: number) => void;
}

/**
 * iOS 热帖推送间隔选择器：列表行样式 + 右侧原生 SwiftUI `Menu` 下拉选择控件。
 */
export function HotTopicCooldownPicker({
  cooldownMinutes,
  onSelect,
}: HotTopicCooldownPickerProps) {
  const { colors } = useAppTheme();
  const currentLabel = formatHotTopicCooldown(cooldownMinutes);

  const handleSelect = useCallback(
    (minutes: number) => {
      void Haptics.selectionAsync();
      onSelect(minutes);
    },
    [onSelect],
  );

  const menuModifiers = useMemo(
    () => [menuOrder('fixed'), accessibilityLabel(`推送间隔，当前 ${currentLabel}，点击选择`)],
    [currentLabel],
  );

  const triggerModifiers = useMemo(
    () => [
      padding({ horizontal: 10, vertical: 6 }),
      frame({ minHeight: 30 }),
      background(colors.surface2, shapes.roundedRectangle({ cornerRadius: 8 })),
      contentShape(shapes.roundedRectangle({ cornerRadius: 8 })),
    ],
    [colors.surface2],
  );

  const valueTextModifiers = useMemo(
    () => [
      font({ size: 13, weight: 'semibold' }),
      foregroundStyle(colors.textPrimary),
      lineLimit(1),
    ],
    [colors.textPrimary],
  );

  return (
    <View style={styles.row}>
      <View style={[styles.iconBadge, { backgroundColor: colors.surface2 }]}>
        <Ionicons name="time-outline" size={18} color={colors.textSecondary} />
      </View>
      <View style={styles.meta}>
        <Text style={[typography.body, { color: colors.textPrimary, fontWeight: '500' }]}>
          推送间隔
        </Text>
        <Text style={[typography.metadata, { color: colors.textTertiary }]}>
          相邻两次热帖推送的最短间隔
        </Text>
      </View>
      <SwiftUIHost
        matchContents
        alignment="trailing"
        ignoreSafeArea="all"
        colorScheme={colors.isDark ? 'dark' : 'light'}
      >
        <SwiftUIMenu
          modifiers={menuModifiers}
          label={
            <SwiftUIHStack spacing={4} alignment="center" modifiers={triggerModifiers}>
              <SwiftUIText modifiers={valueTextModifiers}>{currentLabel}</SwiftUIText>
              <SwiftUIImage
                systemName="chevron.up.chevron.down"
                size={10}
                color={colors.textSecondary}
              />
            </SwiftUIHStack>
          }
        >
          {HOT_TOPIC_COOLDOWN_PRESETS.map((preset) => (
            <SwiftUIToggle
              key={preset.minutes}
              label={preset.label}
              isOn={preset.minutes === cooldownMinutes}
              onIsOnChange={() => handleSelect(preset.minutes)}
            />
          ))}
        </SwiftUIMenu>
      </SwiftUIHost>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: 2,
  },
  iconBadge: {
    width: 34,
    height: 34,
    borderRadius: 10,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  meta: {
    flex: 1,
    gap: 2,
  },
});
