import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type InfiniteData,
} from '@tanstack/react-query';

import {
  auth,
  members,
  mergeHotTopics,
  nextReadPage,
  nodes,
  notifications,
  search,
  settings,
  topics,
  type ReadPage,
} from '@/api/api';
import { QUERY_STALE_TIME, WEEKLY_HOT_DEFAULT_LIMIT } from '@/api/config';
import { deductBalanceBronze, type BalanceInfo, type DailyCheckinStatus } from '@/api/parsers';
import { v2exKeys } from '@/api/queryKeys';
import {
  feedOptions,
  hotApiOptions,
  hotWebOptions,
  refreshFirstPage,
  replyOptions,
  topicOptions,
} from '@/api/readingQueries';
import type {
  Member,
  NodeSummary,
  NotificationItem,
  PaginatedResult,
  Reply,
  ReplyThreadStyle,
  TopicDetail,
  TopicSummary,
} from '@/api/types';
import { clampWeeklyHotLimit, v2pal } from '@/api/v2pal';
import {
  consumeTopicReplySubmission,
  getCachedWebOnce,
  type AppendTopicParams,
  type CreateTopicParams,
  type MemberActionState,
  type NodeActionState,
  type SearchSortMode,
  type TopicActionState,
} from '@/api/web';
import { useAuth } from '@/store/AuthProvider';

export function useTokenInfo() {
  const { hasToken } = useAuth();
  return useQuery({
    queryKey: v2exKeys.token(),
    queryFn: () => auth.tokenInfo(),
    enabled: hasToken,
    staleTime: QUERY_STALE_TIME.MEMBER,
  });
}

export function useCurrentMember() {
  const { isAuthenticated } = useAuth();
  return useQuery({
    queryKey: v2exKeys.me(),
    queryFn: () => auth.me(),
    enabled: isAuthenticated,
    staleTime: QUERY_STALE_TIME.MEMBER,
  });
}

export interface TopicsFeedQueryResult {
  data: InfiniteData<PaginatedResult<TopicSummary>> | undefined;
  isLoading: boolean;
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
  return useQuery({
    ...hotApiOptions,
    enabled: isHydrated && enabled,
    subscribed,
  });
}

/** 获取网页端「最热」标签页 HTML 列表（/?tab=hot） */
export function useHotTopicsWeb(enabled = true, subscribed = true) {
  const { isHydrated, webSession } = useAuth();
  return useQuery({
    ...hotWebOptions(webSession?.username),
    enabled: isHydrated && enabled,
    subscribed,
  });
}

/** 获取 V2Pal 按周热门榜单（分页无限滚动） */
export function useWeeklyHotTopics(limit = WEEKLY_HOT_DEFAULT_LIMIT) {
  const safeLimit = clampWeeklyHotLimit(limit);
  return useInfiniteQuery({
    queryKey: v2exKeys.hotWeekly(safeLimit),
    queryFn: ({ pageParam }) => v2pal.hot.weekly(pageParam, safeLimit),
    initialPageParam: 1,
    getNextPageParam: (lastPage) =>
      lastPage.hasMore && lastPage.nextPage !== null ? lastPage.nextPage : undefined,
    staleTime: QUERY_STALE_TIME.FEED,
  });
}

export function useTopicsFeed(feedKey: string): TopicsFeedQueryResult {
  const queryClient = useQueryClient();
  const { hasToken, isHydrated, accountKey, webSession } = useAuth();
  const isHotFeed = feedKey === 'hot' || feedKey === 'tab:hot';
  const standardFeedOpts = useMemo(
    () => feedOptions(feedKey, { hasToken, accountKey }, webSession?.username),
    [accountKey, feedKey, hasToken, webSession?.username],
  );
  const standardFeed = useInfiniteQuery({
    ...standardFeedOpts,
    enabled: isHydrated && !isHotFeed,
    subscribed: !isHotFeed,
  });
  const { refetch: rawRefetchStandardFeed } = standardFeed;
  const refetchStandardFeed = useCallback(
    () => refreshFirstPage(queryClient, standardFeedOpts.queryKey, rawRefetchStandardFeed),
    [queryClient, rawRefetchStandardFeed, standardFeedOpts.queryKey],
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
    isRefetching: hotApiQuery.isRefetching || (!hasApiItems && hotWebQuery.isRefetching),
    isFetchingNextPage: hasApiItems && hotWebQuery.isLoading && !hotApiQuery.isRefetching,
    hasNextPage: false,
    error: hasAnyItems ? null : (hotApiQuery.error ?? hotWebQuery.error ?? null),
    refetch: refetchHot,
    fetchNextPage: noopFetchNextPage,
  };
}

export function useAllNodes() {
  const { isHydrated } = useAuth();
  return useQuery({
    queryKey: v2exKeys.allNodes(),
    queryFn: () => nodes.list(),
    enabled: isHydrated,
    staleTime: QUERY_STALE_TIME.NODE,
  });
}

