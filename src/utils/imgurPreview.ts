export type ImgurThumbnailSize = 's' | 'l' | 'h';

/**
 * 常见 Imgur 表情 ID 白名单（大小写敏感）。
 * 这些小图走官方 s/b/t/m/l/h 缩略图会丢失透明通道并被放大，应直连原图并按小表情展示。
 */
export const IMGUR_EMOJI_IDS: ReadonlySet<string> = new Set([
  'L62ZP7V',
  '3mPhudo',
  'agAJ0Rd',
  'HZL0hOa',
  'n119Wvk',
  'A5WXoZJ',
  'U3hKhrT',
  '3gCygBS',
  '14cwgsI',
  'fLp3t8s',
  'km62MY2',
  'CXXgF4E',
  'TkdeN49',
  'm7IlCrD',
  'MAyk5GN',
  'eRJTCx7',
  'Ug1iMq4',
  'Gy3nwkC',
  'e1q9ScT',
  'wMfcBqD',
  'YGIx7lh',
  'SNHJxtv',
  '5FDsp6L',
  'wnQBodT',
  'pmNOo2w',
  '4GfTlV0',
  'XzEYBoY',
  '84ycU43',
  '2spsghH',
  'oEIJRru',
  '6DMydmQ',
  'PE2dyjY',
  'TYtySHv',
  '0pjsMf0',
  'Ac88cMm',
  'nkoevMu',
  'O6ZZSLk',
  'ggHTLzH',
  'NIvxivj',
  'h8edr5G',
  'rjR4rdr',
  'GMzq0tq',
  'N9E3iZ2',
  'L1N27tb',
  'aptfuiN',
  'cuzxGOI',
  '4aXVwxJ',
  'q663Mor',
  'c1Q76Cd',
  'xMXlmxm',
  'HgxsUD2',
  '0aOdQJd',
  'OZySWIG',
  'ngoi2I6',
  'jrVZoLi',
  'O8alqc1',
  'OVQjxIr',
  '1PeoVR5',
  'Ue1kikn',
  'vOHzwus',
  'aF7QiE5',
  'WneGpK9',
  '2JhZFtb',
  'za9t585',
  'ZA1jRv1',
  'mEGRKJy',
  'pYtTFnj',
  'ErnQrMJ',
  'aCjmFLD',
  'i4Wgtyv',
  'RV7y6tR',
  'PjhjZsJ',
  'LaO5dh3',
  'StrGaFx',
  't876WSv',
  'jdTq0YI',
  'wQw2kD0',
  'lx6jrkm',
  'JqoC4L5',
  'cUVWKc2',
  'I70yy88',
  'nRgXwUT',
  'hpVvbVh',
  'abBCCK9',
  'io2SM1h',
  '0icl60r',
  'duWRpIu',
  'HyphI6d',
  'Iy0taMy',
  'PS1pxd9',
  '8EKZv7I',
  'ANFUX52',
  'XKj1Tkx',
  'dOeP4XD',
  'Cvl7dyN',
  'LmETy9N',
  'cPNPYD5',
  '3fSUmi8',
  'ee8Lq7H',
  '0L26og9',
  'huX6coX',
  'N7JEuvc',
  'xr1UOz1',
  'w8YEw9Q',
  'u6jlqVq',
  '8JFNANq',
  'F29pmQ6',
  'EbbTQAR',
  'InmIzl9',
  'Ovj56Cd',
  'ZveiiGy',
  'PI1CfEr',
  'hu4oR6C',
  'b4X9XLE',
  'bkw3VRr',
  'wnZL13L',
  'VUWFktU',
  'NAfspZ1',
  '2ZZSapE',
  'rVbSVak',
  'krir4IG',
  'qqBqgVm',
  'MA8YqTP',
  'e94jbaT',
  'n4kWfGB',
  'iMXxNxh',
]);

