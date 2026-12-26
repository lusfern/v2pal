import { DevSettings, Platform } from 'react-native';

type DevMockCountListener = (count: number) => boolean;
type DevLocateBannerPreviewListener = (enabled: boolean) => void;

const homeFeedListeners = new Set<DevMockCountListener>();
const topicRepliesListeners = new Set<DevMockCountListener>();
const locateBannerPreviewListeners = new Set<DevLocateBannerPreviewListener>();

let devMenuRegistered = false;
let devLocateBannerPreviewEnabled = false;

export function getDevLocateBannerPreviewEnabled(): boolean {
  return __DEV__ ? devLocateBannerPreviewEnabled : false;
}

export function setDevLocateBannerPreview(enabled: boolean): void {
  if (!__DEV__) return;
  if (devLocateBannerPreviewEnabled === enabled) return;
  devLocateBannerPreviewEnabled = enabled;
  for (const listener of locateBannerPreviewListeners) {
    listener(enabled);
  }
}

export function toggleDevLocateBannerPreview(): boolean {
  if (!__DEV__) return false;
  setDevLocateBannerPreview(!devLocateBannerPreviewEnabled);
  return devLocateBannerPreviewEnabled;
}

export function subscribeDevLocateBannerPreview(
  listener: DevLocateBannerPreviewListener,
): () => void {
  if (!__DEV__) return () => {};
  locateBannerPreviewListeners.add(listener);
  return () => {
    locateBannerPreviewListeners.delete(listener);
  };
}

export function triggerDevMockHomeFeedUpdate(count = 3): boolean {
  if (!__DEV__) return false;
  let handled = false;
  for (const listener of homeFeedListeners) {
    if (listener(count)) {
      handled = true;
    }
  }
  return handled;
}

export function triggerDevMockTopicRepliesUpdate(count = 2): boolean {
  if (!__DEV__) return false;
  let handled = false;
  for (const listener of topicRepliesListeners) {
    if (listener(count)) {
      handled = true;
    }
  }
  return handled;
}

function ensureDevMenuItemsRegistered(): void {
  if (!__DEV__ || Platform.OS === 'web' || devMenuRegistered) return;
  devMenuRegistered = true;
  if (typeof DevSettings?.addMenuItem !== 'function') return;

  DevSettings.addMenuItem('模拟首页 3 条新主题更新', () => {
    triggerDevMockHomeFeedUpdate(3);
  });
  DevSettings.addMenuItem('模拟当前帖子 2 条新回复', () => {
    triggerDevMockTopicRepliesUpdate(2);
  });
}

export function subscribeDevMockHomeFeedUpdate(listener: DevMockCountListener): () => void {
  if (!__DEV__) return () => {};
  ensureDevMenuItemsRegistered();
  homeFeedListeners.add(listener);
  return () => {
    homeFeedListeners.delete(listener);
  };
}

export function subscribeDevMockTopicRepliesUpdate(listener: DevMockCountListener): () => void {
  if (!__DEV__) return () => {};
  ensureDevMenuItemsRegistered();
  topicRepliesListeners.add(listener);
  return () => {
    topicRepliesListeners.delete(listener);
  };
}
