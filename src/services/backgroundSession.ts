import { ensureNativeAuthCookieSynced } from '@/api/authCookie';
import { configureApiClient, getApiToken, getWebSession } from '@/api/client';
import { DEFAULT_API_HOST } from '@/api/config';
import type { WebSession } from '@/api/types';
import { parseStoredWebSession } from '@/store/sessionStorage';
import { readSecureItemResult, STORAGE_KEYS } from '@/store/storage';

/**
 * 在后台任务无 React 上下文的环境下水合 Token 与网页会话。
 * 当 Keychain 读取异常（如 iOS 锁屏期间后台唤醒）时，保留内存中已有的会话，避免误清空 runtimeConfig。
 */
export async function hydrateBackgroundCredentials(): Promise<{
  token: string | null;
  webSession: WebSession | null;
  tokenReadFailed?: boolean;
  webSessionReadFailed?: boolean;
}> {
  const [tokenResult, webResult] = await Promise.all([
    readSecureItemResult(STORAGE_KEYS.TOKEN),
    readSecureItemResult(STORAGE_KEYS.WEB_SESSION),
  ]);

  const savedToken = tokenResult.ok ? tokenResult.value : getApiToken();
  const webSession = webResult.ok ? parseStoredWebSession(webResult.value) : getWebSession();

  if (webResult.ok && webSession) {
    await ensureNativeAuthCookieSynced(webSession, { reason: 'background_task' });
  }

  const nextConfig: Parameters<typeof configureApiClient>[0] = {
    host: DEFAULT_API_HOST,
  };
  if (tokenResult.ok) {
    nextConfig.token = savedToken;
  }
  if (webResult.ok) {
    nextConfig.webSession = webSession;
  }
  configureApiClient(nextConfig);

  return {
    token: savedToken,
    webSession,
    tokenReadFailed: !tokenResult.ok,
    webSessionReadFailed: !webResult.ok,
  };
}

/**
 * 在后台任务无 React 上下文的环境下水合认证信息、网页 Cookie 与规范化 accountKey。
 * 当 Keychain 读取异常（如 iOS 锁屏期间后台唤醒）时，保留内存中已有的会话，避免误清空 runtimeConfig。
 */
export async function hydrateBackgroundSession(): Promise<{
  token: string | null;
  webSession: WebSession | null;
  accountKey: string;
  tokenReadFailed?: boolean;
  webSessionReadFailed?: boolean;
}> {
  const [tokenResult, savedAccountsResult, webResult] = await Promise.all([
    readSecureItemResult(STORAGE_KEYS.TOKEN),
    readSecureItemResult(STORAGE_KEYS.SAVED_TOKEN_ACCOUNTS),
    readSecureItemResult(STORAGE_KEYS.WEB_SESSION),
  ]);

  const savedToken = tokenResult.ok ? tokenResult.value : getApiToken();
  const savedAccountsRaw = savedAccountsResult.ok ? savedAccountsResult.value : null;
  const webSession = webResult.ok ? parseStoredWebSession(webResult.value) : getWebSession();

  if (webResult.ok && webSession) {
    await ensureNativeAuthCookieSynced(webSession, { reason: 'background_task' });
  }

  let activeTokenUsername: string | undefined;
  if (savedToken && savedAccountsRaw) {
    try {
      const parsedAccounts = JSON.parse(savedAccountsRaw) as unknown;
      if (Array.isArray(parsedAccounts)) {
        const matched = parsedAccounts.find((item): item is { token: string; username: string } =>
          Boolean(
            item &&
            typeof item === 'object' &&
            (item as { token?: unknown }).token === savedToken &&
            typeof (item as { username?: unknown }).username === 'string',
          ),
        );
        activeTokenUsername = matched?.username;
      }
    } catch {
      activeTokenUsername = undefined;
    }
  }

  const activeUsername = activeTokenUsername ?? webSession?.username;
  const accountKey = activeUsername ? `user:${activeUsername.toLowerCase()}` : 'guest';

  const nextConfig: Parameters<typeof configureApiClient>[0] = {
    host: DEFAULT_API_HOST,
  };
  if (tokenResult.ok) {
    nextConfig.token = savedToken;
  }
  if (webResult.ok) {
    nextConfig.webSession = webSession;
  }
  configureApiClient(nextConfig);

  return {
    token: savedToken,
    webSession,
    accountKey,
    tokenReadFailed: !tokenResult.ok,
    webSessionReadFailed: !webResult.ok,
  };
}
