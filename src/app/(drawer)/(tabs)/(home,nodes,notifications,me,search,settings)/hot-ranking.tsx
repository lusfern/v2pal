import { type LegendListRef, type ViewToken } from '@legendapp/list/react-native';
import * as Haptics from '@/utils/haptics';
import { Image } from 'expo-image';
import { router, Stack } from 'expo-router';
import React, { startTransition, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  StyleSheet,
  useWindowDimensions,
} from 'react-native';
import { DefaultTabBar, Tabs, type TabBarRenderProps } from 'react-native-collapsible-tab';
import { TabLegendList } from 'react-native-collapsible-tab/legend-list';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  useMonthlyHotRankingTopics,
  useWeeklyHotRankingTopics,
  useWeeklyHotTopics,
  WEEKLY_HOT_DEFAULT_LIMIT,
  type WeeklyHotTopic,
} from '@/api';
import { EmptyState } from '@/components/EmptyState';
import { HeaderToolbar, type ToolbarActionItem } from '@/components/HeaderToolbar';
import { ListFooter } from '@/components/ListFooter';
import { RefreshFeedbackPill } from '@/components/RefreshFeedbackPill';
import { SafeScreen } from '@/components/SafeScreen';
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

const LIST_DRAW_DISTANCE = 450;
const COVER_PREFETCH_AHEAD_COUNT = 8;
const VIEWABILITY_CONFIG = { itemVisiblePercentThreshold: 15 } as const;

type HotTabMode = 'random' | 'ranking' | 'monthly';

const HOT_TABS: readonly { key: HotTabMode; label: string }[] = [
  { key: 'random', label: '随便看看' },
  { key: 'ranking', label: '本周排行' },
  { key: 'monthly', label: '本月排行' },
];

const keyExtractor = (item: WeeklyHotTopic) => String(item.id);

interface HotTopicsTabPanelProps {
  mode: HotTabMode;
  layoutMode: WeeklyHotLayoutMode;
  layoutToggleVersion: number;
  numColumns: number;
  availableWidth: number;
  windowHeight: number;
  bottomInset: number;
  showTopicThumbnails: boolean;
  onOpenTopic: (topic: WeeklyHotTopic) => void;
  onOpenNode: (nodeName: string) => void;
  onOpenMember: (username: string) => void;
}

