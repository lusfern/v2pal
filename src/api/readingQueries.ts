import {
  infiniteQueryOptions,
  noop,
  onlineManager,
  queryOptions,
  type FetchInfiniteQueryOptions,
  type InfiniteData,
  type QueryClient,
  type QueryKey,
} from '@tanstack/react-query';

import { nextReadPage, nodes, notifications, topics, type ReadPage } from '@/api/api';
import { QUERY_STALE_TIME } from '@/api/config';
import { v2exKeys } from '@/api/queryKeys';
import { withRequestDebugSource } from '@/api/requestDebugLogger';
import {
  estimateLatestReplyPage,
  normalizePageRepliesFloors,
  prevReadPageForLatest,
  resolveClampedWebReplyPage,
  type LatestReadPage,
  type ReplySortOrder,
} from '@/api/replySortUtils';
import type {
  NodeSummary,
  NotificationItem,
  PaginatedResult,
  Reply,
  TopicDetail,
  TopicSummary,
} from '@/api/types';

export interface ReadScope {
  hasToken: boolean;
  accountKey: string;
  webUsername?: string;
}

export function topicOptions(
  client: QueryClient,
  topicId: number,
  { hasToken, accountKey }: ReadScope,
) {
  return queryOptions({
    queryKey: v2exKeys.topic(topicId, hasToken, accountKey),
    queryFn: () => topics.get(topicId),
    placeholderData: () =>
      client.getQueryData<TopicSummary>(v2exKeys.topicPreview(topicId, hasToken, accountKey)),
    staleTime: QUERY_STALE_TIME.TOPIC_DETAIL,
  });
}

export function replyOptions(
  topicId: number,
  { hasToken, accountKey, webUsername }: ReadScope,
) {
  return infiniteQueryOptions({
    queryKey: v2exKeys.topicReplies(topicId, hasToken, accountKey, webUsername),
    queryFn: async ({ pageParam, client, queryKey }) => {
      const result = await topics.replies(topicId, pageParam, () => {
        const detail = client.getQueryData<TopicDetail>(
          v2exKeys.topic(topicId, hasToken, accountKey),
        );
        const previous = client.getQueryData<InfiniteData<PaginatedResult<Reply>>>(queryKey);
        return (detail?.replies ?? previous?.pages[0]?.items.length ?? 0) > 0;
      });
      if (pageParam === 1 && result.source === 'web' && result.replyThreadStyle && webUsername) {
        client.setQueryData(v2exKeys.replyThreadStyle(webUsername), result.replyThreadStyle);
      }
      return {
        ...result,
        items: normalizePageRepliesFloors(result),
      };
    },
    initialPageParam: 1 as ReadPage,
    getNextPageParam: (lastPage) => nextReadPage(lastPage, hasToken),
    staleTime: QUERY_STALE_TIME.REPLIES,
  });
}

