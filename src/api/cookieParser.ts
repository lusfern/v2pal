export interface ExtractedA2Cookie {
  cookie: string;
  domain?: string;
  path?: string;
  expiresAtMs?: number;
  maxAgeSeconds?: number;
  isSessionOnly: boolean;
  isSecure: boolean;
  isHttpOnly: boolean;
}

export type AuthCookieName = 'A2' | 'A2O' | 'PB3_SESSION';

export interface ExtractedAuthCookies {
  a2: ExtractedA2Cookie | null;
  a2o: ExtractedA2Cookie | null;
  a2Deleted: boolean;
  a2oDeleted: boolean;
}

export interface ExtractedCookieDirective {
  cookie: ExtractedA2Cookie | null;
  deleted: boolean;
}

function isValidAuthCookieRawValue(rawValue: string | undefined | null): string | null {
  if (!rawValue) return null;
  const trimmed = rawValue.trim();
  if (!trimmed || trimmed === '""') return null;
  const lowered = trimmed.toLowerCase();
  if (lowered === 'deleted' || lowered === '"deleted"') return null;
  if (/[\r\n;]/.test(trimmed)) return null;
  return trimmed;
}

export function extractAuthCookiePair(
  rawCookie: string | null | undefined,
  name: AuthCookieName,
): string | null {
  if (!rawCookie) return null;
  const pattern = new RegExp(`(?:^|;\\s*)${name}=([^;\\r\\n]+)`);
  const match = rawCookie.match(pattern);
  const validValue = isValidAuthCookieRawValue(match?.[1]);
  return validValue ? `${name}=${validValue}` : null;
}

export function extractA2CookiePair(rawCookie: string | null | undefined): string | null {
  return extractAuthCookiePair(rawCookie, 'A2');
}

export function extractA2OCookiePair(rawCookie: string | null | undefined): string | null {
  return extractAuthCookiePair(rawCookie, 'A2O');
}

export function mergeAuthCookiePairs(
  a2Pair: string | null | undefined,
  a2oPair?: string | null | undefined,
): string | null {
  const normalizedA2 = extractA2CookiePair(a2Pair);
  const normalizedA2O = extractA2OCookiePair(a2oPair);
  if (!normalizedA2) return null;
  return normalizedA2O ? `${normalizedA2}; ${normalizedA2O}` : normalizedA2;
}

export function extractAuthCookieHeader(rawCookie: string | null | undefined): string | null {
  if (!rawCookie) return null;
  return mergeAuthCookiePairs(rawCookie, rawCookie);
}

export function isValidA2Cookie(rawCookie: string | null | undefined): boolean {
  return extractA2CookiePair(rawCookie) !== null;
}

