import { NativeModules, Platform, TurboModuleRegistry } from 'react-native';

import { DEFAULT_API_HOST, type ApiHost } from '@/api/config';
import {
  extractA2CookiePair,
  extractA2OCookiePair,
  extractAuthCookieHeader,
  extractAuthCookiesFromSetCookie,
  extractPb3SessionDirectiveFromSetCookie,
  mergeAuthCookiePairs,
  type ExtractedA2Cookie,
} from '@/api/cookieParser';
import { activeEch } from '@/api/ech';
import { activeProxy } from '@/api/proxy';
import { ReadGuard, READ_TIMEOUT_MS } from '@/api/readPolicy';
import {
  formatRateLimit,
  parseContentLength,
  startRequestDebugLog,
} from '@/api/requestDebugLogger';
import type { RateLimitInfo, V2ApiResponse, WebSession } from '@/api/types';

interface NativeNetworkingModule {
  clearCookies?: (callback: (cleared: boolean) => void) => void;
}

function getNativeNetworkingModule(): NativeNetworkingModule | null {
  try {
    const turbo = TurboModuleRegistry.get('Networking') as NativeNetworkingModule | null;
    if (turbo && typeof turbo.clearCookies === 'function') {
      return turbo;
    }
  } catch {
    // fall back to NativeModules
  }
  const legacy = (NativeModules as { Networking?: NativeNetworkingModule } | undefined)?.Networking;
  if (legacy && typeof legacy.clearCookies === 'function') {
    return legacy;
  }
  return null;
}

export async function clearNativeCookies(): Promise<void> {
  storedCookieOnlySessionKey = null;
  fallbackPb3Session = null;
  if (Platform.OS === 'web') return;

  const networking = getNativeNetworkingModule();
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
  fallbackExhausted = false;
  code: 'UNAUTHORIZED' | 'RATE_LIMITED' | 'API_ERROR' | 'NETWORK_ERROR';
  nativeDetail?: string;

  constructor(
    message: string,
    status: number,
    code: 'UNAUTHORIZED' | 'RATE_LIMITED' | 'API_ERROR' | 'NETWORK_ERROR',
    nativeDetail?: string,
  ) {
    super(message);
    this.name = 'V2exApiError';
    this.status = status;
    this.code = code;
    this.nativeDetail = nativeDetail;
  }
}

function createAbortError(): Error {
  const err = new Error('Aborted');
  err.name = 'AbortError';
  return err;
}

function isAbortError(err: unknown): boolean {
  return err instanceof Error && err.name === 'AbortError';
}

export function shouldRetryQuery(failureCount: number, error: Error): boolean {
  if (failureCount >= 1) return false;
  if (!(error instanceof V2exApiError)) return true;
  return !error.fallbackExhausted && error.code === 'API_ERROR';
}

interface ClientRuntimeConfig {
  token: string | null;
  webSession: WebSession | null;
  webSessionExpired?: boolean;
  host: ApiHost;
  onRateLimit?: (info: RateLimitInfo) => void;
  onUnauthorized?: () => void;
  onWebSessionExpired?: () => void;
  onWebSessionActive?: () => void;
  onWebSessionCookieUpdated?: (cookie: string, expectedSessionKey?: string) => void;
}

const runtimeConfig: ClientRuntimeConfig = {
  token: null,
  webSession: null,
  webSessionExpired: false,
  host: DEFAULT_API_HOST,
};

export function getWebSessionKey(session: WebSession | null | undefined): string | null {
  const username = session?.username?.trim().toLowerCase();
  if (!username) return null;
  return `${username}:${session?.loggedInAt ?? ''}`;
}

export function clearStoredA2OCookieForSession(sessionRef: WebSession | null): boolean {
  const key = getWebSessionKey(sessionRef);
  const current = runtimeConfig.webSession;
  if (!key || !current || key !== getWebSessionKey(current)) {
    return false;
  }
  if (!extractA2OCookiePair(current.cookie)) {
    return false;
  }
  const a2Only = extractA2CookiePair(current.cookie);
  if (!a2Only || current.cookie === a2Only) {
    return false;
  }
  runtimeConfig.webSession = {
    ...current,
    cookie: a2Only,
  };
  runtimeConfig.onWebSessionCookieUpdated?.(a2Only, key);
  return true;
}

