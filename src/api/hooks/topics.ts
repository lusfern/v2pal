import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type InfiniteData,
} from '@tanstack/react-query';

import { topics } from '@/api/api';
import { QUERY_STALE_TIME } from '@/api/config';
import { deductBalanceBronze, type BalanceInfo } from '@/api/parsers';
import { v2exKeys } from '@/api/queryKeys';
import { latestReplyOptions, replyOptions, topicOptions } from '@/api/readingQueries';
import {
  normalizePageRepliesFloors,
  type LatestReadPage,
} from '@/api/replySortUtils';
import type {
  Member,
  NodeSummary,
  PaginatedResult,
  Reply,
  TopicDetail,
  TopicSummary,
} from '@/api/types';
import {
  getCachedWebOnce,
  type AppendTopicParams,
  type CreateTopicParams,
  type TopicActionState,
} from '@/api/web';
import { useAuth } from '@/store/AuthProvider';

export function useTopicDetail(topicId: number) {
  const { isHydrated, hasToken, accountKey } = useAuth();
  const client = useQueryClient();
  return useQuery({
    ...topicOptions(client, topicId, { hasToken, accountKey }),
    enabled: isHydrated && topicId > 0,
  });
}

export function useTopicReplies(topicId: number, options?: { enabled?: boolean }) {
  const { hasToken, isHydrated, accountKey, webSession } = useAuth();
  const enabled = options?.enabled ?? true;
  return useInfiniteQuery({
    ...replyOptions(topicId, { hasToken, accountKey, webUsername: webSession?.username }),
    enabled: isHydrated && topicId > 0 && enabled,
  });
}

export interface UseTopicRepliesLatestOptions {
  enabled: boolean;
  defaultData?: InfiniteData<PaginatedResult<Reply>, unknown>;
  defaultDataUpdatedAt?: number;
  defaultHasNextPage?: boolean;
}

