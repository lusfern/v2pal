import type { SFSymbol } from 'expo-symbols';

export type ReplyMoreActionId = 'report' | 'block';

export interface ReplyMoreMenuOption {
  id: ReplyMoreActionId;
  label: string;
  icon: SFSymbol;
  destructive?: boolean;
}

export interface ReplyMoreMenuConfig {
  title: string;
  options: ReplyMoreMenuOption[];
}

/**
 * 构建回复右侧「更多操作」菜单配置（纯逻辑，供跨平台菜单与单元测试复用）。
 */
export function buildReplyMoreMenuConfig(
  authorUsername: string,
  currentUsername?: string | null,
): ReplyMoreMenuConfig {
  const isSelfReplyAuthor = Boolean(
    currentUsername && authorUsername.toLowerCase() === currentUsername.toLowerCase(),
  );

  const options: ReplyMoreMenuOption[] = [
    {
      id: 'report',
      label: '举报此回复',
      icon: 'exclamationmark.bubble',
    },
  ];

  if (!isSelfReplyAuthor) {
    options.push({
      id: 'block',
      label: '屏蔽用户',
      icon: 'hand.raised',
      destructive: true,
    });
  }

  return {
    title: authorUsername,
    options,
  };
}
