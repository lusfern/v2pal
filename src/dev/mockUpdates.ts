import { DevSettings, Platform } from 'react-native';

type DevMockCountListener = (count: number) => boolean;

const homeFeedListeners = new Set<DevMockCountListener>();
const topicRepliesListeners = new Set<DevMockCountListener>();

let devMenuRegistered = false;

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
