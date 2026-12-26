import {
  Host as SwiftUIHost,
  Mask as SwiftUIMask,
  Rectangle as SwiftUIRectangle,
} from '@expo/ui/swift-ui';
import { foregroundStyle } from '@expo/ui/swift-ui/modifiers';
import Ionicons from '@react-native-vector-icons/ionicons';
import { onlineManager, useQueryClient } from '@tanstack/react-query';
import * as Haptics from '@/utils/haptics';
import { Image, type ImageLoadEventData } from 'expo-image';
import { router, useFocusEffect } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AppState,
  type AppStateStatus,
  type LayoutChangeEvent,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useHeaderScrollY } from 'react-native-collapsible-tab';
import Animated, {
  cancelAnimation,
  Easing,
  Extrapolation,
  interpolate,
  runOnJS,
  useAnimatedReaction,
  useAnimatedRef,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { ScrollViewMarker } from 'react-native-screens/experimental';

import {
  collectWeeklyHotCoverUrls,
  hydrateWeeklyHotQueryFromDisk,
  prefetchWeeklyHotTopics,
  useHotTopicsApi,
  WEEKLY_HOT_DEFAULT_LIMIT,
  type TopicSummary,
} from '@/api';
import { useOpenTopic } from '@/hooks/useOpenTopic';
import { useImageService } from '@/store/ImageServiceProvider';
import { useModeration } from '@/store/ModerationProvider';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing, typography } from '@/theme/tokens';
import { isDrawerGestureBlockingTap } from '@/utils/drawerGestureGuard';
import { formatCount } from '@/utils/format';
import {
  HOT_TOPICS_CAROUSEL_MAX_ITEMS,
  HOT_TOPICS_IMAGE_PRELOAD_BEHIND,
  buildCarouselImageMask,
  computeCarouselPreloadAhead,
  isCarouselImageEnabled,
} from '@/utils/hotTopicsCarousel';

export const HOT_HEADER_HEIGHT = 190;

const HORIZONTAL_PADDING = spacing.lg;
const CARD_GAP = 10;
const CARD_WIDTH_RATIO = 0.74;
const MIN_CARD_WIDTH = 224;
const MAX_CARD_WIDTH = 304;
const CARD_HEIGHT = 136;
const AUTO_SCROLL_INTERVAL_MS = 4500;
const SKELETON_ITEMS = [0, 1];
/** 前台有限指数退避：针对未生成封面图（404/失败）的热议卡片自动重试间隔 */
const IMAGE_RETRY_BACKOFF_MS = [30_000, 2 * 60_000, 5 * 60_000] as const;
const POSTER_FADE_DURATION_MS = 260;
const POSTER_THUMBHASH_TRANSITION = {
  duration: 280,
  effect: 'cross-dissolve',
  skipOnCacheHit: 'all',
} as const;
/** 页面重新聚焦 / App 回前台触发失败图片重试的最小冷却时间 */
const IMAGE_EVENT_RETRY_COOLDOWN_MS = 30_000;
/** 右侧渐进模糊在 Safe Area 左侧提前过渡的宽度，避免出现生硬边界 */
const RIGHT_BLUR_LEAD_IN = 20;
const WEEKLY_HOT_DISK_WARMUP_DELAY_MS = 1_500;
const WEEKLY_HOT_PREFETCH_COVER_LIMIT = 6;

let cachedRightBlurMaterialModifiers: ReturnType<typeof foregroundStyle>[] | null = null;
let cachedRightBlurMaskModifiers: ReturnType<typeof foregroundStyle>[] | null = null;

function getRightBlurMaterialModifiers() {
  if (!cachedRightBlurMaterialModifiers) {
    cachedRightBlurMaterialModifiers = [
      foregroundStyle({ type: 'material', material: 'thin' }),
    ];
  }
  return cachedRightBlurMaterialModifiers;
}

function getRightBlurMaskModifiers() {
  if (!cachedRightBlurMaskModifiers) {
    cachedRightBlurMaskModifiers = [
      foregroundStyle({
        type: 'linearGradient',
        colors: ['#00000000', '#00000040', '#000000B3', '#000000FF'],
        startPoint: { x: 0, y: 0.5 },
        endPoint: { x: 1, y: 0.5 },
      }),
    ];
  }
  return cachedRightBlurMaskModifiers;
}

function hexToRgba(hex: string, alpha: number): string {
  const cleaned = hex.replace('#', '');
  if (cleaned.length !== 6) {
    return `rgba(255, 255, 255, ${alpha})`;
  }
  const r = Number.parseInt(cleaned.slice(0, 2), 16);
  const g = Number.parseInt(cleaned.slice(2, 4), 16);
  const b = Number.parseInt(cleaned.slice(4, 6), 16);
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) {
    return `rgba(255, 255, 255, ${alpha})`;
  }
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

interface CardImageState {
  uri?: string;
  status: 'idle' | 'loaded' | 'error';
  attempt: number;
  backoffCount: number;
}

