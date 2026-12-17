import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from 'expo-haptics';
import { Image, type ImageLoadEventData } from 'expo-image';
import React, { useCallback, useState, useSyncExternalStore } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View, type ViewStyle } from 'react-native';

import {
  imageSizeCache,
  isSmallEmojiSize,
  MAX_IMAGE_HEIGHT,
  setCachedImageSize,
  subscribeImageSize,
  type ImageSize,
} from '@/components/rich-content/types';
import { usePreviewImageLoadState } from '@/components/rich-content/useImageLoadState';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing } from '@/theme/tokens';
import { openExternalUrl } from '@/utils/externalLink';
import { isImgurEmojiUri } from '@/utils/imgurPreview';

const BLOCK_IMAGE_TRANSITION = { duration: 180, skipOnCacheHit: 'all' } as const;
const STANDALONE_EMOJI_MAX_PX = 40;

interface BlockImageProps {
  uri: string;
  previewUri: string;
  alt?: string;
  maxWidth: number;
  cachedSize?: ImageSize;
  onMeasure?: (uri: string, size: ImageSize) => void;
  onPress: (uri: string) => void;
}

export const BlockImage = function BlockImage({
  uri,
  previewUri,
  alt,
  maxWidth,
  cachedSize,
  onMeasure,
  onPress,
}: BlockImageProps) {
  const { colors, typography, fullWidthImages } = useAppTheme();
  const {
    displayUri,
    status,
    showIndicator,
    progress,
    source,
    recyclingKey,
    imageKey,
    onLoadStart,
    onProgress,
    onLoad: markLoaded,
    onDisplay,
    onError,
    retry,
  } = usePreviewImageLoadState([previewUri, uri]);

  const subscribe = useCallback(
    (listener: () => void) => {
      const unsubPreview = subscribeImageSize(previewUri, listener);
      const unsubUri = uri !== previewUri ? subscribeImageSize(uri, listener) : undefined;
      return () => {
        unsubPreview();
        unsubUri?.();
      };
    },
    [previewUri, uri],
  );

  const getSnapshot = useCallback(
    () => imageSizeCache.get(previewUri) ?? imageSizeCache.get(uri),
    [previewUri, uri],
  );

  const subscribedSize = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const sizeKey = `${previewUri}\0${uri}`;
  const [latchedSize, setLatchedSize] = useState<{ key: string; size: ImageSize } | null>(() => {
    const initial = cachedSize ?? imageSizeCache.get(previewUri) ?? imageSizeCache.get(uri);
    return initial ? { key: sizeKey, size: initial } : null;
  });
  const liveSize = cachedSize ?? subscribedSize;
  if (
    liveSize &&
    (latchedSize?.key !== sizeKey ||
      latchedSize.size.width !== liveSize.width ||
      latchedSize.size.height !== liveSize.height)
  ) {
    setLatchedSize({ key: sizeKey, size: liveSize });
  }
  const resolvedSize = liveSize ?? (latchedSize?.key === sizeKey ? latchedSize.size : undefined);

  const handleLoad = useCallback(
    (event: ImageLoadEventData) => {
      if (!markLoaded(event)) return;
      const { width, height } = event.source;
      if (
        width > 0 &&
        height > 0 &&
        (resolvedSize?.width !== width || resolvedSize?.height !== height)
      ) {
        const nextSize = { width, height };
        setCachedImageSize(displayUri, nextSize);
        onMeasure?.(displayUri, nextSize);
      }
    },
    [displayUri, markLoaded, onMeasure, resolvedSize],
  );

  if (status === 'error') {
    return (
      <View
        style={[
          styles.imageFallback,
          {
            backgroundColor: colors.surface2,
            borderColor: colors.divider,
          },
        ]}
      >
        <Pressable
          onPress={() => {
            void Haptics.selectionAsync();
            retry();
          }}
          accessibilityRole="button"
          accessibilityLabel="图片加载失败，点击重试"
          style={({ pressed }) => [styles.imageFallbackRetry, { opacity: pressed ? 0.7 : 1 }]}
        >
          <Ionicons name="refresh-outline" size={16} color={colors.textSecondary} />
          <Text
            style={[typography.metadata, styles.imageFallbackText, { color: colors.textSecondary }]}
            numberOfLines={1}
          >
            {alt ? `${alt} · 点击重试` : '图片加载失败，点击重试'}
          </Text>
        </Pressable>

        <Pressable
          hitSlop={8}
          onPress={() => {
            void Haptics.selectionAsync();
            void openExternalUrl(uri);
          }}
          accessibilityRole="button"
          accessibilityLabel="在浏览器中打开图片"
          style={({ pressed }) => [styles.imageFallbackOpenBtn, { opacity: pressed ? 0.7 : 1 }]}
        >
          <Ionicons name="open-outline" size={15} color={colors.link} />
        </Pressable>
      </View>
    );
  }

  const isKnownEmoji = isImgurEmojiUri(uri);
  let frameSize: ViewStyle = isKnownEmoji
    ? { width: 32, height: 32 }
    : { width: '100%', height: 160 };
  let innerWidth: number | '100%' = '100%';
  let innerHeight: number | '100%' = '100%';
  let isSmall = isKnownEmoji;

  if (resolvedSize) {
    const { width, height } = resolvedSize;
    isSmall = isKnownEmoji || isSmallEmojiSize(resolvedSize);
    if (isKnownEmoji) {
      const scale = Math.min(1, STANDALONE_EMOJI_MAX_PX / Math.max(width, height));
      frameSize = {
        width: Math.max(16, Math.round(width * scale)),
        height: Math.max(16, Math.round(height * scale)),
      };
    } else if (isSmall) {
      frameSize = { width: Math.max(16, width), height: Math.max(16, height) };
    } else if (fullWidthImages) {
      frameSize = { width: '100%', aspectRatio: width / height };
    } else {
      const scale = Math.min(1, maxWidth / width, MAX_IMAGE_HEIGHT / height);
      const scaledW = Math.max(16, Math.round(width * scale));
      const scaledH = Math.max(16, Math.round(height * scale));
      frameSize = { width: '100%', height: scaledH };
      innerWidth = scaledW;
      innerHeight = scaledH;
    }
  }

  return (
    <Pressable
      onPress={() => {
        void Haptics.selectionAsync();
        onPress(uri);
      }}
      accessibilityRole="imagebutton"
      accessibilityLabel={alt || '查看图片'}
      style={({ pressed }) => [
        styles.blockImageWrap,
        isSmall
          ? styles.smallImageWrap
          : {
              backgroundColor: colors.surface2,
              borderColor: colors.divider,
            },
        frameSize,
        { opacity: pressed ? 0.9 : 1 },
      ]}
    >
      <Image
        key={imageKey}
        source={source}
        recyclingKey={recyclingKey}
        cachePolicy="memory-disk"
        style={{ width: innerWidth, maxWidth: '100%', height: innerHeight }}
        contentFit="contain"
        transition={BLOCK_IMAGE_TRANSITION}
        onLoadStart={onLoadStart}
        onProgress={onProgress}
        onLoad={handleLoad}
        onDisplay={onDisplay}
        onError={onError}
      />

      {showIndicator ? (
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.loadingOverlay]}>
          <ActivityIndicator size="small" color={colors.textSecondary} />
          {!isSmall && progress !== null && progress > 0 && progress < 100 ? (
            <Text
              style={[typography.metadata, styles.progressText, { color: colors.textTertiary }]}
              allowFontScaling={false}
            >
              {progress}%
            </Text>
          ) : null}
        </View>
      ) : null}
    </Pressable>
  );
};

const styles = StyleSheet.create({
  blockImageWrap: {
    alignSelf: 'flex-start',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  smallImageWrap: {
    borderRadius: radius.soft,
    borderWidth: 0,
    backgroundColor: 'transparent',
    overflow: 'hidden',
  },
  loadingOverlay: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
  },
  progressText: {
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  imageFallback: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
  },
  imageFallbackRetry: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  imageFallbackText: {
    flex: 1,
  },
  imageFallbackOpenBtn: {
    paddingLeft: spacing.xs,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
