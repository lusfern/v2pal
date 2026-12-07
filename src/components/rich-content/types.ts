import type { StyleProp, TextStyle, ViewStyle } from 'react-native';

export interface RichContentProps {
  content?: string | null;
  contentRendered?: string | null;
  style?: StyleProp<ViewStyle>;
  textStyle?: StyleProp<TextStyle>;
}

export interface ImageSize {
  width: number;
  height: number;
}

export const MAX_IMAGE_HEIGHT = 340;
/** Images with both width & height <= this threshold stay small without a full-width frame */
export const INLINE_EMOJI_MAX_PX = 80;

// Module-level cache of loaded image dimensions to avoid layout flicker on re-render/recycle
export const imageSizeCache = new Map<string, ImageSize>();

export function isSmallEmojiSize(size?: ImageSize): boolean {
  if (!size) return false;
  return size.width <= INLINE_EMOJI_MAX_PX && size.height <= INLINE_EMOJI_MAX_PX;
}
