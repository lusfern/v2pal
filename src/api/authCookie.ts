import { Platform } from 'react-native';

import { extractA2CookiePair, type ExtractedA2Cookie } from '@/api/cookieParser';
import type { WebSession } from '@/api/types';
import {
  getV2exAuthCookieSnapshotNative,
  isCookieStoreNativeAvailable,
  setV2exAuthCookieNative,
  type NativeV2exCookieSnapshot,
} from '../../modules/v2pal-cookie-store';

export const isNativeCookieStoreAvailable = isCookieStoreNativeAvailable;

export interface EnsureNativeAuthCookieResult {
  synced: boolean;
  restored: boolean;
  backfilled: boolean;
  cookie?: string;
}

const syncInFlightBySession = new WeakMap<WebSession, Promise<EnsureNativeAuthCookieResult>>();

function isDevMode(): boolean {
  return typeof __DEV__ !== 'undefined' && Boolean(__DEV__);
}

function formatExpiryForLog(expiresAtMs?: number): string {
  if (typeof expiresAtMs !== 'number' || !Number.isFinite(expiresAtMs)) {
    return 'none';
  }
  return new Date(expiresAtMs).toISOString();
}

function shouldPromoteNativeCookie(
  nativeSnapshot: NativeV2exCookieSnapshot | null,
  setCookieA2?: ExtractedA2Cookie | null,
): boolean {
  if (!nativeSnapshot?.hasA2) return true;
  if (nativeSnapshot.isSessionOnly === true || setCookieA2?.isSessionOnly === true) {
    return true;
  }
  if (nativeSnapshot.domain && nativeSnapshot.domain.toLowerCase() !== '.v2ex.com') {
    return true;
  }
  if (setCookieA2?.domain && setCookieA2.domain.toLowerCase() !== '.v2ex.com') {
    return true;
  }
  return false;
}

function resolveFutureExpiryMs(
  setCookieA2?: ExtractedA2Cookie | null,
  nativeSnapshot?: NativeV2exCookieSnapshot | null,
): number | undefined {
  const now = Date.now();
  if (
    typeof setCookieA2?.expiresAtMs === 'number' &&
    Number.isFinite(setCookieA2.expiresAtMs) &&
    setCookieA2.expiresAtMs > now
  ) {
    return setCookieA2.expiresAtMs;
  }
  if (
    typeof nativeSnapshot?.expiresAtMs === 'number' &&
    Number.isFinite(nativeSnapshot.expiresAtMs) &&
    nativeSnapshot.expiresAtMs > now
  ) {
    return nativeSnapshot.expiresAtMs;
  }
  return undefined;
}

/**
 * 登录成功后采集并持久化 `A2` Cookie：
 * 1. 若原生模块可用且为会话级 / 非 `.v2ex.com` 作用域 Cookie，升级写入持久化的 `.v2ex.com` Cookie。
 * 2. 返回规范化的 `A2=...` 字符串，供 Keychain (`WEB_SESSION`) 安全备份。
 */
export async function captureAuthCookieAfterLogin(
  setCookieA2?: ExtractedA2Cookie | null,
): Promise<string | undefined> {
  if (Platform.OS === 'web') return undefined;

  const nativeAvailable = isCookieStoreNativeAvailable();
  const nativeSnapshot = nativeAvailable ? await getV2exAuthCookieSnapshotNative() : null;
  const a2Cookie =
    extractA2CookiePair(setCookieA2?.cookie) ?? extractA2CookiePair(nativeSnapshot?.a2Cookie);

  if (!a2Cookie) {
    if (isDevMode()) {
      console.log('[Auth][Cookie] login captured', {
        source: 'none',
        nativeAvailable,
        promoted: false,
        cookieNames: nativeSnapshot?.cookieNames ?? [],
      });
    }
    return undefined;
  }

  const expiresAtMs = resolveFutureExpiryMs(setCookieA2, nativeSnapshot);
  let promoted = false;
  if (nativeAvailable && shouldPromoteNativeCookie(nativeSnapshot, setCookieA2)) {
    promoted = await setV2exAuthCookieNative(a2Cookie, expiresAtMs);
  }

  if (isDevMode()) {
    console.log('[Auth][Cookie] login captured', {
      source: setCookieA2 ? 'set-cookie' : 'native-store',
      nativeAvailable,
      domain: nativeSnapshot?.domain ?? setCookieA2?.domain ?? 'unknown',
      isSessionOnly: nativeSnapshot?.isSessionOnly ?? setCookieA2?.isSessionOnly ?? 'unknown',
      expiresAt: formatExpiryForLog(expiresAtMs),
      promoted,
    });
  }

  return a2Cookie;
}

