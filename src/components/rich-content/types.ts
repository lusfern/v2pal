import { Image } from 'expo-image';
import type { StyleProp, TextStyle, ViewStyle } from 'react-native';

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

export interface RichContentProps {
  content?: string | null;
  contentRendered?: string | null;
  preferImgurPreviews?: boolean;
  currentTopicId?: number;
  onJumpToReply?: (replyId?: number, page?: number, floor?: number) => void;
  style?: StyleProp<ViewStyle>;
  textStyle?: StyleProp<TextStyle>;
  onOpenImageGallery?: (params: OpenImageViewerParams) => void;
}

export const MAX_IMAGE_HEIGHT = 340;
/** Images with both width & height <= this threshold stay small without a full-width frame */
export const INLINE_EMOJI_MAX_PX = 80;
export const MAX_IMAGE_CACHE_ENTRIES = 500;

// Module-level cache of loaded image dimensions to avoid layout flicker on re-render/recycle
export const imageSizeCache = new Map<string, ImageSize>();
const loadedImageUris = new Set<string>();
const prefetchedImageUris = new Set<string>();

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
  if (imageSizeCache.has(uri)) {
    imageSizeCache.delete(uri);
  } else if (imageSizeCache.size >= MAX_IMAGE_CACHE_ENTRIES) {
    const oldest = imageSizeCache.keys().next().value;
    if (oldest !== undefined) {
      imageSizeCache.delete(oldest);
    }
  }
  imageSizeCache.set(uri, size);
}

export function markImageLoaded(uri: string): void {
  addToBoundedSet(loadedImageUris, uri);
}

export function isImageKnownLoaded(uri: string): boolean {
  return Boolean(uri) && loadedImageUris.has(uri);
}

export function prefetchImages(uris: readonly string[]): void {
  const pending: string[] = [];
  for (const uri of uris) {
    if (!uri || !/^https?:\/\//i.test(uri)) continue;
    if (loadedImageUris.has(uri) || prefetchedImageUris.has(uri)) continue;
    addToBoundedSet(prefetchedImageUris, uri);
    pending.push(uri);
  }
  if (pending.length === 0) return;
  void Image.prefetch(pending, { cachePolicy: 'memory-disk' }).catch(() => {});
}

export function clearImageLoadCaches(): void {
  imageSizeCache.clear();
  loadedImageUris.clear();
  prefetchedImageUris.clear();
  clearImgurPreviewFallbackCache();
}

export function isSmallEmojiSize(size?: ImageSize): boolean {
  if (!size) return false;
  return size.width <= INLINE_EMOJI_MAX_PX && size.height <= INLINE_EMOJI_MAX_PX;
}
