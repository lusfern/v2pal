import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';

export interface AndroidInstallSourceInfo {
  installingPackageName: string | null;
  buildChannel: string | null;
}

export interface GooglePlayUpdateCheckResult {
  available: boolean;
  downloaded: boolean;
  availableVersionCode: number | null;
  immediateAllowed: boolean;
  flexibleAllowed: boolean;
}

export type GooglePlayUpdateStartResult =
  | 'accepted'
  | 'cancelled'
  | 'completed'
  | 'failed'
  | 'in_progress'
  | 'unavailable';

interface V2PalAndroidUpdateNativeModule {
  getInstallSourceInfo(): AndroidInstallSourceInfo | null;
  openOpenByDefaultSettings?(): boolean;
  checkPlayUpdate(): Promise<GooglePlayUpdateCheckResult>;
  startPlayUpdate(): Promise<GooglePlayUpdateStartResult>;
}

const nativeModule =
  Platform.OS === 'android'
    ? requireOptionalNativeModule<V2PalAndroidUpdateNativeModule>('V2PalAndroidUpdate')
    : null;

export function isAndroidUpdateNativeAvailable(): boolean {
  return nativeModule !== null;
}

export function openAndroidOpenByDefaultSettings(): boolean {
  if (!nativeModule || typeof nativeModule.openOpenByDefaultSettings !== 'function') {
    return false;
  }
  try {
    return Boolean(nativeModule.openOpenByDefaultSettings());
  } catch (err) {
    if (__DEV__) {
      console.warn('[V2PalAndroidUpdate] Failed to open default-link settings:', err);
    }
    return false;
  }
}

export function getAndroidInstallSourceInfo(): AndroidInstallSourceInfo | null {
  if (!nativeModule) return null;
  try {
    const info = nativeModule.getInstallSourceInfo();
    if (!info || typeof info !== 'object') {
      return null;
    }
    return {
      installingPackageName:
        typeof info.installingPackageName === 'string' && info.installingPackageName.trim().length > 0
          ? info.installingPackageName.trim()
          : null,
      buildChannel:
        typeof info.buildChannel === 'string' && info.buildChannel.trim().length > 0
          ? info.buildChannel.trim()
          : null,
    };
  } catch (err) {
    if (__DEV__) {
      console.warn('[V2PalAndroidUpdate] Failed to read install source info:', err);
    }
    return null;
  }
}

export async function checkGooglePlayUpdateNative(): Promise<GooglePlayUpdateCheckResult | null> {
  if (!nativeModule) return null;
  return nativeModule.checkPlayUpdate();
}

export async function startGooglePlayUpdateNative(): Promise<GooglePlayUpdateStartResult> {
  if (!nativeModule) return 'unavailable';
  try {
    return await nativeModule.startPlayUpdate();
  } catch (err) {
    if (__DEV__) {
      console.warn('[V2PalAndroidUpdate] Failed to start Play update flow:', err);
    }
    return 'failed';
  }
}