export function useNodeDetail(nodeName: string) {
  const { isHydrated, hasToken, accountKey } = useAuth();
  return useQuery({
    queryKey: v2exKeys.nodeDetail(nodeName, hasToken, accountKey),
    queryFn: () => nodes.get(nodeName),
    enabled: isHydrated && Boolean(nodeName),
    staleTime: QUERY_STALE_TIME.NODE,
  });
}

export function useNodeTopics(nodeName: string) {
  const { hasToken, isHydrated, accountKey } = useAuth();
  return useInfiniteQuery({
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
    getNextPageParam: (lastPage) => nextReadPage(lastPage, hasToken),
    enabled: isHydrated && Boolean(nodeName),
    staleTime: QUERY_STALE_TIME.FEED,
  });
}

export function useNodeActionState(nodeName: string) {
  const { isHydrated, hasWebSession } = useAuth();
  return useQuery({
    queryKey: v2exKeys.nodeActionState(nodeName),
    queryFn: () => nodes.actionState(nodeName),
    enabled: isHydrated && hasWebSession && Boolean(nodeName),
    staleTime: QUERY_STALE_TIME.TOPIC_DETAIL,
  });
}

export function useToggleFavoriteNode(nodeName: string) {
  const { hasToken, accountKey } = useAuth();
  const queryClient = useQueryClient();
  const actionKey = v2exKeys.nodeActionState(nodeName);
  const nodeKey = v2exKeys.nodeDetail(nodeName, hasToken, accountKey);

  return useMutation({
    mutationFn: (params: { currentlyFavorite: boolean; nodeId?: number; once?: string }) => {
      const cachedOnce = params.once ?? queryClient.getQueryData<NodeActionState>(actionKey)?.once;
      return nodes.toggleFavorite(nodeName, params.currentlyFavorite, params.nodeId, cachedOnce);
    },
    onMutate: async ({ currentlyFavorite, nodeId }) => {
      await Promise.all([
        queryClient.cancelQueries({ queryKey: actionKey }),
        queryClient.cancelQueries({ queryKey: nodeKey }),
      ]);
      const previousActionState = queryClient.getQueryData<NodeActionState>(actionKey);
      const previousNode = queryClient.getQueryData<NodeSummary>(nodeKey);

      queryClient.setQueryData<NodeActionState>(actionKey, (prev) => ({
        nodeId: prev?.nodeId ?? nodeId,
        once: prev?.once,
        isFavorite: !currentlyFavorite,
      }));

      if (previousNode && typeof previousNode.stars === 'number') {
        queryClient.setQueryData<NodeSummary>(nodeKey, {
          ...previousNode,
          stars: Math.max(0, previousNode.stars + (currentlyFavorite ? -1 : 1)),
        });
      }

      return { previousActionState, previousNode };
    },
    onSuccess: (isFavorite, vars) => {
      queryClient.setQueryData<NodeActionState>(actionKey, (prev) => ({
        nodeId: prev?.nodeId ?? vars.nodeId,
        once: getCachedWebOnce() ?? prev?.once,
        isFavorite,
      }));
    },
    onError: (_err, _vars, ctx) => {
      queryClient.setQueryData(actionKey, ctx?.previousActionState);
      if (ctx?.previousNode) {
        queryClient.setQueryData(nodeKey, ctx.previousNode);
      }
      void queryClient.invalidateQueries({ queryKey: actionKey });
      void queryClient.invalidateQueries({ queryKey: nodeKey });
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: v2exKeys.favoriteNodes() });
      void queryClient.invalidateQueries({ queryKey: v2exKeys.sectionTab('nodes') });
    },
  });
}

export function useTopicDetail(topicId: number) {
  const { isHydrated, hasToken, accountKey } = useAuth();
  const client = useQueryClient();
  return useQuery({
    ...topicOptions(client, topicId, { hasToken, accountKey }),
    enabled: isHydrated && topicId > 0,
  });
}

export function useTopicReplies(topicId: number) {
  const { hasToken, isHydrated, accountKey, webSession } = useAuth();
  return useInfiniteQuery({
    ...replyOptions(topicId, { hasToken, accountKey, webUsername: webSession?.username }),
    enabled: isHydrated && topicId > 0,
  });
}

export function useTopicActionState(topicId: number) {
  const { isHydrated, hasWebSession, webSession } = useAuth();
  return useQuery({
    queryKey: v2exKeys.topicActionState(topicId, webSession?.username),
    queryFn: () => topics.actionState(topicId),
    enabled: isHydrated && hasWebSession && topicId > 0,
    staleTime: QUERY_STALE_TIME.TOPIC_DETAIL,
  });
}