interface RankedHotTopic {
  topic: TopicSummary;
  rank: number;
}

interface HotTopicsHeaderProps {
  /** 可选：为每条热门主题提供背景图 URI，留空则使用生图服务配置或默认纯色卡片 */
  getBackgroundUri?: (topic: TopicSummary, index: number) => string | undefined;
  onSelectTopic?: (topic: TopicSummary) => void;
  /** 仅 iPhone Duo 单列态传入：横向轮播向右侧 Safe Area 延伸的宽度 */
  rightSafeInset?: number;
}

interface HotTopicCardProps {
  topic: TopicSummary;
  rank: number;
  bgUri?: string;
  thumbhash?: string;
  cardWidth: number;
  targetOffset: number;
  snapInterval: number;
  scrollX: SharedValue<number>;
  retrySignal: number;
  isRetryActive: boolean;
  shouldLoadImage: boolean;
  isActive: boolean;
  onPress: (topic: TopicSummary) => void;
}

const HotTopicCard = React.memo(function HotTopicCard({
  topic,
  rank,
  bgUri,
  thumbhash,
  cardWidth,
  targetOffset,
  snapInterval,
  scrollX,
  retrySignal,
  isRetryActive,
  shouldLoadImage,
  isActive,
  onPress,
}: HotTopicCardProps) {
  const { colors } = useAppTheme();
  const reducedMotion = useReducedMotion();
  const [prevInputs, setPrevInputs] = useState({ bgUri, retrySignal });
  const [imageState, setImageState] = useState<CardImageState>({
    uri: bgUri,
    status: 'idle',
    attempt: 0,
    backoffCount: 0,
  });

  if (prevInputs.bgUri !== bgUri || prevInputs.retrySignal !== retrySignal) {
    const bgUriChanged = prevInputs.bgUri !== bgUri;
    const retrySignalChanged = prevInputs.retrySignal !== retrySignal;
    setPrevInputs({ bgUri, retrySignal });

    if (bgUriChanged) {
      setImageState({ uri: bgUri, status: 'idle', attempt: 0, backoffCount: 0 });
    } else if (
      retrySignalChanged &&
      bgUri &&
      imageState.uri === bgUri &&
      imageState.status === 'error'
    ) {
      setImageState({
        uri: bgUri,
        status: 'idle',
        attempt: imageState.attempt + 1,
        backoffCount: 0,
      });
    }
  }

  const effectiveImageState: CardImageState =
    imageState.uri === bgUri
      ? imageState
      : { uri: bgUri, status: 'idle', attempt: 0, backoffCount: 0 };
  const imageStatus = effectiveImageState.status;
  const hasThumbhash = Boolean(thumbhash && shouldLoadImage && bgUri && imageStatus !== 'error');
  const imageReveal = useSharedValue(hasThumbhash ? 1 : 0);

  useEffect(() => {
    cancelAnimation(imageReveal);
    imageReveal.set(hasThumbhash ? 1 : 0);
    return () => {
      cancelAnimation(imageReveal);
    };
  }, [bgUri, hasThumbhash, imageReveal]);

  useEffect(() => {
    if (!shouldLoadImage || !bgUri || !isRetryActive || effectiveImageState.status !== 'error') {
      return;
    }
    const delayMs = IMAGE_RETRY_BACKOFF_MS[effectiveImageState.backoffCount];
    if (delayMs === undefined) {
      return;
    }

    const timer = setTimeout(() => {
      setImageState((prev) => {
        if (prev.uri !== bgUri || prev.status !== 'error') {
          return prev;
        }
        return {
          uri: bgUri,
          status: 'idle',
          attempt: prev.attempt + 1,
          backoffCount: prev.backoffCount + 1,
        };
      });
    }, delayMs);

    return () => {
      clearTimeout(timer);
    };
  }, [
    bgUri,
    effectiveImageState.backoffCount,
    effectiveImageState.status,
    isRetryActive,
    shouldLoadImage,
  ]);

  const imageSource = useMemo(() => {
    if (!bgUri) return undefined;
    if (effectiveImageState.attempt > 0 && Platform.OS !== 'web') {
      return {
        uri: bgUri,
        cacheKey: bgUri,
        headers: { 'Cache-Control': 'no-cache' },
      };
    }
    return {
      uri: bgUri,
      cacheKey: bgUri,
    };
  }, [bgUri, effectiveImageState.attempt]);

  const animatedCardStyle = useAnimatedStyle(() => {
    const distance = Math.abs(scrollX.value - targetOffset);
    const scale = interpolate(distance, [0, snapInterval], [1, 0.96], Extrapolation.CLAMP);
    const opacity = interpolate(distance, [0, snapInterval], [1, 0.88], Extrapolation.CLAMP);
    return {
      transform: [{ scale }],
      opacity,
    };
  });

  const handleImageLoad = useCallback(
    (event: ImageLoadEventData) => {
      setImageState((prev) => ({
        uri: bgUri,
        status: 'loaded',
        attempt: prev.uri === bgUri ? prev.attempt : 0,
        backoffCount: 0,
      }));
      const fromCache = event.cacheType === 'memory' || event.cacheType === 'disk';
      if (hasThumbhash || fromCache || reducedMotion) {
        cancelAnimation(imageReveal);
        imageReveal.set(1);
      } else {
        imageReveal.set(
          withTiming(1, {
            duration: POSTER_FADE_DURATION_MS,
            easing: Easing.out(Easing.cubic),
          }),
        );
      }
    },
    [bgUri, hasThumbhash, imageReveal, reducedMotion],
  );

  const handleImageError = useCallback(() => {
    cancelAnimation(imageReveal);
    imageReveal.set(0);
    setImageState((prev) => ({
      uri: bgUri,
      status: 'error',
      attempt: prev.uri === bgUri ? prev.attempt : 0,
      backoffCount: prev.uri === bgUri ? prev.backoffCount : 0,
    }));
  }, [bgUri, imageReveal]);

  const imageOverlayAnimatedStyle = useAnimatedStyle(() => ({
    opacity: imageReveal.value,
  }));

  const isTopThree = rank <= 3;
  const shouldRenderImage = shouldLoadImage && Boolean(imageSource) && imageStatus !== 'error';
  const showImageBorder =
    (shouldLoadImage && Boolean(imageSource) && imageStatus === 'loaded') || hasThumbhash;
  const nodeLabel = topic.node?.title || topic.node?.name || 'V2EX';

  return (
    <Animated.View style={[{ width: cardWidth }, animatedCardStyle]}>
      <Pressable
        onPress={() => onPress(topic)}
        style={({ pressed }) => [
          styles.card,
          {
            width: cardWidth,
            backgroundColor: pressed ? colors.surface2 : colors.canvas,
            borderColor: showImageBorder
              ? colors.isDark
                ? 'rgba(255, 255, 255, 0.14)'
                : 'rgba(0, 0, 0, 0.08)'
              : colors.divider,
          },
          pressed && styles.cardPressed,
        ]}
      >
        <View style={styles.cardTop}>
          <View
            style={[
              styles.rankBadge,
              {
                backgroundColor: isTopThree ? `${colors.brand}1A` : colors.surface2,
              },
            ]}
          >
            <Text
              style={[
                styles.rankText,
                {
                  color: isTopThree ? colors.brand : colors.textSecondary,
                },
              ]}
              allowFontScaling={false}
            >
              #{rank}
            </Text>
          </View>

          <View style={[styles.nodeBadge, { backgroundColor: colors.surface2 }]}>
            <Text
              style={[styles.nodeBadgeText, { color: colors.textSecondary }]}
              numberOfLines={1}
              allowFontScaling={false}
            >
              {nodeLabel}
            </Text>
          </View>

          <View style={styles.spacer} />

          <View style={styles.repliesWrap}>
            <Ionicons name="chatbubble-outline" size={12} color={colors.iconInactive} />
            <Text
              style={[styles.metaText, { color: colors.textSecondary }]}
              allowFontScaling={false}
            >
              {formatCount(topic.replies)}
            </Text>
          </View>
        </View>

        <Text style={[styles.cardTitle, { color: colors.textPrimary }]} numberOfLines={2}>
          {topic.title}
        </Text>

        <View style={styles.cardFooter}>
          <Text
            style={[styles.metaText, { color: colors.textTertiary }]}
            numberOfLines={1}
            allowFontScaling={false}
          >
            {topic.member?.username ? `@${topic.member.username}` : nodeLabel}
          </Text>
        </View>

        {shouldRenderImage && imageSource ? (
          <Animated.View
            pointerEvents="none"
            style={[StyleSheet.absoluteFill, imageOverlayAnimatedStyle]}
          >
            <Image
              key={`${bgUri}#${effectiveImageState.attempt}`}
              source={imageSource}
              placeholder={hasThumbhash && thumbhash ? { thumbhash } : undefined}
              placeholderContentFit="cover"
              cachePolicy="memory-disk"
              priority={isActive ? 'high' : 'normal'}
              style={StyleSheet.absoluteFill}
              contentFit="cover"
              transition={hasThumbhash ? POSTER_THUMBHASH_TRANSITION : 0}
              onLoad={handleImageLoad}
              onError={handleImageError}
            />
            <View style={[StyleSheet.absoluteFill, styles.bgScrimGradient]} />
            <View style={[StyleSheet.absoluteFill, styles.imageOverlayContent]}>
              <View style={styles.overlayTopRow}>
                <View style={styles.overlayPill}>
                  <Text
                    style={[styles.overlayRankText, isTopThree && styles.overlayTopRankText]}
                    allowFontScaling={false}
                  >
                    #{rank}
                  </Text>
                  <Text style={styles.overlayDotText} allowFontScaling={false}>
                    ·
                  </Text>
                  <Text style={styles.overlayPillText} numberOfLines={1} allowFontScaling={false}>
                    {nodeLabel}
                  </Text>
                </View>

                <View style={styles.overlayRepliesPill}>
                  <Ionicons name="chatbubble-outline" size={11} color="#FFFFFF" />
                  <Text style={styles.overlayRepliesText} allowFontScaling={false}>
                    {formatCount(topic.replies)}
                  </Text>
                </View>
              </View>

              <View style={styles.spacer} />

              <Text style={styles.cardTitleOnImage} numberOfLines={2}>
                {topic.title}
              </Text>
            </View>
          </Animated.View>
        ) : null}
      </Pressable>
    </Animated.View>
  );
});