export function useTopicRepliesLatest(
  topicId: number,
  {
    enabled,
    defaultData,
    defaultDataUpdatedAt,
    defaultHasNextPage,
  }: UseTopicRepliesLatestOptions,
) {
  const { hasToken, isHydrated, accountKey, webSession } = useAuth();
  const canSeedFromDefault = Boolean(
    enabled &&
      defaultData &&
      defaultData.pages.length > 0 &&
      !defaultHasNextPage &&
      !defaultData.pages[defaultData.pages.length - 1]?.hasMore,
  );

  return useInfiniteQuery({
    ...latestReplyOptions(topicId, { hasToken, accountKey, webUsername: webSession?.username }),
    enabled: isHydrated && topicId > 0 && enabled,
    initialData: canSeedFromDefault
      ? () => {
          const reversedPages = [...(defaultData?.pages ?? [])]
            .reverse()
            .map((page) => ({
              ...page,
              items: normalizePageRepliesFloors(page),
            }));
          const pageParams: LatestReadPage[] = reversedPages.map((page, idx) =>
            idx === 0
              ? { kind: 'latest-head' }
              : {
                  kind: 'page',
                  page: page.page,
                  source: page.source === 'v2' ? 'v2' : 'web',
                },
          );
          return {
            pages: reversedPages,
            pageParams,
          };
        }
      : undefined,
    initialDataUpdatedAt: canSeedFromDefault ? defaultDataUpdatedAt : undefined,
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

export function useTopicTags(topicId: number, options?: { enabled?: boolean }) {
  const { isHydrated } = useAuth();
  const enabled = options?.enabled ?? true;
  return useQuery({
    queryKey: v2exKeys.topicTags(topicId),
    queryFn: () => topics.tags(topicId),
    enabled: isHydrated && topicId > 0 && enabled,
    staleTime: QUERY_STALE_TIME.TOPIC_DETAIL,
    retry: false,
  });
}

export function useTagTopics(tagName: string) {
  const { isHydrated, webSession } = useAuth();
  const normalized = tagName.trim();
  return useQuery({
    queryKey: v2exKeys.tagTopics(normalized, webSession?.username),
    queryFn: () => topics.byTag(normalized),
    enabled: isHydrated && Boolean(normalized),
    staleTime: QUERY_STALE_TIME.FEED,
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
            proTier: cachedMe?.proTier,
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
      void queryClient.invalidateQueries({
        queryKey: v2exKeys.feed(`node:${variables.nodeName}`, hasToken, accountKey),
      });
      void queryClient.invalidateQueries({ queryKey: v2exKeys.sectionTabs() });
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

export function useBoostTopic(topicId: number) {
  const queryClient = useQueryClient();
  const { hasToken, webSession, accountKey } = useAuth();
  const actionKey = v2exKeys.topicActionState(topicId, webSession?.username);

  return useMutation({
    mutationKey: ['boostTopic', topicId],
    mutationFn: (once?: string) => topics.boost(topicId, once),
    onSuccess: (result) => {
      queryClient.setQueryData<TopicActionState>(actionKey, (prev) => ({
        isCollected: prev?.isCollected ?? false,
        isThanked: prev?.isThanked ?? false,
        thankedReplyIds: prev?.thankedReplyIds ?? [],
        replyThanksMap: prev?.replyThanksMap ?? {},
        ...prev,
        once: getCachedWebOnce() ?? prev?.once,
        canBoost: result.canBoost,
      }));
      queryClient.setQueryData<BalanceInfo | null>(v2exKeys.balance(), (prev) =>
        prev ? (deductBalanceBronze(prev, 100) ?? prev) : prev,
      );
      void queryClient.invalidateQueries({
        queryKey: v2exKeys.feed('latest', hasToken, accountKey),
      });
      void queryClient.invalidateQueries({ queryKey: v2exKeys.sectionTabs() });
      void queryClient.invalidateQueries({ queryKey: v2exKeys.balance() });
    },
    onError: () => {
      void queryClient.invalidateQueries({ queryKey: actionKey });
    },
  });
}

export function useFadeTopic(topicId: number) {
  const queryClient = useQueryClient();
  const { hasToken, webSession, accountKey } = useAuth();
  const actionKey = v2exKeys.topicActionState(topicId, webSession?.username);

  return useMutation({
    mutationKey: ['fadeTopic', topicId],
    mutationFn: (once?: string) => topics.fade(topicId, once),
    onSuccess: (result) => {
      queryClient.setQueryData<TopicActionState>(actionKey, (prev) => ({
        isCollected: prev?.isCollected ?? false,
        isThanked: prev?.isThanked ?? false,
        thankedReplyIds: prev?.thankedReplyIds ?? [],
        replyThanksMap: prev?.replyThanksMap ?? {},
        ...prev,
        once: getCachedWebOnce() ?? prev?.once,
        canFade: result.canFade,
      }));
      void queryClient.invalidateQueries({
        queryKey: v2exKeys.feed('latest', hasToken, accountKey),
      });
      void queryClient.invalidateQueries({ queryKey: v2exKeys.sectionTabs() });
    },
    onError: () => {
      void queryClient.invalidateQueries({ queryKey: actionKey });
    },
  });
}

export function useStickyTopic(topicId: number) {
  const queryClient = useQueryClient();
  const { hasToken, webSession, accountKey } = useAuth();
  const actionKey = v2exKeys.topicActionState(topicId, webSession?.username);

  return useMutation({
    mutationKey: ['stickyTopic', topicId],
    mutationFn: (once?: string) => topics.sticky(topicId, once),
    onSuccess: (result) => {
      queryClient.setQueryData<TopicActionState>(actionKey, (prev) => ({
        isCollected: prev?.isCollected ?? false,
        isThanked: prev?.isThanked ?? false,
        thankedReplyIds: prev?.thankedReplyIds ?? [],
        replyThanksMap: prev?.replyThanksMap ?? {},
        ...prev,
        once: getCachedWebOnce() ?? prev?.once,
        canSticky: result.canSticky,
      }));
      queryClient.setQueryData<BalanceInfo | null>(v2exKeys.balance(), (prev) =>
        prev ? (deductBalanceBronze(prev, 1000) ?? prev) : prev,
      );
      void queryClient.invalidateQueries({
        queryKey: v2exKeys.feed('latest', hasToken, accountKey),
      });
      void queryClient.invalidateQueries({ queryKey: v2exKeys.sectionTabs() });
      void queryClient.invalidateQueries({ queryKey: v2exKeys.balance() });
    },
    onError: () => {
      void queryClient.invalidateQueries({ queryKey: actionKey });
    },
  });
}