export function useToggleFavoriteTopic(topicId: number) {
  const queryClient = useQueryClient();
  const { webSession } = useAuth();
  const key = v2exKeys.topicActionState(topicId, webSession?.username);

  return useMutation({
    mutationFn: (params: { currentlyCollected: boolean; once?: string }) =>
      topics.toggleFavorite(topicId, params.currentlyCollected, params.once),
    onMutate: async ({ currentlyCollected }) => {
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<TopicActionState>(key);
      queryClient.setQueryData<TopicActionState>(key, (prev) => ({
        ...prev,
        isCollected: !currentlyCollected,
        isThanked: prev?.isThanked ?? false,
        thankedReplyIds: prev?.thankedReplyIds ?? [],
        replyThanksMap: prev?.replyThanksMap ?? {},
      }));
      return { previous };
    },
    onSuccess: (collected) => {
      queryClient.setQueryData<TopicActionState>(key, (prev) => ({
        ...prev,
        once: getCachedWebOnce() ?? prev?.once,
        isCollected: collected,
        isThanked: prev?.isThanked ?? false,
        thankedReplyIds: prev?.thankedReplyIds ?? [],
        replyThanksMap: prev?.replyThanksMap ?? {},
      }));
    },
    onError: (_err, _vars, ctx) => {
      queryClient.setQueryData(key, ctx?.previous);
      void queryClient.invalidateQueries({ queryKey: key });
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: v2exKeys.favoriteTopics() });
    },
  });
}

export function useThankTopic(topicId: number) {
  const queryClient = useQueryClient();
  const { webSession } = useAuth();
  const key = v2exKeys.topicActionState(topicId, webSession?.username);

  return useMutation({
    mutationKey: ['thankTopic', topicId],
    mutationFn: (once?: string) => topics.thank(topicId, once),
    onMutate: async () => {
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<TopicActionState>(key);
      queryClient.setQueryData<TopicActionState>(key, (prev) => ({
        ...prev,
        isCollected: prev?.isCollected ?? false,
        isThanked: true,
        thankedReplyIds: prev?.thankedReplyIds ?? [],
        replyThanksMap: prev?.replyThanksMap ?? {},
      }));
      return { previous };
    },
    onSuccess: () => {
      queryClient.setQueryData<TopicActionState>(key, (prev) => ({
        ...prev,
        once: getCachedWebOnce() ?? prev?.once,
        isCollected: prev?.isCollected ?? false,
        isThanked: true,
        thankedReplyIds: prev?.thankedReplyIds ?? [],
        replyThanksMap: prev?.replyThanksMap ?? {},
      }));
      queryClient.setQueryData<BalanceInfo | null>(v2exKeys.balance(), (prev) =>
        prev ? (deductBalanceBronze(prev, 10) ?? prev) : prev,
      );
    },
    onError: (_err, _vars, ctx) => {
      queryClient.setQueryData(key, ctx?.previous);
      void queryClient.invalidateQueries({ queryKey: key });
    },
  });
}