let storedCookieOnlySessionKey: string | null = null;
let fallbackPb3Session: { sessionKey: string; cookie: string } | null = null;

export function enableStoredCookieOnlyFallback(sessionRef: WebSession | null): void {
  const key = getWebSessionKey(sessionRef);
  if (
    key &&
    key === getWebSessionKey(runtimeConfig.webSession) &&
    Boolean(extractA2CookiePair(sessionRef?.cookie))
  ) {
    storedCookieOnlySessionKey = key;
  }
}

export function isStoredCookieOnlyFallbackActive(): boolean {
  const currentKey = getWebSessionKey(runtimeConfig.webSession);
  return (
    storedCookieOnlySessionKey !== null &&
    currentKey === storedCookieOnlySessionKey &&
    Boolean(extractA2CookiePair(runtimeConfig.webSession?.cookie))
  );
}

let readGuard = new ReadGuard();
// V1 / Web 的限流只暂停预测性预取，不改变用户主动请求的降级策略。
const publicPrefetchGuard = new ReadGuard();

export function canPrefetchFeed() {
  return !publicPrefetchGuard.limited() && !readGuard.limited() && !readGuard.suspended();
}

export function canFallbackRead(err: unknown) {
  return (
    err instanceof V2exApiError &&
    (err.code === 'NETWORK_ERROR' ||
      err.code === 'RATE_LIMITED' ||
      err.status === 408 ||
      err.status >= 500)
  );
}

// Only use for idempotent reads that have an equivalent public endpoint.
export async function publicRead<T>(
  primary: () => Promise<T>,
  fallback: () => Promise<T>,
  allowMissingEndpoint = false,
): Promise<T> {
  if (!runtimeConfig.token) return fallback();
  const guard = readGuard;
  if (!guard.limited() && !guard.suspended()) {
    try {
      const result = await primary();
      guard.success();
      return result;
    } catch (error) {
      if (guard !== readGuard) throw error;
      if (!(error instanceof V2exApiError)) throw error;
      const missing = allowMissingEndpoint && error.status === 404;
      if (!missing && !canFallbackRead(error)) throw error;
      if (!missing && error.code !== 'RATE_LIMITED') guard.failure();
    }
  }

  try {
    return await fallback();
  } catch (error) {
    // A React Query retry would replay the whole chain, including the slow primary.
    const failure =
      error instanceof V2exApiError
        ? error
        : new V2exApiError('备用接口返回异常，请稍后重试', 502, 'API_ERROR');
    failure.fallbackExhausted = true;
    throw failure;
  }
}

