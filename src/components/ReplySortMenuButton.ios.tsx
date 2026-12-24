import {
  Host as SwiftUIHost,
  HStack as SwiftUIHStack,
  Image as SwiftUIImage,
  Menu as SwiftUIMenu,
  ProgressView as SwiftUIProgressView,
  Text as SwiftUIText,
  Toggle as SwiftUIToggle,
} from '@expo/ui/swift-ui';
import {
  accessibilityLabel,
  background,
  contentShape,
  controlSize,
  font,
  foregroundStyle,
  frame,
  lineLimit,
  menuOrder,
  padding,
  shapes,
  tint,
} from '@expo/ui/swift-ui/modifiers';
import React, { useCallback, useMemo } from 'react';

import type { ReplySortOrder } from '@/api/replySortUtils';
import { useAppTheme } from '@/theme/ThemeProvider';
import { getReplySortMeta, REPLY_SORT_OPTIONS } from '@/utils/replySortMeta';

export interface ReplySortMenuButtonProps {
  currentSort: ReplySortOrder;
  isSwitching?: boolean;
  onSelect: (sortOrder: ReplySortOrder) => void;
}

/**
 * iOS 原生评论排序菜单按钮（基于 SwiftUI `Menu`，与 `ReplyStyleMenuButton` 视觉一致）。
 */
export function ReplySortMenuButton({
  currentSort,
  isSwitching = false,
  onSelect,
}: ReplySortMenuButtonProps) {
  const { colors } = useAppTheme();
  const currentMeta = getReplySortMeta(currentSort);
  const isCustomSort = currentSort !== 'default';
  const tintColor = isCustomSort ? colors.brand : colors.textSecondary;
  const pillBg = isCustomSort ? `${colors.brand}16` : colors.surface2;

  const handleSelect = useCallback(
    (nextSort: ReplySortOrder) => {
      if (nextSort === currentSort) return;
      onSelect(nextSort);
    },
    [currentSort, onSelect],
  );

  const menuModifiers = useMemo(
    () => [
      menuOrder('fixed'),
      accessibilityLabel(`当前${currentMeta.label}，点击切换排序方式`),
    ],
    [currentMeta.label],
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
            <SwiftUIText modifiers={textModifiers}>{currentMeta.shortLabel}</SwiftUIText>
            {isSwitching ? (
              <SwiftUIProgressView modifiers={spinnerModifiers} />
            ) : (
              <SwiftUIImage systemName="arrow.up.arrow.down" size={11} color={tintColor} />
            )}
          </SwiftUIHStack>
        }
      >
        {REPLY_SORT_OPTIONS.map((opt) => (
          <SwiftUIToggle
            key={opt.order}
            label={opt.label}
            systemImage={opt.sfSymbol}
            isOn={opt.order === currentSort}
            onIsOnChange={() => handleSelect(opt.order)}
          />
        ))}
      </SwiftUIMenu>
    </SwiftUIHost>
  );
}