export function useThankReply(topicId: number) {
  const queryClient = useQueryClient();
  const { hasToken, accountKey, webSession } = useAuth();
  const actionStateKey = v2exKeys.topicActionState(topicId, webSession?.username);
  const repliesKey = v2exKeys.topicReplies(topicId, hasToken, accountKey, webSession?.username);

  return useMutation({
    mutationKey: ['thankReply', topicId],
    mutationFn: (params: { replyId: number; once?: string; currentThanks?: number }) =>
      topics.thankReply(topicId, params.replyId, params.once),
    onMutate: async ({ replyId, currentThanks }) => {
      await Promise.all([
        queryClient.cancelQueries({ queryKey: actionStateKey }),
        queryClient.cancelQueries({ queryKey: repliesKey }),
      ]);

      const previousActionState = queryClient.getQueryData<TopicActionState>(actionStateKey);
      const previousReplies =
        queryClient.getQueryData<InfiniteData<PaginatedResult<Reply>>>(repliesKey);

      let existingReply: Reply | undefined;
      if (previousReplies) {
        for (const page of previousReplies.pages) {
          const found = page.items.find((item) => item.id === replyId);
          if (found) {
            existingReply = found;
            break;
          }
        }
      }

      const hadActionState = previousActionState !== undefined;
      const prevActionThanked = (previousActionState?.thankedReplyIds ?? []).includes(replyId);
      const prevMapCount = previousActionState?.replyThanksMap?.[replyId];
      const prevReplyThanked = existingReply?.thanked;
      const prevReplyThanks = existingReply?.thanks;

      const alreadyThanked = Boolean(prevReplyThanked) || prevActionThanked;
      const baseCount = Math.max(prevMapCount ?? 0, prevReplyThanks ?? 0, currentThanks ?? 0);
      const nextCount = alreadyThanked ? baseCount : baseCount + 1;

      queryClient.setQueryData<TopicActionState>(actionStateKey, (prev) => {
        const prevMap = prev?.replyThanksMap ?? {};
        return {
          ...prev,
          isCollected: prev?.isCollected ?? false,
          isThanked: prev?.isThanked ?? false,
          thankedReplyIds: Array.from(new Set([...(prev?.thankedReplyIds ?? []), replyId])),
          replyThanksMap: { ...prevMap, [replyId]: nextCount },
        };
      });

      if (previousReplies) {
        queryClient.setQueryData<InfiniteData<PaginatedResult<Reply>>>(repliesKey, (prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            pages: prev.pages.map((page) => {
              const hasTarget = page.items.some((item) => item.id === replyId);
              if (!hasTarget) return page;
              return {
                ...page,
                items: page.items.map((item) =>
                  item.id === replyId
                    ? {
                        ...item,
                        thanked: true,
                        thanks: nextCount,
                      }
                    : item,
                ),
              };
            }),
          };
        });
      }

      return {
        replyId,
        hadActionState,
        prevActionThanked,
        prevMapCount,
        prevReplyThanked,
        prevReplyThanks,
      };
    },
    onSuccess: () => {
      queryClient.setQueryData<TopicActionState>(actionStateKey, (prev) => {
        if (!prev) return prev;
        const nextOnce = getCachedWebOnce();
        return nextOnce && nextOnce !== prev.once ? { ...prev, once: nextOnce } : prev;
      });
      queryClient.setQueryData<BalanceInfo | null>(v2exKeys.balance(), (prev) =>
        prev ? (deductBalanceBronze(prev, 10) ?? prev) : prev,
      );
    },
    onError: (_err, _vars, ctx) => {
      if (!ctx) return;

      queryClient.setQueryData<TopicActionState | undefined>(actionStateKey, (current) => {
        if (!current) return current;
        if (!ctx.hadActionState && !current.once && !current.isCollected && !current.isThanked) {
          const remainingIds = current.thankedReplyIds.filter((id) => id !== ctx.replyId);
          if (remainingIds.length === 0) return undefined;
        }

        const nextIds = ctx.prevActionThanked
          ? Array.from(new Set([...current.thankedReplyIds, ctx.replyId]))
          : current.thankedReplyIds.filter((id) => id !== ctx.replyId);

        const nextMap = { ...current.replyThanksMap };
        if (ctx.prevMapCount === undefined) {
          delete nextMap[ctx.replyId];
        } else {
          nextMap[ctx.replyId] = ctx.prevMapCount;
        }

        return {
          ...current,
          thankedReplyIds: nextIds,
          replyThanksMap: nextMap,
        };
      });

      queryClient.setQueryData<InfiniteData<PaginatedResult<Reply>>>(repliesKey, (current) => {
        if (!current) return current;
        return {
          ...current,
          pages: current.pages.map((page) => {
            const hasTarget = page.items.some((item) => item.id === ctx.replyId);
            if (!hasTarget) return page;
            return {
              ...page,
              items: page.items.map((item) =>
                item.id === ctx.replyId
                  ? {
                      ...item,
                      thanked: ctx.prevReplyThanked,
                      thanks: ctx.prevReplyThanks,
                    }
                  : item,
              ),
            };
          }),
        };
      });

      if (queryClient.isMutating({ mutationKey: ['thankReply', topicId] }) <= 1) {
        void queryClient.invalidateQueries({ queryKey: actionStateKey });
      }
    },
  });
}

export interface CreateReplyResult {
  reply: Reply;
  insertedIntoList: boolean;
}

export function resolveCreateReplyPlacement(
  pages: readonly PaginatedResult<Reply>[],
  knownTotalReplies = 0,
): {
  isAtEnd: boolean;
  loadedCount: number;
  maxLoadedFloor: number;
} {
  if (pages.length === 0) {
    return { isAtEnd: false, loadedCount: 0, maxLoadedFloor: 0 };
  }
  const lastPage = pages[pages.length - 1];
  const loadedCount = pages.reduce((sum, p) => sum + p.items.length, 0);
  let maxLoadedFloor = 0;
  for (const page of pages) {
    for (const item of page.items) {
      if (item.floor !== undefined && item.floor > maxLoadedFloor) {
        maxLoadedFloor = item.floor;
      }
    }
  }
  const isAtEnd = !lastPage.hasMore || (knownTotalReplies > 0 && loadedCount >= knownTotalReplies);
  return { isAtEnd, loadedCount, maxLoadedFloor };
}

export type CreateReplyInput = string | { content: string; parentReplyId?: number };

