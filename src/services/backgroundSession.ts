import { ensureNativeAuthCookieSynced } from '@/api/authCookie';
import { configureApiClient } from '@/api/client';
import { DEFAULT_API_HOST } from '@/api/config';
import type { WebSession } from '@/api/types';
import { parseStoredWebSession } from '@/store/sessionStorage';
import { getSecureItem, STORAGE_KEYS } from '@/store/storage';

/**
 * 在后台任务无 React 上下文的环境下水合 Token 与网页会话。
 */
export async function hydrateBackgroundCredentials(): Promise<{
  token: string | null;
  webSession: WebSession | null;
}> {
  const [savedToken, savedWebJson] = await Promise.all([
    getSecureItem(STORAGE_KEYS.TOKEN),
    getSecureItem(STORAGE_KEYS.WEB_SESSION),
  ]);

  const webSession = parseStoredWebSession(savedWebJson);

  if (webSession) {
    await ensureNativeAuthCookieSynced(webSession, { reason: 'background_task' });
  }

  configureApiClient({
    token: savedToken,
    webSession,
    host: DEFAULT_API_HOST,
  });

  return { token: savedToken, webSession };
}

/**
 * 在后台任务无 React 上下文的环境下水合认证信息、网页 Cookie 与规范化 accountKey。
 */
export async function hydrateBackgroundSession(): Promise<{
  token: string | null;
  webSession: WebSession | null;
  accountKey: string;
}> {
  const [savedToken, savedAccountsRaw, savedWebJson] = await Promise.all([
    getSecureItem(STORAGE_KEYS.TOKEN),
    getSecureItem(STORAGE_KEYS.SAVED_TOKEN_ACCOUNTS),
    getSecureItem(STORAGE_KEYS.WEB_SESSION),
  ]);

  const webSession = parseStoredWebSession(savedWebJson);

  if (webSession) {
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

  configureApiClient({
    token: savedToken,
    webSession,
    host: DEFAULT_API_HOST,
  });

  return { token: savedToken, webSession, accountKey };
}