interface PaginationDotProps {
  index: number;
  targetOffset: number;
  snapInterval: number;
  scrollX: SharedValue<number>;
  activeColor: string;
  inactiveColor: string;
  onPress: (index: number) => void;
}

const PaginationDot = React.memo(function PaginationDot({
  index,
  targetOffset,
  snapInterval,
  scrollX,
  activeColor,
  inactiveColor,
  onPress,
}: PaginationDotProps) {
  const animatedStyle = useAnimatedStyle(() => {
    const distance = Math.abs(scrollX.value - targetOffset);
    const scaleX = interpolate(distance, [0, snapInterval], [2, 0.833], Extrapolation.CLAMP);
    const opacity = interpolate(distance, [0, snapInterval], [1, 0.35], Extrapolation.CLAMP);
    return {
      transform: [{ scaleX }],
      opacity,
      backgroundColor: distance < snapInterval * 0.5 ? activeColor : inactiveColor,
    };
  });

  return (
    <Pressable
      onPress={() => onPress(index)}
      hitSlop={6}
      accessibilityRole="button"
      accessibilityLabel={`切换到第 ${index + 1} 条今日热议`}
    >
      <Animated.View style={[styles.dot, animatedStyle]} />
    </Pressable>
  );
});

export function HotTopicsHeader({
  getBackgroundUri,
  onSelectTopic,
  rightSafeInset = 0,
}: HotTopicsHeaderProps) {
  const { colors } = useAppTheme();
  const { width: windowWidth } = useWindowDimensions();
  const [measuredWidth, setMeasuredWidth] = useState<number | null>(null);

  const queryClient = useQueryClient();
  const { data, dataUpdatedAt, isLoading, isRefetching } = useHotTopicsApi();
  const { enabled: showTopicThumbnails, useCustomServer, getTopicImageUrl } = useImageService();
  const { isUserBlocked, isTopicHidden } = useModeration();

  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => {
      void hydrateWeeklyHotQueryFromDisk(queryClient, WEEKLY_HOT_DEFAULT_LIMIT, () => active);
    }, WEEKLY_HOT_DISK_WARMUP_DELAY_MS);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [queryClient]);

  const scrollRef = useAnimatedRef<Animated.ScrollView>();
  const scrollX = useSharedValue(0);
  const lastReportedIndex = useSharedValue(0);
  const headerScrollY = useHeaderScrollY();

  const activeIndexRef = useRef(0);
  const isFocusedRef = useRef(true);
  const isAppActiveRef = useRef(AppState.currentState === 'active');
  const isHeaderVisibleRef = useRef(true);
  const isDraggingRef = useRef(false);
  const autoScrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const snapOffsetsRef = useRef<number[]>([]);

  const [isFocused, setIsFocused] = useState(true);
  const [isAppActive, setIsAppActive] = useState(AppState.currentState === 'active');
  const [isHeaderVisible, setIsHeaderVisible] = useState(true);
  const [isOnline, setIsOnline] = useState(() => onlineManager.isOnline());
  const [retrySignal, setRetrySignal] = useState(0);

  const syncHeaderVisible = useCallback((visible: boolean) => {
    isHeaderVisibleRef.current = visible;
    setIsHeaderVisible(visible);
  }, []);

  useAnimatedReaction(
    () => headerScrollY.value < HOT_HEADER_HEIGHT,
    (visible, prev) => {
      if (visible !== prev) {
        runOnJS(syncHeaderVisible)(visible);
      }
    },
  );

  const lastEventRetryAtRef = useRef(0);
  const hasFocusedOnceRef = useRef(false);
  const lastDataUpdatedAtRef = useRef(dataUpdatedAt);
  const wasOnlineRef = useRef(onlineManager.isOnline());

  const isRetryActive = isFocused && isAppActive && isOnline;

  const triggerImageRetry = useCallback((options?: { bypassCooldown?: boolean }) => {
    if (!onlineManager.isOnline()) return;
    const now = Date.now();
    if (
      !options?.bypassCooldown &&
      now - lastEventRetryAtRef.current < IMAGE_EVENT_RETRY_COOLDOWN_MS
    ) {
      return;
    }
    lastEventRetryAtRef.current = now;
    setRetrySignal((prev) => prev + 1);
  }, []);

  const handleWrapperLayout = useCallback((event: LayoutChangeEvent) => {
    const nextWidth = Math.round(event.nativeEvent.layout.width);
    if (nextWidth > 0) {
      setMeasuredWidth((prev) => (prev === nextWidth ? prev : nextWidth));
    }
  }, []);

  const hotTopics = useMemo<RankedHotTopic[]>(() => {
    return (data?.items ?? [])
      .filter(
        (item) => !isTopicHidden(item.id) && !isUserBlocked(item.member?.username, item.member?.id),
      )
      .slice(0, HOT_TOPICS_CAROUSEL_MAX_ITEMS)
      .map((topic, index) => ({ topic, rank: index + 1 }));
  }, [data, isTopicHidden, isUserBlocked]);

  const effectiveWidth = measuredWidth ?? windowWidth;
  const contentWidth = Math.max(MIN_CARD_WIDTH, effectiveWidth - rightSafeInset);
  const cardWidth = Math.round(
    Math.min(
      Math.max(contentWidth * CARD_WIDTH_RATIO, MIN_CARD_WIDTH),
      Math.min(MAX_CARD_WIDTH, Math.max(MIN_CARD_WIDTH, contentWidth - HORIZONTAL_PADDING * 2)),
    ),
  );
  const snapInterval = cardWidth + CARD_GAP;
  const preloadAhead = computeCarouselPreloadAhead(
    effectiveWidth,
    HORIZONTAL_PADDING,
    snapInterval,
  );
  const preloadAheadRef = useRef(preloadAhead);
  const [carouselWindow, setCarouselWindow] = useState({ activeIndex: 0, visitedMask: 0 });

  useEffect(() => {
    preloadAheadRef.current = preloadAhead;
  }, [preloadAhead]);

  const activateCarouselIndex = useCallback((nextIndex: number) => {
    activeIndexRef.current = nextIndex;
    const nextMask = buildCarouselImageMask(
      nextIndex,
      HOT_TOPICS_IMAGE_PRELOAD_BEHIND,
      preloadAheadRef.current,
      HOT_TOPICS_CAROUSEL_MAX_ITEMS,
    );
    setCarouselWindow((prev) => {
      const mergedMask = prev.visitedMask | nextMask;
      if (prev.activeIndex === nextIndex && mergedMask === prev.visitedMask) {
        return prev;
      }
      return { activeIndex: nextIndex, visitedMask: mergedMask };
    });
  }, []);

  const snapOffsets = useMemo(() => {
    const count = hotTopics.length;
    if (count === 0) return [];
    const totalContentWidth =
      HORIZONTAL_PADDING * 2 +
      rightSafeInset +
      count * cardWidth +
      Math.max(0, count - 1) * CARD_GAP;
    const maxScrollX = Math.max(0, totalContentWidth - effectiveWidth);
    return hotTopics.map((_, index) => Math.min(index * snapInterval, maxScrollX));
  }, [hotTopics, cardWidth, effectiveWidth, rightSafeInset, snapInterval]);

  const syncActiveIndex = useCallback(
    (nextIndex: number) => {
      activateCarouselIndex(nextIndex);
    },
    [activateCarouselIndex],
  );

  useEffect(() => {
    if (
      dataUpdatedAt > 0 &&
      lastDataUpdatedAtRef.current > 0 &&
      dataUpdatedAt !== lastDataUpdatedAtRef.current
    ) {
      triggerImageRetry({ bypassCooldown: true });
    }
    lastDataUpdatedAtRef.current = dataUpdatedAt;
  }, [dataUpdatedAt, triggerImageRetry]);

  useFocusEffect(
    useCallback(() => {
      isFocusedRef.current = true;
      setIsFocused(true);

      if (hasFocusedOnceRef.current) {
        triggerImageRetry();
      } else {
        hasFocusedOnceRef.current = true;
      }

      return () => {
        isFocusedRef.current = false;
        setIsFocused(false);
      };
    }, [triggerImageRetry]),
  );

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      const wasActive = isAppActiveRef.current;
      const isActive = nextState === 'active';
      isAppActiveRef.current = isActive;
      setIsAppActive(isActive);
      if (isActive) {
        if (!wasActive && isFocusedRef.current) {
          triggerImageRetry();
        }
      }
    });
    return () => {
      subscription.remove();
    };
  }, [triggerImageRetry]);

  useEffect(() => {
    return onlineManager.subscribe((online) => {
      const wasOnline = wasOnlineRef.current;
      wasOnlineRef.current = online;
      setIsOnline(online);
      if (!wasOnline && online && isFocusedRef.current && isAppActiveRef.current) {
        triggerImageRetry({ bypassCooldown: true });
      }
    });
  }, [triggerImageRetry]);

  useEffect(() => {
    snapOffsetsRef.current = snapOffsets;
  }, [snapOffsets]);

  const clearAutoScrollTimer = useCallback(() => {
    if (autoScrollTimerRef.current !== null) {
      clearTimeout(autoScrollTimerRef.current);
      autoScrollTimerRef.current = null;
    }
  }, []);

  const scheduleAutoScroll = useCallback(() => {
    const armTimer = () => {
      clearAutoScrollTimer();
      const offsets = snapOffsetsRef.current;
      if (
        offsets.length <= 1 ||
        !isFocusedRef.current ||
        !isAppActiveRef.current ||
        !isHeaderVisibleRef.current ||
        isDraggingRef.current
      ) {
        return;
      }

      autoScrollTimerRef.current = setTimeout(() => {
        autoScrollTimerRef.current = null;
        const latestOffsets = snapOffsetsRef.current;
        if (
          latestOffsets.length <= 1 ||
          !isFocusedRef.current ||
          !isAppActiveRef.current ||
          !isHeaderVisibleRef.current ||
          isDraggingRef.current
        ) {
          return;
        }

        const currentIdx = Math.min(activeIndexRef.current, latestOffsets.length - 1);
        const currentOffset = latestOffsets[currentIdx] ?? 0;

        let nextIdx = 0;
        for (let i = currentIdx + 1; i < latestOffsets.length; i += 1) {
          if (latestOffsets[i] > currentOffset + 1) {
            nextIdx = i;
            break;
          }
        }

        const nextOffset = latestOffsets[nextIdx] ?? 0;
        activateCarouselIndex(nextIdx);
        scrollRef.current?.scrollTo({ x: nextOffset, animated: true });
        armTimer();
      }, AUTO_SCROLL_INTERVAL_MS);
    };

    armTimer();
  }, [activateCarouselIndex, clearAutoScrollTimer, scrollRef]);

  useEffect(() => {
    if (snapOffsets.length <= 1 || !isFocused || !isAppActive || !isHeaderVisible) {
      clearAutoScrollTimer();
      return;
    }
    scheduleAutoScroll();
    return clearAutoScrollTimer;
  }, [
    snapOffsets,
    isFocused,
    isAppActive,
    isHeaderVisible,
    clearAutoScrollTimer,
    scheduleAutoScroll,
  ]);

  const scrollHandler = useAnimatedScrollHandler({
    onScroll: (event) => {
      const x = event.contentOffset.x;
      scrollX.value = x;

      const count = snapOffsets.length;
      if (count === 0) return;

      let nearest = 0;
      let minDiff = Math.abs(x - snapOffsets[0]);
      for (let i = 1; i < count; i += 1) {
        const diff = Math.abs(x - snapOffsets[i]);
        if (diff < minDiff) {
          minDiff = diff;
          nearest = i;
        }
      }

      if (nearest !== lastReportedIndex.value) {
        lastReportedIndex.value = nearest;
        runOnJS(syncActiveIndex)(nearest);
      }
    },
  });

  const handleScrollBeginDrag = useCallback(() => {
    isDraggingRef.current = true;
    clearAutoScrollTimer();
  }, [clearAutoScrollTimer]);

  const handleScrollEnd = useCallback(() => {
    isDraggingRef.current = false;
    scheduleAutoScroll();
  }, [scheduleAutoScroll]);

  const openTopic = useOpenTopic(onSelectTopic);
  const handlePressTopic = useCallback(
    (topic: TopicSummary) => {
      if (isDrawerGestureBlockingTap()) return;
      void Haptics.selectionAsync();
      openTopic(topic);
    },
    [openTopic],
  );

  const handlePressDot = useCallback(
    (index: number) => {
      const offset = snapOffsets[index];
      if (offset === undefined) return;
      void Haptics.selectionAsync();
      activateCarouselIndex(index);
      scrollRef.current?.scrollTo({ x: offset, animated: true });
      scheduleAutoScroll();
    },
    [snapOffsets, scrollRef, activateCarouselIndex, scheduleAutoScroll],
  );

  const handleOpenHotRanking = useCallback(() => {
    if (isDrawerGestureBlockingTap()) return;
    void Haptics.selectionAsync();
    const cachedPages = prefetchWeeklyHotTopics(queryClient, WEEKLY_HOT_DEFAULT_LIMIT);
    if (showTopicThumbnails && cachedPages?.length) {
      const coverUrls = collectWeeklyHotCoverUrls(cachedPages, WEEKLY_HOT_PREFETCH_COVER_LIMIT);
      if (coverUrls.length > 0) {
        void Image.prefetch(coverUrls, 'memory-disk').catch(() => {});
      }
    }
    router.push('/hot-ranking');
  }, [queryClient, showTopicThumbnails]);

  const showSkeleton = (isLoading || isRefetching) && hotTopics.length === 0;
  const rightFadeGradient = useMemo(
    () =>
      `linear-gradient(to right, ${hexToRgba(colors.card, 0)} 0%, ${hexToRgba(colors.card, 0.14)} 42%, ${hexToRgba(colors.card, 0.46)} 78%, ${hexToRgba(colors.card, 0.72)} 100%)`,
    [colors.card],
  );

  const activeImageMask =
    carouselWindow.visitedMask |
    buildCarouselImageMask(
      carouselWindow.activeIndex,
      HOT_TOPICS_IMAGE_PRELOAD_BEHIND,
      preloadAhead,
      hotTopics.length,
    );

  const scrollView = (
    <Animated.ScrollView
      ref={scrollRef}
      horizontal
      nestedScrollEnabled
      decelerationRate="fast"
      disableIntervalMomentum
      snapToOffsets={snapOffsets.length > 1 ? snapOffsets : undefined}
      scrollEventThrottle={16}
      onScroll={scrollHandler}
      onScrollBeginDrag={handleScrollBeginDrag}
      onScrollEndDrag={handleScrollEnd}
      onMomentumScrollEnd={handleScrollEnd}
      contentInsetAdjustmentBehavior="never"
      automaticallyAdjustContentInsets={false}
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={[
        styles.scrollContent,
        rightSafeInset > 0 ? { paddingRight: HORIZONTAL_PADDING + rightSafeInset } : null,
      ]}
    >
      {showSkeleton
        ? SKELETON_ITEMS.map((idx) => (
            <View
              key={idx}
              style={[
                styles.card,
                {
                  width: cardWidth,
                  backgroundColor: colors.surface2,
                  borderColor: colors.divider,
                },
              ]}
            >
              <View style={styles.cardTop}>
                <View style={[styles.skeletonPill, { backgroundColor: colors.divider }]} />
                <View style={styles.spacer} />
                <View style={[styles.skeletonShortPill, { backgroundColor: colors.divider }]} />
              </View>
              <View style={styles.spacer} />
              <View style={styles.skeletonTitleGroup}>
                <View style={[styles.skeletonLineLong, { backgroundColor: colors.divider }]} />
                <View style={[styles.skeletonLineMed, { backgroundColor: colors.divider }]} />
              </View>
            </View>
          ))
        : hotTopics.map(({ topic, rank }, index) => {
            const customBgUri = getBackgroundUri?.(topic, index);
            const useBuiltInPoster = !customBgUri && showTopicThumbnails && !useCustomServer;
            const bgUri =
              customBgUri ??
              (useBuiltInPoster
                ? (topic.imageUrl ?? getTopicImageUrl(topic.id) ?? undefined)
                : showTopicThumbnails
                  ? (getTopicImageUrl(topic.id) ?? undefined)
                  : undefined);
            const thumbhash = useBuiltInPoster && bgUri ? topic.thumbhash : undefined;
            const targetOffset = snapOffsets[index] ?? index * snapInterval;
            const shouldLoadImage = isCarouselImageEnabled(activeImageMask, index);
            return (
              <HotTopicCard
                key={topic.id}
                topic={topic}
                rank={rank}
                bgUri={bgUri}
                thumbhash={thumbhash}
                cardWidth={cardWidth}
                targetOffset={targetOffset}
                snapInterval={snapInterval}
                scrollX={scrollX}
                retrySignal={retrySignal}
                isRetryActive={isRetryActive && shouldLoadImage}
                shouldLoadImage={shouldLoadImage}
                isActive={index === carouselWindow.activeIndex}
                onPress={handlePressTopic}
              />
            );
          })}
    </Animated.ScrollView>
  );

  return (
    <View onLayout={handleWrapperLayout} style={[styles.wrapper, { backgroundColor: colors.card }]}>
      <View
        style={[
          styles.titleRow,
          rightSafeInset > 0 ? { paddingRight: HORIZONTAL_PADDING + rightSafeInset } : null,
        ]}
      >
        <View style={styles.titleLeft}>
          <Ionicons name="flame" size={14} color={colors.brand} />
          <Text
            style={[typography.sectionHeader, { color: colors.textPrimary }]}
            allowFontScaling={false}
          >
            今日热议
          </Text>
        </View>
        <Pressable
          onPress={handleOpenHotRanking}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel="查看近期热议"
          style={({ pressed }) => [styles.rankingButton, pressed && styles.rankingButtonPressed]}
        >
          <Text
            style={[styles.rankingButtonText, { color: colors.textSecondary }]}
            allowFontScaling={false}
          >
            查看更多
          </Text>
          <Ionicons name="chevron-forward" size={13} color={colors.textTertiary} />
        </Pressable>
      </View>

      <View style={styles.carouselWrap}>
        {Platform.OS === 'ios' ? (
          <ScrollViewMarker
            scrollEdgeEffects={{
              top: 'hidden',
              bottom: 'hidden',
              left: 'hidden',
              right: 'hidden',
            }}
          >
            {scrollView}
          </ScrollViewMarker>
        ) : (
          scrollView
        )}

        {Platform.OS === 'ios' && rightSafeInset > 0 ? (
          <View
            pointerEvents="none"
            style={[styles.rightBlurOverlay, { width: rightSafeInset + RIGHT_BLUR_LEAD_IN }]}
          >
            <SwiftUIHost
              pointerEvents="none"
              ignoreSafeArea="all"
              colorScheme={colors.isDark ? 'dark' : 'light'}
              style={StyleSheet.absoluteFill}
            >
              <SwiftUIMask>
                <SwiftUIRectangle modifiers={getRightBlurMaterialModifiers()} />
                <SwiftUIMask.Content>
                  <SwiftUIRectangle modifiers={getRightBlurMaskModifiers()} />
                </SwiftUIMask.Content>
              </SwiftUIMask>
            </SwiftUIHost>
            <View
              pointerEvents="none"
              style={[StyleSheet.absoluteFill, { backgroundImage: rightFadeGradient }]}
            />
          </View>
        ) : null}
      </View>

      <View
        style={[styles.paginationRow, rightSafeInset > 0 ? { paddingRight: rightSafeInset } : null]}
      >
        {hotTopics.length > 1
          ? hotTopics.map(({ topic }, index) => (
              <PaginationDot
                key={topic.id}
                index={index}
                targetOffset={snapOffsets[index] ?? index * snapInterval}
                snapInterval={snapInterval}
                scrollX={scrollX}
                activeColor={colors.brand}
                inactiveColor={colors.textTertiary}
                onPress={handlePressDot}
              />
            ))
          : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    height: HOT_HEADER_HEIGHT,
    paddingTop: spacing.sm,
    paddingBottom: 2,
    justifyContent: 'space-between',
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: HORIZONTAL_PADDING,
    marginBottom: 6,
  },
  carouselWrap: {
    position: 'relative',
  },
  rightBlurOverlay: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    right: 0,
  },
  titleLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  rankingButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  rankingButtonPressed: {
    opacity: 0.6,
  },
  rankingButtonText: {
    fontSize: 12.5,
    fontWeight: '500',
    lineHeight: 16,
  },
  scrollContent: {
    paddingHorizontal: HORIZONTAL_PADDING,
    gap: CARD_GAP,
    alignItems: 'center',
  },
  card: {
    height: CARD_HEIGHT,
    borderRadius: radius.card,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 12,
    justifyContent: 'space-between',
    overflow: 'hidden',
  },
  cardPressed: {
    opacity: 0.92,
  },
  bgScrimGradient: {
    backgroundImage:
      'linear-gradient(to bottom, rgba(0, 0, 0, 0.18) 0%, rgba(0, 0, 0, 0.02) 30%, rgba(0, 0, 0, 0.6) 70%, rgba(0, 0, 0, 0.9) 100%)',
  },
  imageOverlayContent: {
    padding: 12,
    justifyContent: 'space-between',
  },
  overlayTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  overlayPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    maxWidth: '70%',
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(18, 18, 22, 0.58)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.14)',
  },
  overlayRankText: {
    color: 'rgba(255, 255, 255, 0.9)',
    fontSize: 11,
    fontWeight: '700',
    lineHeight: 14,
  },
  overlayTopRankText: {
    color: '#FFAA66',
  },
  overlayDotText: {
    color: 'rgba(255, 255, 255, 0.6)',
    fontSize: 11,
    lineHeight: 14,
  },
  overlayPillText: {
    flexShrink: 1,
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '600',
    lineHeight: 14,
  },
  overlayRepliesPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(18, 18, 22, 0.58)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.14)',
  },
  overlayRepliesText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '600',
    lineHeight: 14,
    fontVariant: ['tabular-nums'],
  },
  cardTitleOnImage: {
    color: '#FFFFFF',
    fontSize: 14.5,
    fontWeight: '600',
    lineHeight: 19.5,
    letterSpacing: -0.2,
    textShadowColor: 'rgba(0, 0, 0, 0.5)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 4,
  },
  cardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  rankBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: radius.soft,
  },
  rankText: {
    fontSize: 11,
    fontWeight: '700',
    lineHeight: 14,
  },
  nodeBadge: {
    maxWidth: '58%',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: radius.soft,
  },
  nodeBadgeText: {
    fontSize: 11,
    fontWeight: '600',
    lineHeight: 14,
  },
  spacer: {
    flex: 1,
  },
  repliesWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  cardTitle: {
    fontSize: 14.5,
    fontWeight: '600',
    lineHeight: 20,
    letterSpacing: -0.2,
  },
  cardFooter: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  metaText: {
    fontSize: 11.5,
    lineHeight: 15,
    fontVariant: ['tabular-nums'],
  },
  paginationRow: {
    height: 14,
    marginTop: 4,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  dot: {
    width: 6,
    height: 5,
    borderRadius: 2.5,
  },
  skeletonPill: {
    width: 78,
    height: 18,
    borderRadius: radius.pill,
  },
  skeletonShortPill: {
    width: 42,
    height: 18,
    borderRadius: radius.pill,
  },
  skeletonTitleGroup: {
    gap: 6,
  },
  skeletonLineLong: {
    width: '92%',
    height: 14,
    borderRadius: 4,
  },
  skeletonLineMed: {
    width: '62%',
    height: 14,
    borderRadius: 4,
  },
});
