import Ionicons from '@react-native-vector-icons/ionicons';
import { Image, type ImageLoadEventData } from 'expo-image';
import React, {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import { ActivityIndicator, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation,
  clamp,
  Easing,
  type SharedValue,
  useAnimatedStyle,
  useSharedValue,
  withDecay,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';

import { imageSizeCache, type ImageSize } from '@/components/rich-content/types';
import {
  useImageLoadState,
  type ImageLoadStatus,
} from '@/components/rich-content/useImageLoadState';
import { getImgurPreviewUri } from '@/utils/imgurPreview';

const MIN_SCALE = 1;
const MAX_SCALE = 6;
const DOUBLE_TAP_SCALE = 2.5;
const MIN_RUBBER_SCALE = 0.7;
const MAX_RUBBER_SCALE = 8;

const PAN_NONE = 0;
const PAN_ZOOMED = 1;
const PAN_PAGER = 2;
const PAN_DISMISS = 3;

const DEFAULT_GAP = 16;
const RENDER_WINDOW_RADIUS = 2;
const GALLERY_IMAGE_TRANSITION = { duration: 150, skipOnCacheHit: 'all' } as const;

const TIMING_CONFIG = {
  duration: 220,
  easing: Easing.out(Easing.cubic),
};

const PAGER_TIMING_CONFIG = {
  duration: 260,
  easing: Easing.out(Easing.cubic),
};

export interface ZoomableGalleryRef {
  setIndex: (index: number) => void;
  reset: (animate?: boolean) => void;
}

export interface ZoomableGalleryProps {
  uris: string[];
  initialIndex: number;
  knownSizes: Record<string, ImageSize>;
  gap?: number;
  retryTokens?: Record<string, number>;
  onIndexChange: (index: number) => void;
  onMeasureImage: (uri: string, size: ImageSize) => void;
  onSlideStatusChange?: (uri: string, status: ImageLoadStatus) => void;
  onTap: () => void;
  onClose: () => void;
  backdropOpacity?: SharedValue<number>;
}

export function fitImageToContainer(
  aspectRatio: number,
  container: { width: number; height: number },
): ImageSize {
  if (!(aspectRatio > 0) || container.width <= 0 || container.height <= 0) {
    return {
      width: Math.max(1, container.width),
      height: Math.max(1, container.height),
    };
  }

  const containerAspect = container.width / container.height;
  if (containerAspect > aspectRatio) {
    return {
      width: Math.round(container.height * aspectRatio),
      height: container.height,
    };
  }

  return {
    width: container.width,
    height: Math.round(container.width / aspectRatio),
  };
}

function clampIndex(index: number, length: number): number {
  if (length <= 0) return 0;
  return Math.max(0, Math.min(length - 1, Math.round(index)));
}

function computeBounds(imgW: number, imgH: number, scaleVal: number, vpW: number, vpH: number) {
  'worklet';
  return {
    x: Math.max(0, imgW * scaleVal - vpW) / 2,
    y: Math.max(0, imgH * scaleVal - vpH) / 2,
  };
}

interface ZoomableGalleryItemProps {
  uri: string;
  index: number;
  isActive: boolean;
  retryToken: number;
  width: number;
  height: number;
  left: number;
  imageWidth: number;
  imageHeight: number;
  currentIndex: SharedValue<number>;
  translateX: SharedValue<number>;
  translateY: SharedValue<number>;
  scale: SharedValue<number>;
  onMeasureImage: (uri: string, size: ImageSize) => void;
  onStatusChange?: (uri: string, status: ImageLoadStatus) => void;
}

const ZoomableGalleryItem = memo(function ZoomableGalleryItem({
  uri,
  index,
  isActive,
  retryToken,
  width,
  height,
  left,
  imageWidth,
  imageHeight,
  currentIndex,
  translateX,
  translateY,
  scale,
  onMeasureImage,
  onStatusChange,
}: ZoomableGalleryItemProps) {
  const {
    status,
    showIndicator,
    progress,
    source,
    recyclingKey,
    onLoadStart,
    onProgress,
    onLoad: markLoaded,
    onDisplay,
    onError,
  } = useImageLoadState(uri, retryToken);

  useEffect(() => {
    onStatusChange?.(uri, status);
  }, [onStatusChange, status, uri]);

  const transformStyle = useAnimatedStyle(() => {
    if (currentIndex.value !== index) {
      return {
        transform: [{ translateX: 0 }, { translateY: 0 }, { scale: 1 }],
      };
    }
    return {
      transform: [
        { translateX: translateX.value },
        { translateY: translateY.value },
        { scale: scale.value },
      ],
    };
  }, [index, currentIndex, translateX, translateY, scale]);

  const handleLoad = useCallback(
    (e: ImageLoadEventData) => {
      markLoaded();
      const { width: srcW, height: srcH } = e.source;
      if (srcW > 0 && srcH > 0) {
        onMeasureImage(uri, { width: srcW, height: srcH });
      }
    },
    [markLoaded, uri, onMeasureImage],
  );

  return (
    <View style={[styles.slide, { left, width, height }]}>
      <Animated.View style={transformStyle}>
        <Image
          key={retryToken}
          source={source}
          recyclingKey={recyclingKey}
          cachePolicy="memory-disk"
          priority={isActive ? 'high' : 'normal'}
          style={{ width: imageWidth, height: imageHeight }}
          contentFit="contain"
          transition={GALLERY_IMAGE_TRANSITION}
          onLoadStart={onLoadStart}
          onProgress={onProgress}
          onLoad={handleLoad}
          onDisplay={onDisplay}
          onError={onError}
        />
      </Animated.View>

      {showIndicator ? (
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.statusOverlay]}>
          <View style={styles.loadingPill}>
            <ActivityIndicator size="large" color="#FFFFFF" />
            {progress !== null && progress > 0 && progress < 100 ? (
              <Text style={styles.progressText} allowFontScaling={false}>
                {progress}%
              </Text>
            ) : null}
          </View>
        </View>
      ) : null}

      {status === 'error' ? (
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.statusOverlay]}>
          <Ionicons name="image-outline" size={32} color="rgba(255, 255, 255, 0.72)" />
          <Text style={styles.errorText} allowFontScaling={false}>
            图片加载失败
          </Text>
        </View>
      ) : null}
    </View>
  );
});

