import * as ReactNative from 'react-native';

import { DEFAULT_API_HOST, type ApiHost } from '@/api/config';
import type { RateLimitInfo, V2ApiResponse, WebSession } from '@/api/types';

interface NativeNetworkingModule {
  clearCookies?: (callback: (cleared: boolean) => void) => void;
}

export async function clearNativeCookies(): Promise<void> {
  if (ReactNative.Platform.OS === 'web') return;

  const networking = (ReactNative as unknown as { Networking?: NativeNetworkingModule }).Networking;
  if (typeof networking?.clearCookies === 'function') {
    await new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(done, 1200);
      try {
        networking.clearCookies?.(() => done());
      } catch {
        done();
      }
    });
  }
}

export class V2exApiError extends Error {
  status: number;
  code: 'UNAUTHORIZED' | 'RATE_LIMITED' | 'API_ERROR' | 'NETWORK_ERROR';

  constructor(
    message: string,
    status: number,
    code: 'UNAUTHORIZED' | 'RATE_LIMITED' | 'API_ERROR' | 'NETWORK_ERROR',
  ) {
    super(message);
    this.name = 'V2exApiError';
    this.status = status;
    this.code = code;
  }
}

interface ClientRuntimeConfig {
  token: string | null;
  webSession: WebSession | null;
  host: ApiHost;
  onRateLimit?: (info: RateLimitInfo) => void;
  onUnauthorized?: () => void;
}

const runtimeConfig: ClientRuntimeConfig = {
  token: null,
  webSession: null,
  host: DEFAULT_API_HOST,
};

export function configureApiClient(next: Partial<ClientRuntimeConfig>) {
  Object.assign(runtimeConfig, next);
}

export function getApiToken(): string | null {
  return runtimeConfig.token;
}

export function getWebSession(): WebSession | null {
  return runtimeConfig.webSession;
}

export function hasApiToken(): boolean {
  return Boolean(runtimeConfig.token);
}

export function hasWebSession(): boolean {
  return Boolean(runtimeConfig.webSession?.username);
}

export function getApiHost(): ApiHost {
  return runtimeConfig.host;
}

function captureRateLimit(headers: Headers) {
  const limit = Number(headers.get('X-Rate-Limit-Limit'));
  const remaining = Number(headers.get('X-Rate-Limit-Remaining'));
  const reset = Number(headers.get('X-Rate-Limit-Reset'));

  if (!Number.isNaN(limit) && limit > 0 && !Number.isNaN(remaining)) {
    runtimeConfig.onRateLimit?.({
      limit,
      remaining,
      reset: Number.isNaN(reset) ? 0 : reset,
      updatedAt: Date.now(),
    });
  }
}

const DEFAULT_TIMEOUT_MS = 12_000;

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new V2exApiError(
        `请求超时（${Math.round(timeoutMs / 1000)}s），请检查网络连接后重试`,
        0,
        'NETWORK_ERROR',
      );
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export interface V2RequestOptions {
  method?: 'GET' | 'POST' | 'DELETE';
  body?: Record<string, unknown>;
  tokenOverride?: string;
  skipAuthCallback?: boolean;
}

