import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import React, { memo, useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnUI } from 'react-native-worklets';

import { prefetchImages, type ImageSize } from '@/components/rich-content/types';
import {
  useImageLoadState,
  type ImageLoadStatus,
} from '@/components/rich-content/useImageLoadState';
import {
  ZoomableGallery,
  type ZoomableGalleryRef,
} from '@/components/rich-content/ZoomableGallery';
import { radius, spacing } from '@/theme/tokens';
import { openExternalUrl } from '@/utils/externalLink';

const THUMB_SIZE = 48;
const THUMB_GAP = 8;
const THUMB_TRANSITION = { duration: 100, skipOnCacheHit: 'all' } as const;

interface GalleryThumbnailProps {
  uri: string;
  index: number;
  isActive: boolean;
  onSelect: (index: number) => void;
}

const GalleryThumbnail = memo(function GalleryThumbnail({
  uri,
  index,
  isActive,
  onSelect,
}: GalleryThumbnailProps) {
  const { showIndicator, source, recyclingKey, onLoadStart, onLoad, onDisplay, onError } =
    useImageLoadState(uri);

  return (
    <Pressable
      onPress={() => onSelect(index)}
      accessibilityRole="button"
      accessibilityLabel={`查看第 ${index + 1} 张图片`}
      style={({ pressed }) => [
        styles.thumbItem,
        isActive ? styles.thumbItemActive : styles.thumbItemInactive,
        pressed && { opacity: 0.85 },
      ]}
    >
      <Image
        source={source}
        recyclingKey={recyclingKey}
        cachePolicy="memory-disk"
        style={styles.thumbImage}
        contentFit="cover"
        transition={THUMB_TRANSITION}
        onLoadStart={onLoadStart}
        onLoad={onLoad}
        onDisplay={onDisplay}
        onError={onError}
      />
      {showIndicator ? (
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.thumbLoadingOverlay]}>
          <ActivityIndicator size="small" color="rgba(255, 255, 255, 0.75)" />
        </View>
      ) : null}
    </Pressable>
  );
});

interface ImageGalleryModalProps {
  uris: string[];
  initialIndex: number | null;
  activeIndex: number;
  knownSizes: Record<string, ImageSize>;
  onIndexChange: (index: number) => void;
  onMeasureImage: (uri: string, size: ImageSize) => void;
  onClose: () => void;
}