export function useCreateReply(topicId: number) {
  const queryClient = useQueryClient();
  const { hasToken, webSession, accountKey } = useAuth();

  return useMutation({
    mutationFn: async (input: CreateReplyInput): Promise<CreateReplyResult> => {
      const content = typeof input === 'string' ? input : input.content;
      const parentReplyId = typeof input === 'string' ? undefined : input.parentReplyId;
      const repliesKey = v2exKeys.topicReplies(topicId, hasToken, accountKey, webSession?.username);
      const topicKey = v2exKeys.topic(topicId, hasToken, accountKey);
      const actionStateKey = v2exKeys.topicActionState(topicId, webSession?.username);
      const preReplies =
        queryClient.getQueryData<InfiniteData<PaginatedResult<Reply>>>(repliesKey);

      const rawReply = await topics.reply(topicId, content, {
        ...(parentReplyId ? { parentReplyId } : {}),
        ...(preReplies?.pages[0]?.replyParentFieldName
          ? { replyParentFieldName: preReplies.pages[0].replyParentFieldName }
          : {}),
      });
      const submission = consumeTopicReplySubmission(topicId);
      const cachedMe = queryClient.getQueryData<Member>(v2exKeys.me());
      const nowSec = Math.floor(Date.now() / 1000);

      const prevReplies =
        queryClient.getQueryData<InfiniteData<PaginatedResult<Reply>>>(repliesKey);
      const prevTopic = queryClient.getQueryData<TopicDetail>(topicKey);

      const pages = prevReplies?.pages ?? [];
      const knownTotalReplies = prevTopic?.replies ?? 0;
      const { isAtEnd, loadedCount, maxLoadedFloor } = resolveCreateReplyPlacement(
        pages,
        knownTotalReplies,
      );

      const fallbackFloor = isAtEnd
        ? Math.max(maxLoadedFloor, loadedCount, knownTotalReplies) + 1
        : knownTotalReplies > 0
          ? knownTotalReplies + 1
          : undefined;

      const resolvedUsername =
        rawReply.member.username && rawReply.member.username !== '未知用户'
          ? rawReply.member.username
          : cachedMe?.username || webSession?.username || rawReply.member.username || '我';

      const enrichedReply: Reply = {
        ...rawReply,
        created: rawReply.created > 0 ? rawReply.created : nowSec,
        floor: rawReply.floor ?? fallbackFloor,
        parentId: rawReply.parentId ?? parentReplyId,
        member: {
          ...rawReply.member,
          id: rawReply.member.id ?? cachedMe?.id,
          username: resolvedUsername,
          avatar: rawReply.member.avatar ?? webSession?.avatar ?? cachedMe?.avatar,
          isPro: rawReply.member.isPro ?? cachedMe?.isPro,
        },
      };

      if (prevTopic) {
        queryClient.setQueryData<TopicDetail>(topicKey, (prev) => {
          if (!prev) return prev;
          const nextRepliesCount = Math.max(prev.replies + 1, enrichedReply.floor ?? 0);
          return {
            ...prev,
            replies: nextRepliesCount,
            lastTouched: Math.max(prev.lastTouched ?? 0, enrichedReply.created),
            lastReplyBy: enrichedReply.member.username,
          };
        });
      }

      if (submission) {
        queryClient.setQueryData<TopicActionState>(actionStateKey, (prev) => {
          if (submission.page === 1 || !prev) {
            return submission.bundle.actionState;
          }
          return {
            ...prev,
            once: submission.bundle.actionState.once ?? prev.once,
            isCollected: submission.bundle.actionState.isCollected,
            isThanked: submission.bundle.actionState.isThanked,
            supplements: submission.bundle.actionState.supplements,
            canAppend: submission.bundle.actionState.canAppend,
            thankedReplyIds: Array.from(
              new Set([
                ...prev.thankedReplyIds,
                ...submission.bundle.actionState.thankedReplyIds,
              ]),
            ),
            replyThanksMap: {
              ...prev.replyThanksMap,
              ...submission.bundle.actionState.replyThanksMap,
            },
          };
        });

        if (submission.page === 1 && prevReplies && prevReplies.pages.length <= 1) {
          queryClient.setQueryData<InfiniteData<PaginatedResult<Reply>>>(repliesKey, {
            pages: [submission.bundle.replies],
            pageParams: [1],
          });
          return { reply: enrichedReply, insertedIntoList: true };
        }

        if (submission.page > 1 && prevReplies) {
          const matchedIdx = prevReplies.pages.findIndex(
            (p) => p.source === 'web' && p.page === submission.page,
          );
          if (matchedIdx >= 0) {
            queryClient.setQueryData<InfiniteData<PaginatedResult<Reply>>>(repliesKey, (prev) => {
              if (!prev) return prev;
              return {
                ...prev,
                pages: prev.pages.map((page, idx) =>
                  idx === matchedIdx ? submission.bundle.replies : page,
                ),
              };
            });
            return { reply: enrichedReply, insertedIntoList: true };
          }
          if (!isAtEnd) {
            return { reply: enrichedReply, insertedIntoList: false };
          }
        }
      }

      const activeThreadStyle = pages[0]?.replyThreadStyle;
      const shouldRefreshThreaded =
        Boolean(parentReplyId) || (activeThreadStyle !== undefined && activeThreadStyle !== 'off');

      if (isAtEnd && prevReplies) {
        const alreadyExists = prevReplies.pages.some((p) =>
          p.items.some((item) => item.id === enrichedReply.id),
        );
        queryClient.setQueryData<InfiniteData<PaginatedResult<Reply>>>(repliesKey, (prev) => {
          if (!prev || prev.pages.length === 0) return prev;
          const lastIdx = prev.pages.length - 1;
          return {
            ...prev,
            pages: prev.pages.map((page, idx) => {
              if (idx !== lastIdx) return page;
              return {
                ...page,
                hasMore: false,
                items: alreadyExists ? page.items : [...page.items, enrichedReply],
              };
            }),
          };
        });
        if (shouldRefreshThreaded) {
          void queryClient.invalidateQueries({ queryKey: repliesKey });
        }
        return { reply: enrichedReply, insertedIntoList: true };
      }

      if (shouldRefreshThreaded && prevReplies) {
        void queryClient.invalidateQueries({ queryKey: repliesKey });
      }
      return { reply: enrichedReply, insertedIntoList: false };
    },
  });
}

