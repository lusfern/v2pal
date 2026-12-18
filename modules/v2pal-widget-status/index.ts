import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';

interface V2PalWidgetStatusNativeModule {
  getInstalledWidgets(widgetNames: string[]): Promise<string[]>;
}

const nativeModule =
  Platform.OS === 'ios' || Platform.OS === 'android'
    ? requireOptionalNativeModule<V2PalWidgetStatusNativeModule>('V2PalWidgetStatus')
    : null;

export function isWidgetStatusNativeAvailable(): boolean {
  return nativeModule !== null;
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
