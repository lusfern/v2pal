import type { WebSession } from '@/api/types';

/**
 * 安全解析本地持久化存储的 WebSession JSON。
 */
export function parseStoredWebSession(raw: string | null): WebSession | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<WebSession> | null;
    if (!parsed || typeof parsed !== 'object') return null;
    if (typeof parsed.username !== 'string' || !parsed.username.trim()) return null;

    return {
      username: parsed.username,
      avatar: typeof parsed.avatar === 'string' ? parsed.avatar : undefined,
      once: typeof parsed.once === 'string' ? parsed.once : undefined,
      cookie: typeof parsed.cookie === 'string' ? parsed.cookie : undefined,
      loggedInAt: typeof parsed.loggedInAt === 'number' ? parsed.loggedInAt : Date.now(),
    };
  } catch {
    return null;
  }
}

/**
 * 从 WebSession 中提取规范化后的账号隔离键（例如 `user:alice`）。
 */
export function resolveWebSessionAccountKey(
  session: Pick<WebSession, 'username'> | null | undefined,
): string | null {
  const username = typeof session?.username === 'string' ? session.username.trim() : '';
  return username ? `user:${username.toLowerCase()}` : null;
}
