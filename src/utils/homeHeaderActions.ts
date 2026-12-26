import type Ionicons from '@react-native-vector-icons/ionicons';
import type { SFSymbol } from 'expo-symbols';
import type React from 'react';

export type HomeHeaderActionId =
  | 'create_topic'
  | 'settings'
  | 'messages'
  | 'search'
  | 'me'
  | 'history'
  | 'proxy'
  | 'ech'
  | 'world';

export interface HomeHeaderActionMeta {
  id: HomeHeaderActionId;
  label: string;
  description: string;
  accessibilityLabel: string;
  sfIcon: SFSymbol;
  androidIcon: React.ComponentProps<typeof Ionicons>['name'];
  requiresAuth?: boolean;
  requiresEch?: boolean;
  requiresProxy?: boolean;
}

export interface HomeHeaderActionAvailability {
  echAvailable?: boolean;
  proxyAvailable?: boolean;
}

export interface HomeHeaderActionVisibility extends HomeHeaderActionAvailability {
  isAuthenticated: boolean;
}

export const MAX_HOME_HEADER_ACTIONS = 3;

export const DEFAULT_HOME_HEADER_ACTIONS: readonly HomeHeaderActionId[] = ['create_topic'];

export const HOME_HEADER_ACTION_OPTIONS: readonly HomeHeaderActionMeta[] = [
  {
    id: 'create_topic',
    label: '发帖',
    description: '快速发布新主题（登录后显示）',
    accessibilityLabel: '发布新主题',
    sfIcon: 'square.and.pencil',
    androidIcon: 'create-outline',
    requiresAuth: true,
  },
  {
    id: 'settings',
    label: '设置',
    description: '打开应用设置',
    accessibilityLabel: '打开设置',
    sfIcon: 'gearshape',
    androidIcon: 'settings-outline',
  },
  {
    id: 'messages',
    label: '消息',
    description: '查看回复、提及与感谢',
    accessibilityLabel: '查看消息',
    sfIcon: 'bell',
    androidIcon: 'notifications-outline',
  },
  {
    id: 'search',
    label: '搜索',
    description: '搜索主题、节点与用户',
    accessibilityLabel: '搜索',
    sfIcon: 'magnifyingglass',
    androidIcon: 'search-outline',
  },
  {
    id: 'me',
    label: '我的',
    description: '前往个人主页与收藏',
    accessibilityLabel: '我的',
    sfIcon: 'person',
    androidIcon: 'person-outline',
  },
  {
    id: 'history',
    label: '浏览历史',
    description: '查看最近浏览的主题',
    accessibilityLabel: '浏览历史',
    sfIcon: 'clock',
    androidIcon: 'time-outline',
  },
  {
    id: 'proxy',
    label: '代理',
    description: '配置网络代理',
    accessibilityLabel: '打开网络代理',
    sfIcon: 'network',
    androidIcon: 'git-network-outline',
    requiresProxy: true,
  },
  {
    id: 'ech',
    label: 'ECH',
    description: '配置 ECH 加密连接',
    accessibilityLabel: '打开 ECH 设置',
    sfIcon: 'checkmark.shield',
    androidIcon: 'shield-checkmark-outline',
    requiresEch: true,
  },
  {
    id: 'world',
    label: 'V2EX World',
    description: '打开 V2EX World',
    accessibilityLabel: '打开 V2EX World',
    sfIcon: 'globe',
    androidIcon: 'globe-outline',
  },
] as const;

const HOME_HEADER_ACTION_MAP = new Map<HomeHeaderActionId, HomeHeaderActionMeta>(
  HOME_HEADER_ACTION_OPTIONS.map((item) => [item.id, item]),
);

export function isHomeHeaderActionId(value: unknown): value is HomeHeaderActionId {
  return typeof value === 'string' && HOME_HEADER_ACTION_MAP.has(value as HomeHeaderActionId);
}

export function getHomeHeaderActionMeta(id: HomeHeaderActionId): HomeHeaderActionMeta {
  return HOME_HEADER_ACTION_MAP.get(id)!;
}