function HotTopicsTabPanel({
  mode,
  layoutMode,
  layoutToggleVersion,
  numColumns,
  availableWidth,
  windowHeight,
  bottomInset,
  showTopicThumbnails,
  onOpenTopic,
  onOpenNode,
  onOpenMember,
}: HotTopicsTabPanelProps) {
  const { colors } = useAppTheme();
  const viewedStore = useBrowsingHistoryViewedStore();
  const { isTopicHidden, isUserBlocked } = useModeration();

  const isMonthlyMode = mode === 'monthly';
  const isRankingMode = mode === 'ranking' || isMonthlyMode;
  const isGrid = numColumns > 1;
  const isCompactLayout = layoutMode === 'compact';
  const estimatedItemSize = getWeeklyHotEstimatedItemHeight({
    showThumbnail: showTopicThumbnails,
    layoutMode,
    isGrid,
  });

  const listRef = useRef<LegendListRef>(null);
  const firstVisibleTopicIndexRef = useRef(0);
  const scrolledYRef = useRef(0);
  const lastLayoutToggleVersionRef = useRef(layoutToggleVersion);
  const pendingAnchorIndexRef = useRef<number | null>(null);
  const prefetchedCoverUrlsRef = useRef<Set<string>>(new Set());
  const lastPrefetchedEndRef = useRef(0);
  const lastTopicsLengthRef = useRef(0);

  const randomQuery = useWeeklyHotTopics(WEEKLY_HOT_DEFAULT_LIMIT, mode === 'random');
  const rankingQuery = useWeeklyHotRankingTopics(WEEKLY_HOT_DEFAULT_LIMIT, mode === 'ranking');
  const monthlyQuery = useMonthlyHotRankingTopics(WEEKLY_HOT_DEFAULT_LIMIT, isMonthlyMode);
  const activeQuery = isMonthlyMode ? monthlyQuery : mode === 'ranking' ? rankingQuery : randomQuery;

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
  } = activeQuery;

  const { refreshControl, feedback, clearFeedback } = usePullToRefresh({
    onRefresh: refetch,
    getItemIds: () => extractQueryDataIds(data),
    shouldIgnoreNewKey: (key) => typeof key === 'number' && viewedStore.isViewed(key),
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
    if (layoutToggleVersion === lastLayoutToggleVersionRef.current) return;
    lastLayoutToggleVersionRef.current = layoutToggleVersion;
    pendingAnchorIndexRef.current =
      scrolledYRef.current > 24 && firstVisibleTopicIndexRef.current > 0
        ? firstVisibleTopicIndexRef.current
        : null;
  }, [layoutToggleVersion]);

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

  const handleScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { contentOffset, layoutMeasurement } = event.nativeEvent;
      const scrolledY = Math.max(0, contentOffset.y);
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
    },
    [estimatedItemSize, numColumns, prefetchCoversInRange, showTopicThumbnails, topics.length],
  );

  const handleScrollToTop = useCallback(() => {
    scrolledYRef.current = 0;
    firstVisibleTopicIndexRef.current = 0;
    pendingAnchorIndexRef.current = null;
  }, []);

  const windowDays = data?.pages[0]?.windowDays ?? (isMonthlyMode ? 30 : 7);
  const loadingAccessibilityLabel = isMonthlyMode
    ? '正在加载本月热议排行'
    : isRankingMode
      ? '正在加载本周热议排行'
      : '正在加载近期热议';
  const emptyTitle = isMonthlyMode
    ? '暂无本月热议排行'
    : isRankingMode
      ? '暂无本周热议排行'
      : '暂无近期热议';
  const showSkeleton = (isLoading || isRefetching) && topics.length === 0;

  return (
    <>
      <TabLegendList
        ref={listRef}
        key={`weekly-hot-${mode}-cols-${numColumns}`}
        data={topics}
        extraData={`${mode}:${layoutMode}:${showTopicThumbnails ? 1 : 0}`}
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
        onScroll={handleScroll}
        onScrollToTop={handleScrollToTop}
        scrollEventThrottle={16}
        style={{ flex: 1, backgroundColor: colors.canvas }}
        contentContainerStyle={[
          isGrid ? styles.gridListContent : styles.singleListContent,
          { paddingBottom: bottomInset + spacing.xl },
        ]}
        refreshControl={refreshControl}
        renderItem={({ item }) => (
          <WeeklyHotTopicCard
            topic={item}
            showThumbnail={showTopicThumbnails}
            showRank={isRankingMode}
            layoutMode={layoutMode}
            inGrid={isGrid}
            onPress={onOpenTopic}
            onPressNode={onOpenNode}
            onPressMember={onOpenMember}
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
              accessibilityLabel={loadingAccessibilityLabel}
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
            <EmptyState
              icon={isRankingMode ? 'trophy-outline' : 'flame-outline'}
              title={emptyTitle}
              description="稍后下拉刷新试试"
            />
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
                accessibilityLabel={isRankingMode ? '正在加载更多排行' : '正在加载更多热议'}
              />
            }
            actionLabel={isFetchNextPageError ? '加载更多失败，点击重试' : undefined}
            onAction={
              isFetchNextPageError ? () => void fetchNextPage({ cancelRefetch: false }) : undefined
            }
            endLabel={
              isRankingMode
                ? `已展示过去 ${windowDays} 天的全部热议排行`
                : `已展示过去 ${windowDays} 天的全部热议主题`
            }
          />
        }
      />
      <RefreshFeedbackPill feedback={feedback} onHidden={clearFeedback} followCollapsibleHeader />
    </>
  );
}