function parseNamedCookieDirectiveFromSetCookie(
  rawSetCookie: string | null | undefined,
  name: AuthCookieName,
  nowMs = Date.now(),
): ExtractedCookieDirective {
  if (!rawSetCookie || !rawSetCookie.trim()) {
    return { cookie: null, deleted: false };
  }

  const prefix = `${name}=`;
  const segments = rawSetCookie.split(/,\s*(?=[A-Za-z0-9!#$%&'*+.^_`|~-]+=)/);
  let lastMatchedSegment: string | null = null;

  for (const segment of segments) {
    const firstPart = segment.split(';')[0]?.trim() ?? '';
    if (firstPart.startsWith(prefix)) {
      lastMatchedSegment = segment;
    }
  }

  if (!lastMatchedSegment) {
    return { cookie: null, deleted: false };
  }

  const parts = lastMatchedSegment.split(';');
  const pairPart = parts[0]?.trim() ?? '';
  const eqIdx = pairPart.indexOf('=');
  if (eqIdx <= 0) {
    return { cookie: null, deleted: false };
  }

  const rawValue = pairPart.slice(eqIdx + 1);
  const trimmedRaw = rawValue.trim();
  const loweredRaw = trimmedRaw.toLowerCase();
  const isExplicitlyClearedValue =
    !trimmedRaw ||
    trimmedRaw === '""' ||
    loweredRaw === 'deleted' ||
    loweredRaw === '"deleted"';

  const validValue = isValidAuthCookieRawValue(rawValue);
  if (!validValue) {
    return { cookie: null, deleted: isExplicitlyClearedValue };
  }

  let domain: string | undefined;
  let path: string | undefined;
  let expiresTimestampMs: number | undefined;
  let maxAgeSeconds: number | undefined;
  let isSecure = false;
  let isHttpOnly = false;

  for (let i = 1; i < parts.length; i += 1) {
    const attr = parts[i].trim();
    if (!attr) continue;

    const attrEq = attr.indexOf('=');
    const attrName = (attrEq >= 0 ? attr.slice(0, attrEq) : attr).trim().toLowerCase();
    const attrValue = attrEq >= 0 ? attr.slice(attrEq + 1).trim() : '';

    if (attrName === 'domain' && attrValue) {
      domain = attrValue;
    } else if (attrName === 'path' && attrValue) {
      path = attrValue;
    } else if (attrName === 'max-age' && attrValue) {
      const parsed = Number(attrValue);
      if (Number.isFinite(parsed)) {
        maxAgeSeconds = parsed;
      }
    } else if (attrName === 'expires' && attrValue) {
      const parsedMs = Date.parse(attrValue);
      if (Number.isFinite(parsedMs)) {
        expiresTimestampMs = parsedMs;
      }
    } else if (attrName === 'secure') {
      isSecure = true;
    } else if (attrName === 'httponly') {
      isHttpOnly = true;
    }
  }

  let expiresAtMs: number | undefined;
  if (maxAgeSeconds !== undefined) {
    if (maxAgeSeconds <= 0) {
      return { cookie: null, deleted: true };
    }
    expiresAtMs = nowMs + maxAgeSeconds * 1000;
  } else if (expiresTimestampMs !== undefined) {
    if (expiresTimestampMs <= nowMs) {
      return { cookie: null, deleted: true };
    }
    expiresAtMs = expiresTimestampMs;
  }

  return {
    cookie: {
      cookie: `${name}=${validValue}`,
      domain,
      path,
      expiresAtMs,
      maxAgeSeconds,
      isSessionOnly: expiresAtMs === undefined,
      isSecure,
      isHttpOnly,
    },
    deleted: false,
  };
}

/**
 * 解析合并或单条 `Set-Cookie` 响应头，提取最新的有效 `A2` 凭证及其有效期、作用域属性。
 */
export function extractA2CookieFromSetCookie(
  rawSetCookie: string | null | undefined,
  nowMs = Date.now(),
): ExtractedA2Cookie | null {
  return parseNamedCookieDirectiveFromSetCookie(rawSetCookie, 'A2', nowMs).cookie;
}

/**
 * 解析合并或单条 `Set-Cookie` 响应头，提取最新的有效 `A2` 与 `A2O`（2FA 会话）凭证及其删除指令。
 */
export function extractAuthCookiesFromSetCookie(
  rawSetCookie: string | null | undefined,
  nowMs = Date.now(),
): ExtractedAuthCookies {
  const a2Res = parseNamedCookieDirectiveFromSetCookie(rawSetCookie, 'A2', nowMs);
  const a2oRes = parseNamedCookieDirectiveFromSetCookie(rawSetCookie, 'A2O', nowMs);
  return {
    a2: a2Res.cookie,
    a2o: a2oRes.cookie,
    a2Deleted: a2Res.deleted,
    a2oDeleted: a2oRes.deleted,
  };
}

/**
 * 解析合并或单条 `Set-Cookie` 响应头，提取最新的有效 `PB3_SESSION` 及其删除指令。
 */
export function extractPb3SessionDirectiveFromSetCookie(
  rawSetCookie: string | null | undefined,
  nowMs = Date.now(),
): ExtractedCookieDirective {
  return parseNamedCookieDirectiveFromSetCookie(rawSetCookie, 'PB3_SESSION', nowMs);
}

/**
 * 解析合并或单条 `Set-Cookie` 响应头，提取最新的有效 `PB3_SESSION`（用于绑定 V2EX `once` CSRF 校验）。
 */
export function extractPb3SessionFromSetCookie(
  rawSetCookie: string | null | undefined,
  nowMs = Date.now(),
): ExtractedA2Cookie | null {
  return parseNamedCookieDirectiveFromSetCookie(rawSetCookie, 'PB3_SESSION', nowMs).cookie;
}
