import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type ScrollViewInstance,
} from 'react-native';

import { openImageViewer } from '@/components/rich-content/imageViewerSession';
import type { ImageSize } from '@/components/rich-content/types';
import { useImageLoadState } from '@/components/rich-content/useImageLoadState';
import type { UploadedImageItem } from '@/hooks/useImgurImageUpload';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing } from '@/theme/tokens';

const THUMB_TRANSITION = { duration: 120, skipOnCacheHit: 'all' } as const;
const LIGHT_ADD_TILE_GRADIENT =
  'linear-gradient(to bottom, rgba(15, 23, 42, 0.05) 0%, rgba(15, 23, 42, 0.02) 55%, rgba(15, 23, 42, 0) 100%)';
const DARK_ADD_TILE_GRADIENT =
  'linear-gradient(to bottom, rgba(255, 255, 255, 0.08) 0%, rgba(255, 255, 255, 0.03) 55%, rgba(255, 255, 255, 0) 100%)';

interface UploadedImageThumbProps {
  item: UploadedImageItem;
  index: number;
  thumbSize: number;
  cornerRadius: number;
  isInline: boolean;
  onPreview: (index: number) => void;
  onRemove: (id: string) => void;
  onInsertInline?: (image: UploadedImageItem) => void;
}

const UploadedImageThumb = memo(function UploadedImageThumb({
  item,
  index,
  thumbSize,
  cornerRadius,
  isInline,
  onPreview,
  onRemove,
  onInsertInline,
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
            borderRadius: cornerRadius,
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

      {onInsertInline ? (
        isInline ? (
          <View pointerEvents="none" style={styles.inlineBadgeWrap}>
            <View style={[styles.inlineBadgePill, styles.inlineBadgePillInserted]}>
              <Text numberOfLines={1} style={styles.inlineBadgeText} allowFontScaling={false}>
                在文中
              </Text>
            </View>
          </View>
        ) : (
          <View pointerEvents="box-none" style={styles.inlineBadgeWrap}>
            <Pressable
              hitSlop={4}
              onPress={() => {
                void Haptics.selectionAsync();
                onInsertInline(item);
              }}
              accessibilityRole="button"
              accessibilityLabel="将图片插到正文光标处"
              style={({ pressed }) => [styles.inlineBadgePill, { opacity: pressed ? 0.72 : 1 }]}
            >
              <Text numberOfLines={1} style={styles.inlineBadgeText} allowFontScaling={false}>
                插到文中
              </Text>
            </Pressable>
          </View>
        )
      ) : null}
    </View>
  );
});

interface UploadedImageStripProps {
  images: readonly UploadedImageItem[];
  onRemove: (id: string) => void;
  inlineUrls?: ReadonlySet<string>;
  onInsertInline?: (image: UploadedImageItem) => void;
  onAdd?: () => void;
  isAdding?: boolean;
  addLabel?: string;
  tileSize?: number;
  compact?: boolean;
}

export function UploadedImageStrip({
  images,
  onRemove,
  inlineUrls,
  onInsertInline,
  onAdd,
  isAdding = false,
  addLabel = '添加图片',
  tileSize,
  compact = false,
}: UploadedImageStripProps) {
  const { colors } = useAppTheme();
  const [knownSizes, setKnownSizes] = useState<Record<string, ImageSize>>({});
  const scrollViewRef = useRef<ScrollViewInstance>(null);
  const prevCountRef = useRef(images.length);

  useEffect(() => {
    if (images.length > prevCountRef.current && onAdd) {
      requestAnimationFrame(() => {
        scrollViewRef.current?.scrollToEnd({ animated: true });
      });
    }
    prevCountRef.current = images.length;
  }, [images.length, onAdd]);

  const previewUris = useMemo(() => images.map((item) => item.previewUri || item.url), [images]);

  const handleMeasureImage = useCallback((uri: string, size: ImageSize) => {
    setKnownSizes((prev) => {
      const existing = prev[uri];
      if (existing && existing.width === size.width && existing.height === size.height) {
        return prev;
      }
      return { ...prev, [uri]: size };
    });
  }, []);

  const handleOpenPreview = useCallback(
    (index: number) => {
      void Haptics.selectionAsync();
      openImageViewer({
        uris: previewUris,
        initialIndex: index,
        knownSizes,
        onMeasureImage: handleMeasureImage,
      });
    },
    [handleMeasureImage, knownSizes, previewUris],
  );

  if (images.length === 0 && !onAdd) {
    return null;
  }

  const thumbSize = tileSize ?? (compact ? 56 : 72);
  const cornerRadius = thumbSize >= 92 ? radius.card : thumbSize >= 76 ? 12 : radius.md;
  const addTileGradient = colors.isDark ? DARK_ADD_TILE_GRADIENT : LIGHT_ADD_TILE_GRADIENT;

  return (
    <ScrollView
      ref={scrollViewRef}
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
          cornerRadius={cornerRadius}
          isInline={Boolean(inlineUrls?.has(item.url))}
          onPreview={handleOpenPreview}
          onRemove={onRemove}
          onInsertInline={onInsertInline}
        />
      ))}
      {onAdd ? (
        <Pressable
          disabled={isAdding}
          onPress={() => {
            if (isAdding) return;
            void Haptics.selectionAsync();
            onAdd();
          }}
          accessibilityRole="button"
          accessibilityLabel={isAdding ? '正在上传图片' : addLabel}
          style={({ pressed }) => [
            styles.addTile,
            {
              width: thumbSize,
              height: thumbSize,
              borderRadius: cornerRadius,
              opacity: pressed ? 0.8 : 1,
              transform: [{ scale: pressed ? 0.97 : 1 }],
            },
          ]}
        >
          <View
            pointerEvents="none"
            style={[StyleSheet.absoluteFill, { backgroundImage: addTileGradient }]}
          />
          <View
            style={[
              styles.addIconBadge,
              colors.isDark ? styles.addIconBadgeDark : styles.addIconBadgeLight,
            ]}
          >
            {isAdding ? (
              <ActivityIndicator size="small" color={colors.brand} />
            ) : (
              <Ionicons name="add" size={20} color={colors.brand} />
            )}
          </View>
          <Text
            numberOfLines={1}
            allowFontScaling={false}
            style={[
              styles.addTileLabel,
              { color: isAdding ? colors.textTertiary : colors.textSecondary },
            ]}
          >
            {isAdding ? '上传中' : addLabel}
          </Text>
        </Pressable>
      ) : null}
    </ScrollView>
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
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  addTile: {
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  addIconBadge: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addIconBadgeLight: {
    backgroundColor: 'rgba(255, 255, 255, 0.92)',
    shadowColor: '#000',
    shadowOpacity: 0.06,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 1 },
    elevation: 1,
  },
  addIconBadgeDark: {
    backgroundColor: 'rgba(255, 255, 255, 0.10)',
  },
  addTileLabel: {
    fontSize: 12,
    fontWeight: '500',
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
  inlineBadgeWrap: {
    position: 'absolute',
    left: 2,
    right: 2,
    bottom: 4,
    alignItems: 'center',
  },
  inlineBadgePill: {
    paddingHorizontal: 5,
    paddingVertical: 2,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(0, 0, 0, 0.72)',
  },
  inlineBadgePillInserted: {
    backgroundColor: 'rgba(0, 0, 0, 0.48)',
  },
  inlineBadgeText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '600',
  },
});