export function normalizeHomeHeaderActions(value: unknown): HomeHeaderActionId[] {
  if (!Array.isArray(value)) {
    return [...DEFAULT_HOME_HEADER_ACTIONS];
  }
  const result: HomeHeaderActionId[] = [];
  const seen = new Set<HomeHeaderActionId>();
  for (const item of value) {
    if (!isHomeHeaderActionId(item) || seen.has(item)) {
      continue;
    }
    seen.add(item);
    result.push(item);
    if (result.length >= MAX_HOME_HEADER_ACTIONS) {
      break;
    }
  }
  return result;
}

export function parseHomeHeaderActions(raw: string | null | undefined): HomeHeaderActionId[] {
  if (raw == null || raw.trim() === '') {
    return [...DEFAULT_HOME_HEADER_ACTIONS];
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [...DEFAULT_HOME_HEADER_ACTIONS];
    }
    return normalizeHomeHeaderActions(parsed);
  } catch {
    return [...DEFAULT_HOME_HEADER_ACTIONS];
  }
}

export function serializeHomeHeaderActions(actions: readonly HomeHeaderActionId[]): string {
  return JSON.stringify(normalizeHomeHeaderActions(actions));
}

export function toggleHomeHeaderAction(
  current: readonly HomeHeaderActionId[],
  target: HomeHeaderActionId,
): { next: HomeHeaderActionId[]; reachedLimit: boolean } {
  const normalized = normalizeHomeHeaderActions(current);
  const index = normalized.indexOf(target);
  if (index >= 0) {
    return {
      next: normalized.filter((item) => item !== target),
      reachedLimit: false,
    };
  }
  if (normalized.length >= MAX_HOME_HEADER_ACTIONS) {
    return {
      next: normalized,
      reachedLimit: true,
    };
  }
  return {
    next: [...normalized, target],
    reachedLimit: false,
  };
}

export function isDefaultHomeHeaderActions(actions: readonly HomeHeaderActionId[]): boolean {
  return (
    actions.length === DEFAULT_HOME_HEADER_ACTIONS.length &&
    actions.every((item, idx) => item === DEFAULT_HOME_HEADER_ACTIONS[idx])
  );
}

export function reorderHomeHeaderActions(
  current: readonly HomeHeaderActionId[],
  positions: Readonly<Record<string, number>>,
): HomeHeaderActionId[] {
  const normalized = normalizeHomeHeaderActions(current);
  return [...normalized].sort((a, b) => {
    const posA = positions[a] ?? normalized.indexOf(a);
    const posB = positions[b] ?? normalized.indexOf(b);
    return posA - posB;
  });
}

export function formatHomeHeaderActionsSummary(actions: readonly HomeHeaderActionId[]): string {
  const normalized = normalizeHomeHeaderActions(actions);
  if (normalized.length === 0) {
    return '已隐藏';
  }
  return normalized.map((id) => getHomeHeaderActionMeta(id).label).join('、');
}

function isActionAvailable(
  meta: HomeHeaderActionMeta,
  availability: HomeHeaderActionAvailability,
): boolean {
  if (meta.requiresEch && !availability.echAvailable) {
    return false;
  }
  if (meta.requiresProxy && !availability.proxyAvailable) {
    return false;
  }
  return true;
}

export function getAvailableHomeHeaderActionOptions(
  availability: HomeHeaderActionAvailability = { echAvailable: true, proxyAvailable: true },
): HomeHeaderActionMeta[] {
  return HOME_HEADER_ACTION_OPTIONS.filter((meta) => isActionAvailable(meta, availability));
}

export function resolveVisibleHomeHeaderActions(
  actions: readonly HomeHeaderActionId[],
  visibility: HomeHeaderActionVisibility,
): HomeHeaderActionMeta[] {
  return normalizeHomeHeaderActions(actions)
    .map((id) => getHomeHeaderActionMeta(id))
    .filter(
      (meta) =>
        (!meta.requiresAuth || visibility.isAuthenticated) && isActionAvailable(meta, visibility),
    );
}

export function formatHomeHeaderUnreadBadge(unreadCount: number): string | null {
  if (!Number.isFinite(unreadCount) || unreadCount <= 0) {
    return null;
  }
  const count = Math.floor(unreadCount);
  if (count <= 0) {
    return null;
  }
  return count > 99 ? '99+' : String(count);
}