export function ImageGalleryModal({
  uris,
  initialIndex,
  activeIndex,
  knownSizes,
  onIndexChange,
  onMeasureImage,
  onClose,
}: ImageGalleryModalProps) {
  const insets = useSafeAreaInsets();
  const galleryRef = useRef<ZoomableGalleryRef>(null);
  const thumbsRef = useRef<FlatList<string>>(null);
  const backdropOpacity = useSharedValue(1);
  const [failedUris, setFailedUris] = useState<Record<string, boolean>>({});
  const [retryTokens, setRetryTokens] = useState<Record<string, number>>({});

  const visible = initialIndex !== null && uris.length > 0;
  const activeUri = visible ? (uris[activeIndex] ?? null) : null;

  useEffect(() => {
    if (visible) {
      scheduleOnUI(() => {
        'worklet';
        backdropOpacity.value = 1;
      });
    }
  }, [visible, backdropOpacity]);

  useEffect(() => {
    if (!visible || uris.length <= 1) return;
    const neighbors = [uris[activeIndex - 1], uris[activeIndex + 1], uris[activeIndex + 2]].filter(
      (uri): uri is string => Boolean(uri),
    );
    if (neighbors.length > 0) {
      prefetchImages(neighbors);
    }
  }, [visible, activeIndex, uris]);

  // Keep active thumbnail centered when user swipes the gallery
  useEffect(() => {
    if (!visible || uris.length <= 1) return;
    if (activeIndex < 0 || activeIndex >= uris.length) return;
    try {
      thumbsRef.current?.scrollToIndex({
        index: activeIndex,
        animated: true,
        viewPosition: 0.5,
      });
    } catch {
      // ignore if list hasn't measured yet
    }
  }, [visible, activeIndex, uris.length]);

  const handleClose = useCallback(() => {
    setFailedUris({});
    onClose();
  }, [onClose]);
  const handleSelectThumbnail = useCallback(
    (index: number) => {
      if (index === activeIndex) return;
      void Haptics.selectionAsync();
      galleryRef.current?.setIndex(index);
      onIndexChange(index);
    },
    [activeIndex, onIndexChange],
  );

  const handleSlideStatusChange = useCallback((uri: string, status: ImageLoadStatus) => {
    setFailedUris((prev) => {
      const nextFailed = status === 'error';
      if (Boolean(prev[uri]) === nextFailed) return prev;
      return { ...prev, [uri]: nextFailed };
    });
  }, []);

  const handleRetryActive = useCallback(() => {
    if (!activeUri) return;
    void Haptics.selectionAsync();
    setFailedUris((prev) => ({ ...prev, [activeUri]: false }));
    setRetryTokens((prev) => ({ ...prev, [activeUri]: (prev[activeUri] ?? 0) + 1 }));
  }, [activeUri]);

  const backdropStyle = useAnimatedStyle(
    () => ({
      opacity: backdropOpacity.value,
    }),
    [backdropOpacity],
  );

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={handleClose}
    >
      <GestureHandlerRootView style={styles.root}>
        <Animated.View
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, styles.backdropBg, backdropStyle]}
        />

        {initialIndex !== null ? (
          <ZoomableGallery
            ref={galleryRef}
            uris={uris}
            initialIndex={initialIndex}
            knownSizes={knownSizes}
            gap={16}
            retryTokens={retryTokens}
            onIndexChange={onIndexChange}
            onMeasureImage={onMeasureImage}
            onSlideStatusChange={handleSlideStatusChange}
            onTap={handleClose}
            onClose={handleClose}
            backdropOpacity={backdropOpacity}
          />
        ) : null}

        {visible && activeUri && failedUris[activeUri] ? (
          <View pointerEvents="box-none" style={[StyleSheet.absoluteFill, styles.retryOverlay]}>
            <Pressable
              onPress={handleRetryActive}
              accessibilityRole="button"
              accessibilityLabel="重新加载图片"
              style={({ pressed }) => [styles.retryPill, { opacity: pressed ? 0.75 : 1 }]}
            >
              <Ionicons name="refresh" size={16} color="#FFFFFF" />
              <Text style={styles.retryText} allowFontScaling={false}>
                重新加载
              </Text>
            </Pressable>
          </View>
        ) : null}

        {/* Top bar: close, page counter, open in browser */}
        <View
          pointerEvents="box-none"
          style={[styles.topBar, { top: Math.max(insets.top, 16) + 8 }]}
        >
          <Pressable
            hitSlop={10}
            onPress={handleClose}
            accessibilityLabel="关闭图片预览"
            style={({ pressed }) => [styles.iconBtn, { opacity: pressed ? 0.7 : 1 }]}
          >
            <Ionicons name="close" size={22} color="#FFFFFF" />
          </Pressable>

          {uris.length > 1 ? (
            <View style={styles.counterPill}>
              <Text style={styles.counterText} allowFontScaling={false}>
                {activeIndex + 1} / {uris.length}
              </Text>
            </View>
          ) : null}

          {activeUri ? (
            <Pressable
              hitSlop={10}
              onPress={() => {
                const target = activeUri;
                handleClose();
                void openExternalUrl(target);
              }}
              accessibilityLabel="在浏览器中打开图片"
              style={({ pressed }) => [styles.iconBtn, { opacity: pressed ? 0.7 : 1 }]}
            >
              <Ionicons name="open-outline" size={20} color="#FFFFFF" />
            </Pressable>
          ) : (
            <View style={styles.iconBtnPlaceholder} />
          )}
        </View>

        {/* Bottom thumbnail strip for quick jumping when multiple images exist */}
        {uris.length > 1 ? (
          <View
            pointerEvents="box-none"
            style={[styles.thumbBarWrap, { bottom: Math.max(insets.bottom, 14) + 8 }]}
          >
            <FlatList
              ref={thumbsRef}
              data={uris}
              keyExtractor={(uri, i) => `thumb-${i}-${uri}`}
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.thumbListContent}
              getItemLayout={(_data, index) => ({
                length: THUMB_SIZE + THUMB_GAP,
                offset: (THUMB_SIZE + THUMB_GAP) * index,
                index,
              })}
              renderItem={({ item, index }) => (
                <GalleryThumbnail
                  uri={item}
                  index={index}
                  isActive={index === activeIndex}
                  onSelect={handleSelectThumbnail}
                />
              )}
            />
          </View>
        ) : null}
      </GestureHandlerRootView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  backdropBg: {
    backgroundColor: 'rgba(0, 0, 0, 0.92)',
  },
  retryOverlay: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  retryPill: {
    marginTop: 108,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(255, 255, 255, 0.18)',
  },
  retryText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '600',
  },
  topBar: {
    position: 'absolute',
    left: spacing.lg,
    right: spacing.lg,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  iconBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconBtnPlaceholder: {
    width: 38,
    height: 38,
  },
  counterPill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
  },
  counterText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '600',
  },
  thumbBarWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
  },
  thumbListContent: {
    paddingHorizontal: spacing.lg,
    gap: THUMB_GAP,
    alignItems: 'center',
  },
  thumbItem: {
    width: THUMB_SIZE,
    height: THUMB_SIZE,
    borderRadius: radius.md,
    borderCurve: 'continuous',
    overflow: 'hidden',
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
  },
  thumbItemActive: {
    borderWidth: 2,
    borderColor: '#FFFFFF',
    opacity: 1,
  },
  thumbItemInactive: {
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.25)',
    opacity: 0.55,
  },
  thumbImage: {
    width: '100%',
    height: '100%',
  },
  thumbLoadingOverlay: {
    alignItems: 'center',
    justifyContent: 'center',
  },
});
