import type Ionicons from '@react-native-vector-icons/ionicons';
import type { ComponentProps } from 'react';

import type { ReplySortOrder } from '@/api/replySortUtils';

type IoniconsName = ComponentProps<typeof Ionicons>['name'];

export interface ReplySortOptionMeta {
  order: ReplySortOrder;
  shortLabel: string;
  label: string;
  description: string;
  icon: IoniconsName;
  sfSymbol: 'list.number' | 'clock' | 'flame';
}

export const REPLY_SORT_OPTIONS: readonly ReplySortOptionMeta[] = [
  {
    order: 'default',
    shortLabel: '默认',
    label: '默认排序',
    description: '按楼层时间先后顺序展示',
    icon: 'list-outline',
    sfSymbol: 'list.number',
  },
  {
    order: 'latest',
    shortLabel: '最新',
    label: '最新排序',
    description: '最新发表的回复排在前面',
    icon: 'time-outline',
    sfSymbol: 'clock',
  },
  {
    order: 'hot',
    shortLabel: '热度',
    label: '热度排序',
    description: '按评论点赞数从高到低展示',
    icon: 'flame-outline',
    sfSymbol: 'flame',
  },
] as const;

const META_BY_ORDER = new Map<ReplySortOrder, ReplySortOptionMeta>(
  REPLY_SORT_OPTIONS.map((item) => [item.order, item]),
);

export function getReplySortMeta(order: ReplySortOrder): ReplySortOptionMeta {
  return META_BY_ORDER.get(order) ?? REPLY_SORT_OPTIONS[0];
}