export async function requestV2<T>(path: string, options: V2RequestOptions = {}): Promise<T> {
  const token = options.tokenOverride ?? runtimeConfig.token;
  if (!token) {
    throw new V2exApiError('请先配置 Personal Access Token', 401, 'UNAUTHORIZED');
  }

  const url = `${runtimeConfig.host}/api/v2${path}`;
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/json',
  };

  let bodyString: string | undefined;
  if (options.body) {
    headers['Content-Type'] = 'application/json';
    bodyString = JSON.stringify(options.body);
  }

  let res: Response;
  try {
    res = await fetchWithTimeout(url, {
      method: options.method ?? 'GET',
      headers,
      body: bodyString,
    });
  } catch (err) {
    if (__DEV__) {
      console.warn(`[V2EX V2] ${options.method ?? 'GET'} ${url} failed:`, err);
    }
    if (err instanceof V2exApiError) throw err;
    throw new V2exApiError(
      err instanceof Error ? `网络请求失败：${err.message}` : '网络请求失败，请检查网络连接',
      0,
      'NETWORK_ERROR',
    );
  }

  captureRateLimit(res.headers);

  if (res.status === 401) {
    if (!options.skipAuthCallback) {
      runtimeConfig.onUnauthorized?.();
    }
    throw new V2exApiError('Token 无效或已过期，请重新登录', 401, 'UNAUTHORIZED');
  }

  if (res.status === 403) {
    let message = '无权限访问该内容或请求被拦截 (403)';
    try {
      const errText = await res.text();
      if (
        errText.includes('cf-browser-verification') ||
        errText.includes('challenge-platform') ||
        /<title>\s*Just a moment/i.test(errText)
      ) {
        message = '请求触发了 Cloudflare 验证，请稍后重试';
      } else if (errText.trim().startsWith('{')) {
        const errJson = JSON.parse(errText) as { message?: string };
        if (errJson?.message) message = errJson.message;
      }
    } catch {
      // ignore non-json 403 body
    }
    throw new V2exApiError(message, 403, 'API_ERROR');
  }

  if (res.status === 429) {
    throw new V2exApiError('已触发 V2EX API 频率限制，请稍后再试', 429, 'RATE_LIMITED');
  }

  if (!res.ok) {
    let message = `请求失败 (${res.status})`;
    try {
      const errJson = (await res.json()) as { message?: string };
      if (errJson?.message) message = errJson.message;
    } catch {
      // ignore non-json error
    }
    throw new V2exApiError(message, res.status, 'API_ERROR');
  }

  const text = await res.text();
  if (!text) {
    return undefined as T;
  }

  const json = JSON.parse(text) as V2ApiResponse<T>;
  if (json && typeof json === 'object' && 'success' in json) {
    if (!json.success) {
      throw new V2exApiError(json.message || 'V2EX API 返回失败', res.status, 'API_ERROR');
    }
    return json.result;
  }

  return json as unknown as T;
}

export async function requestV1<T>(
  path: string,
  options?: { timeoutMs?: number },
): Promise<T> {
  const url = `${runtimeConfig.host}/api${path}`;
  let res: Response;
  try {
    res = await fetchWithTimeout(
      url,
      {
        method: 'GET',
        headers: { Accept: 'application/json' },
      },
      options?.timeoutMs,
    );
  } catch (err) {
    if (__DEV__) {
      console.warn(`[V2EX V1] GET ${url} failed:`, err);
    }
    if (err instanceof V2exApiError) throw err;
    throw new V2exApiError(
      err instanceof Error ? `网络请求失败：${err.message}` : '网络请求失败，请检查网络连接',
      0,
      'NETWORK_ERROR',
    );
  }

  captureRateLimit(res.headers);

  if (res.status === 429) {
    throw new V2exApiError('已触发 V2EX API 频率限制，请稍后再试', 429, 'RATE_LIMITED');
  }

  if (!res.ok) {
    throw new V2exApiError(`V1 接口请求失败 (${res.status})`, res.status, 'API_ERROR');
  }

  return (await res.json()) as T;
}

export interface WebRequestOptions {
  method?: 'GET' | 'POST';
  formBody?: Record<string, string>;
  refererPath?: string;
  isAjax?: boolean;
  includeOrigin?: boolean;
  skipStoredCookie?: boolean;
  timeoutMs?: number;
}

/**
 * 网页会话请求封装（参考 liaoliao666/v2ex 网页服务方式）
 * 自动携带原生共享 Cookie (`credentials: 'include'`)。
 * 注意：V2EX 的核心登录态 Cookie `A2` 是 HttpOnly 的，document.cookie 无法读取，
 * 因此不能用不含 `A2=` 的残缺 Cookie 字符串覆盖原生 Cookie 存储。
 */
// 必须使用桌面端 User-Agent：V2EX 对移动端 UA 会返回精简移动版 HTML，
// 移动版页面缺少 .topic_buttons（收藏/取消收藏链接）与感谢状态标记。
const WEB_USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';

