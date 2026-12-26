import type Ionicons from '@react-native-vector-icons/ionicons';
import type { SFSymbol } from 'expo-symbols';
import type React from 'react';

export type TabBarItemId = 'home' | 'nodes' | 'notifications' | 'me' | 'search' | 'settings';

export type TabBarRouteGroupName =
  | '(home)'
  | '(nodes)'
  | '(notifications)'
  | '(me)'
  | '(search)'
  | '(settings)';

export type TabBarHref = '/' | '/nodes' | '/notifications' | '/me' | '/search' | '/settings-tab';

export type TabBarFallbackHref =
  | '/'
  | '/tab-nodes'
  | '/tab-notifications'
  | '/tab-me'
  | '/tab-search'
  | '/settings';

export interface TabBarItemMeta {
  id: TabBarItemId;
  routeName: TabBarRouteGroupName;
  tabHref: TabBarHref;
  fallbackHref: TabBarFallbackHref;
  label: string;
  description: string;
  sfIconDefault: SFSymbol;
  sfIconSelected: SFSymbol;
  androidIcon: React.ComponentProps<typeof Ionicons>['name'];
  locked?: boolean;
}

export interface TabBarNormalizeOptions {
  pinSearchLast?: boolean;
}

export const MAX_TAB_BAR_ITEMS = 5;

export const DEFAULT_TAB_BAR_ITEMS: readonly TabBarItemId[] = [
  'home',
  'nodes',
  'notifications',
  'me',
  'search',
];

export const TAB_BAR_ITEM_OPTIONS: readonly TabBarItemMeta[] = [
  {
    id: 'home',
    routeName: '(home)',
    tabHref: '/',
    fallbackHref: '/',
    label: '首页',
    description: '核心信息流，始终显示在底部导航栏',
    sfIconDefault: 'house',
    sfIconSelected: 'house.fill',
    androidIcon: 'home-outline',
    locked: true,
  },
  {
    id: 'nodes',
    routeName: '(nodes)',
    tabHref: '/nodes',
    fallbackHref: '/tab-nodes',
    label: '节点',
    description: '浏览全部节点与收藏节点',
    sfIconDefault: 'square.grid.2x2',
    sfIconSelected: 'square.grid.2x2.fill',
    androidIcon: 'grid-outline',
  },
  {
    id: 'notifications',
    routeName: '(notifications)',
    tabHref: '/notifications',
    fallbackHref: '/tab-notifications',
    label: '消息',
    description: '查看回复、提及、感谢与未读角标',
    sfIconDefault: 'bell',
    sfIconSelected: 'bell.fill',
    androidIcon: 'notifications-outline',
  },
  {
    id: 'me',
    routeName: '(me)',
    tabHref: '/me',
    fallbackHref: '/tab-me',
    label: '我的',
    description: '个人主页、收藏主题与浏览历史',
    sfIconDefault: 'person',
    sfIconSelected: 'person.fill',
    androidIcon: 'person-outline',
  },
  {
    id: 'search',
    routeName: '(search)',
    tabHref: '/search',
    fallbackHref: '/tab-search',
    label: '搜索',
    description: '搜索主题、节点与用户',
    sfIconDefault: 'magnifyingglass',
    sfIconSelected: 'magnifyingglass',
    androidIcon: 'search-outline',
  },
  {
    id: 'settings',
    routeName: '(settings)',
    tabHref: '/settings-tab',
    fallbackHref: '/settings',
    label: '设置',
    description: '外观、账号、网络与数据设置',
    sfIconDefault: 'gearshape',
    sfIconSelected: 'gearshape.fill',
    androidIcon: 'settings-outline',
  },
] as const;

const TAB_BAR_ITEM_MAP = new Map<TabBarItemId, TabBarItemMeta>(
  TAB_BAR_ITEM_OPTIONS.map((item) => [item.id, item]),
);

const FALLBACK_TAB_PATHNAMES = new Set<string>(
  TAB_BAR_ITEM_OPTIONS.filter((item) => item.fallbackHref !== '/').map((item) => item.fallbackHref),
);

export function isFallbackTabPathname(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  const normalized = pathname.trim().replace(/\/+$/, '') || '/';
  return FALLBACK_TAB_PATHNAMES.has(normalized);
}

export function isTabBarItemId(value: unknown): value is TabBarItemId {
  return typeof value === 'string' && TAB_BAR_ITEM_MAP.has(value as TabBarItemId);
}

export function getTabBarItemMeta(id: TabBarItemId): TabBarItemMeta {
  return TAB_BAR_ITEM_MAP.get(id)!;
}

export function isSearchTabPositionLocked(os: string): boolean {
  return os === 'ios';
}

function applyPinSearchLast(items: TabBarItemId[], pinSearchLast: boolean): TabBarItemId[] {
  if (!pinSearchLast || !items.includes('search')) {
    return items;
  }
  return [...items.filter((item) => item !== 'search'), 'search'];
}