export function useCreateTopic() {
  const queryClient = useQueryClient();
  const { hasToken, accountKey, webSession } = useAuth();

  return useMutation({
    mutationFn: (params: CreateTopicParams) => topics.create(params),
    onSuccess: (result, variables) => {
      const topicId = result.topicId;
      if (topicId && topicId > 0) {
        const cachedMe = queryClient.getQueryData<Member>(v2exKeys.me());
        const cachedNodes = queryClient.getQueryData<NodeSummary[]>(v2exKeys.allNodes());
        const matchedNode = cachedNodes?.find((n) => n.name === variables.nodeName);
        const parsed = result.topic;
        const nowSec = Math.floor(Date.now() / 1000);

        const seededTopic: TopicDetail = {
          id: topicId,
          title: parsed?.title || variables.title.trim(),
          content: variables.content.trim() || parsed?.content || '',
          contentRendered: parsed?.contentRendered,
          url: parsed?.url ?? `https://www.v2ex.com/t/${topicId}`,
          replies: parsed?.replies ?? 0,
          created: parsed?.created && parsed.created > 0 ? parsed.created : nowSec,
          member: parsed?.member ?? {
            id: cachedMe?.id,
            username: cachedMe?.username || webSession?.username || '我',
            avatar: webSession?.avatar ?? cachedMe?.avatar,
            isPro: cachedMe?.isPro,
          },
          node: parsed?.node ?? {
            name: variables.nodeName,
            title: matchedNode?.title ?? variables.nodeName,
            avatar: matchedNode?.avatar,
          },
          supplements: parsed?.supplements,
        };

        queryClient.setQueryData<TopicDetail>(
          v2exKeys.topic(topicId, hasToken, accountKey),
          seededTopic,
        );
        queryClient.setQueryData<TopicSummary>(
          v2exKeys.topicPreview(topicId, hasToken, accountKey),
          seededTopic,
        );
        queryClient.setQueryData<InfiniteData<PaginatedResult<Reply>>>(
          v2exKeys.topicReplies(topicId, hasToken, accountKey, webSession?.username),
          {
            pages: [{ items: [], page: 1, hasMore: false, source: 'web' }],
            pageParams: [1],
          },
        );
      }

      void queryClient.invalidateQueries({
        queryKey: v2exKeys.feed('latest', hasToken, accountKey),
      });
      void queryClient.invalidateQueries({ queryKey: v2exKeys.sectionTab('all') });
      void queryClient.invalidateQueries({ queryKey: v2exKeys.node(variables.nodeName) });
    },
  });
}

export function useAppendTopic(topicId: number) {
  const queryClient = useQueryClient();
  const { hasToken, webSession, accountKey } = useAuth();

  return useMutation({
    mutationFn: (params: AppendTopicParams) => topics.append(topicId, params),
    onSuccess: (result, variables) => {
      const topicKey = v2exKeys.topic(topicId, hasToken, accountKey);
      const actionKey = v2exKeys.topicActionState(topicId, webSession?.username);

      const prevTopic = queryClient.getQueryData<TopicDetail>(topicKey);
      const prevAction = queryClient.getQueryData<TopicActionState>(actionKey);
      const prevTopicSupplements = prevTopic?.supplements ?? [];
      const prevActionSupplements = prevAction?.supplements ?? [];
      const baseSupplements =
        prevActionSupplements.length >= prevTopicSupplements.length
          ? prevActionSupplements
          : prevTopicSupplements;

      const nextSupplements =
        result.supplements.length > 0
          ? result.supplements
          : [
              ...baseSupplements,
              {
                id: baseSupplements.length + 1,
                content: variables.content.trim(),
                created: Math.floor(Date.now() / 1000),
              },
            ];

      queryClient.setQueryData<TopicActionState>(actionKey, (prev) => ({
        isCollected: prev?.isCollected ?? false,
        isThanked: prev?.isThanked ?? false,
        thankedReplyIds: prev?.thankedReplyIds ?? [],
        replyThanksMap: prev?.replyThanksMap ?? {},
        ...prev,
        once: getCachedWebOnce() ?? prev?.once,
        supplements: nextSupplements,
        canAppend: result.canAppend,
      }));

      queryClient.setQueryData<TopicDetail>(topicKey, (prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          supplements: nextSupplements,
        };
      });
    },
  });
}

