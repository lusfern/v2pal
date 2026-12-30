import { useCallback, useMemo } from 'react';
import {
  useInfiniteQuery,
  useQuery,
  useQueryClient,
  type InfiniteData,
} from '@tanstack/react-query';

import { mergeHotTopics, search } from '@/api/api';
import { QUERY_STALE_TIME, WEEKLY_HOT_DEFAULT_LIMIT } from '@/api/config';
import { v2exKeys } from '@/api/queryKeys';
import { feedOptions, hotApiOptions, hotWebOptions, refreshFirstPage } from '@/api/readingQueries';
import type { PaginatedResult, TopicSummary } from '@/api/types';
import { clampWeeklyHotLimit } from '@/api/v2pal';
import {
  monthlyHotRankingOptions,
  refreshMonthlyHotRankingFirstPage,
  refreshWeeklyHotFirstPage,
  refreshWeeklyHotRankingFirstPage,
  weeklyHotOptions,
  weeklyHotRankingOptions,
} from '@/api/weeklyHotQueries';
import type { SearchSortMode } from '@/api/web';
import { useAuth } from '@/store/AuthProvider';
import { useAppTheme } from '@/theme/ThemeProvider';
import { SNAPSHOT_STALE_UPDATED_AT } from '@/utils/homeSnapshotCache';

const shouldRefetchWhenAutoPromptOn = (query: { state: { dataUpdatedAt: number } }) =>
  query.state.dataUpdatedAt !== SNAPSHOT_STALE_UPDATED_AT;

const shouldRefetchWhenManualOnly = (query: { state: { data: unknown } }) =>
  query.state.data === undefined;

export interface TopicsFeedQueryResult {
  data: InfiniteData<PaginatedResult<TopicSummary>> | undefined;
  isLoading: boolean;
  isFetching: boolean;
  isRefetching: boolean;
  isFetchingNextPage: boolean;
  hasNextPage: boolean;
  error: Error | null;
  refetch: () => Promise<unknown>;
  fetchNextPage: (options?: { cancelRefetch?: boolean }) => Promise<unknown>;
}

/** 仅获取今日热议官方 API v1（用于顶部轮播、搜索热帖与桌面小组件） */
export function useHotTopicsApi(enabled = true, subscribed = true) {
  const { isHydrated } = useAuth();
  const { homeFeedUpdatePrompt } = useAppTheme();
  return useQuery({
    ...hotApiOptions,
    enabled: isHydrated && enabled,
    subscribed,
    refetchOnMount: homeFeedUpdatePrompt
      ? shouldRefetchWhenAutoPromptOn
      : shouldRefetchWhenManualOnly,
  });
}

/** 获取网页端「最热」标签页 HTML 列表（/?tab=hot） */
export function useHotTopicsWeb(enabled = true, subscribed = true) {
  const { isHydrated, webSession } = useAuth();
  const { homeFeedUpdatePrompt } = useAppTheme();
  return useQuery({
    ...hotWebOptions(webSession?.username),
    enabled: isHydrated && enabled,
    subscribed,
    refetchOnMount: homeFeedUpdatePrompt
      ? shouldRefetchWhenAutoPromptOn
      : shouldRefetchWhenManualOnly,
  });
}

/** 获取 V2Pal 按周热门榜单（分页无限滚动，支持本地持久化缓存与单页强制刷新） */
export function useWeeklyHotTopics(limit = WEEKLY_HOT_DEFAULT_LIMIT, enabled = true) {
  const queryClient = useQueryClient();
  const safeLimit = clampWeeklyHotLimit(limit);
  const options = useMemo(() => weeklyHotOptions(safeLimit), [safeLimit]);
  const query = useInfiniteQuery({
    ...options,
    enabled,
  });

  const refetch = useCallback(
    () => refreshWeeklyHotFirstPage(queryClient, safeLimit),
    [queryClient, safeLimit],
  );

  return useMemo(
    () =>
      new Proxy(query, {
        get(target, prop) {
          if (prop === 'refetch') {
            return refetch;
          }
          return Reflect.get(target, prop, target);
        },
      }) as Omit<typeof query, 'refetch'> & { refetch: typeof refetch },
    [query, refetch],
  );
}

/** 获取 V2Pal 本周最热排行（/api/hot/weekly，分页无限滚动，支持单页强制刷新） */
export function useWeeklyHotRankingTopics(limit = WEEKLY_HOT_DEFAULT_LIMIT, enabled = true) {
  const queryClient = useQueryClient();
  const safeLimit = clampWeeklyHotLimit(limit);
  const options = useMemo(() => weeklyHotRankingOptions(safeLimit), [safeLimit]);
  const query = useInfiniteQuery({
    ...options,
    enabled,
  });

  const refetch = useCallback(
    () => refreshWeeklyHotRankingFirstPage(queryClient, safeLimit),
    [queryClient, safeLimit],
  );

  return useMemo(
    () =>
      new Proxy(query, {
        get(target, prop) {
          if (prop === 'refetch') {
            return refetch;
          }
          return Reflect.get(target, prop, target);
        },
      }) as Omit<typeof query, 'refetch'> & { refetch: typeof refetch },
    [query, refetch],
  );
}