/**
 * 校验并同步原生 Cookie 存储与 Keychain 中的 `A2` 凭证（按 WebSession 引用去重并发调用）：
 * - 原生存储已有有效 `A2`：若为会话级或限定子域则升级为持久化 `.v2ex.com`，并按需回填 Keychain；
 * - 原生存储缺失 `A2` 但 Keychain 有备份：自动回写进原生存储（`NSHTTPCookieStorage` / `CookieManager`）。
 */
export async function ensureNativeAuthCookieSynced(
  webSession: WebSession | null,
  options?: {
    onBackfillCookie?: (cookie: string) => Promise<void> | void;
    reason?: string;
  },
): Promise<EnsureNativeAuthCookieResult> {
  if (Platform.OS === 'web' || !webSession?.username) {
    return { synced: false, restored: false, backfilled: false };
  }

  const existingTask = syncInFlightBySession.get(webSession);
  if (existingTask) {
    return existingTask;
  }

  const task = (async (): Promise<EnsureNativeAuthCookieResult> => {
    const storedA2 = extractA2CookiePair(webSession.cookie);
    const reason = options?.reason ?? 'unspecified';

    if (!isCookieStoreNativeAvailable()) {
      return {
        synced: Boolean(storedA2),
        restored: false,
        backfilled: false,
        cookie: storedA2 ?? undefined,
      };
    }

    const snapshot = await getV2exAuthCookieSnapshotNative();
    if (snapshot?.hasA2 && snapshot.a2Cookie) {
      const normalizedNativeA2 = extractA2CookiePair(snapshot.a2Cookie) ?? snapshot.a2Cookie;
      if (shouldPromoteNativeCookie(snapshot, null)) {
        await setV2exAuthCookieNative(normalizedNativeA2, resolveFutureExpiryMs(null, snapshot));
      }

      let backfilled = false;
      if (normalizedNativeA2 !== storedA2 && options?.onBackfillCookie) {
        try {
          await options.onBackfillCookie(normalizedNativeA2);
          backfilled = true;
        } catch {
          // Ignore backfill persistence errors
        }
      }

      return {
        synced: true,
        restored: false,
        backfilled,
        cookie: normalizedNativeA2,
      };
    }

    if (storedA2) {
      const ok = await setV2exAuthCookieNative(storedA2);
      if (isDevMode()) {
        console.log(
          `[Auth][Cookie] restored native A2 from Keychain (reason=${reason}, ok=${ok})`,
        );
      }
      return {
        synced: ok,
        restored: ok,
        backfilled: false,
        cookie: storedA2,
      };
    }

    if (isDevMode()) {
      console.log(
        `[Auth][Cookie] missing A2 in both native store and Keychain (reason=${reason}, cookieNames=${JSON.stringify(snapshot?.cookieNames ?? [])})`,
      );
    }

    return {
      synced: false,
      restored: false,
      backfilled: false,
    };
  })();

  syncInFlightBySession.set(webSession, task);
  try {
    return await task;
  } finally {
    if (syncInFlightBySession.get(webSession) === task) {
      syncInFlightBySession.delete(webSession);
    }
  }
}

/**
 * 仅在开发模式下输出脱敏后的 Cookie 健康度诊断信息（严禁打印真实 Cookie 值）。
 */
export async function logSessionExpiredCookieDiagnostics(context: {
  path?: string;
  finalUrl?: string;
  hasStoredA2: boolean;
}): Promise<void> {
  if (!isDevMode() || Platform.OS === 'web') return;

  const nativeAvailable = isCookieStoreNativeAvailable();
  const snapshot = nativeAvailable ? await getV2exAuthCookieSnapshotNative() : null;

  console.warn('[Auth][Cookie] session expired', {
    path: context.path ?? 'unknown',
    finalUrl: context.finalUrl ?? 'unknown',
    nativeAvailable,
    nativeHasA2: Boolean(snapshot?.hasA2),
    domain: snapshot?.domain ?? 'none',
    isSessionOnly: snapshot?.isSessionOnly ?? 'unknown',
    expiresAt: formatExpiryForLog(snapshot?.expiresAtMs),
    cookieNames: snapshot?.cookieNames ?? [],
    hasStoredA2: context.hasStoredA2,
  });
}
