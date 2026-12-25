import Ionicons from '@react-native-vector-icons/ionicons';
import { Button, Host, Image, Menu, Section } from '@expo/ui/swift-ui';
import {
  accessibilityLabel,
  contentShape,
  frame,
  menuOrder,
  shapes,
} from '@expo/ui/swift-ui/modifiers';
import * as Haptics from '@/utils/haptics';
import React, { useContext } from 'react';
import { Pressable, StyleSheet } from 'react-native';

import { useAppTheme } from '@/theme/ThemeProvider';
import { showActionMenu } from '@/utils/moderationActions';
import { ReplyMenuReadyContext } from './replyMenuReadyContext';
import type { ReplyMoreMenuProps } from './ReplyMoreMenu';
import { buildReplyMoreMenuConfig } from './replyMoreMenuUtils';

const MENU_MODIFIERS = [menuOrder('fixed'), accessibilityLabel('更多操作')];
const ICON_MODIFIERS = [frame({ width: 34, height: 28 }), contentShape(shapes.rectangle())];

/**
 * iOS 评论右侧原生下拉菜单按钮（基于 SwiftUI `Menu`，使用固定尺寸避免长列表回收时反复测量）。
 * 在页面 push 转场期间先渲染同尺寸轻量占位按钮，转场结束后再挂载 SwiftUI `Host`，避免首帧批量创建 `UIHostingController` 导致掉帧。
 */
export const ReplyMoreMenu = React.memo(function ReplyMoreMenu({
  reply,
  currentUsername,
  onAction,
}: ReplyMoreMenuProps) {
  const { colors } = useAppTheme();
  const isMenuReady = useContext(ReplyMenuReadyContext);
  const menu = buildReplyMoreMenuConfig(reply.member.username, currentUsername);

  if (!isMenuReady) {
    return (
      <Pressable
        hitSlop={6}
        onPress={() => {
          void Haptics.selectionAsync();
          showActionMenu(
            menu.title,
            undefined,
            menu.options.map((opt) => ({
              label: opt.label,
              destructive: opt.destructive,
              onPress: () => onAction(reply, opt.id),
            })),
          );
        }}
        accessibilityRole="button"
        accessibilityLabel="更多操作"
        style={({ pressed }) => [styles.host, styles.placeholder, pressed && styles.pressed]}
      >
        <Ionicons name="ellipsis-horizontal" size={14} color={colors.iconInactive} />
      </Pressable>
    );
  }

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
});

const styles = StyleSheet.create({
  host: {
    width: 34,
    height: 28,
    marginRight: -9,
    marginVertical: -4,
  },
  placeholder: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: {
    opacity: 0.65,
  },
});
