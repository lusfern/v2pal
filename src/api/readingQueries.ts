import {
  infiniteQueryOptions,
  noop,
  onlineManager,
  queryOptions,
  type InfiniteData,
  type QueryClient,
  type QueryKey,
  type QueryObserverResult,
} from '@tanstack/react-query';

import { nextReadPage, topics, type ReadPage } from '@/api/api';
import { QUERY_STALE_TIME } from '@/api/config';
import { v2exKeys } from '@/api/queryKeys';
import type { PaginatedResult, Reply, TopicDetail, TopicSummary } from '@/api/types';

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
      return result;
    },
    initialPageParam: 1 as ReadPage,
    getNextPageParam: (lastPage) => nextReadPage(lastPage, hasToken),
    staleTime: QUERY_STALE_TIME.REPLIES,
  });
}

// 只在确认打开主题时调用。摘要单独存放，不能让详情查询误判正文和附言已经加载。
export function prefetchTopic(client: QueryClient, topic: TopicSummary | number, scope: ReadScope) {
  const id = typeof topic === 'number' ? topic : topic.id;
  if (!Number.isSafeInteger(id) || id <= 0) return;

  const detail = topicOptions(client, id, scope);
  if (typeof topic !== 'number' && !client.getQueryData(detail.queryKey)) {
    client.setQueryData(v2exKeys.topicPreview(id, scope.hasToken, scope.accountKey), topic);
  }
  if (!onlineManager.isOnline()) return;
  void client.query(detail).catch(noop);

  // 已有多页时交给详情页处理刷新，避免预取重拉所有页或截断已有回复。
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

export async function refreshFirstPage<T>(
  queryClient: QueryClient,
  queryKey: QueryKey,
  refetch: () => Promise<QueryObserverResult<InfiniteData<T>, Error>>,
): Promise<QueryObserverResult<InfiniteData<T>, Error>> {
  const prev = queryClient.getQueryData<InfiniteData<T>>(queryKey);
  const hadExtraPages = Boolean(prev && prev.pages.length > 1);
  if (hadExtraPages && prev) {
    queryClient.setQueryData<InfiniteData<T>>(queryKey, {
      pages: prev.pages.slice(0, 1),
      pageParams: prev.pageParams.slice(0, 1),
    });
  }
  const result = await refetch();
  if (result.isError && hadExtraPages && prev) {
    queryClient.setQueryData<InfiniteData<T>>(queryKey, prev);
  }
  return result;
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
