import { Image } from 'expo-image';
import type { StyleProp, TextStyle, ViewStyle } from 'react-native';

import { upgradeInsecureImageUrl } from '@/components/rich-content/imageUrl';
import { clearImgurPreviewFallbackCache } from '@/utils/imgurPreview';

export interface ImageSize {
  width: number;
  height: number;
}

export interface OpenImageViewerParams {
  uris: string[];
  initialIndex: number;
  knownSizes: Record<string, ImageSize>;
  onMeasureImage?: (uri: string, size: ImageSize) => void;
}

export type LinkPreviewContext = 'topic' | 'reply' | 'none';

export interface RichContentProps {
  content?: string | null;
  contentRendered?: string | null;
  preferImgurPreviews?: boolean;
  linkPreviewContext?: LinkPreviewContext;
  currentTopicId?: number;
  onJumpToReply?: (replyId?: number, page?: number, floor?: number) => void;
  style?: StyleProp<ViewStyle>;
  textStyle?: StyleProp<TextStyle>;
  onOpenImageGallery?: (params: OpenImageViewerParams) => void;
}

export const MAX_IMAGE_HEIGHT = 340;
/** Images with both width & height <= this threshold (covers @2x/@3x HD emojis) stay small without a full-width frame */
export const INLINE_EMOJI_MAX_PX = 160;
/** Display cap (logical pt/dp) for standalone known emojis */
export const STANDALONE_EMOJI_MAX_PX = 40;
/** Display cap (logical pt/dp) for standalone detected small images / stickers */
export const STANDALONE_SMALL_IMAGE_MAX_PX = 48;
/** Minimum intrinsic pixel width before fullWidthImages stretches an image to 100% width */
export const FULL_WIDTH_IMAGE_MIN_PX = 280;
export const MAX_IMAGE_CACHE_ENTRIES = 500;

// Module-level cache of loaded image dimensions to avoid layout flicker on re-render/recycle
export const imageSizeCache = new Map<string, ImageSize>();
const imageSizeListeners = new Map<string, Set<() => void>>();
const loadedImageUris = new Set<string>();
const prefetchedImageUris = new Set<string>();

export function subscribeImageSize(uri: string, listener: () => void): () => void {
  if (!uri) return () => {};
  let set = imageSizeListeners.get(uri);
  if (!set) {
    set = new Set();
    imageSizeListeners.set(uri, set);
  }
  set.add(listener);
  return () => {
    const current = imageSizeListeners.get(uri);
    if (!current) return;
    current.delete(listener);
    if (current.size === 0) {
      imageSizeListeners.delete(uri);
    }
  };
}

function notifyImageSizeListeners(uri: string): void {
  const listeners = imageSizeListeners.get(uri);
  if (!listeners) return;
  for (const listener of listeners) {
    listener();
  }
}

function addToBoundedSet(set: Set<string>, key: string): void {
  if (!key) return;
  if (set.has(key)) {
    set.delete(key);
  } else if (set.size >= MAX_IMAGE_CACHE_ENTRIES) {
    const oldest = set.values().next().value;
    if (oldest !== undefined) {
      set.delete(oldest);
    }
  }
  set.add(key);
}

export function setCachedImageSize(uri: string, size: ImageSize): void {
  if (!uri) return;
  const prev = imageSizeCache.get(uri);
  if (prev) {
    imageSizeCache.delete(uri);
    imageSizeCache.set(uri, size);
    if (prev.width === size.width && prev.height === size.height) {
      return;
    }
  } else {
    if (imageSizeCache.size >= MAX_IMAGE_CACHE_ENTRIES) {
      let evictKey: string | undefined;
      for (const candidate of imageSizeCache.keys()) {
        if (!imageSizeListeners.has(candidate)) {
          evictKey = candidate;
          break;
        }
      }
      if (evictKey === undefined) {
        evictKey = imageSizeCache.keys().next().value;
      }
      if (evictKey !== undefined) {
        imageSizeCache.delete(evictKey);
        notifyImageSizeListeners(evictKey);
      }
    }
    imageSizeCache.set(uri, size);
  }
  notifyImageSizeListeners(uri);
}