export const ZoomableGallery = forwardRef<ZoomableGalleryRef, ZoomableGalleryProps>(
  function ZoomableGallery(
    {
      uris,
      initialIndex,
      knownSizes,
      gap = DEFAULT_GAP,
      retryTokens,
      onIndexChange,
      onMeasureImage,
      onSlideStatusChange,
      onTap,
      onClose,
      backdropOpacity,
    },
    ref,
  ) {
    const { width: windowWidth, height: windowHeight } = useWindowDimensions();
    const startIndex = clampIndex(initialIndex, uris.length);
    const [renderIndex, setRenderIndex] = useState(startIndex);

    // Keep latest JS callbacks in refs updated via effects so gesture objects never rebuild.
    const onIndexChangeRef = useRef(onIndexChange);
    const onTapRef = useRef(onTap);
    const onCloseRef = useRef(onClose);
    const onMeasureImageRef = useRef(onMeasureImage);
    const onSlideStatusChangeRef = useRef(onSlideStatusChange);
    useEffect(() => {
      onIndexChangeRef.current = onIndexChange;
    }, [onIndexChange]);
    useEffect(() => {
      onTapRef.current = onTap;
    }, [onTap]);
    useEffect(() => {
      onCloseRef.current = onClose;
    }, [onClose]);
    useEffect(() => {
      onMeasureImageRef.current = onMeasureImage;
    }, [onMeasureImage]);
    useEffect(() => {
      onSlideStatusChangeRef.current = onSlideStatusChange;
    }, [onSlideStatusChange]);

    const triggerIndexChange = useCallback((nextIndex: number) => {
      setRenderIndex(nextIndex);
      onIndexChangeRef.current(nextIndex);
    }, []);

    const triggerTap = useCallback(() => {
      onTapRef.current();
    }, []);

    const triggerClose = useCallback(() => {
      onCloseRef.current();
    }, []);

    const handleMeasureImage = useCallback((uri: string, size: ImageSize) => {
      onMeasureImageRef.current(uri, size);
    }, []);

    const handleSlideStatusChange = useCallback((uri: string, status: ImageLoadStatus) => {
      onSlideStatusChangeRef.current?.(uri, status);
    }, []);

    const getDisplaySize = useCallback(
      (uri: string): ImageSize => {
        // Until the original loads, use the preview only for its aspect ratio.
        const cached =
          knownSizes[uri] ?? imageSizeCache.get(uri) ?? imageSizeCache.get(getImgurPreviewUri(uri));
        if (cached) {
          return fitImageToContainer(cached.width / cached.height, {
            width: windowWidth,
            height: windowHeight,
          });
        }
        return {
          width: windowWidth,
          height: Math.round(windowHeight * 0.82),
        };
      },
      [knownSizes, windowWidth, windowHeight],
    );

    const activeUri = uris[renderIndex] ?? '';
    const activeDisplaySize = getDisplaySize(activeUri);

    // Viewport & pager SharedValues
    const vpWidth = useSharedValue(windowWidth);
    const vpHeight = useSharedValue(windowHeight);
    const totalCount = useSharedValue(uris.length);
    const gapSv = useSharedValue(gap);
    const currentIndex = useSharedValue(startIndex);
    const pagerOffset = useSharedValue(-startIndex * (windowWidth + gap));
    const dismissTranslateY = useSharedValue(0);

    // Active image zoom & pan SharedValues
    const activeChildWidth = useSharedValue(activeDisplaySize.width);
    const activeChildHeight = useSharedValue(activeDisplaySize.height);
    const scale = useSharedValue(MIN_SCALE);
    const translateX = useSharedValue(0);
    const translateY = useSharedValue(0);

    // Pinch state
    const isPinching = useSharedValue(false);
    const pinchStartScale = useSharedValue(MIN_SCALE);
    const pinchStartTx = useSharedValue(0);
    const pinchStartTy = useSharedValue(0);
    const pinchStartFocalX = useSharedValue(0);
    const pinchStartFocalY = useSharedValue(0);
    const lastFocalX = useSharedValue(0);
    const lastFocalY = useSharedValue(0);

    // Pan state
    const panMode = useSharedValue(PAN_NONE);
    const panStartTx = useSharedValue(0);
    const panStartTy = useSharedValue(0);
    const panStartPagerOffset = useSharedValue(0);
    const panLockOffsetX = useSharedValue(0);

    // Keep item count & gap synced without touching zoom.
    useEffect(() => {
      const count = uris.length;
      scheduleOnUI(() => {
        'worklet';
        totalCount.value = count;
        gapSv.value = gap;
      });
    }, [uris.length, gap, totalCount, gapSv]);

    // Sync viewport dimensions ONLY when window dimensions actually change.
    const prevViewportRef = useRef({ width: windowWidth, height: windowHeight, gap });
    useEffect(() => {
      const prev = prevViewportRef.current;
      if (prev.width === windowWidth && prev.height === windowHeight && prev.gap === gap) {
        return;
      }
      prevViewportRef.current = { width: windowWidth, height: windowHeight, gap };

      scheduleOnUI(() => {
        'worklet';
        cancelAnimation(pagerOffset);
        vpWidth.value = windowWidth;
        vpHeight.value = windowHeight;
        pagerOffset.value = -currentIndex.value * (windowWidth + gap);
        if (scale.value > MIN_SCALE) {
          const b = computeBounds(
            activeChildWidth.value,
            activeChildHeight.value,
            scale.value,
            windowWidth,
            windowHeight,
          );
          translateX.value = clamp(translateX.value, -b.x, b.x);
          translateY.value = clamp(translateY.value, -b.y, b.y);
        } else {
          translateX.value = 0;
          translateY.value = 0;
        }
      });
    }, [
      windowWidth,
      windowHeight,
      gap,
      vpWidth,
      vpHeight,
      pagerOffset,
      currentIndex,
      scale,
      activeChildWidth,
      activeChildHeight,
      translateX,
      translateY,
    ]);

    // Sync active image layout dimensions WITHOUT resetting zoom scale.
    useEffect(() => {
      const w = activeDisplaySize.width;
      const h = activeDisplaySize.height;
      scheduleOnUI(() => {
        'worklet';
        activeChildWidth.value = w;
        activeChildHeight.value = h;
        if (scale.value > MIN_SCALE) {
          const b = computeBounds(w, h, scale.value, vpWidth.value, vpHeight.value);
          const cx = clamp(translateX.value, -b.x, b.x);
          const cy = clamp(translateY.value, -b.y, b.y);
          if (cx !== translateX.value) {
            translateX.value = withTiming(cx, TIMING_CONFIG);
          }
          if (cy !== translateY.value) {
            translateY.value = withTiming(cy, TIMING_CONFIG);
          }
        }
      });
    }, [
      activeDisplaySize.width,
      activeDisplaySize.height,
      activeChildWidth,
      activeChildHeight,
      scale,
      vpWidth,
      vpHeight,
      translateX,
      translateY,
    ]);

    useImperativeHandle(
      ref,
      () => ({
        setIndex: (index: number) => {
          const clamped = clampIndex(index, uris.length);
          setRenderIndex(clamped);
          scheduleOnUI(() => {
            'worklet';
            cancelAnimation(pagerOffset);
            cancelAnimation(scale);
            cancelAnimation(translateX);
            cancelAnimation(translateY);
            cancelAnimation(dismissTranslateY);
            currentIndex.value = clamped;
            pagerOffset.value = -clamped * (vpWidth.value + gapSv.value);
            scale.value = MIN_SCALE;
            translateX.value = 0;
            translateY.value = 0;
            dismissTranslateY.value = 0;
            if (backdropOpacity) {
              backdropOpacity.value = 1;
            }
          });
        },
        reset: (animate = true) => {
          scheduleOnUI(() => {
            'worklet';
            cancelAnimation(scale);
            cancelAnimation(translateX);
            cancelAnimation(translateY);
            if (animate) {
              scale.value = withTiming(MIN_SCALE, TIMING_CONFIG);
              translateX.value = withTiming(0, TIMING_CONFIG);
              translateY.value = withTiming(0, TIMING_CONFIG);
            } else {
              scale.value = MIN_SCALE;
              translateX.value = 0;
              translateY.value = 0;
            }
          });
        },
      }),
      [
        uris.length,
        pagerOffset,
        scale,
        translateX,
        translateY,
        dismissTranslateY,
        currentIndex,
        vpWidth,
        gapSv,
        backdropOpacity,
      ],
    );

    const composedGesture = useMemo(() => {
      const finishPinch = () => {
        'worklet';
        if (!isPinching.value) return;
        isPinching.value = false;

        const curScale = scale.value;
        const clampedScale = clamp(curScale, MIN_SCALE, MAX_SCALE);

        if (clampedScale <= 1.01) {
          scale.value = withTiming(MIN_SCALE, TIMING_CONFIG);
          translateX.value = withTiming(0, TIMING_CONFIG);
          translateY.value = withTiming(0, TIMING_CONFIG);
          return;
        }

        let targetTx = translateX.value;
        let targetTy = translateY.value;

        if (curScale !== clampedScale) {
          // Over-pinched beyond MAX_SCALE: bounce back around the last focal anchor.
          const ratio = clampedScale / curScale;
          targetTx = lastFocalX.value - (lastFocalX.value - targetTx) * ratio;
          targetTy = lastFocalY.value - (lastFocalY.value - targetTy) * ratio;
          scale.value = withTiming(clampedScale, TIMING_CONFIG);
        }

        const bounds = computeBounds(
          activeChildWidth.value,
          activeChildHeight.value,
          clampedScale,
          vpWidth.value,
          vpHeight.value,
        );
        const clampedTx = clamp(targetTx, -bounds.x, bounds.x);
        const clampedTy = clamp(targetTy, -bounds.y, bounds.y);

        if (clampedTx !== translateX.value) {
          translateX.value = withTiming(clampedTx, TIMING_CONFIG);
        }
        if (clampedTy !== translateY.value) {
          translateY.value = withTiming(clampedTy, TIMING_CONFIG);
        }
      };

      const pinch = Gesture.Pinch()
        .withTestId('gallery-pinch')
        .onStart((e) => {
          'worklet';
          cancelAnimation(scale);
          cancelAnimation(translateX);
          cancelAnimation(translateY);

          if (panMode.value === PAN_DISMISS) {
            cancelAnimation(dismissTranslateY);
            dismissTranslateY.value = withTiming(0, TIMING_CONFIG);
            if (backdropOpacity) {
              cancelAnimation(backdropOpacity);
              backdropOpacity.value = withTiming(1, TIMING_CONFIG);
            }
          } else if (panMode.value === PAN_PAGER) {
            cancelAnimation(pagerOffset);
            const stride = vpWidth.value + gapSv.value;
            pagerOffset.value = withTiming(-currentIndex.value * stride, PAGER_TIMING_CONFIG);
          }
          panMode.value = PAN_NONE;

          isPinching.value = true;
          pinchStartScale.value = scale.value;
          pinchStartTx.value = translateX.value;
          pinchStartTy.value = translateY.value;

          const fx = e.focalX - vpWidth.value / 2;
          const fy = e.focalY - vpHeight.value / 2;
          pinchStartFocalX.value = fx;
          pinchStartFocalY.value = fy;
          lastFocalX.value = fx;
          lastFocalY.value = fy;
        })
        .onUpdate((e) => {
          'worklet';
          // Ignore single-finger tail updates while lifting one finger of a pinch.
          if (e.numberOfPointers < 2) return;

          const curFx = e.focalX - vpWidth.value / 2;
          const curFy = e.focalY - vpHeight.value / 2;
          lastFocalX.value = curFx;
          lastFocalY.value = curFy;

          const baseScale = pinchStartScale.value;
          const rawScale = e.scale * baseScale;
          let nextScale = rawScale;

          if (rawScale > MAX_SCALE) {
            nextScale = Math.min(MAX_RUBBER_SCALE, MAX_SCALE + (rawScale - MAX_SCALE) * 0.35);
          } else if (rawScale < MIN_SCALE) {
            nextScale = Math.max(MIN_RUBBER_SCALE, MIN_SCALE - (MIN_SCALE - rawScale) * 0.45);
          }

          const ratio = nextScale / baseScale;
          const nextTx = curFx - (pinchStartFocalX.value - pinchStartTx.value) * ratio;
          const nextTy = curFy - (pinchStartFocalY.value - pinchStartTy.value) * ratio;

          scale.value = nextScale;
          translateX.value = nextTx;
          translateY.value = nextTy;
        })
        .onEnd(() => {
          'worklet';
          finishPinch();
        })
        .onFinalize(() => {
          'worklet';
          finishPinch();
        });

      const finishPan = (translationY: number, velocityX: number, velocityY: number) => {
        'worklet';
        const mode = panMode.value;
        panMode.value = PAN_NONE;
        if (isPinching.value || mode === PAN_NONE) return;

        const stride = vpWidth.value + gapSv.value;

        if (mode === PAN_DISMISS) {
          if (Math.abs(translationY) > 100 || Math.abs(velocityY) > 700) {
            const dir = translationY >= 0 ? 1 : -1;
            const exitY = dir * Math.min(vpHeight.value * 0.4, Math.abs(translationY) + 120);
            if (backdropOpacity) {
              backdropOpacity.value = withTiming(0, { duration: 150 });
            }
            dismissTranslateY.value = withTiming(exitY, { duration: 150 }, (finished) => {
              if (finished) {
                scheduleOnRN(triggerClose);
              }
            });
          } else {
            dismissTranslateY.value = withTiming(0, TIMING_CONFIG);
            if (backdropOpacity) {
              backdropOpacity.value = withTiming(1, TIMING_CONFIG);
            }
          }
          return;
        }

        if (mode === PAN_PAGER) {
          if (totalCount.value <= 1) return;
          const current = currentIndex.value;
          const dx = pagerOffset.value - -current * stride;
          let nextIndex = current;
          if ((dx < -vpWidth.value * 0.22 || velocityX < -450) && current < totalCount.value - 1) {
            nextIndex = current + 1;
          } else if ((dx > vpWidth.value * 0.22 || velocityX > 450) && current > 0) {
            nextIndex = current - 1;
          }

          if (nextIndex !== current) {
            currentIndex.value = nextIndex;
            scale.value = MIN_SCALE;
            translateX.value = 0;
            translateY.value = 0;
            scheduleOnRN(triggerIndexChange, nextIndex);
          }
          pagerOffset.value = withTiming(-nextIndex * stride, PAGER_TIMING_CONFIG);
          return;
        }

        if (mode === PAN_ZOOMED) {
          const current = currentIndex.value;
          const restOffset = -current * stride;
          const pagerDx = pagerOffset.value - restOffset;

          if (totalCount.value > 1 && Math.abs(pagerDx) > 1) {
            let nextIndex = current;
            if (
              (pagerDx < -vpWidth.value * 0.22 || velocityX < -450) &&
              current < totalCount.value - 1
            ) {
              nextIndex = current + 1;
            } else if ((pagerDx > vpWidth.value * 0.22 || velocityX > 450) && current > 0) {
              nextIndex = current - 1;
            }

            if (nextIndex !== current) {
              pagerOffset.value = withTiming(
                -nextIndex * stride,
                PAGER_TIMING_CONFIG,
                (finished) => {
                  if (finished) {
                    currentIndex.value = nextIndex;
                    scale.value = MIN_SCALE;
                    translateX.value = 0;
                    translateY.value = 0;
                    scheduleOnRN(triggerIndexChange, nextIndex);
                  }
                },
              );
              return;
            }
            pagerOffset.value = withTiming(restOffset, PAGER_TIMING_CONFIG);
          }

          const bounds = computeBounds(
            activeChildWidth.value,
            activeChildHeight.value,
            scale.value,
            vpWidth.value,
            vpHeight.value,
          );

          if (bounds.x > 0 && Math.abs(velocityX) > 20) {
            translateX.value = withDecay({
              velocity: velocityX,
              clamp: [-bounds.x, bounds.x],
              deceleration: 0.997,
            });
          } else {
            const cx = clamp(translateX.value, -bounds.x, bounds.x);
            if (cx !== translateX.value) {
              translateX.value = withTiming(cx, TIMING_CONFIG);
            }
          }

          if (bounds.y > 0 && Math.abs(velocityY) > 20) {
            translateY.value = withDecay({
              velocity: velocityY,
              clamp: [-bounds.y, bounds.y],
              deceleration: 0.997,
            });
          } else {
            const cy = clamp(translateY.value, -bounds.y, bounds.y);
            if (cy !== translateY.value) {
              translateY.value = withTiming(cy, TIMING_CONFIG);
            }
          }
        }
      };

      const pan = Gesture.Pan()
        .withTestId('gallery-pan')
        .maxPointers(1)
        .minDistance(4)
        .onStart(() => {
          'worklet';
          if (isPinching.value) {
            panMode.value = PAN_NONE;
            return;
          }

          cancelAnimation(translateX);
          cancelAnimation(translateY);
          cancelAnimation(pagerOffset);
          cancelAnimation(dismissTranslateY);
          if (backdropOpacity) {
            cancelAnimation(backdropOpacity);
          }

          panStartTx.value = translateX.value;
          panStartTy.value = translateY.value;
          panStartPagerOffset.value = pagerOffset.value;
          panLockOffsetX.value = 0;
          panMode.value = scale.value > 1.02 ? PAN_ZOOMED : PAN_NONE;
        })
        .onUpdate((e) => {
          'worklet';
          if (isPinching.value) return;

          if (panMode.value === PAN_NONE) {
            if (scale.value > 1.02) {
              panMode.value = PAN_ZOOMED;
              panStartTx.value = translateX.value;
              panStartTy.value = translateY.value;
              panStartPagerOffset.value = pagerOffset.value;
            } else {
              const absX = Math.abs(e.translationX);
              const absY = Math.abs(e.translationY);
              if (absX < 4 && absY < 4) return;
              if (absY > absX * 1.1) {
                panMode.value = PAN_DISMISS;
              } else {
                panMode.value = PAN_PAGER;
                panLockOffsetX.value = e.translationX;
              }
            }
          }

          if (panMode.value === PAN_DISMISS) {
            dismissTranslateY.value = e.translationY;
            if (backdropOpacity) {
              const progress = Math.min(
                1,
                Math.abs(e.translationY) / Math.max(1, vpHeight.value * 0.45),
              );
              backdropOpacity.value = Math.max(0.25, 1 - progress * 0.75);
            }
            return;
          }

          const stride = vpWidth.value + gapSv.value;

          if (panMode.value === PAN_PAGER) {
            if (totalCount.value <= 1) return;
            const minOffset = -(totalCount.value - 1) * stride;
            const rawOffset = panStartPagerOffset.value + (e.translationX - panLockOffsetX.value);
            if (rawOffset > 0) {
              pagerOffset.value = rawOffset * 0.3;
            } else if (rawOffset < minOffset) {
              pagerOffset.value = minOffset + (rawOffset - minOffset) * 0.3;
            } else {
              pagerOffset.value = rawOffset;
            }
            return;
          }

          if (panMode.value === PAN_ZOOMED) {
            const bounds = computeBounds(
              activeChildWidth.value,
              activeChildHeight.value,
              scale.value,
              vpWidth.value,
              vpHeight.value,
            );
            const rawX = panStartTx.value + e.translationX;
            const rawY = panStartTy.value + e.translationY;
            const clampedX = clamp(rawX, -bounds.x, bounds.x);
            const clampedY = clamp(rawY, -bounds.y, bounds.y);
            translateX.value = clampedX;
            translateY.value = clampedY;

            if (totalCount.value > 1) {
              const overflowX = rawX - clampedX;
              const minOffset = -(totalCount.value - 1) * stride;
              const targetPager = panStartPagerOffset.value + overflowX;
              if (targetPager > 0) {
                pagerOffset.value = targetPager * 0.25;
              } else if (targetPager < minOffset) {
                pagerOffset.value = minOffset + (targetPager - minOffset) * 0.25;
              } else {
                pagerOffset.value = targetPager;
              }
            }
          }
        })
        .onEnd((e) => {
          'worklet';
          finishPan(e.translationY, e.velocityX, e.velocityY);
        })
        .onFinalize((e) => {
          'worklet';
          finishPan(e.translationY, e.velocityX, e.velocityY);
        });

      const doubleTap = Gesture.Tap()
        .withTestId('gallery-double-tap')
        .numberOfTaps(2)
        .maxDuration(250)
        .maxDelay(220)
        .onEnd((e) => {
          'worklet';
          if (isPinching.value) return;
          cancelAnimation(scale);
          cancelAnimation(translateX);
          cancelAnimation(translateY);

          if (scale.value > 1.05) {
            scale.value = withTiming(MIN_SCALE, TIMING_CONFIG);
            translateX.value = withTiming(0, TIMING_CONFIG);
            translateY.value = withTiming(0, TIMING_CONFIG);
            return;
          }

          const targetScale = DOUBLE_TAP_SCALE;
          const fx = e.x - vpWidth.value / 2;
          const fy = e.y - vpHeight.value / 2;
          const curScale = Math.max(scale.value, 1);
          const ratio = targetScale / curScale;
          const rawTx = fx - (fx - translateX.value) * ratio;
          const rawTy = fy - (fy - translateY.value) * ratio;

          const bounds = computeBounds(
            activeChildWidth.value,
            activeChildHeight.value,
            targetScale,
            vpWidth.value,
            vpHeight.value,
          );

          scale.value = withTiming(targetScale, TIMING_CONFIG);
          translateX.value = withTiming(clamp(rawTx, -bounds.x, bounds.x), TIMING_CONFIG);
          translateY.value = withTiming(clamp(rawTy, -bounds.y, bounds.y), TIMING_CONFIG);
        });

      const singleTap = Gesture.Tap()
        .withTestId('gallery-single-tap')
        .numberOfTaps(1)
        .maxDuration(250)
        .onEnd(() => {
          'worklet';
          scheduleOnRN(triggerTap);
        });

      return Gesture.Race(
        Gesture.Simultaneous(pinch, pan),
        Gesture.Exclusive(doubleTap, singleTap),
      );
    }, [
      activeChildHeight,
      activeChildWidth,
      backdropOpacity,
      currentIndex,
      dismissTranslateY,
      gapSv,
      isPinching,
      lastFocalX,
      lastFocalY,
      pagerOffset,
      panLockOffsetX,
      panMode,
      panStartPagerOffset,
      panStartTx,
      panStartTy,
      pinchStartFocalX,
      pinchStartFocalY,
      pinchStartScale,
      pinchStartTx,
      pinchStartTy,
      scale,
      totalCount,
      translateX,
      translateY,
      triggerClose,
      triggerIndexChange,
      triggerTap,
      vpHeight,
      vpWidth,
    ]);

    const dismissLayerStyle = useAnimatedStyle(() => {
      return {
        transform: [{ translateY: dismissTranslateY.value }],
      };
    }, [dismissTranslateY]);

    const pagerTrackStyle = useAnimatedStyle(() => {
      return {
        transform: [{ translateX: pagerOffset.value }],
      };
    }, [pagerOffset]);

    const stride = windowWidth + gap;

    return (
      <GestureDetector gesture={composedGesture}>
        <View style={styles.viewport} collapsable={false}>
          <Animated.View style={[styles.fill, dismissLayerStyle]}>
            <Animated.View style={[styles.fill, pagerTrackStyle]}>
              {uris.map((uri, index) => {
                if (Math.abs(index - renderIndex) > RENDER_WINDOW_RADIUS) {
                  return null;
                }
                const displaySize = getDisplaySize(uri);
                return (
                  <ZoomableGalleryItem
                    key={`${index}-${uri}`}
                    uri={uri}
                    index={index}
                    isActive={index === renderIndex}
                    retryToken={retryTokens?.[uri] ?? 0}
                    width={windowWidth}
                    height={windowHeight}
                    left={index * stride}
                    imageWidth={displaySize.width}
                    imageHeight={displaySize.height}
                    currentIndex={currentIndex}
                    translateX={translateX}
                    translateY={translateY}
                    scale={scale}
                    onMeasureImage={handleMeasureImage}
                    onStatusChange={handleSlideStatusChange}
                  />
                );
              })}
            </Animated.View>
          </Animated.View>
        </View>
      </GestureDetector>
    );
  },
);

const styles = StyleSheet.create({
  viewport: {
    flex: 1,
    overflow: 'hidden',
  },
  fill: {
    flex: 1,
  },
  slide: {
    position: 'absolute',
    top: 0,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  statusOverlay: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  loadingPill: {
    minWidth: 68,
    minHeight: 68,
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderRadius: 16,
    backgroundColor: 'rgba(0, 0, 0, 0.56)',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  progressText: {
    color: 'rgba(255, 255, 255, 0.88)',
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  errorText: {
    color: 'rgba(255, 255, 255, 0.78)',
    fontSize: 13,
    fontWeight: '500',
  },
});
