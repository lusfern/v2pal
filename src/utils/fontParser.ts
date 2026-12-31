export type CustomFontFormat = 'ttf' | 'otf';

export type FontFormatDetectionResult =
  | { ok: true; format: CustomFontFormat }
  | {
      ok: false;
      reason: 'empty' | 'ttc' | 'woff' | 'woff2' | 'invalid';
      message: string;
    };

export interface SfntTableRecord {
  tag: string;
  offset: number;
  length: number;
}

export interface SfntDirectoryInfo {
  numTables: number;
  nameTable: SfntTableRecord | null;
  hasFvar: boolean;
}

export const MAX_CUSTOM_FONT_BYTES = 30 * 1024 * 1024;
export const CUSTOM_FONT_FAMILY_PREFIX = 'v2pal_user_font_';

function readUint16BE(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset] ?? 0) << 8) | (bytes[offset + 1] ?? 0);
}

function readUint32BE(bytes: Uint8Array, offset: number): number {
  return (
    (((bytes[offset] ?? 0) << 24) |
      ((bytes[offset + 1] ?? 0) << 16) |
      ((bytes[offset + 2] ?? 0) << 8) |
      (bytes[offset + 3] ?? 0)) >>>
    0
  );
}

function readAsciiTag(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(
    bytes[offset] ?? 0,
    bytes[offset + 1] ?? 0,
    bytes[offset + 2] ?? 0,
    bytes[offset + 3] ?? 0,
  );
}

/**
 * Inspect the first 4 magic bytes of a font file to verify it is a supported
 * standalone TrueType (.ttf) or OpenType (.otf) font.
 */
export function detectFontFormat(headerBytes: Uint8Array): FontFormatDetectionResult {
  if (headerBytes.length < 4) {
    return {
      ok: false,
      reason: 'empty',
      message: '字体文件为空或内容不完整',
    };
  }

  const b0 = headerBytes[0];
  const b1 = headerBytes[1];
  const b2 = headerBytes[2];
  const b3 = headerBytes[3];
  const tag = readAsciiTag(headerBytes, 0);

  // TrueType: 0x00010000 or 'true'
  if ((b0 === 0x00 && b1 === 0x01 && b2 === 0x00 && b3 === 0x00) || tag === 'true') {
    return { ok: true, format: 'ttf' };
  }

  // OpenType CFF: 'OTTO'
  if (tag === 'OTTO') {
    return { ok: true, format: 'otf' };
  }

  // TrueType Collection (.ttc)
  if (tag === 'ttcf') {
    return {
      ok: false,
      reason: 'ttc',
      message: '暂不支持 .ttc 字体集合，请导入单个 .ttf 或 .otf 字体文件',
    };
  }

  // Web Open Font Format (.woff / .woff2)
  if (tag === 'wOFF') {
    return {
      ok: false,
      reason: 'woff',
      message: '不支持 .woff 网页字体，请导入 .ttf 或 .otf 字体文件',
    };
  }
  if (tag === 'wOF2') {
    return {
      ok: false,
      reason: 'woff2',
      message: '不支持 .woff2 网页字体，请导入 .ttf 或 .otf 字体文件',
    };
  }

  return {
    ok: false,
    reason: 'invalid',
    message: '无法识别为有效的 .ttf 或 .otf 字体文件',
  };
}

/**
 * Parse the SFNT offset table & table directory from the header bytes.
 * Requires at least `12 + numTables * 16` bytes for full directory parsing.
 */
export function parseSfntDirectory(bytes: Uint8Array): SfntDirectoryInfo | null {
  if (bytes.length < 12) return null;
  const format = detectFontFormat(bytes);
  if (!format.ok) return null;

  const numTables = readUint16BE(bytes, 4);
  if (numTables === 0 || numTables > 512) return null;

  const availableTables = Math.min(numTables, Math.floor((bytes.length - 12) / 16));
  let nameTable: SfntTableRecord | null = null;
  let hasFvar = false;

  for (let i = 0; i < availableTables; i += 1) {
    const recordOffset = 12 + i * 16;
    const tag = readAsciiTag(bytes, recordOffset);
    const offset = readUint32BE(bytes, recordOffset + 8);
    const length = readUint32BE(bytes, recordOffset + 12);

    if (tag === 'name' && length > 0) {
      nameTable = { tag, offset, length };
    } else if (tag === 'fvar' && length > 0) {
      hasFvar = true;
    }
  }

  return { numTables, nameTable, hasFvar };
}

function decodeUtf16BE(bytes: Uint8Array, start: number, length: number): string {
  const chars: string[] = [];
  const end = Math.min(bytes.length, start + length);
  for (let i = start; i + 1 < end; i += 2) {
    const codeUnit = ((bytes[i] ?? 0) << 8) | (bytes[i + 1] ?? 0);
    if (codeUnit !== 0) {
      chars.push(String.fromCharCode(codeUnit));
    }
  }
  return chars.join('').trim();
}

