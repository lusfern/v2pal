import type { Reply, ReplyThreadStyle } from '@/api';

export interface ReplyThreadStyleMeta {
  style: ReplyThreadStyle;
  label: string;
  shortLabel: string;
  description: string;
  icon:
    | 'list-outline'
    | 'remove-outline'
    | 'pricetag-outline'
    | 'chatbox-ellipses-outline'
    | 'git-branch-outline'
    | 'git-network-outline'
    | 'chatbubbles-outline';
  sfSymbol:
    | 'list.bullet'
    | 'arrow.turn.down.right'
    | 'tag'
    | 'bubble.left.and.bubble.right'
    | 'arrow.triangle.branch'
    | 'point.3.connected.trianglepath.dotted'
    | 'text.quote';
}

export const REPLY_THREAD_STYLE_OPTIONS: readonly ReplyThreadStyleMeta[] = [
  {
    style: 'off',
    label: '经典平铺（默认）',
    shortLabel: '经典平铺',
    description: '按楼层先后顺序平铺展示，不显示回复关联。',
    icon: 'list-outline',
    sfSymbol: 'list.bullet',
  },
  {
    style: 'strip',
    label: '引用条',
    shortLabel: '引用条',
    description: '楼层顺序不变，在回复上方以一行引用条标出回复对象。',
    icon: 'remove-outline',
    sfSymbol: 'arrow.turn.down.right',
  },
  {
    style: 'badge',
    label: '角标 + 悬浮预览',
    shortLabel: '角标预览',
    description: '楼层顺序不变，时间旁显示 ↩ #N 角标，点击可预览原回复。',
    icon: 'pricetag-outline',
    sfSymbol: 'tag',
  },
  {
    style: 'nested',
    label: '楼中楼',
    shortLabel: '楼中楼',
    description: '将回复同一层的后续讨论收纳在原回复下方的灰色嵌套块内。',
    icon: 'chatbox-ellipses-outline',
    sfSymbol: 'bubble.left.and.bubble.right',
  },
  {
    style: 'tree',
    label: '树形缩进',
    shortLabel: '树形缩进',
    description: '按对话树层级缩进并用细线挂载，支持点击线条折叠子回复。',
    icon: 'git-branch-outline',
    sfSymbol: 'arrow.triangle.branch',
  },
  {
    style: 'lines',
    label: '对话连线',
    shortLabel: '对话连线',
    description: '楼层顺序不变，左侧彩色连线串联每段对话，点击可高亮追踪。',
    icon: 'git-network-outline',
    sfSymbol: 'point.3.connected.trianglepath.dotted',
  },
  {
    style: 'quote',
    label: '引用楼层',
    shortLabel: '引用楼层',
    description: '在回复上方完整引用原文，更早的上文可点击原地展开。',
    icon: 'chatbubbles-outline',
    sfSymbol: 'text.quote',
  },
] as const;

const META_BY_STYLE = new Map<ReplyThreadStyle, ReplyThreadStyleMeta>(
  REPLY_THREAD_STYLE_OPTIONS.map((item) => [item.style, item]),
);

export function getReplyThreadStyleMeta(style: ReplyThreadStyle): ReplyThreadStyleMeta {
  return META_BY_STYLE.get(style) ?? REPLY_THREAD_STYLE_OPTIONS[0];
}

export type NestedGroupPosition = 'single' | 'first' | 'middle' | 'last';

export interface NestedGroupMeta {
  position: NestedGroupPosition;
  isOrphan: boolean;
}

export interface NestedGroupsLayout {
  groupByReplyId: Map<number, NestedGroupMeta>;
  rootsWithChildren: Set<number>;
}

/**
 * 为 Style `c`（楼中楼）计算每条子回复在连续灰色嵌套卡片中的分段位置（`single` / `first` / `middle` / `last`），
 * 以及哪些根回复下方紧跟着嵌套子回复（用于隐藏根回复底部分割线）。
 */
export function buildNestedGroupsLayout(replies: readonly Reply[]): NestedGroupsLayout {
  const groupByReplyId = new Map<number, NestedGroupMeta>();
  const rootsWithChildren = new Set<number>();

  let i = 0;
  while (i < replies.length) {
    const curr = replies[i];
    const rootId = curr.threadGroupRootId;
    if (rootId === undefined) {
      i += 1;
      continue;
    }

    let end = i;
    while (end + 1 < replies.length && replies[end + 1].threadGroupRootId === rootId) {
      end += 1;
    }

    if (rootId > 0 && !curr.threadGroupOrphan) {
      rootsWithChildren.add(rootId);
    }

    const len = end - i + 1;
    for (let k = i; k <= end; k += 1) {
      const position: NestedGroupPosition =
        len === 1 ? 'single' : k === i ? 'first' : k === end ? 'last' : 'middle';
      groupByReplyId.set(replies[k].id, {
        position,
        isOrphan: Boolean(replies[k].threadGroupOrphan),
      });
    }

    i = end + 1;
  }

  return { groupByReplyId, rootsWithChildren };
}
