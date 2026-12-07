import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import React, { useCallback, useEffect, useRef } from 'react';
import {
  FlatList,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  fitContainer,
  Gallery,
  type GalleryRefType,
  type SwipeDirection,
} from 'react-native-zoom-toolkit';

import { imageSizeCache, type ImageSize } from '@/components/rich-content/types';
import { radius, spacing } from '@/theme/tokens';
import { openExternalUrl } from '@/utils/externalLink';

const THUMB_SIZE = 48;
const THUMB_GAP = 8;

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
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const galleryRef = useRef<GalleryRefType>(null);
  const thumbsRef = useRef<FlatList<string>>(null);

  const visible = initialIndex !== null && uris.length > 0;
  const activeUri = visible ? (uris[activeIndex] ?? null) : null;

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

  const handleGallerySwipe = useCallback(
    (direction: SwipeDirection) => {
      if (direction === 'down' || direction === 'up') {
        onClose();
      }
    },
    [onClose],
  );

  const handleSelectThumbnail = useCallback(
    (index: number) => {
      if (index === activeIndex) return;
      void Haptics.selectionAsync();
      galleryRef.current?.setIndex(index);
      onIndexChange(index);
    },
    [activeIndex, onIndexChange],
  );

  const renderGalleryItem = useCallback(
    (uri: string) => {
      const cached = knownSizes[uri] ?? imageSizeCache.get(uri);
      const size = cached
        ? fitContainer(cached.width / cached.height, {
            width: windowWidth,
            height: windowHeight,
          })
        : { width: windowWidth, height: Math.round(windowHeight * 0.82) };

      return (
        <Image
          source={{ uri }}
          style={{ width: size.width, height: size.height }}
          contentFit="contain"
          transition={150}
          onLoad={(e) => {
            const { width, height } = e.source;
            if (width > 0 && height > 0) {
              onMeasureImage(uri, { width, height });
            }
          }}
        />
      );
    },
    [knownSizes, windowWidth, windowHeight, onMeasureImage],
  );

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      <GestureHandlerRootView style={styles.backdrop}>
        {initialIndex !== null ? (
          <Gallery
            ref={galleryRef}
            data={uris}
            keyExtractor={(uri, i) => `${i}-${uri}`}
            initialIndex={initialIndex}
            gap={16}
            renderItem={renderGalleryItem}
            onIndexChange={onIndexChange}
            onTap={onClose}
            onSwipe={handleGallerySwipe}
          />
        ) : null}

        {/* Top bar: close, page counter, open in browser */}
        <View
          pointerEvents="box-none"
          style={[styles.topBar, { top: Math.max(insets.top, 16) + 8 }]}
        >
          <Pressable
            hitSlop={10}
            onPress={onClose}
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
                onClose();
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
            style={[
              styles.thumbBarWrap,
              { bottom: Math.max(insets.bottom, 14) + 8 },
            ]}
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
              renderItem={({ item, index }) => {
                const isActive = index === activeIndex;
                return (
                  <Pressable
                    onPress={() => handleSelectThumbnail(index)}
                    accessibilityRole="button"
                    accessibilityLabel={`查看第 ${index + 1} 张图片`}
                    style={({ pressed }) => [
                      styles.thumbItem,
                      isActive ? styles.thumbItemActive : styles.thumbItemInactive,
                      pressed && { opacity: 0.85 },
                    ]}
                  >
                    <Image
                      source={{ uri: item }}
                      style={styles.thumbImage}
                      contentFit="cover"
                      transition={100}
                    />
                  </Pressable>
                );
              }}
            />
          </View>
        ) : null}
      </GestureHandlerRootView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.92)',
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
});