function decodeSingleByteAscii(bytes: Uint8Array, start: number, length: number): string {
  const chars: string[] = [];
  const end = Math.min(bytes.length, start + length);
  for (let i = start; i < end; i += 1) {
    const code = bytes[i] ?? 0;
    if (code >= 0x20 && code <= 0x7e) {
      chars.push(String.fromCharCode(code));
    }
  }
  return chars.join('').trim();
}

function scoreNameCandidate(
  nameId: number,
  platformId: number,
  encodingId: number,
  languageId: number,
): number {
  // Prefer Typographic Family (16), then Font Family (1), then Full Name (4)
  let score = 0;
  if (nameId === 16) score += 300;
  else if (nameId === 1) score += 200;
  else if (nameId === 4) score += 100;
  else return -1;

  // Prefer Windows UTF-16BE (platform 3) and Unicode (platform 0)
  if (platformId === 3 && (encodingId === 1 || encodingId === 10)) {
    score += 50;
    // Prefer Simplified Chinese (0x0804), Traditional Chinese (0x0404 / 0x0C04), then US English (0x0409)
    if (languageId === 0x0804) score += 40;
    else if (languageId === 0x0404 || languageId === 0x0c04) score += 35;
    else if (languageId === 0x0409) score += 20;
    else score += 10;
  } else if (platformId === 0) {
    score += 30;
  } else if (platformId === 1 && encodingId === 0) {
    // Macintosh Roman
    score += 15;
    if (languageId === 0) score += 5;
  } else {
    return -1;
  }

  return score;
}

/**
 * Extract the best human-readable font family name from an OpenType `name` table.
 */
export function parseOpenTypeNameTable(nameTableBytes: Uint8Array): string | null {
  if (nameTableBytes.length < 6) return null;

  const count = readUint16BE(nameTableBytes, 2);
  const stringStorageOffset = readUint16BE(nameTableBytes, 4);
  if (count === 0 || stringStorageOffset >= nameTableBytes.length) {
    return null;
  }

  const maxRecords = Math.min(count, Math.floor((nameTableBytes.length - 6) / 12));
  let bestScore = -1;
  let bestName: string | null = null;

  for (let i = 0; i < maxRecords; i += 1) {
    const recOffset = 6 + i * 12;
    const platformId = readUint16BE(nameTableBytes, recOffset);
    const encodingId = readUint16BE(nameTableBytes, recOffset + 2);
    const languageId = readUint16BE(nameTableBytes, recOffset + 4);
    const nameId = readUint16BE(nameTableBytes, recOffset + 6);
    const length = readUint16BE(nameTableBytes, recOffset + 8);
    const offset = readUint16BE(nameTableBytes, recOffset + 10);

    const score = scoreNameCandidate(nameId, platformId, encodingId, languageId);
    if (score < 0 || score <= bestScore || length <= 0) continue;

    const strStart = stringStorageOffset + offset;
    if (strStart >= nameTableBytes.length) continue;

    const decoded =
      platformId === 3 || platformId === 0
        ? decodeUtf16BE(nameTableBytes, strStart, length)
        : decodeSingleByteAscii(nameTableBytes, strStart, length);

    const cleaned = sanitizeFontDisplayName(decoded);
    if (!cleaned) continue;

    bestScore = score;
    bestName = cleaned;
  }

  return bestName;
}

export function sanitizeFontDisplayName(input: string | null | undefined): string | null {
  if (!input) return null;
  const normalized = input.replace(/[\u0000-\u001F\u007F]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!normalized) return null;
  return normalized.slice(0, 60);
}

export function fallbackFontNameFromFileName(fileName: string | null | undefined): string {
  if (!fileName) return '自定义字体';
  const base = fileName
    .split(/[\\/]/)
    .pop()
    ?.replace(/\.(ttf|otf)$/i, '')
    .replace(/[_-]+/g, ' ')
    .trim();
  return sanitizeFontDisplayName(base) ?? '自定义字体';
}

export function resolveFontDisplayName(
  parsedName: string | null | undefined,
  fallbackFileName?: string | null,
): string {
  return sanitizeFontDisplayName(parsedName) ?? fallbackFontNameFromFileName(fallbackFileName);
}

export function buildCustomFontFamilyName(id: string): string {
  return `${CUSTOM_FONT_FAMILY_PREFIX}${id}`;
}

export function validateFontDownloadUrl(
  rawUrl: string,
): { ok: true; url: string; fileName: string } | { ok: false; message: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { ok: false, message: '请输入字体文件链接' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, message: '链接格式无效，请输入完整的 http 或 https 链接' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, message: '仅支持 http 或 https 链接' };
  }

  const rawSegment = parsed.pathname.split('/').pop() ?? '';
  let decodedSegment = rawSegment;
  try {
    decodedSegment = decodeURIComponent(rawSegment);
  } catch {
    // keep raw segment
  }

  return {
    ok: true,
    url: parsed.toString(),
    fileName: decodedSegment || 'downloaded-font',
  };
}
