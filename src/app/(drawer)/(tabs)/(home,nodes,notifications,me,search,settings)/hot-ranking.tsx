import Ionicons from '@react-native-vector-icons/ionicons';
import { LegendList, type LegendListRef, type ViewToken } from '@legendapp/list/react-native';
import * as Haptics from '@/utils/haptics';
import { Image } from 'expo-image';
import { router, Stack } from 'expo-router';
import React, { startTransition, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  interpolate,
  type SharedValue,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useWeeklyHotTopics, WEEKLY_HOT_DEFAULT_LIMIT, type WeeklyHotTopic } from '@/api';
import { EmptyState } from '@/components/EmptyState';
import { HeaderToolbar, type ToolbarActionItem } from '@/components/HeaderToolbar';
import { ListFooter } from '@/components/ListFooter';
import { RefreshFeedbackPill } from '@/components/RefreshFeedbackPill';
import { SafeScreen } from '@/components/SafeScreen';
import { TopicHeaderBackdrop } from '@/components/TopicHeaderBackdrop';
import { TopicListSkeleton } from '@/components/TopicListSkeleton';
import { WeeklyHotTopicCard } from '@/components/WeeklyHotTopicCard';
import { useOpenTopic } from '@/hooks/useOpenTopic';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { useBrowsingHistoryViewedStore } from '@/store/BrowsingHistoryProvider';
import { useCloudRevision } from '@/store/cloudEvents';
import { useImageService } from '@/store/ImageServiceProvider';
import { useModeration } from '@/store/ModerationProvider';
import { getPrefItem, setPrefItem, STORAGE_KEYS } from '@/store/storage';
import { useAppTheme } from '@/theme/ThemeProvider';
import { spacing } from '@/theme/tokens';
import { extractQueryDataIds } from '@/utils/refreshResult';
import {
  DEFAULT_WEEKLY_HOT_LAYOUT_MODE,
  getWeeklyHotEstimatedItemHeight,
  parseWeeklyHotLayoutMode,
  resolveWeeklyHotGridColumns,
  toggleWeeklyHotLayoutMode,
  type WeeklyHotLayoutMode,
} from '@/utils/weeklyHotLayout';

const GRID_HORIZONTAL_PADDING = spacing.md;
const GRID_COLUMN_GAP = 10;
const GRID_ROW_GAP = 10;
const GRID_OUTER_INSET = GRID_HORIZONTAL_PADDING - GRID_COLUMN_GAP / 2;

const HEADER_HIDE_OFFSET = 36;
const HEADER_SHOW_TOP_OFFSET = 24;
const HEADER_HIDE_DELTA = 12;
const HEADER_SHOW_DELTA = 16;
const HEADER_FADE_DURATION_MS = 200;
const IOS_NAV_BAR_ESTIMATED_HEIGHT = 44;
const HEADER_BACKDROP_SHOW_OFFSET = 16;
const HEADER_BACKDROP_HIDE_OFFSET = 8;
const HEADER_BACKDROP_FEATHER_TAIL = 36;
const ANDROID_HEADER_HEIGHT = 52;
const LIST_DRAW_DISTANCE = 450;
const COVER_PREFETCH_AHEAD_COUNT = 8;
const VIEWABILITY_CONFIG = { itemVisiblePercentThreshold: 15 } as const;

const keyExtractor = (item: WeeklyHotTopic) => String(item.id);

interface HotRankingHeaderTitleProps {
  color: string;
  visibility: SharedValue<number>;
}

function HotRankingHeaderTitle({ color, visibility }: HotRankingHeaderTitleProps) {
  const reducedMotion = useReducedMotion();
  const animatedStyle = useAnimatedStyle(() => ({
    opacity: visibility.value,
    transform: [
      {
        translateY: reducedMotion ? 0 : interpolate(visibility.value, [0, 1], [-4, 0]),
      },
    ],
  }));

  return (
    <Animated.View pointerEvents="none" style={[styles.iosHeaderTitleWrap, animatedStyle]}>
      <Text style={[styles.iosHeaderTitle, { color }]} numberOfLines={1} allowFontScaling={false}>
        近期热议
      </Text>
    </Animated.View>
  );
}

