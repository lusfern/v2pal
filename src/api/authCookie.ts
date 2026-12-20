import { Platform } from 'react-native';

import { getWebSession, getWebSessionKey } from '@/api/client';
import {
  extractA2CookiePair,
  extractA2OCookiePair,
  extractAuthCookieHeader,
  mergeAuthCookiePairs,
  type ExtractedA2Cookie,
} from '@/api/cookieParser';
import type { WebSession } from '@/api/types';
import * as nativeCookieStore from '../../modules/v2pal-cookie-store';
import type { NativeV2exCookieSnapshot } from '../../modules/v2pal-cookie-store';

export const isNativeCookieStoreAvailable = nativeCookieStore.isCookieStoreNativeAvailable;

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

function supportsMultiAuthCookieNative(): boolean {
  if (typeof nativeCookieStore.isMultiAuthCookieNativeSupported === 'function') {
    return nativeCookieStore.isMultiAuthCookieNativeSupported();
  }
  return typeof nativeCookieStore.setV2exAuthCookiesNative === 'function';
}

async function writeNativeAuthCookies(
  cookieHeader: string,
  options?: { a2ExpiresAtMs?: number; a2oExpiresAtMs?: number },
): Promise<boolean> {
  if (typeof nativeCookieStore.setV2exAuthCookiesNative === 'function') {
    return nativeCookieStore.setV2exAuthCookiesNative(cookieHeader, options);
  }
  const a2Only = extractA2CookiePair(cookieHeader);
  if (!a2Only) return false;
  return nativeCookieStore.setV2exAuthCookieNative(a2Only, options?.a2ExpiresAtMs);
}