export default function WeeklyHotRankingScreen() {
  const { colors } = useAppTheme();
  const { enabled: showTopicThumbnails } = useImageService();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const appearanceCloudRevision = useCloudRevision('appearance');

  const [layoutMode, setLayoutMode] = useState<WeeklyHotLayoutMode>(
    DEFAULT_WEEKLY_HOT_LAYOUT_MODE,
  );
  const [layoutToggleVersion, setLayoutToggleVersion] = useState(0);
  const layoutModeMutationVersionRef = useRef(0);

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
    layoutModeMutationVersionRef.current += 1;
    startTransition(() => {
      setLayoutToggleVersion((v) => v + 1);
      setLayoutMode((prev) => {
        const next = toggleWeeklyHotLayoutMode(prev);
        void setPrefItem(STORAGE_KEYS.WEEKLY_HOT_LAYOUT_MODE, next);
        return next;
      });
    });
  }, []);

  const availableWidth = Math.max(0, windowWidth - insets.left - insets.right);
  const numColumns = resolveWeeklyHotGridColumns(availableWidth, layoutMode);
  const isCompactLayout = layoutMode === 'compact';
  const toggleLayoutLabel = isCompactLayout ? '切换为大图模式' : '切换为小图模式';

  const handleOpenTopic = useOpenTopic();

  const handleOpenNode = useCallback((nodeName: string) => {
    router.push({ pathname: '/node/[name]', params: { name: nodeName } });
  }, []);

  const handleOpenMember = useCallback((username: string) => {
    router.push({ pathname: '/member/[username]', params: { username } });
  }, []);

  const headerToolbarItems = useMemo<ToolbarActionItem[]>(
    () => [
      {
        key: 'toggle-layout',
        label: isCompactLayout ? '大图' : '小图',
        sfIcon: isCompactLayout ? 'rectangle.grid.1x2' : 'list.bullet.rectangle',
        androidIcon: isCompactLayout ? 'image-outline' : 'list-outline',
        accessibilityLabel: toggleLayoutLabel,
        onPress: handleToggleLayoutMode,
      },
    ],
    [handleToggleLayoutMode, isCompactLayout, toggleLayoutLabel],
  );

  const renderTabBar = useCallback(
    (props: TabBarRenderProps) => (
      <DefaultTabBar
        {...props}
        scrollable={false}
        activeColor={colors.brand}
        inactiveColor={colors.textSecondary}
        indicatorColor={colors.brand}
        indicatorStyle={styles.tabIndicator}
        style={[
          styles.tabBar,
          {
            backgroundColor: colors.card,
            borderBottomColor: colors.divider,
          },
        ]}
        labelStyle={styles.tabLabel}
      />
    ),
    [colors.brand, colors.card, colors.divider, colors.textSecondary],
  );

  return (
    <SafeScreen fullWidth>
      <Stack.Screen
        options={{
          title: '近期热议',
          headerBackButtonDisplayMode: 'minimal',
        }}
      />
      <HeaderToolbar placement="right" items={headerToolbarItems} />

      <Tabs.Container
        lazy
        renderTabBar={renderTabBar}
        headerBackgroundColor={colors.card}
        headerContainerStyle={[styles.headerContainer, { backgroundColor: colors.card }]}
        onTabChange={() => {
          void Haptics.selectionAsync();
        }}
      >
        {HOT_TABS.map((tab) => (
          <Tabs.Tab key={tab.key} name={tab.key} label={tab.label}>
            <HotTopicsTabPanel
              mode={tab.key}
              layoutMode={layoutMode}
              layoutToggleVersion={layoutToggleVersion}
              numColumns={numColumns}
              availableWidth={availableWidth}
              windowHeight={windowHeight}
              bottomInset={insets.bottom}
              showTopicThumbnails={showTopicThumbnails}
              onOpenTopic={handleOpenTopic}
              onOpenNode={handleOpenNode}
              onOpenMember={handleOpenMember}
            />
          </Tabs.Tab>
        ))}
      </Tabs.Container>
    </SafeScreen>
  );
}

const styles = StyleSheet.create({
  headerContainer: {
    shadowOpacity: 0,
    elevation: 0,
  },
  tabBar: {
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  tabIndicator: {
    height: 2.5,
    borderRadius: 2,
  },
  tabLabel: {
    fontSize: 14,
    fontWeight: '600',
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
