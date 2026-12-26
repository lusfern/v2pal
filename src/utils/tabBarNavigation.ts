import { router } from 'expo-router';
import { Keyboard, Platform } from 'react-native';

import { emitSearchFocusRequest, shouldFocusSearchOnOpenTarget } from '@/utils/searchFocusEvent';
import {
  DEFAULT_TAB_BAR_ITEMS,
  isFallbackTabPathname,
  isSearchTabPositionLocked,
  normalizeTabBarItems,
  resolveTabNavigationTarget,
  type TabBarItemId,
} from '@/utils/tabBarConfig';

let runtimeTabBarItems: TabBarItemId[] = normalizeTabBarItems(DEFAULT_TAB_BAR_ITEMS, {
  pinSearchLast: isSearchTabPositionLocked(Platform.OS),
});
let runtimeCurrentPathname = '/';

function normalizePathname(pathname: string): string {
  const trimmed = pathname.trim().replace(/\/+$/, '');
  return trimmed === '' ? '/' : trimmed;
}

export function setRuntimeTabBarItems(items: readonly TabBarItemId[]): void {
  runtimeTabBarItems = normalizeTabBarItems(items, {
    pinSearchLast: isSearchTabPositionLocked(Platform.OS),
  });
}

export function getRuntimeTabBarItems(): readonly TabBarItemId[] {
  return runtimeTabBarItems;
}

export function setRuntimeCurrentPathname(pathname: string | null | undefined): void {
  runtimeCurrentPathname = pathname ? normalizePathname(pathname) : '/';
}

export function getRuntimeCurrentPathname(): string {
  return runtimeCurrentPathname;
}

export function shouldSkipFallbackPush(targetHref: string, currentPathname: string): boolean {
  return normalizePathname(targetHref) === normalizePathname(currentPathname);
}

/**
 * 统一跳转到 Tab 目标页：
 * - 若目标按钮当前显示在底部导航栏中，直接 `router.navigate` 切换至对应 Tab；
 * - 若目标按钮已被用户隐藏，则 `router.push` 到共享栈中的对应二级页（若当前已在该二级页则不重复压栈）。
 */
export function openTabTarget(
  target: TabBarItemId,
  activeTabItems: readonly TabBarItemId[] = runtimeTabBarItems,
): void {
  const resolved = resolveTabNavigationTarget(target, activeTabItems);
  Keyboard.dismiss();
  if (
    target === 'search' &&
    shouldFocusSearchOnOpenTarget(resolved.action, Platform.OS, Platform.Version)
  ) {
    emitSearchFocusRequest();
  }
  if (resolved.action === 'navigate') {
    // When jumping from a pushed fallback screen (e.g. `/tab-search` -> `nodes` tab, or
    // `/tab-me` -> `settings` tab) to a visible top-level tab, pop the temporary fallback
    // screen first so returning to the origin tab later doesn't trap the user on it.
    if (isFallbackTabPathname(runtimeCurrentPathname) && router.canGoBack()) {
      router.back();
    }
    router.navigate(resolved.href);
  } else if (!shouldSkipFallbackPush(resolved.href, runtimeCurrentPathname)) {
    router.push(resolved.href);
  }
}