export function latestReplyOptions(
  topicId: number,
  { hasToken, accountKey, webUsername }: ReadScope,
) {
  return infiniteQueryOptions({
    queryKey: v2exKeys.topicRepliesLatest(topicId, hasToken, accountKey, webUsername),
    queryFn: async ({ pageParam, client, queryKey }) => {
      const detailKey = v2exKeys.topic(topicId, hasToken, accountKey);
      const previewKey = v2exKeys.topicPreview(topicId, hasToken, accountKey);
      const defaultRepliesKey = v2exKeys.topicReplies(topicId, hasToken, accountKey, webUsername);

      const expectReplies = () => {
        const detail = client.getQueryData<TopicDetail>(detailKey);
        const preview = client.getQueryData<TopicSummary>(previewKey);
        const previous = client.getQueryData<InfiniteData<PaginatedResult<Reply>>>(queryKey);
        const defaultData =
          client.getQueryData<InfiniteData<PaginatedResult<Reply>>>(defaultRepliesKey);
        return (
          (detail?.replies ??
            preview?.replies ??
            previous?.pages[0]?.items.length ??
            defaultData?.pages[0]?.items.length ??
            0) > 0
        );
      };

      const fetchNormalized = async (
        target: ReadPage,
      ): Promise<PaginatedResult<Reply>> => {
        const res = await topics.replies(topicId, target, expectReplies);
        return {
          ...res,
          items: normalizePageRepliesFloors(res),
        };
      };

      if (pageParam.kind === 'page') {
        const result = await fetchNormalized({ page: pageParam.page, source: pageParam.source });
        if (result.page === 1 && result.source === 'web' && result.replyThreadStyle && webUsername) {
          client.setQueryData(v2exKeys.replyThreadStyle(webUsername), result.replyThreadStyle);
        }
        return result;
      }

      // `latest-head`: resolve the newest page using known reply count + active source.
      let detail = client.getQueryData<TopicDetail>(detailKey);
      const preview = client.getQueryData<TopicSummary>(previewKey);
      const defaultData =
        client.getQueryData<InfiniteData<PaginatedResult<Reply>>>(defaultRepliesKey);
      const knownSource = defaultData?.pages[0]?.source;
      const isGuest = !webUsername && !hasToken;

      const defaultLoadedCount =
        defaultData?.pages.reduce((sum, p) => sum + p.items.length, 0) ?? 0;
      let knownTotal = Math.max(detail?.replies ?? 0, preview?.replies ?? 0, defaultLoadedCount);

      // Cold-open (e.g. deep link / notification) without cached detail/preview: await the
      // deduplicated topic detail query first so we jump straight to the actual last page.
      if (knownTotal === 0 && !isGuest) {
        try {
          detail = await client.fetchQuery(
            topicOptions(client, topicId, { hasToken, accountKey, webUsername }),
          );
          knownTotal = Math.max(detail?.replies ?? 0, defaultLoadedCount);
        } catch {
          // Proceed with page 1 fallback if detail fetch fails
        }
      }

      const targetSource = knownSource ?? (webUsername ? 'web' : hasToken ? 'v2' : 'v1');
      const estimatedLastPage = estimateLatestReplyPage(knownTotal, targetSource);

      let result: PaginatedResult<Reply>;
      if (estimatedLastPage <= 1 || targetSource === 'v1' || (isGuest && knownSource !== 'web')) {
        result = await fetchNormalized(1);
      } else {
        result = await fetchNormalized({ page: estimatedLastPage, source: targetSource });
      }
      result = resolveClampedWebReplyPage(result);

      // If new replies spilled over into a later page while cached total was stale, step forward.
      let forwardSteps = 0;
      const MAX_FORWARD_STEPS = 10;
      while (result.hasMore && result.source !== 'v1' && forwardSteps < MAX_FORWARD_STEPS) {
        forwardSteps += 1;
        try {
          const prevLastId = result.items[result.items.length - 1]?.id;
          const next = resolveClampedWebReplyPage(
            await fetchNormalized({
              page: result.page + 1,
              source: result.source,
            }),
          );
          if (next.items.length === 0) {
            break;
          }
          const nextLastId = next.items[next.items.length - 1]?.id;
          if (prevLastId !== undefined && nextLastId === prevLastId) {
            break;
          }
          result = next;
        } catch {
          break;
        }
      }

      // If deleted replies made the estimated page empty, step back to the actual last non-empty page.
      let backwardSteps = 0;
      while (
        result.items.length === 0 &&
        result.page > 1 &&
        result.source !== 'v1' &&
        backwardSteps < 2
      ) {
        backwardSteps += 1;
        try {
          result = await fetchNormalized({
            page: result.page - 1,
            source: result.source,
          });
        } catch {
          break;
        }
      }

      if (result.page === 1 && result.source === 'web' && result.replyThreadStyle && webUsername) {
        client.setQueryData(v2exKeys.replyThreadStyle(webUsername), result.replyThreadStyle);
      }

      return result;
    },
    initialPageParam: { kind: 'latest-head' } as LatestReadPage,
    getNextPageParam: (lastPage) => prevReadPageForLatest(lastPage),
    staleTime: QUERY_STALE_TIME.REPLIES,
  });
}

// 只在确认打开主题时调用。摘要单独存放，不能让详情查询误判正文和附言已经加载。
export function prefetchTopic(
  client: QueryClient,
  topic: TopicSummary | number,
  scope: ReadScope,
  sortOrder: ReplySortOrder = 'default',
  options?: { skipReplies?: boolean },
) {
  const id = typeof topic === 'number' ? topic : topic.id;
  if (!Number.isSafeInteger(id) || id <= 0) return;

  const detail = topicOptions(client, id, scope);
  if (typeof topic !== 'number' && !client.getQueryData(detail.queryKey)) {
    client.setQueryData(v2exKeys.topicPreview(id, scope.hasToken, scope.accountKey), topic);
  }
  if (!onlineManager.isOnline()) return;
  void client.query(detail).catch(noop);
  if (options?.skipReplies) return;

  // 已有多页时交给详情页处理刷新，避免预取重拉所有页或截断已有回复。
  if (sortOrder === 'latest') {
    const latestReplies = latestReplyOptions(id, scope);
    if (!client.getQueryData(latestReplies.queryKey)) {
      void client.infiniteQuery({ ...latestReplies, pages: 1 }).catch(noop);
    }
    return;
  }
  const replies = replyOptions(id, scope);
  if (!client.getQueryData(replies.queryKey)) {
    void client.infiniteQuery({ ...replies, pages: 1 }).catch(noop);
  }
}

export const hotApiOptions = queryOptions({
  queryKey: v2exKeys.hotApi(),
  queryFn: () => topics.hot(),
  staleTime: QUERY_STALE_TIME.FEED,
});

export function hotWebOptions(webUsername?: string) {
  return queryOptions({
    queryKey: [...v2exKeys.hotWeb(), webUsername] as const,
    queryFn: () => topics.hotWeb(),
    staleTime: QUERY_STALE_TIME.FEED,
    retry: false,
  });
}

export interface RefreshFirstPageResult<T, TPageParam = unknown> {
  data: InfiniteData<T, TPageParam> | undefined;
  isError: boolean;
  error: Error | null;
  isPaused: boolean;
}