function shouldPromoteNativeA2(
  nativeSnapshot: NativeV2exCookieSnapshot | null,
  setCookieA2?: ExtractedA2Cookie | null,
  targetA2Cookie?: string | null,
  promoteWhenMetadataMissing = false,
): boolean {
  if (!nativeSnapshot?.hasA2) return true;
  if ((nativeSnapshot.a2Count ?? 0) > 1) return true;
  if (targetA2Cookie && extractA2CookiePair(nativeSnapshot.a2Cookie) !== targetA2Cookie) {
    return true;
  }
  if (nativeSnapshot.isSessionOnly === true || setCookieA2?.isSessionOnly === true) {
    return true;
  }
  if (
    promoteWhenMetadataMissing &&
    nativeSnapshot.domain === undefined &&
    nativeSnapshot.isSessionOnly === undefined
  ) {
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

function shouldPromoteNativeA2O(
  nativeSnapshot: NativeV2exCookieSnapshot | null,
  setCookieA2O?: ExtractedA2Cookie | null,
  targetA2OCookie?: string | null,
  promoteWhenMetadataMissing = false,
): boolean {
  if (!targetA2OCookie) return false;
  if (!nativeSnapshot?.hasA2O) return true;
  if ((nativeSnapshot.a2oCount ?? 0) > 1) return true;
  if (extractA2OCookiePair(nativeSnapshot.a2oCookie) !== targetA2OCookie) {
    return true;
  }
  if (nativeSnapshot.a2oIsSessionOnly === true || setCookieA2O?.isSessionOnly === true) {
    return true;
  }
  if (
    promoteWhenMetadataMissing &&
    nativeSnapshot.a2oDomain === undefined &&
    nativeSnapshot.a2oIsSessionOnly === undefined
  ) {
    return true;
  }
  if (nativeSnapshot.a2oDomain && nativeSnapshot.a2oDomain.toLowerCase() !== '.v2ex.com') {
    return true;
  }
  if (setCookieA2O?.domain && setCookieA2O.domain.toLowerCase() !== '.v2ex.com') {
    return true;
  }
  return false;
}

function resolveFutureExpiryMs(
  setCookie?: ExtractedA2Cookie | null,
  nativeExpiresAtMs?: number,
): number | undefined {
  const now = Date.now();
  if (
    typeof setCookie?.expiresAtMs === 'number' &&
    Number.isFinite(setCookie.expiresAtMs) &&
    setCookie.expiresAtMs > now
  ) {
    return setCookie.expiresAtMs;
  }
  if (
    typeof nativeExpiresAtMs === 'number' &&
    Number.isFinite(nativeExpiresAtMs) &&
    nativeExpiresAtMs > now
  ) {
    return nativeExpiresAtMs;
  }
  return undefined;
}

/**
 * 登录成功后采集并持久化 `A2` 与 `A2O`（2FA 会话）Cookie：
 * 1. 若原生模块可用且为会话级 / 非 `.v2ex.com` 作用域 / 多域重复 Cookie，升级写入持久化的 `.v2ex.com` Cookie。
 * 2. 返回规范化的 `A2=...` 或 `A2=...; A2O=...` 字符串，供 Keychain (`WEB_SESSION`) 安全备份。
 */
export async function captureAuthCookieAfterLogin(
  setCookieA2?: ExtractedA2Cookie | null,
  setCookieA2O?: ExtractedA2Cookie | null,
): Promise<string | undefined> {
  if (Platform.OS === 'web') return undefined;

  const nativeAvailable = nativeCookieStore.isCookieStoreNativeAvailable();
  const nativeSnapshot = nativeAvailable
    ? await nativeCookieStore.getV2exAuthCookieSnapshotNative()
    : null;
  const a2Cookie =
    extractA2CookiePair(setCookieA2?.cookie) ?? extractA2CookiePair(nativeSnapshot?.a2Cookie);
  const a2oCookie =
    extractA2OCookiePair(setCookieA2O?.cookie) ?? extractA2OCookiePair(nativeSnapshot?.a2oCookie);
  const mergedCookie = mergeAuthCookiePairs(a2Cookie, a2oCookie);

  if (!a2Cookie || !mergedCookie) {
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

  const a2ExpiresAtMs = resolveFutureExpiryMs(setCookieA2, nativeSnapshot?.expiresAtMs);
  const a2oExpiresAtMs = resolveFutureExpiryMs(
    setCookieA2O,
    nativeSnapshot?.a2oExpiresAtMs ?? a2ExpiresAtMs,
  );
  let promoted = false;
  const supportsMultiCookie = supportsMultiAuthCookieNative();
  if (
    nativeAvailable &&
    (shouldPromoteNativeA2(nativeSnapshot, setCookieA2, a2Cookie, true) ||
      (supportsMultiCookie && shouldPromoteNativeA2O(nativeSnapshot, setCookieA2O, a2oCookie, true)))
  ) {
    promoted = await writeNativeAuthCookies(mergedCookie, {
      a2ExpiresAtMs,
      a2oExpiresAtMs,
    });
  }

  if (isDevMode()) {
    console.log('[Auth][Cookie] login captured', {
      source: setCookieA2 ? 'set-cookie' : 'native-store',
      nativeAvailable,
      hasA2O: Boolean(a2oCookie),
      domain: nativeSnapshot?.domain ?? setCookieA2?.domain ?? 'unknown',
      isSessionOnly: nativeSnapshot?.isSessionOnly ?? setCookieA2?.isSessionOnly ?? 'unknown',
      expiresAt: formatExpiryForLog(a2ExpiresAtMs),
      promoted,
    });
  }

  return mergedCookie;
}

/**
 * 校验并同步原生 Cookie 存储与 Keychain 中的 `A2` / `A2O` 凭证（按 WebSession 引用去重并发调用）：
 * - 原生存储已有有效 `A2`（且未缺失 Keychain 中的 `A2O`）：若为会话级或限定子域则升级为持久化 `.v2ex.com`，并按需回填 Keychain；
 * - 原生存储缺失 `A2` 或 `A2O` 但 Keychain 有备份（或 `forceRestoreStored`）：自动回写进原生存储（`NSHTTPCookieStorage` / `CookieManager`）。
 */
export async function ensureNativeAuthCookieSynced(
  webSession: WebSession | null,
  options?: {
    onBackfillCookie?: (cookie: string) => Promise<void> | void;
    reason?: string;
    forceRestoreStored?: boolean;
    isSessionStillCurrent?: () => boolean;
  },
): Promise<EnsureNativeAuthCookieResult> {
  if (Platform.OS === 'web' || !webSession?.username) {
    return { synced: false, restored: false, backfilled: false };
  }

  const targetKey = getWebSessionKey(webSession);
  const activeKeyAtStart = getWebSessionKey(getWebSession());
  const isStillCurrent = (): boolean => {
    if (options?.isSessionStillCurrent) {
      return options.isSessionStillCurrent();
    }
    const activeKeyNow = getWebSessionKey(getWebSession());
    if (activeKeyAtStart !== null) {
      return activeKeyNow === targetKey;
    }
    return activeKeyNow === null || activeKeyNow === targetKey;
  };

  if (!isStillCurrent()) {
    return { synced: false, restored: false, backfilled: false };
  }

  const forceRestoreStored = Boolean(options?.forceRestoreStored);
  const existingTask = !forceRestoreStored ? syncInFlightBySession.get(webSession) : undefined;
  if (existingTask) {
    return existingTask;
  }

  const task = (async (): Promise<EnsureNativeAuthCookieResult> => {
    const storedHeader = extractAuthCookieHeader(webSession.cookie);
    const storedA2 = extractA2CookiePair(storedHeader);
    const storedA2O = extractA2OCookiePair(storedHeader);
    const reason = options?.reason ?? 'unspecified';

    if (!nativeCookieStore.isCookieStoreNativeAvailable()) {
      return {
        synced: Boolean(storedA2),
        restored: false,
        backfilled: false,
        cookie: storedHeader ?? undefined,
      };
    }

    const supportsMultiCookie = supportsMultiAuthCookieNative();

    if (forceRestoreStored && storedHeader) {
      if (!isStillCurrent()) {
        return { synced: false, restored: false, backfilled: false };
      }
      const ok = await writeNativeAuthCookies(storedHeader);
      const fullyRestored = ok && (!storedA2O || supportsMultiCookie);
      if (isDevMode()) {
        console.log(
          `[Auth][Cookie] force-restored native auth cookies from Keychain (reason=${reason}, hasA2O=${Boolean(storedA2O)}, multiSupported=${supportsMultiCookie}, ok=${ok})`,
        );
      }
      return {
        synced: ok,
        restored: fullyRestored,
        backfilled: false,
        cookie: storedHeader,
      };
    }

    const snapshot = await nativeCookieStore.getV2exAuthCookieSnapshotNative();
    if (!isStillCurrent()) {
      return { synced: false, restored: false, backfilled: false };
    }
    if (snapshot?.hasA2 && snapshot.a2Cookie) {
      const normalizedNativeA2 = extractA2CookiePair(snapshot.a2Cookie) ?? snapshot.a2Cookie;
      const normalizedNativeA2O = extractA2OCookiePair(snapshot.a2oCookie);
      const effectiveA2O = normalizedNativeA2O ?? storedA2O;
      const mergedCookie =
        mergeAuthCookiePairs(normalizedNativeA2, effectiveA2O) ?? normalizedNativeA2;

      const nativeHasA2O =
        Boolean(normalizedNativeA2O) ||
        (!supportsMultiCookie && snapshot.cookieNames.includes('A2O'));
      const missingNativeA2O = Boolean(storedA2O && !nativeHasA2O);
      const needWriteForA2 = shouldPromoteNativeA2(snapshot, null, normalizedNativeA2);
      const needWriteForA2O =
        supportsMultiCookie &&
        (missingNativeA2O || shouldPromoteNativeA2O(snapshot, null, effectiveA2O));
      let restored = false;
      if (needWriteForA2 || needWriteForA2O) {
        const a2ExpiresAtMs = resolveFutureExpiryMs(null, snapshot.expiresAtMs);
        const a2oExpiresAtMs = resolveFutureExpiryMs(
          null,
          snapshot.a2oExpiresAtMs ?? a2ExpiresAtMs,
        );
        const ok = await writeNativeAuthCookies(mergedCookie, {
          a2ExpiresAtMs,
          a2oExpiresAtMs,
        });
        if (missingNativeA2O && supportsMultiCookie) {
          restored = ok;
        }
      }

      if (!isStillCurrent()) {
        return { synced: false, restored: false, backfilled: false };
      }

      let backfilled = false;
      if (mergedCookie !== storedHeader && options?.onBackfillCookie) {
        try {
          await options.onBackfillCookie(mergedCookie);
          backfilled = true;
        } catch {
          // Ignore backfill persistence errors
        }
      }

      return {
        synced: true,
        restored,
        backfilled,
        cookie: mergedCookie,
      };
    }

    if (storedHeader) {
      if (!isStillCurrent()) {
        return { synced: false, restored: false, backfilled: false };
      }
      const ok = await writeNativeAuthCookies(storedHeader);
      const fullyRestored = ok && (!storedA2O || supportsMultiCookie);
      if (isDevMode()) {
        console.log(
          `[Auth][Cookie] restored native auth cookies from Keychain (reason=${reason}, hasA2O=${Boolean(storedA2O)}, multiSupported=${supportsMultiCookie}, ok=${ok})`,
        );
      }
      return {
        synced: ok,
        restored: fullyRestored,
        backfilled: false,
        cookie: storedHeader,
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

  if (!forceRestoreStored) {
    syncInFlightBySession.set(webSession, task);
  }
  try {
    return await task;
  } finally {
    if (!forceRestoreStored && syncInFlightBySession.get(webSession) === task) {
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

  const nativeAvailable = nativeCookieStore.isCookieStoreNativeAvailable();
  const snapshot = nativeAvailable
    ? await nativeCookieStore.getV2exAuthCookieSnapshotNative()
    : null;

  console.warn('[Auth][Cookie] session expired', {
    path: context.path ?? 'unknown',
    finalUrl: context.finalUrl ?? 'unknown',
    nativeAvailable,
    nativeHasA2: Boolean(snapshot?.hasA2),
    nativeHasA2O: Boolean(snapshot?.hasA2O),
    domain: snapshot?.domain ?? 'none',
    isSessionOnly: snapshot?.isSessionOnly ?? 'unknown',
    expiresAt: formatExpiryForLog(snapshot?.expiresAtMs),
    cookieNames: snapshot?.cookieNames ?? [],
    hasStoredA2: context.hasStoredA2,
  });
}
