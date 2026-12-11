import { Platform } from 'react-native';

import { syncTabBarScrollView } from '../../modules/tab-bar-scroll-sync';

const SUPPORTS_TAB_BAR_MINIMIZE =
  Platform.OS === 'ios' && Number.parseInt(String(Platform.Version), 10) >= 26;

let pendingFrameId: number | null = null;
let pendingTimerId: ReturnType<typeof setTimeout> | null = null;

/**
 * Re-registers the currently visible vertical UIScrollView with UIKit's
 * `UIViewController.setContentScrollView(_:for: .bottom)` so iOS 26
 * `minimizeBehavior="onScrollDown"` keeps tracking after PagerView or tab switches.
 */
export function scheduleTabBarScrollSync(): void {
  if (!SUPPORTS_TAB_BAR_MINIMIZE) return;

  if (pendingFrameId !== null) {
    cancelAnimationFrame(pendingFrameId);
    pendingFrameId = null;
  }
  if (pendingTimerId !== null) {
    clearTimeout(pendingTimerId);
    pendingTimerId = null;
  }

  pendingFrameId = requestAnimationFrame(() => {
    pendingFrameId = null;
    syncTabBarScrollView();
  });

  pendingTimerId = setTimeout(() => {
    pendingTimerId = null;
    syncTabBarScrollView();
  }, 180);
}
