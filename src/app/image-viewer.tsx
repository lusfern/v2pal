import Ionicons from '@react-native-vector-icons/ionicons';
import * as Clipboard from 'expo-clipboard';
import { isLiquidGlassAvailable } from 'expo-glass-effect';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { router, Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { HeaderToolbar } from '@/components/HeaderToolbar';
import {
  clearImageViewerSession,
  getActiveImageViewerSession,
} from '@/components/rich-content/imageViewerSession';
import { prefetchImages, type ImageSize } from '@/components/rich-content/types';
import { usePreviewImageLoadState, type ImageLoadStatus } from '@/components/rich-content/useImageLoadState';
import {
  ZoomableGallery,
  type ZoomableGalleryRef,
} from '@/components/rich-content/ZoomableGallery';
import { radius, spacing } from '@/theme/tokens';
import { normalizeSafeExternalUrl } from '@/utils/externalLink';
import { getImgurPreviewUri } from '@/utils/imgurPreview';
import { saveImageToGallery } from '@/utils/saveImageToGallery';
import { toastError, toastSuccess } from '@/utils/toast';

const THUMB_SIZE = 48;
const THUMB_GAP = 8;
const THUMB_TRANSITION = { duration: 100, skipOnCacheHit: 'all' } as const;
const TOP_SCRIM_GRADIENT =
  'linear-gradient(to bottom, rgba(0, 0, 0, 0.72) 0%, rgba(0, 0, 0, 0.36) 58%, rgba(0, 0, 0, 0) 100%)';
const BOTTOM_SCRIM_GRADIENT =
  'linear-gradient(to top, rgba(0, 0, 0, 0.72) 0%, rgba(0, 0, 0, 0.28) 65%, rgba(0, 0, 0, 0) 100%)';

function safeScrollThumbsToIndex(
  ref: React.RefObject<FlatList<string> | null>,
  index: number,
): void {
  try {
    ref.current?.scrollToIndex({
      index,
      animated: true,
      viewPosition: 0.5,
    });
  } catch {
    // ignore if list hasn't measured yet
  }
}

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
  const { showIndicator, source, recyclingKey, imageKey, onLoadStart, onLoad, onDisplay, onError } =
    usePreviewImageLoadState([getImgurPreviewUri(uri, 's'), uri]);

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
        key={imageKey}
        source={source}
        recyclingKey={recyclingKey}
        cachePolicy="memory-disk"
        priority="low"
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

export default function ImageViewerScreen() {
  const insets = useSafeAreaInsets();
  const [session] = useState(() => getActiveImageViewerSession());
  const uris = useMemo(() => session?.uris ?? [], [session]);
  const initialIndex = session?.initialIndex ?? 0;

  const [activeIndex, setActiveIndex] = useState(initialIndex);
  const [knownSizes, setKnownSizes] = useState<Record<string, ImageSize>>(
    () => session?.knownSizes ?? {},
  );
  const [failedUris, setFailedUris] = useState<Record<string, boolean>>({});
  const [retryTokens, setRetryTokens] = useState<Record<string, number>>({});
  const [isSaving, setIsSaving] = useState(false);

  const galleryRef = useRef<ZoomableGalleryRef>(null);
  const thumbsRef = useRef<FlatList<string>>(null);
  const savingRef = useRef(false);
  const closedRef = useRef(false);
  const backdropOpacity = useSharedValue(1);

  const hasValidSession = Boolean(session && uris.length > 0);
  const activeUri = hasValidSession ? (uris[activeIndex] ?? null) : null;
  const copyableUrl = activeUri ? normalizeSafeExternalUrl(activeUri) : null;
  const useLiquidGlass = Platform.OS === 'ios' && isLiquidGlassAvailable();
  const toolbarTintColor = useLiquidGlass ? undefined : '#FFFFFF';

  useEffect(() => {
    if (!session || session.uris.length === 0) {
      if (!closedRef.current && router.canGoBack()) {
        closedRef.current = true;
        router.back();
      }
    }
    return () => {
      if (session) {
        clearImageViewerSession(session.id);
      }
    };
  }, [session]);

  useEffect(() => {
    if (!hasValidSession || uris.length <= 1) return;
    const neighbors = [uris[activeIndex - 1], uris[activeIndex + 1]].filter((uri): uri is string =>
      Boolean(uri),
    );
    if (neighbors.length > 0) {
      prefetchImages(neighbors);
    }
  }, [hasValidSession, activeIndex, uris]);

  useEffect(() => {
    if (!hasValidSession || uris.length <= 1) return;
    if (activeIndex < 0 || activeIndex >= uris.length) return;
    safeScrollThumbsToIndex(thumbsRef, activeIndex);
  }, [hasValidSession, activeIndex, uris.length]);

  const handleClose = useCallback(() => {
    if (closedRef.current) return;
    closedRef.current = true;
    if (router.canGoBack()) {
      router.back();
    }
  }, []);

  const handleSelectThumbnail = useCallback(
    (index: number) => {
      if (index === activeIndex) return;
      void Haptics.selectionAsync();
      galleryRef.current?.setIndex(index);
      setActiveIndex(index);
    },
    [activeIndex],
  );

  const handleMeasureImage = useCallback(
    (uri: string, size: ImageSize) => {
      setKnownSizes((prev) => {
        const existing = prev[uri];
        if (existing?.width === size.width && existing.height === size.height) {
          return prev;
        }
        return { ...prev, [uri]: size };
      });
      session?.onMeasureImage?.(uri, size);
    },
    [session],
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

  const handleCopyLink = useCallback(async () => {
    if (!copyableUrl) return;
    try {
      await Clipboard.setStringAsync(copyableUrl);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      toastSuccess('已复制图片链接', { iosIcon: 'doc.on.doc.fill' });
    } catch {
      toastError('复制失败', '当前原生包尚未包含剪贴板模块');
    }
  }, [copyableUrl]);

  const handleSaveActiveImage = useCallback(() => {
    if (!activeUri || savingRef.current) return;
    savingRef.current = true;
    setIsSaving(true);
    void Haptics.selectionAsync();
    return saveImageToGallery(activeUri).finally(() => {
      savingRef.current = false;
      setIsSaving(false);
    });
  }, [activeUri]);

  const hasCopyableUrl = Boolean(copyableUrl);
  const hasActiveUri = Boolean(activeUri);

  const backdropStyle = useAnimatedStyle(
    () => ({
      opacity: backdropOpacity.value,
    }),
    [backdropOpacity],
  );

  if (!hasValidSession) {
    return (
      <View style={styles.root}>
        <StatusBar style="light" />
        <Stack.Screen options={{ headerShown: false }} />
      </View>
    );
  }

  return (
    <View style={styles.root}>
      <StatusBar style="light" />
      <Stack.Screen
        options={{
          title: uris.length > 1 ? `${activeIndex + 1} / ${uris.length}` : '',
        }}
      />

      {Platform.OS === 'ios' ? (
        <HeaderToolbar
          placement="left"
          tintColor={toolbarTintColor}
          items={[
            {
              key: 'close',
              label: '关闭',
              sfIcon: 'xmark',
              tintColor: toolbarTintColor,
              accessibilityLabel: '关闭图片预览',
              onPress: handleClose,
            },
          ]}
        />
      ) : null}
      {hasCopyableUrl || hasActiveUri ? (
        <HeaderToolbar
          placement="right"
          tintColor={toolbarTintColor}
          items={[
            ...(hasCopyableUrl
              ? [
                  {
                    key: 'copy-link',
                    label: '复制链接',
                    sfIcon: 'link' as const,
                    androidIcon: 'link-outline' as const,
                    tintColor: toolbarTintColor,
                    accessibilityLabel: '复制图片链接',
                    onPress: () => {
                      void handleCopyLink();
                    },
                  },
                ]
              : []),
            ...(hasActiveUri
              ? [
                  {
                    key: 'download',
                    label: '保存图片',
                    sfIcon: 'arrow.down.to.line' as const,
                    androidIcon: 'download-outline' as const,
                    tintColor: toolbarTintColor,
                    loading: isSaving,
                    disabled: isSaving,
                    accessibilityLabel: '保存图片到相册',
                    onPress: () => {
                      void handleSaveActiveImage();
                    },
                  },
                ]
              : []),
          ]}
        />
      ) : null}

      <Animated.View style={[styles.galleryLayer, backdropStyle]}>
        <ZoomableGallery
          ref={galleryRef}
          uris={uris}
          initialIndex={initialIndex}
          knownSizes={knownSizes}
          gap={16}
          retryTokens={retryTokens}
          onIndexChange={setActiveIndex}
          onMeasureImage={handleMeasureImage}
          onSlideStatusChange={handleSlideStatusChange}
          onTap={handleClose}
          onClose={handleClose}
          backdropOpacity={backdropOpacity}
        />
      </Animated.View>

      {/* Top dark scrim keeps native title and non-glass icons legible over bright images */}
      <View
        pointerEvents="none"
        style={[styles.topScrim, { height: insets.top + 88, backgroundImage: TOP_SCRIM_GRADIENT }]}
      />

      {activeUri && failedUris[activeUri] ? (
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

      {uris.length > 1 ? (
        <>
          <View
            pointerEvents="none"
            style={[
              styles.bottomScrim,
              {
                height: Math.max(insets.bottom, 14) + THUMB_SIZE + 36,
                backgroundImage: BOTTOM_SCRIM_GRADIENT,
              },
            ]}
          />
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
              initialNumToRender={6}
              maxToRenderPerBatch={4}
              windowSize={5}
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
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#000000',
  },
  galleryLayer: {
    flex: 1,
  },
  topScrim: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
  },
  bottomScrim: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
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
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.22)',
    backgroundColor: 'rgba(28, 28, 30, 0.86)',
  },
  retryText: {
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