export async function refreshFirstPage<
  T,
  TQueryKey extends QueryKey = QueryKey,
  TPageParam = ReadPage,
>(
  queryClient: QueryClient,
  options: FetchInfiniteQueryOptions<T, Error, T, TQueryKey, TPageParam>,
  config?: { reuseInFlight?: boolean },
): Promise<RefreshFirstPageResult<T, TPageParam>> {
  if (!onlineManager.isOnline()) {
    return {
      data: queryClient.getQueryData<InfiniteData<T, TPageParam>>(options.queryKey),
      isError: false,
      error: null,
      isPaused: true,
    };
  }

  const state = queryClient.getQueryState(options.queryKey);
  const isFetching = state?.fetchStatus === 'fetching';
  const isFetchingMore = Boolean(
    (state?.fetchMeta as { fetchMore?: unknown } | null)?.fetchMore,
  );
  if (isFetching && (!config?.reuseInFlight || isFetchingMore)) {
    await queryClient.cancelQueries({ queryKey: options.queryKey });
  }

  try {
    const data = await queryClient.fetchInfiniteQuery<
      T,
      Error,
      T,
      TQueryKey,
      TPageParam
    >({
      ...options,
      pages: 1,
      staleTime: 0,
    });
    return {
      data,
      isError: false,
      error: null,
      isPaused: false,
    };
  } catch (err) {
    return {
      data: queryClient.getQueryData<InfiniteData<T, TPageParam>>(options.queryKey),
      isError: true,
      error: err instanceof Error ? err : new Error(String(err)),
      isPaused: false,
    };
  }
}

export function nodeDetailOptions(
  client: QueryClient,
  node: NodeSummary | string,
  { hasToken, accountKey, webUsername }: ReadScope,
) {
  const name = typeof node === 'string' ? node : node.name;
  return queryOptions({
    queryKey: v2exKeys.nodeDetail(name, hasToken, accountKey),
    queryFn: () => nodes.get(name),
    initialData: () => {
      if (typeof node !== 'string') return node;
      // 搜索、帖子等入口只传节点名，直接复用已加载的列表。
      const lower = name.toLowerCase();
      const matches = (item: NodeSummary) => item.name.toLowerCase() === lower;
      return (
        client.getQueryData<NodeSummary[]>(v2exKeys.allNodes())?.find(matches) ??
        (webUsername
          ? client.getQueryData<NodeSummary[]>(v2exKeys.favoriteNodes())?.find(matches)
          : undefined)
      );
    },
    // 列表摘要可立即展示，但不能阻止首次请求完整详情。
    initialDataUpdatedAt: 0,
    staleTime: QUERY_STALE_TIME.NODE,
  });
}

export function nodeTopicsOptions(nodeName: string, { hasToken, accountKey }: ReadScope) {
  return infiniteQueryOptions({
    queryKey: v2exKeys.nodeTopics(nodeName, hasToken, accountKey),
    queryFn: ({ pageParam, client, queryKey }) =>
      nodes.topics(
        nodeName,
        pageParam,
        Boolean(
          client.getQueryData<InfiniteData<PaginatedResult<TopicSummary>>>(queryKey)?.pages[0]
            ?.items.length,
        ),
      ),
    initialPageParam: 1 as ReadPage,
    // 节点列表已直接走 API v2 或网页分页，不再经由 API v1。
    getNextPageParam: (lastPage) => nextReadPage(lastPage),
    staleTime: QUERY_STALE_TIME.FEED,
  });
}

export function notificationsOptions() {
  return infiniteQueryOptions({
    queryKey: v2exKeys.notifications(),
    queryFn: ({ pageParam }) =>
      withRequestDebugSource('Notifications', () => notifications.list(pageParam), {
        onlyIfUnset: true,
      }),
    initialPageParam: 1,
    getNextPageParam: (lastPage: PaginatedResult<NotificationItem>) =>
      lastPage.hasMore ? lastPage.page + 1 : undefined,
    staleTime: QUERY_STALE_TIME.NOTIFICATIONS,
  });
}

export function feedOptions(
  feedKey: string,
  { hasToken, accountKey }: ReadScope,
  webUsername?: string,
) {
  const section = feedKey === 'all' ? 'all' : feedKey.startsWith('tab:') ? feedKey.slice(4) : null;
  return infiniteQueryOptions({
    queryKey: section
      ? ([...v2exKeys.sectionTab(section), webUsername] as const)
      : v2exKeys.feed(feedKey, hasToken, accountKey),
    queryFn: ({ pageParam, client, queryKey }) =>
      topics.feed(
        feedKey,
        pageParam,
        Boolean(
          client.getQueryData<InfiniteData<PaginatedResult<TopicSummary>>>(queryKey)?.pages[0]
            ?.items.length,
        ),
      ),
    initialPageParam: 1 as ReadPage,
    getNextPageParam: (lastPage) => nextReadPage(lastPage, hasToken),
    staleTime: QUERY_STALE_TIME.FEED,
  });
}
