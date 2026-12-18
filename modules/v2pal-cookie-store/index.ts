import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';

export interface NativeV2exCookieSnapshot {
  hasA2: boolean;
  a2Cookie?: string;
  domain?: string;
  path?: string;
  isSessionOnly?: boolean;
  isSecure?: boolean;
  isHttpOnly?: boolean;
  expiresAtMs?: number;
  cookieNames: string[];
}

interface V2PalCookieStoreNativeModule {
  getV2exAuthCookieSnapshot(): Promise<NativeV2exCookieSnapshot>;
  setV2exAuthCookie(a2Cookie: string, expiresAtMs?: number | null): Promise<boolean>;
}

const nativeModule =
  Platform.OS === 'ios' || Platform.OS === 'android'
    ? requireOptionalNativeModule<V2PalCookieStoreNativeModule>('V2PalCookieStore')
    : null;

export function isCookieStoreNativeAvailable(): boolean {
  return nativeModule !== null;
}

export async function getV2exAuthCookieSnapshotNative(): Promise<NativeV2exCookieSnapshot | null> {
  if (!nativeModule) return null;
  try {
    const raw = await nativeModule.getV2exAuthCookieSnapshot();
    if (!raw || typeof raw !== 'object') return null;
    return {
      hasA2: Boolean(raw.hasA2),
      a2Cookie: typeof raw.a2Cookie === 'string' ? raw.a2Cookie : undefined,
      domain: typeof raw.domain === 'string' ? raw.domain : undefined,
      path: typeof raw.path === 'string' ? raw.path : undefined,
      isSessionOnly: typeof raw.isSessionOnly === 'boolean' ? raw.isSessionOnly : undefined,
      isSecure: typeof raw.isSecure === 'boolean' ? raw.isSecure : undefined,
      isHttpOnly: typeof raw.isHttpOnly === 'boolean' ? raw.isHttpOnly : undefined,
      expiresAtMs:
        typeof raw.expiresAtMs === 'number' && Number.isFinite(raw.expiresAtMs)
          ? raw.expiresAtMs
          : undefined,
      cookieNames: Array.isArray(raw.cookieNames)
        ? raw.cookieNames.filter((item): item is string => typeof item === 'string')
        : [],
    };
  } catch (err) {
    if (__DEV__) {
      console.warn('[V2PalCookieStore] Failed to inspect native cookies:', err);
    }
    return null;
  }
}

export async function setV2exAuthCookieNative(
  a2Cookie: string,
  expiresAtMs?: number,
): Promise<boolean> {
  if (!nativeModule) return false;
  try {
    const result = await nativeModule.setV2exAuthCookie(
      a2Cookie,
      typeof expiresAtMs === 'number' && Number.isFinite(expiresAtMs) ? expiresAtMs : null,
    );
    return Boolean(result);
  } catch (err) {
    if (__DEV__) {
      console.warn('[V2PalCookieStore] Failed to persist native cookie:', err);
    }
    return false;
  }
}