export async function requestWeb(path: string, options: WebRequestOptions = {}): Promise<string> {
  const url = `${runtimeConfig.host}${path}`;
  const method = options.method ?? 'GET';
  const headers: Record<string, string> = {
    Accept: options.isAjax
      ? 'application/json, text/javascript, */*; q=0.01'
      : 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'User-Agent': WEB_USER_AGENT,
    Referer: `${runtimeConfig.host}${options.refererPath ?? path}`,
  };

  if (options.includeOrigin || method === 'POST') {
    headers.Origin = runtimeConfig.host;
  }

  if (options.isAjax) {
    headers['X-Requested-With'] = 'XMLHttpRequest';
  }

  if (!options.skipStoredCookie) {
    const storedCookie = runtimeConfig.webSession?.cookie;
    if (storedCookie && /(?:^|;\s*)A2=/.test(storedCookie)) {
      headers.Cookie = storedCookie;
    }
  }

  let body: string | undefined;
  if (options.formBody) {
    headers['Content-Type'] = 'application/x-www-form-urlencoded';
    body = Object.entries(options.formBody)
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
      .join('&');
  }

  let res: Response;
  try {
    res = await fetchWithTimeout(
      url,
      {
        method,
        headers,
        body,
        credentials: 'include',
      },
      options.timeoutMs,
    );
  } catch (err) {
    if (__DEV__) {
      console.warn(`[V2EX Web] ${method} ${url} failed:`, err);
    }
    if (err instanceof V2exApiError) throw err;
    throw new V2exApiError(
      err instanceof Error ? `网页请求失败：${err.message}` : '网页请求失败，请检查网络连接',
      0,
      'NETWORK_ERROR',
    );
  }

  if (res.status === 429) {
    throw new V2exApiError('请求过于频繁，请稍后再试', 429, 'RATE_LIMITED');
  }

  if (!res.ok) {
    const errBody = await res.text().catch(() => '');
    console.warn(`[V2EX Web] ${method} ${url} -> HTTP ${res.status}`, {
      finalUrl: res.url,
      bodySnippet: errBody.slice(0, 300),
    });
    if (
      res.status === 403 &&
      (errBody.includes('cf-browser-verification') ||
        errBody.includes('challenge-platform') ||
        /<title>\s*Just a moment/i.test(errBody))
    ) {
      throw new V2exApiError(
        '请求触发了 Cloudflare 验证，请稍后重试或使用网页登录',
        403,
        'API_ERROR',
      );
    }
    throw new V2exApiError(`网页请求失败 (${res.status})`, res.status, 'API_ERROR');
  }

  return res.text();
}

/**
 * 使用与 `requestWeb` 相同的原生 Cookie 会话抓取图片并转为 Data URI（用于登录验证码，
 * 避免图片组件独立请求时丢失或重置 `PB3_SESSION` Cookie）。
 */
export async function requestWebImageDataUri(
  pathOrUrl: string,
  options: { refererPath?: string } = {},
): Promise<string> {
  const url = /^https?:\/\//i.test(pathOrUrl)
    ? pathOrUrl
    : `${runtimeConfig.host}${pathOrUrl.startsWith('/') ? '' : '/'}${pathOrUrl}`;

  let res: Response;
  try {
    res = await fetchWithTimeout(url, {
      method: 'GET',
      headers: {
        Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
        'User-Agent': WEB_USER_AGENT,
        Referer: `${runtimeConfig.host}${options.refererPath ?? '/signin'}`,
      },
      credentials: 'include',
    });
  } catch (err) {
    if (err instanceof V2exApiError) throw err;
    throw new V2exApiError(
      err instanceof Error ? `验证码加载失败：${err.message}` : '验证码加载失败，请检查网络连接',
      0,
      'NETWORK_ERROR',
    );
  }

  if (!res.ok) {
    throw new V2exApiError(`验证码加载失败 (${res.status})`, res.status, 'API_ERROR');
  }

  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('text/html')) {
    throw new V2exApiError(
      '验证码加载受阻，请刷新重试或点击底部「网页登录」',
      403,
      'API_ERROR',
    );
  }

  const blob = await res.blob();
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result === 'string' && reader.result.startsWith('data:')) {
        resolve(reader.result);
      } else {
        reject(new V2exApiError('验证码图片解析失败，请点击刷新重试', 0, 'API_ERROR'));
      }
    };
    reader.onerror = () => {
      reject(new V2exApiError('验证码图片读取失败，请点击刷新重试', 0, 'API_ERROR'));
    };
    reader.readAsDataURL(blob);
  });
}

export const requestHtml = requestWeb;
