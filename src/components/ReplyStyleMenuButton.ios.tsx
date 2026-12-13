import {
  Host as SwiftUIHost,
  HStack as SwiftUIHStack,
  Image as SwiftUIImage,
  Menu as SwiftUIMenu,
  ProgressView as SwiftUIProgressView,
  Section as SwiftUISection,
  Text as SwiftUIText,
  Toggle as SwiftUIToggle,
} from '@expo/ui/swift-ui';
import {
  accessibilityLabel,
  background,
  contentShape,
  controlSize,
  disabled,
  font,
  foregroundStyle,
  frame,
  lineLimit,
  menuOrder,
  padding,
  shapes,
  tint,
} from '@expo/ui/swift-ui/modifiers';
import * as Haptics from 'expo-haptics';
import React, { useCallback, useMemo } from 'react';

import type { ReplyThreadStyle } from '@/api';
import { useAppTheme } from '@/theme/ThemeProvider';
import {
  getReplyThreadStyleMeta,
  REPLY_THREAD_STYLE_OPTIONS,
} from '@/utils/replyThreadMeta';

export interface ReplyStyleMenuButtonProps {
  currentStyle: ReplyThreadStyle;
  isSaving?: boolean;
  onSelect: (style: ReplyThreadStyle) => Promise<boolean> | void;
}

/**
 * iOS 原生楼中楼样式切换菜单按钮（基于 SwiftUI `Menu`，自动适配系统材质与液态玻璃）。
 */
export function ReplyStyleMenuButton({
  currentStyle,
  isSaving = false,
  onSelect,
}: ReplyStyleMenuButtonProps) {
  const { colors } = useAppTheme();
  const currentMeta = getReplyThreadStyleMeta(currentStyle);
  const isActiveStyle = currentStyle !== 'off';
  const tintColor = isActiveStyle ? colors.brand : colors.textSecondary;
  const pillBg = isActiveStyle ? `${colors.brand}14` : colors.surface2;

  const handleSelect = useCallback(
    (nextStyle: ReplyThreadStyle) => {
      if (nextStyle === currentStyle || isSaving) return;
      void Haptics.selectionAsync();
      void onSelect(nextStyle);
    },
    [currentStyle, isSaving, onSelect],
  );

  const menuModifiers = useMemo(
    () => [
      menuOrder('fixed'),
      disabled(isSaving),
      accessibilityLabel(`当前楼中楼样式：${currentMeta.shortLabel}，点击切换`),
    ],
    [currentMeta.shortLabel, isSaving],
  );

  const labelModifiers = useMemo(
    () => [
      padding({ horizontal: 9, vertical: 5 }),
      frame({ minHeight: 26 }),
      background(pillBg, shapes.roundedRectangle({ cornerRadius: 6 })),
      contentShape(shapes.roundedRectangle({ cornerRadius: 6 })),
    ],
    [pillBg],
  );

  const spinnerModifiers = useMemo(
    () => [controlSize('mini'), tint(tintColor), frame({ width: 13, height: 13 })],
    [tintColor],
  );

  const textModifiers = useMemo(
    () => [
      font({ size: 12, weight: 'semibold' }),
      foregroundStyle(tintColor),
      lineLimit(1),
    ],
    [tintColor],
  );

  return (
    <SwiftUIHost
      matchContents
      alignment="trailing"
      ignoreSafeArea="all"
      colorScheme={colors.isDark ? 'dark' : 'light'}
    >
      <SwiftUIMenu
        modifiers={menuModifiers}
        label={
          <SwiftUIHStack spacing={4} alignment="center" modifiers={labelModifiers}>
            {isSaving ? (
              <SwiftUIProgressView modifiers={spinnerModifiers} />
            ) : (
              <SwiftUIImage systemName={currentMeta.sfSymbol} size={13} color={tintColor} />
            )}
            <SwiftUIText modifiers={textModifiers}>{currentMeta.shortLabel}</SwiftUIText>
            <SwiftUIImage systemName="chevron.up.chevron.down" size={10} color={tintColor} />
          </SwiftUIHStack>
        }
      >
        <SwiftUISection title="切换后将同步至 V2EX 网页设置">
          {REPLY_THREAD_STYLE_OPTIONS.map((opt) => (
            <SwiftUIToggle
              key={opt.style}
              label={opt.label}
              systemImage={opt.sfSymbol}
              isOn={opt.style === currentStyle}
              onIsOnChange={() => handleSelect(opt.style)}
            />
          ))}
        </SwiftUISection>
      </SwiftUIMenu>
    </SwiftUIHost>
  );
}