/** 获取 V2Pal 本月最热排行（/api/hot/monthly，分页无限滚动，支持单页强制刷新） */
export function useMonthlyHotRankingTopics(limit = WEEKLY_HOT_DEFAULT_LIMIT, enabled = true) {
  const queryClient = useQueryClient();
  const safeLimit = clampWeeklyHotLimit(limit);
  const options = useMemo(() => monthlyHotRankingOptions(safeLimit), [safeLimit]);
  const query = useInfiniteQuery({
    ...options,
    enabled,
  });

  const refetch = useCallback(
    () => refreshMonthlyHotRankingFirstPage(queryClient, safeLimit),
    [queryClient, safeLimit],
  );

  return useMemo(
    () =>
      new Proxy(query, {
        get(target, prop) {
          if (prop === 'refetch') {
            return refetch;
          }
          return Reflect.get(target, prop, target);
        },
      }) as Omit<typeof query, 'refetch'> & { refetch: typeof refetch },
    [query, refetch],
  );
}

export function useTopicsFeed(feedKey: string): TopicsFeedQueryResult {
  const queryClient = useQueryClient();
  const { hasToken, isHydrated, accountKey, webSession } = useAuth();
  const { homeFeedUpdatePrompt } = useAppTheme();
  const isHotFeed = feedKey === 'hot' || feedKey === 'tab:hot';
  const standardFeedOpts = useMemo(
    () => feedOptions(feedKey, { hasToken, accountKey }, webSession?.username),
    [accountKey, feedKey, hasToken, webSession?.username],
  );
  const standardFeed = useInfiniteQuery({
    ...standardFeedOpts,
    enabled: isHydrated && !isHotFeed,
    subscribed: !isHotFeed,
    refetchOnMount: homeFeedUpdatePrompt
      ? shouldRefetchWhenAutoPromptOn
      : shouldRefetchWhenManualOnly,
  });
  const refetchStandardFeed = useCallback(
    () => refreshFirstPage(queryClient, standardFeedOpts),
    [queryClient, standardFeedOpts],
  );

  const hotApiQuery = useHotTopicsApi(isHotFeed, isHotFeed);
  const hotWebQuery = useHotTopicsWeb(isHotFeed, isHotFeed);

  const mergedHotData = useMemo<InfiniteData<PaginatedResult<TopicSummary>> | undefined>(() => {
    if (!isHotFeed) return undefined;
    if (!hotApiQuery.data && !hotWebQuery.data) return undefined;

    const apiItems = hotApiQuery.data?.items ?? [];
    const webItems = hotWebQuery.data?.items ?? [];
    const items = mergeHotTopics(apiItems, webItems);

    return {
      pages: [
        {
          items,
          page: 1,
          hasMore: false,
          source: apiItems.length > 0 ? 'v1' : 'web',
        },
      ],
      pageParams: [1],
    };
  }, [hotApiQuery.data, hotWebQuery.data, isHotFeed]);

  const { refetch: refetchHotApi } = hotApiQuery;
  const { refetch: refetchHotWeb } = hotWebQuery;

  const refetchHot = useCallback(async () => {
    const webPromise = refetchHotWeb();
    const apiResult = await refetchHotApi();
    if (!apiResult.data?.items?.length) {
      await webPromise;
    } else {
      void webPromise;
    }
  }, [refetchHotApi, refetchHotWeb]);

  const noopFetchNextPage = useCallback(async () => undefined, []);

  if (!isHotFeed) {
    return {
      data: standardFeed.data,
      isLoading: standardFeed.isLoading || (!isHydrated && !standardFeed.data),
      isFetching: standardFeed.isFetching,
      isRefetching: standardFeed.isRefetching,
      isFetchingNextPage: standardFeed.isFetchingNextPage,
      hasNextPage: Boolean(standardFeed.hasNextPage),
      error: standardFeed.error,
      refetch: refetchStandardFeed,
      fetchNextPage: standardFeed.fetchNextPage,
    };
  }

  const hasApiItems = (hotApiQuery.data?.items.length ?? 0) > 0;
  const hasAnyItems = (mergedHotData?.pages[0]?.items.length ?? 0) > 0;

  return {
    data: mergedHotData,
    isLoading: hasAnyItems ? false : !isHydrated || hotApiQuery.isLoading || hotWebQuery.isLoading,
    isFetching: hotApiQuery.isFetching || hotWebQuery.isFetching,
    isRefetching: hotApiQuery.isRefetching || (!hasApiItems && hotWebQuery.isRefetching),
    isFetchingNextPage: hasApiItems && hotWebQuery.isLoading && !hotApiQuery.isRefetching,
    hasNextPage: false,
    error: hasAnyItems ? null : (hotApiQuery.error ?? hotWebQuery.error ?? null),
    refetch: refetchHot,
    fetchNextPage: noopFetchNextPage,
  };
}

export function useSearchTopics(query: string, sort: SearchSortMode = 'sumup') {
  const trimmed = query.trim();
  return useInfiniteQuery({
    queryKey: v2exKeys.searchTopics(trimmed, sort),
    queryFn: ({ pageParam }) => search.topics(trimmed, pageParam, sort),
    initialPageParam: 1,
    getNextPageParam: (lastPage) => (lastPage.hasMore ? lastPage.page + 1 : undefined),
    enabled: trimmed.length > 0,
    staleTime: QUERY_STALE_TIME.FEED,
  });
}
