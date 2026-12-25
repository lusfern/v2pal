import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from '@/utils/haptics';
import React from 'react';
import { Pressable, StyleSheet } from 'react-native';

import type { Reply } from '@/api';
import { useAppTheme } from '@/theme/ThemeProvider';
import { showActionMenu } from '@/utils/moderationActions';
import {
  buildReplyMoreMenuConfig,
  type ReplyMoreActionId,
} from './replyMoreMenuUtils';

export interface ReplyMoreMenuProps {
  reply: Reply;
  currentUsername?: string;
  onAction: (reply: Reply, action: ReplyMoreActionId) => void;
}

/**
 * Android / Web 回退评论「更多操作」菜单按钮。
 */
export const ReplyMoreMenu = React.memo(function ReplyMoreMenu({
  reply,
  currentUsername,
  onAction,
}: ReplyMoreMenuProps) {
  const { colors } = useAppTheme();

  const handlePress = () => {
    void Haptics.selectionAsync();
    const menu = buildReplyMoreMenuConfig(reply.member.username, currentUsername);
    showActionMenu(
      menu.title,
      undefined,
      menu.options.map((opt) => ({
        label: opt.label,
        destructive: opt.destructive,
        onPress: () => onAction(reply, opt.id),
      })),
    );
  };

  return (
    <Pressable
      hitSlop={10}
      onPress={handlePress}
      accessibilityRole="button"
      accessibilityLabel="更多操作"
      style={({ pressed }) => [styles.button, pressed ? styles.pressed : null]}
    >
      <Ionicons name="ellipsis-horizontal" size={15} color={colors.iconInactive} />
    </Pressable>
  );
});

const styles = StyleSheet.create({
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 2,
  },
  pressed: {
    opacity: 0.65,
  },
});