export function normalizeTabBarItems(
  value: unknown,
  options: TabBarNormalizeOptions = {},
): TabBarItemId[] {
  const pinSearchLast = options.pinSearchLast ?? false;
  if (!Array.isArray(value)) {
    return applyPinSearchLast([...DEFAULT_TAB_BAR_ITEMS], pinSearchLast);
  }

  const deduped: TabBarItemId[] = [];
  const seen = new Set<TabBarItemId>();
  for (const item of value) {
    if (!isTabBarItemId(item) || seen.has(item)) {
      continue;
    }
    seen.add(item);
    deduped.push(item);
  }

  if (!seen.has('home')) {
    deduped.unshift('home');
  }

  let bounded = deduped;
  if (bounded.length > MAX_TAB_BAR_ITEMS) {
    const homeIndex = bounded.indexOf('home');
    if (homeIndex >= MAX_TAB_BAR_ITEMS) {
      bounded = [...bounded.slice(0, MAX_TAB_BAR_ITEMS - 1), 'home'];
    } else {
      bounded = bounded.slice(0, MAX_TAB_BAR_ITEMS);
    }
  }

  return applyPinSearchLast(bounded, pinSearchLast);
}

export function parseTabBarItems(
  raw: string | null | undefined,
  options: TabBarNormalizeOptions = {},
): TabBarItemId[] {
  if (raw == null || raw.trim() === '') {
    return normalizeTabBarItems(DEFAULT_TAB_BAR_ITEMS, options);
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return normalizeTabBarItems(DEFAULT_TAB_BAR_ITEMS, options);
    }
    return normalizeTabBarItems(parsed, options);
  } catch {
    return normalizeTabBarItems(DEFAULT_TAB_BAR_ITEMS, options);
  }
}

export function serializeTabBarItems(
  items: readonly TabBarItemId[],
  options: TabBarNormalizeOptions = {},
): string {
  return JSON.stringify(normalizeTabBarItems(items, options));
}

export function toggleTabBarItem(
  current: readonly TabBarItemId[],
  target: TabBarItemId,
  options: TabBarNormalizeOptions = {},
): { next: TabBarItemId[]; reachedLimit: boolean; blockedByLock: boolean } {
  const normalized = normalizeTabBarItems(current, options);
  const meta = getTabBarItemMeta(target);
  const index = normalized.indexOf(target);

  if (index >= 0) {
    if (meta.locked) {
      return {
        next: normalized,
        reachedLimit: false,
        blockedByLock: true,
      };
    }
    return {
      next: normalizeTabBarItems(
        normalized.filter((item) => item !== target),
        options,
      ),
      reachedLimit: false,
      blockedByLock: false,
    };
  }

  if (normalized.length >= MAX_TAB_BAR_ITEMS) {
    return {
      next: normalized,
      reachedLimit: true,
      blockedByLock: false,
    };
  }

  return {
    next: normalizeTabBarItems([...normalized, target], options),
    reachedLimit: false,
    blockedByLock: false,
  };
}

export function reorderTabBarItems(
  current: readonly TabBarItemId[],
  positions: Readonly<Record<string, number>>,
  options: TabBarNormalizeOptions = {},
): TabBarItemId[] {
  const normalized = normalizeTabBarItems(current, options);
  const sorted = [...normalized].sort((a, b) => {
    const posA = positions[a] ?? normalized.indexOf(a);
    const posB = positions[b] ?? normalized.indexOf(b);
    return posA - posB;
  });
  return normalizeTabBarItems(sorted, options);
}

export function isDefaultTabBarItems(
  items: readonly TabBarItemId[],
  options: TabBarNormalizeOptions = {},
): boolean {
  const normalized = normalizeTabBarItems(items, options);
  const defaultItems = normalizeTabBarItems(DEFAULT_TAB_BAR_ITEMS, options);
  return (
    normalized.length === defaultItems.length &&
    normalized.every((item, idx) => item === defaultItems[idx])
  );
}

export function formatTabBarItemsSummary(
  items: readonly TabBarItemId[],
  options: TabBarNormalizeOptions = {},
): string {
  const normalized = normalizeTabBarItems(items, options);
  if (isDefaultTabBarItems(normalized, options)) {
    return '默认';
  }
  return normalized.map((id) => getTabBarItemMeta(id).label).join('、');
}

export interface TabNavigationResolution {
  action: 'navigate' | 'push';
  href: TabBarHref | TabBarFallbackHref;
}

export function resolveTabNavigationTarget(
  target: TabBarItemId,
  activeTabItems: readonly TabBarItemId[],
): TabNavigationResolution {
  const meta = getTabBarItemMeta(target);
  if (target === 'home' || activeTabItems.includes(target)) {
    return {
      action: 'navigate',
      href: meta.tabHref,
    };
  }
  return {
    action: 'push',
    href: meta.fallbackHref,
  };
}