export function useNotifications() {
  const { isAuthenticated } = useAuth();
  return useInfiniteQuery({
    queryKey: v2exKeys.notifications(),
    queryFn: ({ pageParam }) => notifications.list(pageParam),
    initialPageParam: 1,
    getNextPageParam: (lastPage) => (lastPage.hasMore ? lastPage.page + 1 : undefined),
    enabled: isAuthenticated,
    staleTime: QUERY_STALE_TIME.NOTIFICATIONS,
  });
}

export function useDeleteNotification() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (params: { id: number; once?: string } | number) => {
      if (typeof params === 'number') {
        return notifications.remove(params);
      }
      return notifications.remove(params.id, params.once);
    },
    onMutate: async (params) => {
      const notificationId = typeof params === 'number' ? params : params.id;
      await queryClient.cancelQueries({ queryKey: v2exKeys.notifications() });
      const previous = queryClient.getQueryData<InfiniteData<PaginatedResult<NotificationItem>>>(
        v2exKeys.notifications(),
      );

      if (previous) {
        queryClient.setQueryData<InfiniteData<PaginatedResult<NotificationItem>>>(
          v2exKeys.notifications(),
          {
            ...previous,
            pages: previous.pages.map((page) => ({
              ...page,
              items: page.items.filter((item) => item.id !== notificationId),
            })),
          },
        );
      }

      return { previous };
    },
    onError: (_err, _id, context) => {
      if (context?.previous) {
        queryClient.setQueryData(v2exKeys.notifications(), context.previous);
      }
      void queryClient.invalidateQueries({ queryKey: v2exKeys.notifications() });
    },
  });
}

export function useMemberProfile(username?: string) {
  const { isHydrated } = useAuth();
  return useQuery({
    queryKey: v2exKeys.member(username ?? ''),
    queryFn: () => members.get(username!),
    enabled: isHydrated && Boolean(username),
    staleTime: QUERY_STALE_TIME.MEMBER,
  });
}

export function useMemberTopics(username?: string) {
  return useInfiniteQuery({
    queryKey: v2exKeys.memberTopics(username ?? ''),
    queryFn: ({ pageParam }) => members.topics(username!, pageParam),
    initialPageParam: 1,
    getNextPageParam: (lastPage) => (lastPage.hasMore ? lastPage.page + 1 : undefined),
    enabled: Boolean(username),
    staleTime: QUERY_STALE_TIME.FEED,
  });
}

export function useMemberReplies(username?: string) {
  return useInfiniteQuery({
    queryKey: v2exKeys.memberReplies(username ?? ''),
    queryFn: ({ pageParam }) => members.replies(username!, pageParam),
    initialPageParam: 1,
    getNextPageParam: (lastPage) => (lastPage.hasMore ? lastPage.page + 1 : undefined),
    enabled: Boolean(username),
    staleTime: QUERY_STALE_TIME.FEED,
  });
}

export function useFavoriteTopics(enabled = true) {
  const { isHydrated, hasWebSession } = useAuth();
  return useInfiniteQuery({
    queryKey: v2exKeys.favoriteTopics(),
    queryFn: ({ pageParam }) => members.favoriteTopics(pageParam),
    initialPageParam: 1,
    getNextPageParam: (lastPage) => (lastPage.hasMore ? lastPage.page + 1 : undefined),
    enabled: isHydrated && hasWebSession && enabled,
    staleTime: QUERY_STALE_TIME.FEED,
  });
}

export function useFavoriteNodes(enabled = true) {
  const { isHydrated, hasWebSession } = useAuth();
  return useQuery({
    queryKey: v2exKeys.favoriteNodes(),
    queryFn: () => members.favoriteNodes(),
    enabled: isHydrated && hasWebSession && enabled,
    staleTime: QUERY_STALE_TIME.NODE,
  });
}

const BALANCE_COLD_START_DEFER_MS = 250;
let balanceColdStartReady = false;

