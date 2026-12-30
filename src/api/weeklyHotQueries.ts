import {
  infiniteQueryOptions,
  noop,
  onlineManager,
  type InfiniteData,
  type QueryClient,
} from '@tanstack/react-query';

import { QUERY_STALE_TIME, WEEKLY_HOT_DEFAULT_LIMIT } from '@/api/config';
import { v2exKeys } from '@/api/queryKeys';
import { refreshFirstPage, type RefreshFirstPageResult } from '@/api/readingQueries';
import { withRequestDebugSource } from '@/api/requestDebugLogger';
import type { WeeklyHotTopicsPage } from '@/api/types';
import { clampWeeklyHotLimit, v2pal } from '@/api/v2pal';
import {
  loadWeeklyHotPageWithCache,
  peekWeeklyHotMemoryCache,
  readWeeklyHotDiskCache,
  WEEKLY_HOT_FRESH_TTL_MS,
} from '@/utils/weeklyHotCache';

const WEEKLY_HOT_MEMORY_GC_TIME_MS = 24 * 60 * 60 * 1000;
const DEFAULT_PREFETCH_COVER_LIMIT = 6;

function buildInfiniteData(
  pages: readonly WeeklyHotTopicsPage[],
): InfiniteData<WeeklyHotTopicsPage, number> {
  return {
    pages: [...pages],
    pageParams: pages.map((p) => p.page),
  };
}

export function weeklyHotOptions(limit = WEEKLY_HOT_DEFAULT_LIMIT, options?: { force?: boolean }) {
  const safeLimit = clampWeeklyHotLimit(limit);
  const queryKey = v2exKeys.hotWeekly(safeLimit);

  return infiniteQueryOptions<
    WeeklyHotTopicsPage,
    Error,
    InfiniteData<WeeklyHotTopicsPage, number>,
    typeof queryKey,
    number
  >({
    queryKey,
    queryFn: ({ pageParam, client }) => {
      const existing = client.getQueryData<InfiniteData<WeeklyHotTopicsPage, number>>(queryKey);
      const force = Boolean(options?.force) || (pageParam === 1 && Boolean(existing?.pages.length));

      return withRequestDebugSource(
        'WeeklyHot',
        () =>
          loadWeeklyHotPageWithCache(
            pageParam,
            safeLimit,
            () => v2pal.hot.weekly(pageParam, safeLimit),
            {
              force,
              onRevalidated: (freshPage, savedAt) => {
                client.setQueryData<InfiniteData<WeeklyHotTopicsPage, number>>(
                  queryKey,
                  (prev) =>
                    prev && prev.pages.length > 1 ? prev : { pages: [freshPage], pageParams: [1] },
                  { updatedAt: savedAt },
                );
              },
            },
          ),
        { onlyIfUnset: true },
      );
    },
    initialPageParam: 1,
    getNextPageParam: (lastPage) =>
      lastPage.hasMore && lastPage.nextPage !== null ? lastPage.nextPage : undefined,
    staleTime: QUERY_STALE_TIME.WEEKLY_HOT,
    gcTime: WEEKLY_HOT_MEMORY_GC_TIME_MS,
    initialData: () => {
      const mem = peekWeeklyHotMemoryCache(safeLimit);
      if (!mem || mem.pages.length === 0) return undefined;
      const pages = mem.isFresh ? mem.pages : [mem.pages[0]];
      return buildInfiniteData(pages);
    },
    initialDataUpdatedAt: () => peekWeeklyHotMemoryCache(safeLimit)?.savedAt,
  });
}

export function refreshWeeklyHotFirstPage(
  queryClient: QueryClient,
  limit = WEEKLY_HOT_DEFAULT_LIMIT,
): Promise<RefreshFirstPageResult<WeeklyHotTopicsPage, number>> {
  const safeLimit = clampWeeklyHotLimit(limit);
  return refreshFirstPage(queryClient, weeklyHotOptions(safeLimit, { force: true }));
}

export function weeklyHotRankingOptions(limit = WEEKLY_HOT_DEFAULT_LIMIT) {
  const safeLimit = clampWeeklyHotLimit(limit);
  const queryKey = v2exKeys.hotWeeklyRanking(safeLimit);

  return infiniteQueryOptions<
    WeeklyHotTopicsPage,
    Error,
    InfiniteData<WeeklyHotTopicsPage, number>,
    typeof queryKey,
    number
  >({
    queryKey,
    queryFn: ({ pageParam }) =>
      withRequestDebugSource(
        'WeeklyHotRanking',
        () => v2pal.hot.weeklyRanking(pageParam, safeLimit),
        { onlyIfUnset: true },
      ),
    initialPageParam: 1,
    getNextPageParam: (lastPage) =>
      lastPage.hasMore && lastPage.nextPage !== null ? lastPage.nextPage : undefined,
    staleTime: QUERY_STALE_TIME.WEEKLY_HOT,
    gcTime: WEEKLY_HOT_MEMORY_GC_TIME_MS,
  });
}

export function refreshWeeklyHotRankingFirstPage(
  queryClient: QueryClient,
  limit = WEEKLY_HOT_DEFAULT_LIMIT,
): Promise<RefreshFirstPageResult<WeeklyHotTopicsPage, number>> {
  const safeLimit = clampWeeklyHotLimit(limit);
  return refreshFirstPage(queryClient, weeklyHotRankingOptions(safeLimit));
}