export default function WeeklyHotRankingScreen() {
  const { colors } = useAppTheme();
  const viewedStore = useBrowsingHistoryViewedStore();
  const { enabled: showTopicThumbnails } = useImageService();
  const { isTopicHidden, isUserBlocked } = useModeration();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const reducedMotion = useReducedMotion();
  const appearanceCloudRevision = useCloudRevision('appearance');

  const [layoutMode, setLayoutMode] = useState<WeeklyHotLayoutMode>(
    DEFAULT_WEEKLY_HOT_LAYOUT_MODE,
  );
  const layoutModeMutationVersionRef = useRef(0);
  const listRef = useRef<LegendListRef>(null);
  const firstVisibleTopicIndexRef = useRef(0);
  const scrolledYRef = useRef(0);
  const pendingAnchorIndexRef = useRef<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    const mutationVersionAtStart = layoutModeMutationVersionRef.current;
    void getPrefItem(STORAGE_KEYS.WEEKLY_HOT_LAYOUT_MODE).then((raw) => {
      if (cancelled || layoutModeMutationVersionRef.current !== mutationVersionAtStart) return;
      setLayoutMode(parseWeeklyHotLayoutMode(raw));
    });
    return () => {
      cancelled = true;
    };
  }, [appearanceCloudRevision]);

  const handleToggleLayoutMode = useCallback(() => {
    void Haptics.selectionAsync();
    pendingAnchorIndexRef.current =
      scrolledYRef.current > 24 && firstVisibleTopicIndexRef.current > 0
        ? firstVisibleTopicIndexRef.current
        : null;
    layoutModeMutationVersionRef.current += 1;
    startTransition(() => {
      setLayoutMode((prev) => {
        const next = toggleWeeklyHotLayoutMode(prev);
        void setPrefItem(STORAGE_KEYS.WEEKLY_HOT_LAYOUT_MODE, next);
        return next;
      });
    });
  }, []);

  const handleViewableItemsChanged = useCallback(
    ({ viewableItems }: { viewableItems: ViewToken<WeeklyHotTopic>[] }) => {
      let minIndex = Number.POSITIVE_INFINITY;
      for (const token of viewableItems) {
        if (token.isViewable && typeof token.index === 'number' && token.index < minIndex) {
          minIndex = token.index;
        }
      }
      if (Number.isFinite(minIndex)) {
        firstVisibleTopicIndexRef.current = minIndex;
      }
    },
    [],
  );

  const availableWidth = Math.max(0, windowWidth - insets.left - insets.right);
  const numColumns = resolveWeeklyHotGridColumns(availableWidth, layoutMode);
  const isGrid = numColumns > 1;
  const estimatedItemSize = getWeeklyHotEstimatedItemHeight({
    showThumbnail: showTopicThumbnails,
    layoutMode,
    isGrid,
  });

  const useFrostedIosHeader = Platform.OS === 'ios';
  const isAndroidFloatingHeader = Platform.OS === 'android';

  const headerVisibility = useSharedValue(1);
  const headerBackdropVisibility = useSharedValue(0);
  const [androidHeaderHiddenState, setAndroidHeaderHiddenState] = useState({
    numColumns,
    hidden: false,
  });
  const androidHeaderHidden =
    androidHeaderHiddenState.numColumns === numColumns ? androidHeaderHiddenState.hidden : false;

  const isHeaderHiddenRef = useRef(false);
  const isScrolledPastTopRef = useRef(false);
  const isHeaderBackdropVisibleRef = useRef(false);
  const restScrollOffsetYRef = useRef<number | null>(null);
  const lastScrollYRef = useRef<number | null>(null);
  const scrollDeltaRef = useRef(0);
  const prefetchedCoverUrlsRef = useRef<Set<string>>(new Set());
  const lastPrefetchedEndRef = useRef(0);
  const lastTopicsLengthRef = useRef(0);

  const syncHeaderBackdropVisibility = useCallback(() => {
    const shouldShow =
      useFrostedIosHeader && !isHeaderHiddenRef.current && isScrolledPastTopRef.current;
    if (isHeaderBackdropVisibleRef.current === shouldShow) return;
    isHeaderBackdropVisibleRef.current = shouldShow;
    headerBackdropVisibility.set(
      withTiming(shouldShow ? 1 : 0, {
        duration: HEADER_FADE_DURATION_MS,
        easing: Easing.out(Easing.cubic),
      }),
    );
  }, [headerBackdropVisibility, useFrostedIosHeader]);

  const setHeaderHidden = useCallback(
    (hidden: boolean) => {
      if (isHeaderHiddenRef.current !== hidden) {
        isHeaderHiddenRef.current = hidden;
        if (isAndroidFloatingHeader) {
          setAndroidHeaderHiddenState({ numColumns, hidden });
        }
        headerVisibility.set(
          withTiming(hidden ? 0 : 1, {
            duration: HEADER_FADE_DURATION_MS,
            easing: Easing.out(Easing.cubic),
          }),
        );
      }
      syncHeaderBackdropVisibility();
    },
    [headerVisibility, isAndroidFloatingHeader, numColumns, syncHeaderBackdropVisibility],
  );

  useEffect(() => {
    isHeaderHiddenRef.current = false;
    isScrolledPastTopRef.current = false;
    isHeaderBackdropVisibleRef.current = false;
    restScrollOffsetYRef.current = null;
    lastScrollYRef.current = null;
    scrollDeltaRef.current = 0;
    cancelAnimation(headerVisibility);
    cancelAnimation(headerBackdropVisibility);
    headerVisibility.set(1);
    headerBackdropVisibility.set(0);

    return () => {
      cancelAnimation(headerVisibility);
      cancelAnimation(headerBackdropVisibility);
    };
  }, [headerBackdropVisibility, headerVisibility, numColumns]);

  const {
    data,
    isLoading,
    isRefetching,
    isFetchingNextPage,
    isFetchNextPageError,
    hasNextPage,
    error,
    refetch,
    fetchNextPage,
  } = useWeeklyHotTopics(WEEKLY_HOT_DEFAULT_LIMIT);

  const { refreshControl, feedback, clearFeedback } = usePullToRefresh({
    onRefresh: refetch,
    getItemIds: () => extractQueryDataIds(data),
    shouldIgnoreNewKey: (key) => typeof key === 'number' && viewedStore.isViewed(key),
    progressViewOffset: isAndroidFloatingHeader ? ANDROID_HEADER_HEIGHT : undefined,
  });

  const topics = useMemo<WeeklyHotTopic[]>(() => {
    const all = data?.pages.flatMap((page) => page.items) ?? [];
    const seen = new Set<number>();
    return all.filter((item) => {
      if (seen.has(item.id)) return false;
      if (isTopicHidden(item.id)) return false;
      if (isUserBlocked(item.member?.username, item.member?.id)) return false;
      seen.add(item.id);
      return true;
    });
  }, [data, isTopicHidden, isUserBlocked]);

  useEffect(() => {
    const anchorIndex = pendingAnchorIndexRef.current;
    if (anchorIndex === null || topics.length === 0) return;
    pendingAnchorIndexRef.current = null;
    const targetIndex = Math.min(anchorIndex, topics.length - 1);
    const frameId = requestAnimationFrame(() => {
      listRef.current?.scrollToIndex({
        index: targetIndex,
        animated: false,
        viewPosition: 0,
      });
    });
    return () => cancelAnimationFrame(frameId);
  }, [layoutMode, numColumns, topics.length]);

  const prefetchCoversInRange = useCallback(
    (startIndex: number, count: number) => {
      if (!showTopicThumbnails || topics.length === 0 || count <= 0) return;
      const start = Math.max(0, startIndex);
      const slice = topics.slice(start, start + count);
      const urls: string[] = [];
      for (const item of slice) {
        const uri = item.imageUrl?.trim();
        if (!uri || prefetchedCoverUrlsRef.current.has(uri)) continue;
        prefetchedCoverUrlsRef.current.add(uri);
        urls.push(uri);
      }
      if (urls.length > 0) {
        void Image.prefetch(urls, 'memory-disk').catch(() => {});
      }
    },
    [showTopicThumbnails, topics],
  );

  useEffect(() => {
    if (!showTopicThumbnails) return;
    if (topics.length === 0) {
      lastTopicsLengthRef.current = 0;
      lastPrefetchedEndRef.current = 0;
      return;
    }
    if (lastTopicsLengthRef.current === 0 || topics.length < lastTopicsLengthRef.current) {
      lastPrefetchedEndRef.current = Math.min(topics.length, COVER_PREFETCH_AHEAD_COUNT);
      prefetchCoversInRange(0, COVER_PREFETCH_AHEAD_COUNT);
    } else if (topics.length > lastTopicsLengthRef.current) {
      const prevLen = lastTopicsLengthRef.current;
      lastPrefetchedEndRef.current = Math.max(
        lastPrefetchedEndRef.current,
        Math.min(topics.length, prevLen + COVER_PREFETCH_AHEAD_COUNT),
      );
      prefetchCoversInRange(prevLen, COVER_PREFETCH_AHEAD_COUNT);
    }
    lastTopicsLengthRef.current = topics.length;
  }, [prefetchCoversInRange, showTopicThumbnails, topics.length]);

  const handleScrollBeginDrag = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const y = event.nativeEvent.contentOffset.y;
      const expectedRestY = useFrostedIosHeader ? -(insets.top + IOS_NAV_BAR_ESTIMATED_HEIGHT) : 0;
      if (restScrollOffsetYRef.current === null && Math.abs(y - expectedRestY) <= 28) {
        restScrollOffsetYRef.current = y;
      }
      lastScrollYRef.current = y;
      scrollDeltaRef.current = 0;
    },
    [insets.top, useFrostedIosHeader],
  );

  const handleScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
      const y = contentOffset.y;
      const expectedRestY = useFrostedIosHeader ? -(insets.top + IOS_NAV_BAR_ESTIMATED_HEIGHT) : 0;
      const restY = restScrollOffsetYRef.current ?? expectedRestY;
      const topInset = Math.max(0, -restY);
      const scrolledY = y - restY;
      scrolledYRef.current = scrolledY;

      if (showTopicThumbnails && topics.length > 0) {
        const visibleBottomRows = Math.ceil(
          Math.max(0, scrolledY + layoutMeasurement.height) / estimatedItemSize,
        );
        const estimatedEndIndex = Math.min(topics.length, visibleBottomRows * numColumns);
        if (estimatedEndIndex + COVER_PREFETCH_AHEAD_COUNT > lastPrefetchedEndRef.current) {
          lastPrefetchedEndRef.current = estimatedEndIndex + COVER_PREFETCH_AHEAD_COUNT;
          prefetchCoversInRange(estimatedEndIndex, COVER_PREFETCH_AHEAD_COUNT);
        }
      }

      if (contentSize.height + topInset <= layoutMeasurement.height + 24) {
        isScrolledPastTopRef.current = false;
        setHeaderHidden(false);
        syncHeaderBackdropVisibility();
        lastScrollYRef.current = y;
        scrollDeltaRef.current = 0;
        return;
      }

      if (scrolledY <= HEADER_BACKDROP_HIDE_OFFSET) {
        isScrolledPastTopRef.current = false;
      } else if (scrolledY >= HEADER_BACKDROP_SHOW_OFFSET) {
        isScrolledPastTopRef.current = true;
      }
      syncHeaderBackdropVisibility();

      if (scrolledY <= HEADER_SHOW_TOP_OFFSET) {
        setHeaderHidden(false);
        syncHeaderBackdropVisibility();
        lastScrollYRef.current = y;
        scrollDeltaRef.current = 0;
        return;
      }

      const prevY = lastScrollYRef.current;
      lastScrollYRef.current = y;
      if (prevY === null) return;

      const dy = y - prevY;
      if (Math.abs(dy) < 0.5) return;

      const maxRestingOffsetY = Math.max(
        restY,
        contentSize.height - layoutMeasurement.height + insets.bottom,
      );
      if (dy < 0 && y > maxRestingOffsetY) {
        scrollDeltaRef.current = 0;
        return;
      }

      if ((dy > 0 && scrollDeltaRef.current < 0) || (dy < 0 && scrollDeltaRef.current > 0)) {
        scrollDeltaRef.current = dy;
      } else {
        scrollDeltaRef.current += dy;
      }

      if (
        !isHeaderHiddenRef.current &&
        scrolledY > HEADER_HIDE_OFFSET &&
        scrollDeltaRef.current > HEADER_HIDE_DELTA
      ) {
        setHeaderHidden(true);
        scrollDeltaRef.current = 0;
      } else if (isHeaderHiddenRef.current && scrollDeltaRef.current < -HEADER_SHOW_DELTA) {
        setHeaderHidden(false);
        scrollDeltaRef.current = 0;
      }
    },
    [
      estimatedItemSize,
      insets.bottom,
      insets.top,
      numColumns,
      prefetchCoversInRange,
      setHeaderHidden,
      showTopicThumbnails,
      syncHeaderBackdropVisibility,
      topics.length,
      useFrostedIosHeader,
    ],
  );

  const handleScrollToTop = useCallback(() => {
    scrollDeltaRef.current = 0;
    scrolledYRef.current = 0;
    firstVisibleTopicIndexRef.current = 0;
    pendingAnchorIndexRef.current = null;
    isScrolledPastTopRef.current = false;
    setHeaderHidden(false);
    syncHeaderBackdropVisibility();
  }, [setHeaderHidden, syncHeaderBackdropVisibility]);

  const handleOpenTopic = useOpenTopic();

  const handleOpenNode = useCallback((nodeName: string) => {
    router.push({ pathname: '/node/[name]', params: { name: nodeName } });
  }, []);

  const handleOpenMember = useCallback((username: string) => {
    router.push({ pathname: '/member/[username]', params: { username } });
  }, []);

  const handleBack = useCallback(() => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/');
    }
  }, []);

  const renderHeaderTitle = useCallback(
    () => <HotRankingHeaderTitle color={colors.textPrimary} visibility={headerVisibility} />,
    [colors.textPrimary, headerVisibility],
  );

  const androidHeaderAnimatedStyle = useAnimatedStyle(() => ({
    opacity: headerVisibility.value,
    transform: [
      {
        translateY: reducedMotion
          ? 0
          : interpolate(headerVisibility.value, [0, 1], [-ANDROID_HEADER_HEIGHT, 0]),
      },
    ],
  }));

  const windowDays = data?.pages[0]?.windowDays ?? 7;
  const showSkeleton = (isLoading || isRefetching) && topics.length === 0;
  const isCompactLayout = layoutMode === 'compact';
  const toggleLayoutLabel = isCompactLayout ? '切换为大图模式' : '切换为小图模式';

  const headerToolbarItems = useMemo<ToolbarActionItem[]>(
    () => [
      {
        key: 'toggle-layout',
        label: isCompactLayout ? '大图' : '小图',
        sfIcon: isCompactLayout ? 'rectangle.grid.1x2' : 'list.bullet.rectangle',
        accessibilityLabel: toggleLayoutLabel,
        onPress: handleToggleLayoutMode,
      },
    ],
    [handleToggleLayoutMode, isCompactLayout, toggleLayoutLabel],
  );

  const list = (
    <LegendList
      ref={listRef}
      key={`weekly-hot-cols-${numColumns}`}
      data={topics}
      extraData={`${layoutMode}:${showTopicThumbnails ? 1 : 0}`}
      numColumns={numColumns}
      columnWrapperStyle={
        isGrid
          ? isCompactLayout
            ? styles.compactGridColumnWrapper
            : styles.gridColumnWrapper
          : undefined
      }
      keyExtractor={keyExtractor}
      getItemType={(item) => (showTopicThumbnails && Boolean(item.imageUrl) ? 'media' : 'text')}
      viewabilityConfig={VIEWABILITY_CONFIG}
      onViewableItemsChanged={handleViewableItemsChanged}
      recycleItems
      estimatedItemSize={estimatedItemSize}
      estimatedListSize={{ width: availableWidth, height: windowHeight }}
      drawDistance={LIST_DRAW_DISTANCE}
      contentInsetAdjustmentBehavior={useFrostedIosHeader ? 'automatic' : 'never'}
      onScroll={handleScroll}
      onScrollBeginDrag={handleScrollBeginDrag}
      onScrollToTop={handleScrollToTop}
      scrollEventThrottle={16}
      style={{ flex: 1, backgroundColor: colors.canvas }}
      contentContainerStyle={[
        isGrid ? styles.gridListContent : styles.singleListContent,
        isAndroidFloatingHeader ? { paddingTop: ANDROID_HEADER_HEIGHT + spacing.md } : null,
        { paddingBottom: insets.bottom + spacing.xl },
      ]}
      refreshControl={refreshControl}
      renderItem={({ item }) => (
        <WeeklyHotTopicCard
          topic={item}
          showThumbnail={showTopicThumbnails}
          layoutMode={layoutMode}
          inGrid={isGrid}
          onPress={handleOpenTopic}
          onPressNode={handleOpenNode}
          onPressMember={handleOpenMember}
        />
      )}
      onEndReached={() => {
        if (hasNextPage && !isFetchingNextPage && !isRefetching && !isFetchNextPageError) {
          void fetchNextPage({ cancelRefetch: false });
        }
      }}
      onEndReachedThreshold={1.0}
      ListEmptyComponent={
        showSkeleton ? (
          <TopicListSkeleton
            count={6}
            style={isGrid ? styles.gridSkeletonOffset : undefined}
            accessibilityLabel="正在加载近期热议"
          />
        ) : error ? (
          <EmptyState
            icon="cloud-offline-outline"
            title="加载失败"
            description={error instanceof Error ? error.message : '请检查网络后重试'}
            actionLabel="重新加载"
            onAction={() => void refetch()}
          />
        ) : (
          <EmptyState icon="flame-outline" title="暂无近期热议" description="稍后下拉刷新试试" />
        )
      }
      ListFooterComponent={
        <ListFooter
          isLoadingMore={isFetchingNextPage}
          hasMore={Boolean(hasNextPage) && !isFetchNextPageError}
          hasItems={topics.length > 0}
          loadingComponent={
            <TopicListSkeleton
              count={2}
              style={isGrid ? styles.gridSkeletonOffset : undefined}
              accessibilityLabel="正在加载更多热议"
            />
          }
          actionLabel={isFetchNextPageError ? '加载更多失败，点击重试' : undefined}
          onAction={
            isFetchNextPageError ? () => void fetchNextPage({ cancelRefetch: false }) : undefined
          }
          endLabel={`已展示过去 ${windowDays} 天的全部热议主题`}
        />
      }
    />
  );

  return (
    <SafeScreen fullWidth>
      <Stack.Screen
        options={{
          title: '近期热议',
          ...(useFrostedIosHeader
            ? {
                headerTitle: renderHeaderTitle,
                headerTransparent: true,
                headerStyle: { backgroundColor: 'transparent' },
                headerShadowVisible: false,
                scrollEdgeEffects: { top: 'hidden' },
              }
            : {
                headerShown: false,
              }),
        }}
      />
      {useFrostedIosHeader ? (
        <HeaderToolbar placement="right" items={headerToolbarItems} />
      ) : null}

      {isAndroidFloatingHeader ? (
        <>
          <View style={{ height: insets.top, backgroundColor: colors.canvas }} />
          <View style={styles.androidContainer}>
            {list}
            <RefreshFeedbackPill
              feedback={feedback}
              onHidden={clearFeedback}
              topOffset={ANDROID_HEADER_HEIGHT + spacing.sm}
            />
            <Animated.View
              pointerEvents={androidHeaderHidden ? 'none' : 'auto'}
              style={[
                styles.androidHeader,
                {
                  backgroundColor: colors.card,
                  borderBottomColor: colors.divider,
                },
                androidHeaderAnimatedStyle,
              ]}
            >
              <Pressable
                hitSlop={8}
                onPress={handleBack}
                accessibilityRole="button"
                accessibilityLabel="返回"
                style={({ pressed }) => [styles.androidBackBtn, pressed && { opacity: 0.65 }]}
              >
                <Ionicons name="arrow-back" size={22} color={colors.textPrimary} />
              </Pressable>
              <Text
                style={[styles.androidHeaderTitle, { color: colors.textPrimary }]}
                numberOfLines={1}
                allowFontScaling={false}
              >
                近期热议
              </Text>
              <Pressable
                hitSlop={8}
                onPress={handleToggleLayoutMode}
                accessibilityRole="button"
                accessibilityLabel={toggleLayoutLabel}
                style={({ pressed }) => [styles.androidActionBtn, pressed && { opacity: 0.65 }]}
              >
                <Ionicons
                  name={isCompactLayout ? 'image-outline' : 'list-outline'}
                  size={21}
                  color={colors.textPrimary}
                />
              </Pressable>
            </Animated.View>
          </View>
        </>
      ) : (
        <>
          {list}
          <RefreshFeedbackPill
            feedback={feedback}
            onHidden={clearFeedback}
            topOffset={insets.top + IOS_NAV_BAR_ESTIMATED_HEIGHT + spacing.sm}
          />
          {useFrostedIosHeader ? (
            <TopicHeaderBackdrop
              visibility={headerBackdropVisibility}
              isDark={colors.isDark}
              surfaceColor={colors.card}
              height={insets.top + IOS_NAV_BAR_ESTIMATED_HEIGHT + HEADER_BACKDROP_FEATHER_TAIL}
            />
          ) : null}
        </>
      )}
    </SafeScreen>
  );
}

const styles = StyleSheet.create({
  iosHeaderTitleWrap: {
    maxWidth: '100%',
    justifyContent: 'center',
  },
  iosHeaderTitle: {
    fontSize: 17,
    fontWeight: '600',
    lineHeight: 22,
    textAlign: 'center',
  },
  androidContainer: {
    flex: 1,
    overflow: 'hidden',
  },
  androidHeader: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: ANDROID_HEADER_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.sm,
    gap: spacing.xs,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  androidBackBtn: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  androidActionBtn: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  androidHeaderTitle: {
    flex: 1,
    fontSize: 18,
    fontWeight: '600',
    lineHeight: 22,
  },
  singleListContent: {
    paddingTop: spacing.md,
  },
  gridListContent: {
    paddingTop: spacing.md,
    paddingHorizontal: GRID_OUTER_INSET,
  },
  gridColumnWrapper: {
    columnGap: GRID_COLUMN_GAP,
    rowGap: GRID_ROW_GAP,
  },
  compactGridColumnWrapper: {
    columnGap: 8,
    rowGap: 6,
  },
  gridSkeletonOffset: {
    marginHorizontal: -GRID_OUTER_INSET,
  },
});
