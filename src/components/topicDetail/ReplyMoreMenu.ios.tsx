import { Button, Host, Image, Menu, Section } from '@expo/ui/swift-ui';
import {
  accessibilityLabel,
  contentShape,
  frame,
  menuOrder,
  shapes,
} from '@expo/ui/swift-ui/modifiers';
import React from 'react';
import { StyleSheet } from 'react-native';

import { useAppTheme } from '@/theme/ThemeProvider';
import type { ReplyMoreMenuProps } from './ReplyMoreMenu';
import { buildReplyMoreMenuConfig } from './replyMoreMenuUtils';

const MENU_MODIFIERS = [menuOrder('fixed'), accessibilityLabel('更多操作')];
const ICON_MODIFIERS = [frame({ width: 34, height: 28 }), contentShape(shapes.rectangle())];

/**
 * iOS 评论右侧原生下拉菜单按钮（基于 SwiftUI `Menu`，使用固定尺寸避免长列表回收时反复测量）。
 */
export function ReplyMoreMenu({ reply, currentUsername, onAction }: ReplyMoreMenuProps) {
  const { colors } = useAppTheme();
  const menu = buildReplyMoreMenuConfig(reply.member.username, currentUsername);

  return (
    <Host
      alignment="center"
      ignoreSafeArea="all"
      colorScheme={colors.isDark ? 'dark' : 'light'}
      style={styles.host}
    >
      <Menu
        modifiers={MENU_MODIFIERS}
        label={
          <Image
            systemName="ellipsis"
            size={14}
            color={colors.iconInactive}
            modifiers={ICON_MODIFIERS}
          />
        }
      >
        <Section title={menu.title}>
          {menu.options.map((option) => (
            <Button
              key={option.id}
              label={option.label}
              systemImage={option.icon}
              role={option.destructive ? 'destructive' : undefined}
              onPress={() => onAction(reply, option.id)}
            />
          ))}
        </Section>
      </Menu>
    </Host>
  );
}

const styles = StyleSheet.create({
  host: {
    width: 34,
    height: 28,
    marginRight: -9,
    marginVertical: -4,
  },
});
