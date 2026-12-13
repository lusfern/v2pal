import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from 'expo-haptics';
import React, { useCallback, useState } from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';

import type { ReplyThreadStyle } from '@/api';
import { ReplyStylePickerModal } from '@/components/ReplyStylePickerModal';
import { useAppTheme } from '@/theme/ThemeProvider';
import { getReplyThreadStyleMeta } from '@/utils/replyThreadMeta';

export interface ReplyStyleMenuButtonProps {
  currentStyle: ReplyThreadStyle;
  isSaving?: boolean;
  onSelect: (style: ReplyThreadStyle) => Promise<boolean> | void;
}

/**
 * Android / Web 回退楼中楼样式切换按钮（点击打开 `ReplyStylePickerModal`）。
 */
export function ReplyStyleMenuButton({
  currentStyle,
  isSaving = false,
  onSelect,
}: ReplyStyleMenuButtonProps) {
  const { colors } = useAppTheme();
  const [pickerOpen, setPickerOpen] = useState(false);

  const currentMeta = getReplyThreadStyleMeta(currentStyle);
  const isActiveStyle = currentStyle !== 'off';
  const tintColor = isActiveStyle ? colors.brand : colors.textSecondary;

  const handleSelect = useCallback(
    async (nextStyle: ReplyThreadStyle) => {
      if (nextStyle === currentStyle) {
        setPickerOpen(false);
        return;
      }
      const ok = await onSelect(nextStyle);
      if (ok !== false) {
        setPickerOpen(false);
      }
    },
    [currentStyle, onSelect],
  );

  return (
    <>
      <Pressable
        hitSlop={10}
        onPress={() => {
          void Haptics.selectionAsync();
          setPickerOpen(true);
        }}
        accessibilityRole="button"
        accessibilityLabel={`当前楼中楼样式：${currentMeta.shortLabel}，点击切换`}
        style={({ pressed }) => [
          styles.button,
          {
            backgroundColor: isActiveStyle ? `${colors.brand}14` : colors.surface2,
            opacity: pressed ? 0.65 : 1,
          },
        ]}
      >
        <Ionicons name={currentMeta.icon} size={14} color={tintColor} />
        <Text style={[styles.buttonText, { color: tintColor }]} allowFontScaling={false}>
          {currentMeta.shortLabel}
        </Text>
        <Ionicons name="chevron-down" size={12} color={tintColor} />
      </Pressable>

      <ReplyStylePickerModal
        visible={pickerOpen}
        currentStyle={currentStyle}
        isSaving={isSaving}
        onSelect={(nextStyle) => void handleSelect(nextStyle)}
        onClose={() => setPickerOpen(false)}
      />
    </>
  );
}

const styles = StyleSheet.create({
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 6,
  },
  buttonText: {
    fontSize: 12,
    fontWeight: '600',
    lineHeight: 16,
  },
});
