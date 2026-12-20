import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';

export interface NativeV2exCookieSnapshot {
  hasA2: boolean;
  a2Count?: number;
  a2Cookie?: string;
  domain?: string;
  path?: string;
  isSessionOnly?: boolean;
  isSecure?: boolean;
  isHttpOnly?: boolean;
  expiresAtMs?: number;
  hasA2O?: boolean;
  a2oCount?: number;
  a2oCookie?: string;
  a2oDomain?: string;
  a2oIsSessionOnly?: boolean;
  a2oExpiresAtMs?: number;
  cookieNames: string[];
}

interface V2PalCookieStoreNativeModule {
  getV2exAuthCookieSnapshot(): Promise<NativeV2exCookieSnapshot>;
  setV2exAuthCookie(a2Cookie: string, expiresAtMs?: number | null): Promise<boolean>;
  setV2exAuthCookies?: (
    cookieHeader: string,
    a2ExpiresAtMs?: number | null,
    a2oExpiresAtMs?: number | null,
  ) => Promise<boolean>;
}

const nativeModule =
  Platform.OS === 'ios' || Platform.OS === 'android'
    ? requireOptionalNativeModule<V2PalCookieStoreNativeModule>('V2PalCookieStore')
    : null;

export function isCookieStoreNativeAvailable(): boolean {
  return nativeModule !== null;
}

export function isMultiAuthCookieNativeSupported(): boolean {
  return typeof nativeModule?.setV2exAuthCookies === 'function';
}

export async function getV2exAuthCookieSnapshotNative(): Promise<NativeV2exCookieSnapshot | null> {
  if (!nativeModule) return null;
  try {
    const raw = await nativeModule.getV2exAuthCookieSnapshot();
    if (!raw || typeof raw !== 'object') return null;
    return {
      hasA2: Boolean(raw.hasA2),
      a2Count:
        typeof raw.a2Count === 'number' && Number.isFinite(raw.a2Count)
          ? raw.a2Count
          : undefined,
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
      hasA2O: typeof raw.hasA2O === 'boolean' ? raw.hasA2O : undefined,
      a2oCount:
        typeof raw.a2oCount === 'number' && Number.isFinite(raw.a2oCount)
          ? raw.a2oCount
          : undefined,
      a2oCookie: typeof raw.a2oCookie === 'string' ? raw.a2oCookie : undefined,
      a2oDomain: typeof raw.a2oDomain === 'string' ? raw.a2oDomain : undefined,
      a2oIsSessionOnly:
        typeof raw.a2oIsSessionOnly === 'boolean' ? raw.a2oIsSessionOnly : undefined,
      a2oExpiresAtMs:
        typeof raw.a2oExpiresAtMs === 'number' && Number.isFinite(raw.a2oExpiresAtMs)
          ? raw.a2oExpiresAtMs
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

export async function setV2exAuthCookiesNative(
  cookieHeader: string,
  options?: {
    a2ExpiresAtMs?: number;
    a2oExpiresAtMs?: number;
  },
): Promise<boolean> {
  if (!nativeModule) return false;
  const a2Exp =
    typeof options?.a2ExpiresAtMs === 'number' && Number.isFinite(options.a2ExpiresAtMs)
      ? options.a2ExpiresAtMs
      : null;
  const a2oExp =
    typeof options?.a2oExpiresAtMs === 'number' && Number.isFinite(options.a2oExpiresAtMs)
      ? options.a2oExpiresAtMs
      : null;

  try {
    if (typeof nativeModule.setV2exAuthCookies === 'function') {
      return Boolean(await nativeModule.setV2exAuthCookies(cookieHeader, a2Exp, a2oExp));
    }
    const a2Match = cookieHeader.match(/(?:^|;\s*)(A2=[^;\r\n]+)/);
    if (!a2Match?.[1]) return false;
    return Boolean(await nativeModule.setV2exAuthCookie(a2Match[1], a2Exp));
  } catch (err) {
    if (__DEV__) {
      console.warn('[V2PalCookieStore] Failed to persist native auth cookies:', err);
    }
    return false;
  }
}
