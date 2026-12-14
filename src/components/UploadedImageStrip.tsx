import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import React, { memo, useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { ImageGalleryModal } from '@/components/rich-content/ImageGalleryModal';
import type { ImageSize } from '@/components/rich-content/types';
import { useImageLoadState } from '@/components/rich-content/useImageLoadState';
import type { UploadedImageItem } from '@/hooks/useImgurImageUpload';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing } from '@/theme/tokens';

const THUMB_TRANSITION = { duration: 120, skipOnCacheHit: 'all' } as const;

interface UploadedImageThumbProps {
  item: UploadedImageItem;
  index: number;
  thumbSize: number;
  onPreview: (index: number) => void;
  onRemove: (id: string) => void;
}

const UploadedImageThumb = memo(function UploadedImageThumb({
  item,
  index,
  thumbSize,
  onPreview,
  onRemove,
}: UploadedImageThumbProps) {
  const { colors } = useAppTheme();
  const uri = item.previewUri || item.url;
  const { showIndicator, source, recyclingKey, onLoadStart, onLoad, onDisplay, onError } =
    useImageLoadState(uri);

  return (
    <View style={[styles.itemWrap, { width: thumbSize, height: thumbSize }]}>
      <Pressable
        onPress={() => onPreview(index)}
        accessibilityRole="button"
        accessibilityLabel="预览已上传图片"
        style={({ pressed }) => [
          styles.thumbButton,
          {
            width: thumbSize,
            height: thumbSize,
            borderColor: colors.divider,
            backgroundColor: colors.surface2,
            opacity: pressed ? 0.8 : 1,
          },
        ]}
      >
        <Image
          source={source}
          recyclingKey={recyclingKey}
          cachePolicy="memory-disk"
          contentFit="cover"
          transition={THUMB_TRANSITION}
          style={styles.thumbImage}
          onLoadStart={onLoadStart}
          onLoad={onLoad}
          onDisplay={onDisplay}
          onError={onError}
        />
        {showIndicator ? (
          <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.thumbLoadingOverlay]}>
            <ActivityIndicator size="small" color={colors.textSecondary} />
          </View>
        ) : null}
      </Pressable>

      <Pressable
        onPress={() => {
          void Haptics.selectionAsync();
          onRemove(item.id);
        }}
        hitSlop={8}
        accessibilityRole="button"
        accessibilityLabel="删除图片"
        style={({ pressed }) => [styles.removeBtn, { opacity: pressed ? 0.7 : 1 }]}
      >
        <Ionicons name="close" size={12} color="#FFFFFF" />
      </Pressable>
    </View>
  );
});

interface UploadedImageStripProps {
  images: readonly UploadedImageItem[];
  onRemove: (id: string) => void;
  compact?: boolean;
}

export function UploadedImageStrip({ images, onRemove, compact = false }: UploadedImageStripProps) {
  const [galleryInitialIndex, setGalleryInitialIndex] = useState<number | null>(null);
  const [galleryActiveIndex, setGalleryActiveIndex] = useState(0);
  const [knownSizes, setKnownSizes] = useState<Record<string, ImageSize>>({});

  const previewUris = useMemo(() => images.map((item) => item.previewUri || item.url), [images]);

  const handleOpenPreview = useCallback((index: number) => {
    void Haptics.selectionAsync();
    setGalleryInitialIndex(index);
    setGalleryActiveIndex(index);
  }, []);

  const handleMeasureImage = useCallback((uri: string, size: ImageSize) => {
    setKnownSizes((prev) => {
      const existing = prev[uri];
      if (existing && existing.width === size.width && existing.height === size.height) {
        return prev;
      }
      return { ...prev, [uri]: size };
    });
  }, []);

  const handleClosePreview = useCallback(() => {
    setGalleryInitialIndex(null);
  }, []);

  if (images.length === 0) {
    return null;
  }

  const thumbSize = compact ? 56 : 72;

  return (
    <>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[styles.scrollContent, compact ? styles.scrollContentCompact : null]}
      >
        {images.map((item, index) => (
          <UploadedImageThumb
            key={item.id}
            item={item}
            index={index}
            thumbSize={thumbSize}
            onPreview={handleOpenPreview}
            onRemove={onRemove}
          />
        ))}
      </ScrollView>

      <ImageGalleryModal
        uris={previewUris}
        initialIndex={galleryInitialIndex}
        activeIndex={galleryActiveIndex}
        knownSizes={knownSizes}
        onIndexChange={setGalleryActiveIndex}
        onMeasureImage={handleMeasureImage}
        onClose={handleClosePreview}
      />
    </>
  );
}

const styles = StyleSheet.create({
  scrollContent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingTop: 6,
    paddingRight: 6,
  },
  scrollContentCompact: {
    paddingHorizontal: spacing.xs,
    paddingBottom: 2,
  },
  itemWrap: {
    position: 'relative',
  },
  thumbButton: {
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  thumbImage: {
    width: '100%',
    height: '100%',
  },
  thumbLoadingOverlay: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  removeBtn: {
    position: 'absolute',
    top: -6,
    right: -6,
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: 'rgba(0, 0, 0, 0.68)',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
