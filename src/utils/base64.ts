export type Base64DecodeResult =
  { ok: true; decoded: string; normalizedInput: string } | { ok: false; error: string };

const BASE64_PATTERN = /^[A-Za-z0-9+/]*={0,2}$/;
const SURROUNDING_EDGE_PUNCT_REGEX =
  /^[\s"'`()[\]{}<>《》「」『』【】（）,.;:!?，。；：、！？—–-]+|[\s"'`()[\]{}<>《》「」『』【】（）,.;:!?，。；：、！？—–-]+$/g;
const EMBEDDED_TOKEN_REGEX = /[A-Za-z0-9+/_-]{4,}={0,2}/g;

/**
 * Safe UTF-8 -> Base64 encoder using btoa.
 * Produces identical output to btoa() for ASCII strings and also supports Chinese/emoji without throwing.
 */
export function encodeTextToBase64(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function isContinuationByte(byte: number): boolean {
  return (byte & 0xc0) === 0x80;
}

function isDisallowedCodePoint(cp: number): boolean {
  if (cp === 0xfffd) return true;
  if (cp <= 0x08 || cp === 0x0b || cp === 0x0c || (cp >= 0x0e && cp <= 0x1f) || cp === 0x7f) {
    return true;
  }
  return false;
}

/**
 * Pure-JS strict UTF-8 decoder so behavior is consistent across Hermes and Node without TextDecoder fatal flags.
 */
function decodeUtf8Strict(bytes: Uint8Array): string | null {
  if (bytes.length === 0) return null;
  const chars: string[] = [];
  let i = 0;

  while (i < bytes.length) {
    const b0 = bytes[i];
    let cp: number;

    if (b0 <= 0x7f) {
      cp = b0;
      i += 1;
    } else if (b0 >= 0xc2 && b0 <= 0xdf) {
      if (i + 1 >= bytes.length) return null;
      const b1 = bytes[i + 1];
      if (!isContinuationByte(b1)) return null;
      cp = ((b0 & 0x1f) << 6) | (b1 & 0x3f);
      i += 2;
    } else if (b0 >= 0xe0 && b0 <= 0xef) {
      if (i + 2 >= bytes.length) return null;
      const b1 = bytes[i + 1];
      const b2 = bytes[i + 2];
      if (!isContinuationByte(b1) || !isContinuationByte(b2)) return null;
      if (b0 === 0xe0 && b1 < 0xa0) return null;
      if (b0 === 0xed && b1 > 0x9f) return null;
      cp = ((b0 & 0x0f) << 12) | ((b1 & 0x3f) << 6) | (b2 & 0x3f);
      i += 3;
    } else if (b0 >= 0xf0 && b0 <= 0xf4) {
      if (i + 3 >= bytes.length) return null;
      const b1 = bytes[i + 1];
      const b2 = bytes[i + 2];
      const b3 = bytes[i + 3];
      if (!isContinuationByte(b1) || !isContinuationByte(b2) || !isContinuationByte(b3))
        return null;
      if (b0 === 0xf0 && b1 < 0x90) return null;
      if (b0 === 0xf4 && b1 > 0x8f) return null;
      cp = ((b0 & 0x07) << 18) | ((b1 & 0x3f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f);
      i += 4;
    } else {
      return null;
    }

    if (isDisallowedCodePoint(cp)) {
      return null;
    }
    chars.push(String.fromCodePoint(cp));
  }

  const decoded = chars.join('');
  return decoded.length > 0 ? decoded : null;
}

function tryDecodeCandidate(candidate: string): { decoded: string; normalized: string } | null {
  const compact = candidate.replace(/\s+/g, '');
  if (!compact) return null;

  const standard = compact.replace(/-/g, '+').replace(/_/g, '/');
  if (!BASE64_PATTERN.test(standard)) return null;

  const unpadded = standard.replace(/=+$/, '');
  if (unpadded.length < 2 || unpadded.length % 4 === 1) return null;

  const padLen = (4 - (unpadded.length % 4)) % 4;
  const padded = unpadded + '='.repeat(padLen);

  let binary: string;
  try {
    binary = atob(padded);
  } catch {
    return null;
  }

  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }

  const decoded = decodeUtf8Strict(bytes);
  if (!decoded) return null;

  return { decoded, normalized: padded };
}

/**
 * Decode Base64 text (supports standard, URL-safe, missing padding, surrounding punctuation, or embedded tokens).
 */
export function decodeBase64Text(input: string): Base64DecodeResult {
  if (!input.trim()) {
    return { ok: false, error: '未选中任何文字' };
  }

  const direct = tryDecodeCandidate(input);
  if (direct) {
    return { ok: true, decoded: direct.decoded, normalizedInput: direct.normalized };
  }

  const stripped = input.replace(SURROUNDING_EDGE_PUNCT_REGEX, '');
  if (stripped && stripped !== input) {
    const strippedResult = tryDecodeCandidate(stripped);
    if (strippedResult) {
      return {
        ok: true,
        decoded: strippedResult.decoded,
        normalizedInput: strippedResult.normalized,
      };
    }
  }

  const tokens = input.match(EMBEDDED_TOKEN_REGEX);
  if (tokens) {
    const sorted = [...tokens].sort((a, b) => b.length - a.length);
    for (const token of sorted) {
      if (token.length < 6 && !token.endsWith('=')) continue;
      const tokenResult = tryDecodeCandidate(token);
      if (tokenResult) {
        return {
          ok: true,
          decoded: tokenResult.decoded,
          normalizedInput: tokenResult.normalized,
        };
      }
    }
  }

  return {
    ok: false,
    error: '无法解析为有效的 Base64 文本，请检查选中内容是否完整。',
  };
}

/**
 * Returns true if the decoded output itself looks like another layer of valid Base64 text.
 */
export function canDecodeBase64Again(decoded: string): boolean {
  const trimmed = decoded.trim();
  if (trimmed.length < 4 || /\s/.test(trimmed)) return false;
  const next = tryDecodeCandidate(trimmed);
  return Boolean(next && next.decoded !== trimmed);
}