export function useMyBalance(enabled = true) {
  const { isHydrated, hasWebSession } = useAuth();
  const [coldStartReady, setColdStartReady] = useState(() => balanceColdStartReady);

  useEffect(() => {
    if (coldStartReady || !isHydrated || !hasWebSession || !enabled) return;
    const timer = setTimeout(() => {
      balanceColdStartReady = true;
      setColdStartReady(true);
    }, BALANCE_COLD_START_DEFER_MS);
    return () => clearTimeout(timer);
  }, [coldStartReady, enabled, hasWebSession, isHydrated]);

  return useQuery({
    queryKey: v2exKeys.balance(),
    queryFn: () => members.balance(),
    enabled: isHydrated && hasWebSession && enabled && coldStartReady,
    staleTime: 60 * 1000,
    refetchInterval: 2 * 60 * 1000,
    refetchIntervalInBackground: false,
  });
}

export function useDailyCheckinStatus(enabled = true) {
  const { isHydrated, hasWebSession } = useAuth();
  return useQuery({
    queryKey: v2exKeys.checkinStatus(),
    queryFn: () => members.checkinStatus(),
    enabled: isHydrated && hasWebSession && enabled,
    staleTime: 5 * 60 * 1000,
  });
}

export function useDailyCheckin() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationKey: ['dailyCheckin'],
    mutationFn: () => members.checkin(),
    onSuccess: (result) => {
      queryClient.setQueryData<DailyCheckinStatus | null>(v2exKeys.checkinStatus(), (prev) => ({
        checkedIn: result.checkedIn,
        streakDays: result.streakDays ?? prev?.streakDays,
      }));
      if (result.balance) {
        queryClient.setQueryData(v2exKeys.balance(), result.balance);
      } else {
        void queryClient.invalidateQueries({ queryKey: v2exKeys.balance() });
      }
    },
  });
}

export function useMemberActionState(username?: string, enabled = true) {
  const { isHydrated, hasWebSession } = useAuth();
  return useQuery({
    queryKey: v2exKeys.memberActionState(username ?? ''),
    queryFn: () => members.actionState(username!),
    enabled: isHydrated && hasWebSession && Boolean(username) && enabled,
    staleTime: 60 * 1000,
  });
}

export function useToggleFollowMember(username: string) {
  const queryClient = useQueryClient();
  const key = v2exKeys.memberActionState(username);

  return useMutation({
    mutationFn: (params: { currentlyFollowing: boolean; memberId?: number; once?: string }) => {
      const cachedOnce = params.once ?? queryClient.getQueryData<MemberActionState>(key)?.once;
      return members.toggleFollow(
        username,
        params.currentlyFollowing,
        params.memberId,
        cachedOnce,
      );
    },
    onMutate: async ({ currentlyFollowing }) => {
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<MemberActionState>(key);
      queryClient.setQueryData<MemberActionState>(key, (prev) => ({
        memberId: prev?.memberId,
        once: prev?.once,
        isFollowing: !currentlyFollowing,
        isBlocked: prev?.isBlocked ?? false,
      }));
      return { previous };
    },
    onSuccess: (isFollowing) => {
      queryClient.setQueryData<MemberActionState>(key, (prev) => ({
        memberId: prev?.memberId,
        once: getCachedWebOnce() ?? prev?.once,
        isFollowing,
        isBlocked: prev?.isBlocked ?? false,
      }));
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.previous) {
        queryClient.setQueryData(key, ctx.previous);
      }
      void queryClient.invalidateQueries({ queryKey: key });
    },
  });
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

export function useWebReplyThreadStyle(enabled = true) {
  const { isHydrated, hasWebSession, webSession } = useAuth();
  return useQuery<ReplyThreadStyle>({
    queryKey: v2exKeys.replyThreadStyle(webSession?.username),
    queryFn: async () => {
      const info = await settings.getReplyThreadStyle();
      return info.currentStyle;
    },
    enabled: isHydrated && hasWebSession && enabled,
    staleTime: 10 * 60 * 1000,
  });
}

export function useUpdateWebReplyThreadStyle() {
  const queryClient = useQueryClient();
  const { webSession } = useAuth();
  const key = v2exKeys.replyThreadStyle(webSession?.username);

  return useMutation({
    mutationFn: (nextStyle: ReplyThreadStyle) => settings.setReplyThreadStyle(nextStyle),
    onMutate: async (nextStyle) => {
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<ReplyThreadStyle>(key);
      queryClient.setQueryData<ReplyThreadStyle>(key, nextStyle);
      return { previous };
    },
    onSuccess: (verifiedStyle) => {
      queryClient.setQueryData<ReplyThreadStyle>(key, verifiedStyle);
      void queryClient.invalidateQueries({ queryKey: v2exKeys.topics() });
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.previous !== undefined) {
        queryClient.setQueryData(key, ctx.previous);
      }
    },
  });
}