export function configureApiClient(next: Partial<ClientRuntimeConfig>) {
  const prevWeb = runtimeConfig.webSession;
  if (
    ('token' in next && runtimeConfig.token !== next.token) ||
    ('host' in next && runtimeConfig.host !== next.host)
  ) {
    readGuard = new ReadGuard();
  }
  Object.assign(runtimeConfig, next);
  if ('webSession' in next) {
    const prevKey = getWebSessionKey(prevWeb);
    const nextKey = getWebSessionKey(next.webSession);
    const isSameSession = prevKey !== null && prevKey === nextKey;
    if (!isSameSession) {
      if (next.webSessionExpired === undefined) {
        runtimeConfig.webSessionExpired = false;
      }
      storedCookieOnlySessionKey = null;
      fallbackPb3Session = null;
    }
  }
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

export function isWebSessionExpired(): boolean {
  return hasWebSession() && Boolean(runtimeConfig.webSessionExpired);
}

export function notifyWebSessionExpired(): void {
  if (hasWebSession() && !runtimeConfig.webSessionExpired) {
    runtimeConfig.webSessionExpired = true;
    runtimeConfig.onWebSessionExpired?.();
  }
}

export function notifyWebSessionActive(): void {
  if (hasWebSession() && runtimeConfig.webSessionExpired) {
    runtimeConfig.webSessionExpired = false;
    runtimeConfig.onWebSessionActive?.();
  }
}

export function getApiHost(): ApiHost {
  return runtimeConfig.host;
}

function captureRateLimit(headers: Headers) {
  const limit = Number(headers.get('X-Rate-Limit-Limit'));
  const remaining = Number(headers.get('X-Rate-Limit-Remaining') ?? NaN);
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
const NO_STORE_HEADERS = {
  'Cache-Control': 'no-cache, no-store, max-age=0',
  Pragma: 'no-cache',
} as const;

async function fetchWithTimeout(
  url: string,
  init: RequestInit & { headers: Record<string, string>; body?: string },
  timeoutMs = DEFAULT_TIMEOUT_MS,
  externalSignal?: AbortSignal,
): Promise<Response> {
  if (externalSignal?.aborted) {
    throw createAbortError();
  }
  const proxyTransport = activeProxy();
  const echTransport = proxyTransport ? null : activeEch();
  // A cold route or proxy handshake needs enough headroom before the short read timer fires.
  if (proxyTransport || echTransport) timeoutMs = Math.max(timeoutMs, DEFAULT_TIMEOUT_MS);
  const controller = new AbortController();
  let timedOut = false;
  const onExternalAbort = () => {
    controller.abort();
  };
  if (externalSignal) {
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  try {
    const customRequest = (proxyTransport ?? echTransport)?.request({
      url,
      method: init.method,
      headers: init.headers,
      body: init.body,
      signal: controller.signal,
    });
    if (customRequest) {
      const response = await customRequest;
      return new Response([204, 205, 304].includes(response.status) ? null : response.data, {
        status: response.status,
        headers: response.headers,
      });
    }
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (timedOut && err instanceof Error && err.name === 'AbortError') {
      throw new V2exApiError(
        `请求超时（${Math.round(timeoutMs / 1000)}s），请检查网络连接后重试`,
        0,
        'NETWORK_ERROR',
      );
    }
    if (externalSignal?.aborted || isAbortError(err)) {
      throw createAbortError();
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

export interface V2RequestOptions {
  method?: 'GET' | 'POST' | 'DELETE';
  body?: Record<string, unknown>;
  tokenOverride?: string;
  skipAuthCallback?: boolean;
  publicRead?: boolean;
  timeoutMs?: number;
  hostOverride?: string;
}

export async function requestV2<T>(path: string, options: V2RequestOptions = {}): Promise<T> {
  const token = options.tokenOverride ?? runtimeConfig.token;
  if (!token) {
    throw new V2exApiError('请先配置 Personal Access Token', 401, 'UNAUTHORIZED');
  }

  const guard = readGuard;
  const currentRead = !options.tokenOverride && (options.method ?? 'GET') === 'GET';
  if (currentRead && options.publicRead && guard.suspended())
    throw new V2exApiError('V2 接口暂不可用，请下拉刷新', 0, 'NETWORK_ERROR');
  if (currentRead && guard.limited())
    throw new V2exApiError('已触发 V2EX API 频率限制，请稍后再试', 429, 'RATE_LIMITED');
  const host = options.hostOverride ?? runtimeConfig.host;
  const url = `${host}/api/v2${path}`;
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/json',
    ...NO_STORE_HEADERS,
  };

  let bodyString: string | undefined;
  if (options.body) {
    headers['Content-Type'] = 'application/json';
    bodyString = JSON.stringify(options.body);
  }

  const reqLog = startRequestDebugLog('V2', options.method ?? 'GET', url);
  let res: Response;
  try {
    res = await fetchWithTimeout(
      url,
      {
        method: options.method ?? 'GET',
        headers,
        body: bodyString,
      },
      options.timeoutMs ?? (options.publicRead ? READ_TIMEOUT_MS.v2 : DEFAULT_TIMEOUT_MS),
    );
  } catch (err) {
    reqLog?.fail(err);
    if (err instanceof V2exApiError) throw err;
    throw new V2exApiError(
      err instanceof Error ? `网络请求失败：${err.message}` : '网络请求失败，请检查网络连接',
      0,
      'NETWORK_ERROR',
    );
  }

  const rateLimit = formatRateLimit(res.headers);
  const headerBytes = parseContentLength(res.headers);

  // Late responses from a previous account must not log out or throttle the new one.
  if (guard === readGuard && token === runtimeConfig.token) {
    captureRateLimit(res.headers);
    if (res.status === 429 || (res.ok && res.headers.get('X-Rate-Limit-Remaining') === '0')) {
      guard.limit(res.headers);
    }
  }

  if (res.status === 401) {
    reqLog?.finish({ status: 401, bytes: headerBytes, rateLimit, note: 'UNAUTHORIZED' });
    if (guard === readGuard && token === runtimeConfig.token && !options.skipAuthCallback) {
      runtimeConfig.onUnauthorized?.();
    }
    throw new V2exApiError('Token 无效或已过期，请重新登录', 401, 'UNAUTHORIZED');
  }

  if (res.status === 403) {
    let message = '无权限访问该内容或请求被拦截 (403)';
    let errBytes = headerBytes;
    let bodySnippet: string | undefined;
    try {
      const errText = await res.text();
      errBytes = errText.length;
      bodySnippet = errText.slice(0, 200);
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
    reqLog?.finish({ status: 403, bytes: errBytes, rateLimit, note: message, bodySnippet });
    throw new V2exApiError(message, 403, 'API_ERROR');
  }

  if (res.status === 429) {
    reqLog?.finish({ status: 429, bytes: headerBytes, rateLimit, note: 'RATE_LIMITED' });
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
    reqLog?.finish({ status: res.status, bytes: headerBytes, rateLimit, note: message });
    throw new V2exApiError(message, res.status, 'API_ERROR');
  }

  let json: V2ApiResponse<T>;
  let responseBytes = headerBytes;
  try {
    const text = await res.text();
    responseBytes = text.length;
    if (!text && options.method && options.method !== 'GET') {
      reqLog?.finish({ status: res.status, bytes: 0, rateLimit });
      return undefined as T;
    }
    if (
      /cf-browser-verification|challenge-platform|<title>\s*Just a moment/i.test(
        text.slice(0, 2048),
      ) &&
      text.trimStart().startsWith('<')
    ) {
      reqLog?.finish({
        status: 403,
        bytes: text.length,
        rateLimit,
        note: 'CF_CHALLENGE',
        bodySnippet: text.slice(0, 200),
      });
      throw new V2exApiError('请求触发了 Cloudflare 验证，请稍后重试', 403, 'API_ERROR');
    }
    json = JSON.parse(text) as V2ApiResponse<T>;
  } catch (error) {
    if (error instanceof V2exApiError) throw error;
    reqLog?.finish({
      status: res.status,
      bytes: responseBytes,
      rateLimit,
      note: 'INVALID_JSON',
    });
    throw new V2exApiError('V2 接口响应不完整，请稍后重试', 502, 'API_ERROR');
  }
  if (json && typeof json === 'object' && 'success' in json) {
    if (!json.success) {
      reqLog?.finish({
        status: res.status,
        bytes: responseBytes,
        rateLimit,
        note: json.message || 'API_ERROR',
      });
      throw new V2exApiError(json.message || 'V2EX API 返回失败', res.status, 'API_ERROR');
    }
    reqLog?.finish({ status: res.status, bytes: responseBytes, rateLimit });
    return json.result;
  }

  reqLog?.finish({ status: res.status, bytes: responseBytes, rateLimit });
  return json as unknown as T;
}

export async function requestV1<T>(path: string, options?: { timeoutMs?: number }): Promise<T> {
  const url = `${runtimeConfig.host}/api${path}`;
  const reqLog = startRequestDebugLog('V1', 'GET', url);
  let res: Response;
  try {
    res = await fetchWithTimeout(
      url,
      {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          ...NO_STORE_HEADERS,
        },
      },
      options?.timeoutMs,
    );
  } catch (err) {
    reqLog?.fail(err);
    if (err instanceof V2exApiError) throw err;
    throw new V2exApiError(
      err instanceof Error ? `网络请求失败：${err.message}` : '网络请求失败，请检查网络连接',
      0,
      'NETWORK_ERROR',
    );
  }

  const headerBytes = parseContentLength(res.headers);

  if (res.status === 429) {
    publicPrefetchGuard.limit(res.headers);
    reqLog?.finish({ status: 429, bytes: headerBytes, note: 'RATE_LIMITED' });
    throw new V2exApiError('已触发 V2EX API 频率限制，请稍后再试', 429, 'RATE_LIMITED');
  }

  if (!res.ok) {
    reqLog?.finish({ status: res.status, bytes: headerBytes });
    throw new V2exApiError(`V1 接口请求失败 (${res.status})`, res.status, 'API_ERROR');
  }

  reqLog?.finish({ status: res.status, bytes: headerBytes });
  return (await res.json()) as T;
}

export interface WebRequestOptions {
  method?: 'GET' | 'POST';
  formBody?: Record<string, string> | [string, string][];
  jsonBody?: Record<string, unknown>;
  refererPath?: string;
  isAjax?: boolean;
  includeOrigin?: boolean;
  skipStoredCookie?: boolean;
  useStoredCookieOnly?: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
  /** 仅允许同属 v2ex.com 的 https origin（如登录页被 302 到 edge.v2ex.com 时保持同域提交） */
  hostOverride?: string;
}

export interface WebRequestResult {
  html: string;
  finalOrigin: string;
  finalUrl: string;
  capturedA2?: ExtractedA2Cookie;
  capturedA2O?: ExtractedA2Cookie;
}

function resolveTrustedV2exOrigin(candidate?: string): string {
  if (!candidate) return runtimeConfig.host;
  try {
    const parsed = new URL(candidate);
    const hostname = parsed.hostname.toLowerCase();
    if (
      parsed.protocol === 'https:' &&
      (hostname === 'v2ex.com' || hostname.endsWith('.v2ex.com'))
    ) {
      return parsed.origin;
    }
  } catch {
    // fall back to configured host
  }
  return runtimeConfig.host;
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

interface NativeXhrResponse<T> {
  status: number;
  url: string;
  contentType: string;
  setCookie?: string;
  data: T;
}

/**
 * 原生端（iOS / Android）通过 React Native `XMLHttpRequest`（`RCTHTTPRequestHandler`）发网页请求：
 * 与 `liaoliao666/v2ex`（axios）保持完全一致的 `NSHTTPCookieStorage` Cookie 管理与 302 重定向重置行为，
 * 避免 Expo SDK 58 `expo/fetch` 在 302 重定向时残留旧 Cookie 导致 V2EX 登录报 `CSRF 失效`。
 */
function nativeXhrRequest<T extends string | Blob>(options: {
  url: string;
  method: 'GET' | 'POST';
  headers: Record<string, string>;
  body?: string;
  responseType: 'text' | 'blob';
  withCredentials?: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<NativeXhrResponse<T>> {
  if (options.signal?.aborted) {
    return Promise.reject(createAbortError());
  }
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const customTransport = activeProxy() ?? activeEch();
  const customResponse = customTransport?.request({
    ...options,
    timeoutMs: Math.max(timeoutMs, DEFAULT_TIMEOUT_MS),
  });
  if (customResponse) {
    return customResponse.then((result) => {
      const headers = new Headers(result.headers);
      if (result.status === 429) publicPrefetchGuard.limit(headers);
      const contentType = headers.get('content-type') ?? '';
      return {
        status: result.status,
        url: result.url,
        contentType,
        setCookie: headers.get('set-cookie') ?? undefined,
        data: result.data as T,
      };
    });
  }
  return new Promise<NativeXhrResponse<T>>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    let settled = false;
    let safetyTimer: ReturnType<typeof setTimeout> | undefined;

    const cleanup = () => {
      if (safetyTimer !== undefined) {
        clearTimeout(safetyTimer);
        safetyTimer = undefined;
      }
      if (options.signal) {
        options.signal.removeEventListener('abort', onAbort);
      }
    };

    const failTimeout = () => {
      if (settled) return;
      settled = true;
      cleanup();
      try {
        xhr.abort?.();
      } catch {
        // ignore abort errors on mock/native XHR
      }
      reject(
        new V2exApiError(
          `请求超时（${Math.round(timeoutMs / 1000)}s），请检查网络连接后重试`,
          0,
          'NETWORK_ERROR',
        ),
      );
    };

    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      try {
        xhr.abort?.();
      } catch {
        // ignore abort errors on mock/native XHR
      }
      reject(createAbortError());
    };

    if (options.signal) {
      options.signal.addEventListener('abort', onAbort, { once: true });
    }

    xhr.open(options.method, options.url, true);
    xhr.withCredentials = options.withCredentials !== false;
    xhr.timeout = timeoutMs;
    if (options.responseType === 'blob') {
      xhr.responseType = 'blob';
    }

    for (const [key, value] of Object.entries(options.headers)) {
      if (value !== undefined) {
        xhr.setRequestHeader(key, value);
      }
    }

    xhr.onload = () => {
      if (settled) return;
      settled = true;
      cleanup();
      const contentType = xhr.getResponseHeader('content-type') ?? '';
      const setCookie = xhr.getResponseHeader('set-cookie') ?? undefined;
      if (xhr.status === 429) {
        publicPrefetchGuard.limit(
          new Headers({ 'Retry-After': xhr.getResponseHeader('Retry-After') ?? '' }),
        );
      }
      const finalUrl = xhr.responseURL || options.url;
      const data = (options.responseType === 'blob' ? xhr.response : (xhr.responseText ?? '')) as T;
      resolve({
        status: xhr.status,
        url: finalUrl,
        contentType,
        setCookie,
        data,
      });
    };

    xhr.ontimeout = failTimeout;

    // JS 兜底超时：防止 iOS 后台挂起期间底层连接被系统静默回收、原生 ontimeout 未回调导致队列永久卡死
    const safetyTimeoutMs = Math.max(timeoutMs + 5_000, timeoutMs * 2);
    safetyTimer = setTimeout(failTimeout, safetyTimeoutMs);

    xhr.onerror = () => {
      if (settled) return;
      settled = true;
      cleanup();
      const rawDetail = (xhr as XMLHttpRequest & { _response?: unknown })._response;
      const nativeDetail =
        typeof rawDetail === 'string' && rawDetail.trim() ? rawDetail.trim() : undefined;
      reject(new V2exApiError('网页请求失败，请检查网络连接', 0, 'NETWORK_ERROR', nativeDetail));
    };

    xhr.onabort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(createAbortError());
    };

    xhr.send(options.body ?? null);
  });
}

export async function requestWebWithMeta(
  path: string,
  options: WebRequestOptions = {},
): Promise<WebRequestResult> {
  const origin = resolveTrustedV2exOrigin(options.hostOverride);
  const url = `${origin}${path}`;
  const method = options.method ?? 'GET';
  const headers: Record<string, string> = {
    Accept: options.isAjax
      ? 'application/json, text/javascript, */*; q=0.01'
      : 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'User-Agent': WEB_USER_AGENT,
    Referer: `${origin}${options.refererPath ?? path}`,
    ...NO_STORE_HEADERS,
  };

  if (options.includeOrigin || method === 'POST') {
    headers.Origin = origin;
  }

  if (options.isAjax) {
    headers['X-Requested-With'] = 'XMLHttpRequest';
  }

  const requestSessionKey = getWebSessionKey(runtimeConfig.webSession);
  const storedAuthCookie = !options.skipStoredCookie
    ? extractAuthCookieHeader(runtimeConfig.webSession?.cookie)
    : null;
  const useStoredCookieOnly =
    Platform.OS !== 'web' &&
    Boolean(storedAuthCookie) &&
    (Boolean(options.useStoredCookieOnly) || isStoredCookieOnlyFallbackActive());

  if (Platform.OS !== 'web') {
    // React Native iOS `RCTNetworking.mm` 会在 `withCredentials = true` 时先把原生 Cookie 写入 Cookie 头，
    // 再用 `addValue:forHTTPHeaderField:@"Cookie"` 以 `, ` 拼接额外 `Cookie` 头导致格式损坏；
    // 因此常规请求只交给原生 `NSHTTPCookieStorage` / `CookieManager`，仅在显式/会话兜底时关闭 `withCredentials` 发送 `storedAuthCookie`
    // （并附带同会话的 `PB3_SESSION`，避免 V2EX 校验 `once` 时报 CSRF 失效）。
    if (useStoredCookieOnly && storedAuthCookie) {
      const currentSessionKey = getWebSessionKey(runtimeConfig.webSession);
      const pb3 =
        fallbackPb3Session &&
        currentSessionKey &&
        fallbackPb3Session.sessionKey === currentSessionKey
          ? fallbackPb3Session.cookie
          : null;
      headers.Cookie = pb3 ? `${storedAuthCookie}; ${pb3}` : storedAuthCookie;
    }
  } else if (storedAuthCookie) {
    headers.Cookie = storedAuthCookie;
  }

  let body: string | undefined;
  if (options.jsonBody) {
    headers['Content-Type'] = 'application/json';
    headers.Origin = origin;
    body = JSON.stringify(options.jsonBody);
  } else if (options.formBody) {
    headers['Content-Type'] = 'application/x-www-form-urlencoded';
    const entries = Array.isArray(options.formBody)
      ? options.formBody
      : Object.entries(options.formBody);
    body = entries.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');
  }

  let status: number;
  let finalUrl: string;
  let responseText: string;
  let setCookieHeader: string | undefined;

  const transport = activeProxy()?.isProxyHost(url)
    ? 'proxy'
    : activeEch()?.isEchHost(url)
      ? 'ech'
      : Platform.OS !== 'web'
        ? 'xhr'
        : 'fetch';
  const reqLog = startRequestDebugLog('WEB', method, url, { transport });

  try {
    if (Platform.OS !== 'web') {
      const xhrRes = await nativeXhrRequest<string>({
        url,
        method,
        headers,
        body,
        responseType: 'text',
        withCredentials: !useStoredCookieOnly,
        timeoutMs: options.timeoutMs,
        signal: options.signal,
      });
      status = xhrRes.status;
      finalUrl = xhrRes.url;
      responseText = xhrRes.data;
      setCookieHeader = xhrRes.setCookie;
    } else {
      const res = await fetchWithTimeout(
        url,
        {
          method,
          headers,
          body,
          credentials: 'include',
        },
        options.timeoutMs,
        options.signal,
      );
      status = res.status;
      if (status === 429) publicPrefetchGuard.limit(res.headers);
      finalUrl = res.url || url;
      responseText = await res.text();
      setCookieHeader = res.headers.get('set-cookie') ?? undefined;
    }
  } catch (err) {
    if (options.signal?.aborted && isAbortError(err)) {
      reqLog?.abort();
      throw err;
    }
    reqLog?.fail(err);
    if (err instanceof V2exApiError) throw err;
    throw new V2exApiError(
      err instanceof Error ? `网页请求失败：${err.message}` : '网页请求失败，请检查网络连接',
      0,
      'NETWORK_ERROR',
    );
  }

  if (status === 429) {
    reqLog?.finish({ status, finalUrl, bytes: responseText.length, note: 'RATE_LIMITED' });
    throw new V2exApiError('请求过于频繁，请稍后再试', 429, 'RATE_LIMITED');
  }

  if (status < 200 || status >= 300) {
    reqLog?.finish({
      status,
      finalUrl,
      bytes: responseText.length,
      bodySnippet: responseText.slice(0, 300),
    });
    if (
      status === 403 &&
      (responseText.includes('cf-browser-verification') ||
        responseText.includes('challenge-platform') ||
        /<title>\s*Just a moment/i.test(responseText))
    ) {
      throw new V2exApiError(
        '请求触发了 Cloudflare 验证，请稍后重试或使用网页登录',
        403,
        'API_ERROR',
      );
    }
    if ((options.isAjax || options.jsonBody) && responseText.trimStart().startsWith('{')) {
      try {
        const errJson = JSON.parse(responseText) as {
          message?: string;
          error?: string;
          detail?: string;
        };
        const apiMessage = errJson.message || errJson.error || errJson.detail;
        if (apiMessage) {
          throw new V2exApiError(apiMessage, status, 'API_ERROR');
        }
      } catch (err) {
        if (err instanceof V2exApiError) throw err;
      }
    }
    throw new V2exApiError(`网页请求失败 (${status})`, status, 'API_ERROR');
  }

  reqLog?.finish({ status, finalUrl, bytes: responseText.length });
  const finalOrigin = resolveTrustedV2exOrigin(finalUrl || origin);
  const {
    a2: capturedA2,
    a2o: capturedA2O,
    a2oDeleted,
  } = extractAuthCookiesFromSetCookie(setCookieHeader);
  const pb3Directive = extractPb3SessionDirectiveFromSetCookie(setCookieHeader);
  const activeSessionKey = getWebSessionKey(runtimeConfig.webSession);
  const isSameActiveSession = Boolean(
    requestSessionKey && activeSessionKey && requestSessionKey === activeSessionKey,
  );
  if (!options.skipStoredCookie && isSameActiveSession && activeSessionKey) {
    if (pb3Directive.cookie) {
      fallbackPb3Session = {
        sessionKey: activeSessionKey,
        cookie: pb3Directive.cookie.cookie,
      };
    } else if (pb3Directive.deleted && fallbackPb3Session?.sessionKey === activeSessionKey) {
      fallbackPb3Session = null;
    }
  }
  if (
    (capturedA2 || capturedA2O || a2oDeleted) &&
    !options.skipStoredCookie &&
    isSameActiveSession &&
    activeSessionKey &&
    runtimeConfig.webSession
  ) {
    const nextA2 = capturedA2?.cookie ?? extractA2CookiePair(runtimeConfig.webSession.cookie);
    const nextA2O = a2oDeleted
      ? null
      : (capturedA2O?.cookie ?? extractA2OCookiePair(runtimeConfig.webSession.cookie));
    const mergedCookie = mergeAuthCookiePairs(nextA2, nextA2O);
    if (mergedCookie && runtimeConfig.webSession.cookie !== mergedCookie) {
      runtimeConfig.webSession = {
        ...runtimeConfig.webSession,
        cookie: mergedCookie,
      };
      runtimeConfig.onWebSessionCookieUpdated?.(mergedCookie, activeSessionKey);
    }
  }
  return {
    html: responseText,
    finalOrigin,
    finalUrl: finalUrl || url,
    capturedA2: capturedA2 ?? undefined,
    capturedA2O: capturedA2O ?? undefined,
  };
}

export async function requestWeb(path: string, options: WebRequestOptions = {}): Promise<string> {
  const { html } = await requestWebWithMeta(path, options);
  return html;
}

/**
 * 使用与 `requestWeb` 相同的原生 Cookie 会话抓取图片并转为 Data URI（用于登录验证码，
 * 避免图片组件独立请求时丢失或重置 `PB3_SESSION` Cookie）。
 */
export async function requestWebImageDataUri(
  pathOrUrl: string,
  options: { refererPath?: string; hostOverride?: string; signal?: AbortSignal } = {},
): Promise<string> {
  const origin = resolveTrustedV2exOrigin(options.hostOverride);
  const url = /^https?:\/\//i.test(pathOrUrl)
    ? pathOrUrl
    : `${origin}${pathOrUrl.startsWith('/') ? '' : '/'}${pathOrUrl}`;

  const headers: Record<string, string> = {
    Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
    'User-Agent': WEB_USER_AGENT,
    Referer: `${origin}${options.refererPath ?? '/signin'}`,
    ...NO_STORE_HEADERS,
  };

  let status: number;
  let contentType: string;
  let blob: Blob | string;

  const transport = activeProxy()?.isProxyHost(url)
    ? 'proxy'
    : activeEch()?.isEchHost(url)
      ? 'ech'
      : Platform.OS !== 'web'
        ? 'xhr'
        : 'fetch';
  const reqLog = startRequestDebugLog('WEB-IMG', 'GET', url, { transport });

  try {
    if (Platform.OS !== 'web') {
      const xhrRes = await nativeXhrRequest<Blob | string>({
        url,
        method: 'GET',
        headers,
        responseType: 'blob',
        signal: options.signal,
      });
      status = xhrRes.status;
      contentType = xhrRes.contentType;
      blob = xhrRes.data;
    } else {
      const res = await fetchWithTimeout(
        url,
        {
          method: 'GET',
          headers,
          credentials: 'include',
        },
        DEFAULT_TIMEOUT_MS,
        options.signal,
      );
      status = res.status;
      contentType = res.headers.get('content-type') || '';
      blob = await res.blob();
    }
  } catch (err) {
    if (options.signal?.aborted && isAbortError(err)) {
      reqLog?.abort();
      throw err;
    }
    reqLog?.fail(err);
    if (err instanceof V2exApiError) throw err;
    throw new V2exApiError(
      err instanceof Error ? `验证码加载失败：${err.message}` : '验证码加载失败，请检查网络连接',
      0,
      'NETWORK_ERROR',
    );
  }

  // Native ECH returns base64 directly. React Native cannot construct a Blob from a typed array.
  const blobSize = typeof blob === 'string' ? Math.floor(blob.replace(/=+$/, '').length * 3 / 4) : blob.size;

  if (status < 200 || status >= 300) {
    reqLog?.finish({ status, bytes: blobSize, contentType });
    throw new V2exApiError(`验证码加载失败 (${status})`, status, 'API_ERROR');
  }

  if (contentType.includes('text/html')) {
    reqLog?.finish({ status: 403, bytes: blobSize, contentType, note: 'HTML_BLOCKED' });
    throw new V2exApiError('验证码加载受阻，请刷新重试或点击底部「网页登录」', 403, 'API_ERROR');
  }

  reqLog?.finish({ status, bytes: blobSize, contentType });

  if (typeof blob === 'string') return `data:${contentType.split(';')[0] || 'image/png'};base64,${blob}`;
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
