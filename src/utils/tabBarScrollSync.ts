import { Platform } from 'react-native';

import { syncTabBarScrollView } from '../../modules/tab-bar-scroll-sync';

export interface NodesListScrollMountedState {
  isFavoritesCategory: boolean;
  hasWebSession: boolean;
  isFavoritesLoading: boolean;
  enrichedFavoriteCount: number;
  hasFavoritesError: boolean;
  isNodesLoading: boolean;
  allNodesCount: number;
  hasNodesError: boolean;
}

export function supportsTabBarMinimize(os: string, version: string | number): boolean {
  return os === 'ios' && Number.parseInt(String(version), 10) >= 26;
}

/**
 * Mirrors the conditional rendering branch in `NodesListContent` that mounts `<LegendList>`
 * rather than `<EmptyState>` (unauthenticated, loading, or error states).
 */
export function isNodesListScrollMounted(state: NodesListScrollMountedState): boolean {
  if (state.isFavoritesCategory) {
    if (!state.hasWebSession) return false;
    if (state.isFavoritesLoading && state.enrichedFavoriteCount === 0) return false;
    if (state.hasFavoritesError && state.enrichedFavoriteCount === 0) return false;
    return true;
  }
  if (state.isNodesLoading && state.allNodesCount === 0) return false;
  if (state.hasNodesError && state.allNodesCount === 0) return false;
  return true;
}

let pendingFrameId: number | null = null;
let pendingTimerId: ReturnType<typeof setTimeout> | null = null;
let pendingLateTimerId: ReturnType<typeof setTimeout> | null = null;

export function cancelPendingTabBarScrollSync(): void {
  if (pendingFrameId !== null) {
    cancelAnimationFrame(pendingFrameId);
    pendingFrameId = null;
  }
  if (pendingTimerId !== null) {
    clearTimeout(pendingTimerId);
    pendingTimerId = null;
  }
  if (pendingLateTimerId !== null) {
    clearTimeout(pendingLateTimerId);
    pendingLateTimerId = null;
  }
}

/**
 * Re-registers the currently visible vertical UIScrollView with UIKit's
 * `UIViewController.setContentScrollView(_:for: .bottom)` so iOS 26
 * `minimizeBehavior="onScrollDown"` keeps tracking after PagerView or tab switches.
 */
export function scheduleTabBarScrollSync(options?: { force?: boolean }): void {
  if (!supportsTabBarMinimize(Platform.OS, Platform.Version)) return;

  cancelPendingTabBarScrollSync();
  const force = options?.force ?? true;

  pendingFrameId = requestAnimationFrame(() => {
    pendingFrameId = null;
    syncTabBarScrollView({ force });
  });

  pendingTimerId = setTimeout(() => {
    pendingTimerId = null;
    syncTabBarScrollView({ force });
  }, 180);

  pendingLateTimerId = setTimeout(() => {
    pendingLateTimerId = null;
    syncTabBarScrollView({ force: false });
  }, 400);
}