export function markImageLoaded(uri: string): void {
  addToBoundedSet(loadedImageUris, uri);
}

export function isImageKnownLoaded(uri: string): boolean {
  return Boolean(uri) && loadedImageUris.has(uri);
}

export function prefetchImages(uris: readonly string[]): void {
  const pending: string[] = [];
  for (const rawUri of uris) {
    const uri = upgradeInsecureImageUrl(rawUri);
    if (!uri || !/^https?:\/\//i.test(uri)) continue;
    if (loadedImageUris.has(uri) || prefetchedImageUris.has(uri)) continue;
    addToBoundedSet(prefetchedImageUris, uri);
    pending.push(uri);
  }
  if (pending.length === 0) return;
  void Image.prefetch(pending, { cachePolicy: 'disk' }).catch(() => {});
}

export function clearImageLoadCaches(): void {
  const hadSizes = imageSizeCache.size > 0;
  imageSizeCache.clear();
  loadedImageUris.clear();
  prefetchedImageUris.clear();
  clearImgurPreviewFallbackCache();
  if (hadSizes) {
    for (const listeners of imageSizeListeners.values()) {
      for (const listener of listeners) {
        listener();
      }
    }
  }
}

export function isSmallEmojiSize(size?: ImageSize): boolean {
  if (!size) return false;
  return (
    size.width > 0 &&
    size.height > 0 &&
    size.width <= INLINE_EMOJI_MAX_PX &&
    size.height <= INLINE_EMOJI_MAX_PX
  );
}

export interface BlockImageLayout {
  frameSize: ViewStyle;
  innerWidth: number | '100%';
  innerHeight: number | '100%';
  isSmall: boolean;
}

export function computeBlockImageLayout(params: {
  isKnownEmoji: boolean;
  resolvedSize?: ImageSize;
  maxWidth: number;
  fullWidthImages: boolean;
}): BlockImageLayout {
  const { isKnownEmoji, resolvedSize, maxWidth, fullWidthImages } = params;

  if (!resolvedSize) {
    return {
      frameSize: isKnownEmoji ? { width: 32, height: 32 } : { width: '100%', height: 160 },
      innerWidth: '100%',
      innerHeight: '100%',
      isSmall: isKnownEmoji,
    };
  }

  const { width, height } = resolvedSize;
  const isSmall = isKnownEmoji || isSmallEmojiSize(resolvedSize);
  if (isSmall) {
    const isWideBadge = width > height * 2 && height <= STANDALONE_EMOJI_MAX_PX;
    if (isWideBadge) {
      const scale = Math.min(1, maxWidth / width, STANDALONE_EMOJI_MAX_PX / height);
      return {
        frameSize: {
          width: Math.max(16, Math.round(width * scale)),
          height: Math.max(16, Math.round(height * scale)),
        },
        innerWidth: '100%',
        innerHeight: '100%',
        isSmall: true,
      };
    }

    const cap = isKnownEmoji ? STANDALONE_EMOJI_MAX_PX : STANDALONE_SMALL_IMAGE_MAX_PX;
    const scale = Math.min(1, cap / Math.max(width, height));
    return {
      frameSize: {
        width: Math.max(16, Math.round(width * scale)),
        height: Math.max(16, Math.round(height * scale)),
      },
      innerWidth: '100%',
      innerHeight: '100%',
      isSmall: true,
    };
  }

  if (fullWidthImages && width >= FULL_WIDTH_IMAGE_MIN_PX) {
    return {
      frameSize: { width: '100%', aspectRatio: width / height },
      innerWidth: '100%',
      innerHeight: '100%',
      isSmall: false,
    };
  }

  const scale = Math.min(1, maxWidth / width, MAX_IMAGE_HEIGHT / height);
  const scaledW = Math.max(16, Math.round(width * scale));
  const scaledH = Math.max(16, Math.round(height * scale));
  return {
    frameSize: { width: '100%', height: scaledH },
    innerWidth: scaledW,
    innerHeight: scaledH,
    isSmall: false,
  };
}
