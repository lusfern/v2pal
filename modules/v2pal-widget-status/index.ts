import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';

interface V2PalWidgetStatusNativeModule {
  getInstalledWidgets(widgetNames: string[]): Promise<string[]>;
  cacheSharedHotTopics?(topics: Record<string, unknown>[]): void;
}

const nativeModule =
  Platform.OS === 'ios' || Platform.OS === 'android'
    ? requireOptionalNativeModule<V2PalWidgetStatusNativeModule>('V2PalWidgetStatus')
    : null;

export function isWidgetStatusNativeAvailable(): boolean {
  return nativeModule !== null;
}

export function cacheSharedHotTopicsNative(topics: readonly Record<string, unknown>[]): void {
  if (Platform.OS !== 'ios' || !nativeModule || topics.length === 0) {
    return;
  }
  if (typeof nativeModule.cacheSharedHotTopics !== 'function') {
    return;
  }
  try {
    nativeModule.cacheSharedHotTopics(topics.slice(0, 10));
  } catch (err) {
    if (__DEV__) {
      console.warn('[V2PalWidgetStatus] Failed to cache shared hot topics:', err);
    }
  }
}

export async function getInstalledWidgetsNative(
  widgetNames: readonly string[],
): Promise<string[] | null> {
  if (!nativeModule) return null;
  try {
    const installed = await nativeModule.getInstalledWidgets([...widgetNames]);
    return Array.isArray(installed)
      ? installed.filter((item): item is string => typeof item === 'string')
      : null;
  } catch (err) {
    if (__DEV__) {
      console.warn('[V2PalWidgetStatus] Failed to query installed widgets:', err);
    }
    return null;
  }
}
