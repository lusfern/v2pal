export type RequestDebugChannel = 'V2' | 'V1' | 'WEB' | 'WEB-IMG' | 'SEARCH' | 'V2PAL' | 'IMGUR';

export interface RequestDebugFinishMeta {
  status: number;
  finalUrl?: string;
  bytes?: number;
  contentType?: string;
  rateLimit?: string | null;
  transport?: 'fetch' | 'xhr' | 'ech' | 'proxy';
  note?: string;
  bodySnippet?: string;
}

export interface RequestDebugHandle {
  finish(meta: RequestDebugFinishMeta): void;
  abort(note?: string): void;
  fail(error: unknown, meta?: { note?: string }): void;
}

const SENSITIVE_QUERY_KEYS = new Set([
  'once',
  'token',
  'access_token',
  'key',
  'api_key',
  'secret',
  'code',
  'password',
  'client_id',
]);

const SENSITIVE_QUERY_REGEX =
  /([?&](?:once|token|access_token|key|api_key|secret|code|password|client_id)=)([^&#]*)/gi;

const APP_START_TIME_MS = Date.now();
let nextRequestId = 1;
let activeDebugSource: string | undefined;

/**
 * 为当前同步调用链标记轻量请求来源标签（仅开发日志启用时生效）。
 */
export function withRequestDebugSource<T>(
  source: string,
  fn: () => T,
  options?: { onlyIfUnset?: boolean },
): T {
  if (!isRequestDebugLoggingEnabled()) {
    return fn();
  }
  if (options?.onlyIfUnset && activeDebugSource) {
    return fn();
  }
  const prev = activeDebugSource;
  activeDebugSource = source;
  try {
    return fn();
  } finally {
    activeDebugSource = prev;
  }
}

/** 检查当前是否允许输出开发态网络请求日志（支持控制台设置 __V2PAL_REQUEST_LOG__ = false 静音）。 */
export function isRequestDebugLoggingEnabled(): boolean {
  if (typeof __DEV__ === 'undefined' || !__DEV__) {
    return false;
  }
  return (globalThis as { __V2PAL_REQUEST_LOG__?: boolean }).__V2PAL_REQUEST_LOG__ !== false;
}

/** 脱敏 URL 中的一次性凭证或密钥类查询参数，避免打印到控制台。 */
export function sanitizeUrlForLog(rawUrl: string): string {
  if (!rawUrl) return rawUrl;
  try {
    const parsed = new URL(rawUrl);
    let mutated = false;
    parsed.searchParams.forEach((_value, key) => {
      if (SENSITIVE_QUERY_KEYS.has(key.toLowerCase())) {
        parsed.searchParams.set(key, '***');
        mutated = true;
      }
    });
    return mutated ? parsed.toString() : rawUrl;
  } catch {
    return rawUrl.replace(SENSITIVE_QUERY_REGEX, '$1***');
  }
}

export function formatRequestOffset(ms: number): string {
  const safeMs = Number.isFinite(ms) ? Math.max(0, Math.floor(ms)) : 0;
  if (safeMs < 1000) {
    return `+${safeMs}ms`;
  }
  const totalSeconds = Math.floor(safeMs / 1000);
  if (totalSeconds < 60) {
    return `+${totalSeconds}s`;
  }
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) {
    if (minutes === 0 && seconds === 0) return `+${hours}h`;
    if (seconds === 0) return `+${hours}h${minutes}m`;
    return `+${hours}h${minutes}m${seconds}s`;
  }
  return seconds > 0 ? `+${minutes}m${seconds}s` : `+${minutes}m`;
}

export function formatRequestTimestamp(timestampMs: number): string {
  const date = new Date(timestampMs);
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

export function formatByteSize(bytes?: number | null): string | null {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) {
    return null;
  }
  if (bytes < 1024) {
    return `${Math.round(bytes)}B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)}KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
}

export function formatRateLimit(headers?: Headers | null): string | null {
  if (!headers) return null;
  const remaining = headers.get('X-Rate-Limit-Remaining');
  const limit = headers.get('X-Rate-Limit-Limit');
  if (!remaining || !limit) return null;
  return `rl:${remaining}/${limit}`;
}

export function parseContentLength(headers?: Headers | null): number | undefined {
  const raw = headers?.get('content-length');
  if (!raw) return undefined;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
}

export function startRequestDebugLog(
  channel: RequestDebugChannel,
  method: string,
  url: string,
  options?: { transport?: 'fetch' | 'xhr' | 'ech' | 'proxy'; note?: string; source?: string },
): RequestDebugHandle | null {
  if (!isRequestDebugLoggingEnabled()) {
    return null;
  }

  const id = nextRequestId++;
  const startedAt = Date.now();
  const timeText = formatRequestTimestamp(startedAt);
  const startOffsetText = formatRequestOffset(startedAt - APP_START_TIME_MS);
  const resolvedSource = options?.source ?? activeDebugSource;
  const prefix = `[REQ #${id}][${timeText}][${startOffsetText}]${resolvedSource ? `[${resolvedSource}]` : ''}[${channel}]`;
  const normalizedMethod = method.toUpperCase();
  const safeUrl = sanitizeUrlForLog(url);
  let settled = false;

  const formatElapsed = () => `${Math.max(0, Date.now() - startedAt)}ms`;

  const emitAbort = (note?: string) => {
    const details = [formatElapsed()];
    if (options?.transport) details.push(options.transport);
    const resolvedNote = note ?? options?.note;
    if (resolvedNote) details.push(resolvedNote);
    console.log(
      `${prefix} ${normalizedMethod} ${safeUrl} -> ABORTED (${details.join(', ')})`,
    );
  };

  return {
    finish(meta: RequestDebugFinishMeta) {
      if (settled) return;
      settled = true;

      const details = [formatElapsed()];
      const sizeText = formatByteSize(meta.bytes);
      if (sizeText) details.push(sizeText);
      const transport = meta.transport ?? options?.transport;
      if (transport) details.push(transport);
      if (meta.rateLimit) details.push(meta.rateLimit);
      const resolvedNote = meta.note ?? options?.note;
      if (resolvedNote) details.push(resolvedNote);

      const safeFinalUrl = meta.finalUrl ? sanitizeUrlForLog(meta.finalUrl) : undefined;
      const redirectSuffix = safeFinalUrl && safeFinalUrl !== safeUrl ? ` => ${safeFinalUrl}` : '';
      const line = `${prefix} ${normalizedMethod} ${safeUrl} -> ${meta.status} (${details.join(', ')})${redirectSuffix}`;

      if (meta.status >= 200 && meta.status < 300) {
        console.log(line);
      } else if (meta.bodySnippet) {
        console.warn(line, { bodySnippet: meta.bodySnippet });
      } else {
        console.warn(line);
      }
    },

    abort(note?: string) {
      if (settled) return;
      settled = true;
      emitAbort(note);
    },

    fail(error: unknown, meta?: { note?: string }) {
      if (settled) return;
      settled = true;
      if (error instanceof Error && error.name === 'AbortError') {
        emitAbort(meta?.note);
        return;
      }

      const details = [formatElapsed()];
      if (options?.transport) details.push(options.transport);
      const resolvedNote = meta?.note ?? options?.note;
      if (resolvedNote) details.push(resolvedNote);

      const message = error instanceof Error ? error.message : String(error);
      const nativeDetail =
        typeof error === 'object' &&
        error !== null &&
        'nativeDetail' in error &&
        typeof (error as { nativeDetail?: unknown }).nativeDetail === 'string'
          ? (error as { nativeDetail: string }).nativeDetail
          : undefined;
      const detail = nativeDetail ? `${message} (${nativeDetail})` : message;

      console.warn(
        `${prefix} ${normalizedMethod} ${safeUrl} -> ERROR (${details.join(', ')}): ${detail}`,
      );
    },
  };
}
