import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';

interface TabBarScrollSyncNativeModule {
  syncActiveScrollView(): void;
}

const nativeModule =
  Platform.OS === 'ios'
    ? requireOptionalNativeModule<TabBarScrollSyncNativeModule>('TabBarScrollSync')
    : null;

export function syncTabBarScrollView(): void {
  if (!nativeModule) return;
  try {
    nativeModule.syncActiveScrollView();
  } catch {
    // Graceful no-op when native module isn't linked in the current binary
  }
}