const IMGUR_PREVIEW_PARAMS: Record<ImgurThumbnailSize, { maxwidth: number; fidelity: string }> = {
  s: { maxwidth: 160, fidelity: 'medium' },
  l: { maxwidth: 640, fidelity: 'grand' },
  h: { maxwidth: 1024, fidelity: 'grand' },
};

const IMGUR_IMAGE_REGEX =
  /^https?:\/\/i\.imgur\.com\/([a-z0-9]+)(_d)?(?:\.(png|jpe?g|webp|avif|bmp|heic|heif))?(?:[?#].*)?$/i;

const IMGUR_EMOJI_URL_REGEX =
  /^https?:\/\/(?:i\.)?imgur\.com\/([a-z0-9]+)(_d)?(?:\.(?:png|jpe?g|gif|webp|avif|bmp|heic|heif))?(?:[?#].*)?$/i;

const EXISTING_THUMBNAIL_SUFFIX_REGEX = /^(?:[a-zA-Z0-9]{5}|[a-zA-Z0-9]{7})[sbtmlh]$/;

const IMGUR_DYNAMIC_PREVIEW_URI_REGEX =
  /^https:\/\/i\.imgur\.com\/[a-zA-Z0-9]+_d\.webp\?maxwidth=(?:160|640|1024)&fidelity=(?:medium|grand)$/;

const IMGUR_LEGACY_PREVIEW_URI_REGEX =
  /^https:\/\/i\.imgur\.com\/(?:[a-zA-Z0-9]{5}|[a-zA-Z0-9]{7})[slh]\.(?:jpg|png)$/;

export const MAX_FAILED_PREVIEW_ENTRIES = 500;
export const MAX_DETECTED_EMOJI_ENTRIES = 500;
export const IMGUR_PREVIEW_CIRCUIT_THRESHOLD = 3;
export const IMGUR_PREVIEW_CIRCUIT_COOLDOWN_MS = 5 * 60 * 1000;

const failedPreviewUris = new Set<string>();
const detectedImgurEmojiIds = new Set<string>();
const consecutivePreviewFailures = new Set<string>();
let previewBypassUntil = 0;

function addToBoundedSet(set: Set<string>, key: string, maxEntries: number): void {
  if (!key) return;
  if (set.has(key)) {
    set.delete(key);
  } else if (set.size >= maxEntries) {
    const oldest = set.values().next().value;
    if (oldest !== undefined) {
      set.delete(oldest);
    }
  }
  set.add(key);
}

function extractImgurBaseId(uri: string, regex: RegExp = IMGUR_IMAGE_REGEX): string | null {
  const match = regex.exec(uri);
  if (!match) return null;

  const rawId = match[1];
  const hasDynamicSuffix = Boolean(match[2]);
  return !hasDynamicSuffix && EXISTING_THUMBNAIL_SUFFIX_REGEX.test(rawId)
    ? rawId.slice(0, -1)
    : rawId;
}

export function isImgurEmojiUri(uri: string): boolean {
  const baseId = extractImgurBaseId(uri, IMGUR_EMOJI_URL_REGEX);
  return baseId !== null && (IMGUR_EMOJI_IDS.has(baseId) || detectedImgurEmojiIds.has(baseId));
}

export function recordDetectedImgurEmojiUri(uri: string): boolean {
  const baseId = extractImgurBaseId(uri, IMGUR_EMOJI_URL_REGEX);
  if (!baseId || IMGUR_EMOJI_IDS.has(baseId)) {
    return false;
  }
  const isNew = !detectedImgurEmojiIds.has(baseId);
  addToBoundedSet(detectedImgurEmojiIds, baseId, MAX_DETECTED_EMOJI_ENTRIES);
  return isNew;
}

export function getImgurPreviewUri(uri: string, size: ImgurThumbnailSize = 'h'): string {
  const match = IMGUR_IMAGE_REGEX.exec(uri);
  if (!match) return uri;

  const rawId = match[1];
  const hasDynamicSuffix = Boolean(match[2]);

  const baseId =
    !hasDynamicSuffix && EXISTING_THUMBNAIL_SUFFIX_REGEX.test(rawId) ? rawId.slice(0, -1) : rawId;
  if (IMGUR_EMOJI_IDS.has(baseId) || detectedImgurEmojiIds.has(baseId)) {
    return uri;
  }
  const params = IMGUR_PREVIEW_PARAMS[size];
  return `https://i.imgur.com/${baseId}_d.webp?maxwidth=${params.maxwidth}&fidelity=${params.fidelity}`;
}

export function isImgurPreviewUri(uri: string): boolean {
  return IMGUR_DYNAMIC_PREVIEW_URI_REGEX.test(uri) || IMGUR_LEGACY_PREVIEW_URI_REGEX.test(uri);
}

export function isPreviewUriKnownFailed(uri: string): boolean {
  return Boolean(uri) && failedPreviewUris.has(uri);
}

export function isImgurPreviewBypassed(now = Date.now()): boolean {
  if (previewBypassUntil > 0 && now >= previewBypassUntil) {
    previewBypassUntil = 0;
    consecutivePreviewFailures.clear();
    return false;
  }
  return previewBypassUntil > now;
}

export function recordPreviewLoadSuccess(uri: string): void {
  if (!uri || !isImgurPreviewUri(uri)) return;
  failedPreviewUris.delete(uri);
  consecutivePreviewFailures.clear();
  previewBypassUntil = 0;
}

export function recordPreviewFallbackSuccess(
  failedPreviewUri: string,
  succeededUri: string,
  now = Date.now(),
): void {
  if (!failedPreviewUri || failedPreviewUri === succeededUri) return;
  addToBoundedSet(failedPreviewUris, failedPreviewUri, MAX_FAILED_PREVIEW_ENTRIES);

  if (isImgurPreviewUri(failedPreviewUri)) {
    consecutivePreviewFailures.add(failedPreviewUri);
    if (consecutivePreviewFailures.size >= IMGUR_PREVIEW_CIRCUIT_THRESHOLD) {
      previewBypassUntil = now + IMGUR_PREVIEW_CIRCUIT_COOLDOWN_MS;
      consecutivePreviewFailures.clear();
    }
  }
}

export function resolvePreviewImageCandidates(
  candidates: readonly (string | null | undefined)[],
  now = Date.now(),
): string[] {
  const deduped: string[] = [];
  const seen = new Set<string>();

  for (const raw of candidates) {
    const trimmed = typeof raw === 'string' ? raw.trim() : '';
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    deduped.push(trimmed);
  }

  if (deduped.length <= 1) {
    return deduped;
  }

  const bypassPreview = isImgurPreviewBypassed(now);
  const finalUri = deduped[deduped.length - 1];
  const keptPreviews: string[] = [];

  for (let i = 0; i < deduped.length - 1; i += 1) {
    const uri = deduped[i];
    if (isPreviewUriKnownFailed(uri)) continue;
    if (bypassPreview && isImgurPreviewUri(uri)) continue;
    keptPreviews.push(uri);
  }

  return [...keptPreviews, finalUri];
}

export function getImgurPreviewCandidates(
  originalUri: string,
  size: ImgurThumbnailSize = 'h',
  localPreviewUri?: string,
  now = Date.now(),
): string[] {
  const localBeforePreview =
    localPreviewUri && localPreviewUri !== originalUri ? localPreviewUri : undefined;
  return resolvePreviewImageCandidates(
    [localBeforePreview, getImgurPreviewUri(originalUri, size), originalUri],
    now,
  );
}

export function clearImgurPreviewFallbackCache(): void {
  failedPreviewUris.clear();
  detectedImgurEmojiIds.clear();
  consecutivePreviewFailures.clear();
  previewBypassUntil = 0;
}
