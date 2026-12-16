export type ImgurThumbnailSize = 'l' | 'h';

const IMGUR_IMAGE_REGEX =
  /^https?:\/\/i\.imgur\.com\/([a-z0-9]+)(_d)?(?:\.(png|jpe?g|webp|avif|bmp|heic|heif))?(?:[?#].*)?$/i;

const EXISTING_THUMBNAIL_SUFFIX_REGEX = /^(?:[a-zA-Z0-9]{5}|[a-zA-Z0-9]{7})[sbtmlh]$/;

const IMGUR_PREVIEW_URI_REGEX =
  /^https:\/\/i\.imgur\.com\/(?:[a-zA-Z0-9]{5}|[a-zA-Z0-9]{7})[lh]\.(?:jpg|png)$/;

export const MAX_FAILED_PREVIEW_ENTRIES = 500;
export const IMGUR_PREVIEW_CIRCUIT_THRESHOLD = 3;
export const IMGUR_PREVIEW_CIRCUIT_COOLDOWN_MS = 5 * 60 * 1000;

const failedPreviewUris = new Set<string>();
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

export function getImgurPreviewUri(uri: string, size: ImgurThumbnailSize = 'h'): string {
  const match = IMGUR_IMAGE_REGEX.exec(uri);
  if (!match) return uri;

  const rawId = match[1];
  const hasDynamicSuffix = Boolean(match[2]);
  const rawExt = match[3]?.toLowerCase();

  const baseId =
    !hasDynamicSuffix && EXISTING_THUMBNAIL_SUFFIX_REGEX.test(rawId) ? rawId.slice(0, -1) : rawId;
  const ext = rawExt === 'png' ? 'png' : 'jpg';

  return `https://i.imgur.com/${baseId}${size}.${ext}`;
}

export function isImgurPreviewUri(uri: string): boolean {
  return IMGUR_PREVIEW_URI_REGEX.test(uri);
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
  consecutivePreviewFailures.clear();
  previewBypassUntil = 0;
}