export function monthlyHotRankingOptions(limit = WEEKLY_HOT_DEFAULT_LIMIT) {
  const safeLimit = clampWeeklyHotLimit(limit);
  const queryKey = v2exKeys.hotMonthlyRanking(safeLimit);

  return infiniteQueryOptions<
    WeeklyHotTopicsPage,
    Error,
    InfiniteData<WeeklyHotTopicsPage, number>,
    typeof queryKey,
    number
  >({
    queryKey,
    queryFn: ({ pageParam }) =>
      withRequestDebugSource(
        'MonthlyHotRanking',
        () => v2pal.hot.monthlyRanking(pageParam, safeLimit),
        { onlyIfUnset: true },
      ),
    initialPageParam: 1,
    getNextPageParam: (lastPage) =>
      lastPage.hasMore && lastPage.nextPage !== null ? lastPage.nextPage : undefined,
    staleTime: QUERY_STALE_TIME.WEEKLY_HOT,
    gcTime: WEEKLY_HOT_MEMORY_GC_TIME_MS,
  });
}

export function refreshMonthlyHotRankingFirstPage(
  queryClient: QueryClient,
  limit = WEEKLY_HOT_DEFAULT_LIMIT,
): Promise<RefreshFirstPageResult<WeeklyHotTopicsPage, number>> {
  const safeLimit = clampWeeklyHotLimit(limit);
  return refreshFirstPage(queryClient, monthlyHotRankingOptions(safeLimit));
}

export async function hydrateWeeklyHotQueryFromDisk(
  queryClient: QueryClient,
  limit = WEEKLY_HOT_DEFAULT_LIMIT,
  shouldApply?: () => boolean,
): Promise<WeeklyHotTopicsPage[] | null> {
  const safeLimit = clampWeeklyHotLimit(limit);
  const queryKey = v2exKeys.hotWeekly(safeLimit);
  const existing = queryClient.getQueryData<InfiniteData<WeeklyHotTopicsPage, number>>(queryKey);
  if (existing?.pages.length) {
    return existing.pages;
  }

  const entry = await readWeeklyHotDiskCache(safeLimit);
  if (!entry || entry.pages.length === 0) {
    return null;
  }
  if (shouldApply && !shouldApply()) {
    return null;
  }

  const current = queryClient.getQueryData<InfiniteData<WeeklyHotTopicsPage, number>>(queryKey);
  if (current?.pages.length) {
    return current.pages;
  }

  const pages = entry.isFresh ? entry.pages : [entry.pages[0]];
  queryClient.setQueryData<InfiniteData<WeeklyHotTopicsPage, number>>(
    queryKey,
    buildInfiniteData(pages),
    { updatedAt: entry.savedAt },
  );
  return pages;
}

export function collectWeeklyHotCoverUrls(
  pages: readonly WeeklyHotTopicsPage[] | undefined,
  maxCount = DEFAULT_PREFETCH_COVER_LIMIT,
): string[] {
  const items = pages?.[0]?.items;
  if (!items?.length || maxCount <= 0) return [];

  const urls: string[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    const uri = item.imageUrl?.trim();
    if (!uri || seen.has(uri)) continue;
    seen.add(uri);
    urls.push(uri);
    if (urls.length >= maxCount) break;
  }
  return urls;
}

export function prefetchWeeklyHotTopics(
  queryClient: QueryClient,
  limit = WEEKLY_HOT_DEFAULT_LIMIT,
): WeeklyHotTopicsPage[] | undefined {
  const safeLimit = clampWeeklyHotLimit(limit);
  const queryKey = v2exKeys.hotWeekly(safeLimit);

  let current = queryClient.getQueryData<InfiniteData<WeeklyHotTopicsPage, number>>(queryKey);
  if (!current?.pages.length) {
    const mem = peekWeeklyHotMemoryCache(safeLimit);
    if (mem?.pages.length) {
      const pages = mem.isFresh ? mem.pages : [mem.pages[0]];
      current = buildInfiniteData(pages);
      queryClient.setQueryData<InfiniteData<WeeklyHotTopicsPage, number>>(queryKey, current, {
        updatedAt: mem.savedAt,
      });
    }
  }

  if (current?.pages.length) {
    const state = queryClient.getQueryState(queryKey);
    const isStale =
      !state || state.isInvalidated || Date.now() - state.dataUpdatedAt > WEEKLY_HOT_FRESH_TTL_MS;
    if (isStale && onlineManager.isOnline() && state?.fetchStatus !== 'fetching') {
      void queryClient
        .prefetchInfiniteQuery({
          ...weeklyHotOptions(safeLimit),
          pages: 1,
        })
        .catch(noop);
    }
    return current.pages;
  }

  void hydrateWeeklyHotQueryFromDisk(queryClient, safeLimit)
    .then((hydrated) => {
      const state = queryClient.getQueryState(queryKey);
      const isStale =
        !hydrated ||
        !state ||
        state.isInvalidated ||
        Date.now() - state.dataUpdatedAt > WEEKLY_HOT_FRESH_TTL_MS;
      if (isStale && onlineManager.isOnline() && state?.fetchStatus !== 'fetching') {
        return queryClient.prefetchInfiniteQuery({
          ...weeklyHotOptions(safeLimit),
          pages: 1,
        });
      }
      return undefined;
    })
    .catch(noop);

  return undefined;
}
