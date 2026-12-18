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

function isValidA2RawValue(rawValue: string | undefined | null): string | null {
  if (!rawValue) return null;
  const trimmed = rawValue.trim();
  if (!trimmed || trimmed === '""') return null;
  const lowered = trimmed.toLowerCase();
  if (lowered === 'deleted' || lowered === '"deleted"') return null;
  if (/[\r\n;]/.test(trimmed)) return null;
  return trimmed;
}

export function extractA2CookiePair(rawCookie: string | null | undefined): string | null {
  if (!rawCookie) return null;
  const match = rawCookie.match(/(?:^|;\s*)A2=([^;\r\n]+)/);
  const validValue = isValidA2RawValue(match?.[1]);
  return validValue ? `A2=${validValue}` : null;
}

export function isValidA2Cookie(rawCookie: string | null | undefined): boolean {
  return extractA2CookiePair(rawCookie) !== null;
}

/**
 * 解析合并或单条 `Set-Cookie` 响应头，提取最新的有效 `A2` 凭证及其有效期、作用域属性。
 */
export function extractA2CookieFromSetCookie(
  rawSetCookie: string | null | undefined,
  nowMs = Date.now(),
): ExtractedA2Cookie | null {
  if (!rawSetCookie || !rawSetCookie.trim()) return null;

  const segments = rawSetCookie.split(/,\s*(?=[A-Za-z0-9!#$%&'*+.^_`|~-]+=)/);
  let lastA2Segment: string | null = null;

  for (const segment of segments) {
    const firstPart = segment.split(';')[0]?.trim() ?? '';
    if (firstPart.startsWith('A2=')) {
      lastA2Segment = segment;
    }
  }

  if (!lastA2Segment) return null;

  const parts = lastA2Segment.split(';');
  const pairPart = parts[0]?.trim() ?? '';
  const eqIdx = pairPart.indexOf('=');
  if (eqIdx <= 0) return null;

  const rawValue = pairPart.slice(eqIdx + 1);
  const validValue = isValidA2RawValue(rawValue);
  if (!validValue) return null;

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
      return null;
    }
    expiresAtMs = nowMs + maxAgeSeconds * 1000;
  } else if (expiresTimestampMs !== undefined) {
    if (expiresTimestampMs <= nowMs) {
      return null;
    }
    expiresAtMs = expiresTimestampMs;
  }

  return {
    cookie: `A2=${validValue}`,
    domain,
    path,
    expiresAtMs,
    maxAgeSeconds,
    isSessionOnly: expiresAtMs === undefined,
    isSecure,
    isHttpOnly,
  };
}
