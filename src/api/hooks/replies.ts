import { useMutation, useQueryClient, type InfiniteData } from '@tanstack/react-query';

import { topics } from '@/api/api';
import {
  findReplyInInfinitePages,
  patchReplyInInfinitePages,
  resolveCreateReplyPlacement,
} from '@/api/hooks/cache';
import { deductBalanceBronze, type BalanceInfo } from '@/api/parsers';
import { v2exKeys } from '@/api/queryKeys';
import type { Member, PaginatedResult, Reply, TopicDetail } from '@/api/types';
import { consumeTopicReplySubmission, getCachedWebOnce, type TopicActionState } from '@/api/web';
import { normalizePageRepliesFloors, type LatestReadPage, type ReplySortOrder } from '@/api/replySortUtils';
import { useAuth } from '@/store/AuthProvider';

export function useThankReply(topicId: number) {
  const queryClient = useQueryClient();
  const { hasToken, accountKey, webSession } = useAuth();
  const actionStateKey = v2exKeys.topicActionState(topicId, webSession?.username);
  const repliesKey = v2exKeys.topicReplies(topicId, hasToken, accountKey, webSession?.username);
  const latestRepliesKey = v2exKeys.topicRepliesLatest(
    topicId,
    hasToken,
    accountKey,
    webSession?.username,
  );

  return useMutation({
    mutationKey: ['thankReply', topicId],
    mutationFn: (params: { replyId: number; once?: string; currentThanks?: number }) =>
      topics.thankReply(topicId, params.replyId, params.once),
    onMutate: async ({ replyId, currentThanks }) => {
      await Promise.all([
        queryClient.cancelQueries({ queryKey: actionStateKey }),
        queryClient.cancelQueries({ queryKey: repliesKey }),
        queryClient.cancelQueries({ queryKey: latestRepliesKey }),
      ]);

      const previousActionState = queryClient.getQueryData<TopicActionState>(actionStateKey);
      const previousReplies =
        queryClient.getQueryData<InfiniteData<PaginatedResult<Reply>>>(repliesKey);
      const previousLatestReplies =
        queryClient.getQueryData<InfiniteData<PaginatedResult<Reply>>>(latestRepliesKey);

      const existingReply =
        findReplyInInfinitePages(previousReplies, replyId) ??
        findReplyInInfinitePages(previousLatestReplies, replyId);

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
        queryClient.setQueryData<InfiniteData<PaginatedResult<Reply>>>(repliesKey, (prev) =>
          patchReplyInInfinitePages(prev, replyId, (item) => ({
            ...item,
            thanked: true,
            thanks: nextCount,
          })),
        );
      }

      if (previousLatestReplies) {
        queryClient.setQueryData<InfiniteData<PaginatedResult<Reply>>>(latestRepliesKey, (prev) =>
          patchReplyInInfinitePages(prev, replyId, (item) => ({
            ...item,
            thanked: true,
            thanks: nextCount,
          })),
        );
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

      queryClient.setQueryData<InfiniteData<PaginatedResult<Reply>>>(repliesKey, (current) =>
        patchReplyInInfinitePages(current, ctx.replyId, (item) => ({
          ...item,
          thanked: ctx.prevReplyThanked,
          thanks: ctx.prevReplyThanks,
        })),
      );

      queryClient.setQueryData<InfiniteData<PaginatedResult<Reply>>>(latestRepliesKey, (current) =>
        patchReplyInInfinitePages(current, ctx.replyId, (item) => ({
          ...item,
          thanked: ctx.prevReplyThanked,
          thanks: ctx.prevReplyThanks,
        })),
      );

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

export type CreateReplyInput =
  | string
  | { content: string; parentReplyId?: number; sortOrder?: ReplySortOrder };

export function useCreateReply(topicId: number) {
  const queryClient = useQueryClient();
  const { hasToken, webSession, accountKey } = useAuth();

  return useMutation({
    mutationFn: async (input: CreateReplyInput): Promise<CreateReplyResult> => {
      const content = typeof input === 'string' ? input : input.content;
      const parentReplyId = typeof input === 'string' ? undefined : input.parentReplyId;
      const sortOrder: ReplySortOrder =
        typeof input === 'string' ? 'default' : (input.sortOrder ?? 'default');
      const repliesKey = v2exKeys.topicReplies(topicId, hasToken, accountKey, webSession?.username);
      const latestRepliesKey = v2exKeys.topicRepliesLatest(
        topicId,
        hasToken,
        accountKey,
        webSession?.username,
      );
      const topicKey = v2exKeys.topic(topicId, hasToken, accountKey);
      const actionStateKey = v2exKeys.topicActionState(topicId, webSession?.username);
      const preReplies = queryClient.getQueryData<InfiniteData<PaginatedResult<Reply>>>(repliesKey);
      const preLatestReplies =
        queryClient.getQueryData<InfiniteData<PaginatedResult<Reply>>>(latestRepliesKey);

      const parentFieldName =
        preReplies?.pages[0]?.replyParentFieldName ??
        preLatestReplies?.pages[0]?.replyParentFieldName;

      const rawReply = await topics.reply(topicId, content, {
        ...(parentReplyId ? { parentReplyId } : {}),
        ...(parentFieldName ? { replyParentFieldName: parentFieldName } : {}),
      });
      const submission = consumeTopicReplySubmission(topicId);
      const cachedMe = queryClient.getQueryData<Member>(v2exKeys.me());
      const nowSec = Math.floor(Date.now() / 1000);

      const prevReplies =
        queryClient.getQueryData<InfiniteData<PaginatedResult<Reply>>>(repliesKey);
      const prevLatestReplies =
        queryClient.getQueryData<InfiniteData<PaginatedResult<Reply>>>(latestRepliesKey);
      const prevTopic = queryClient.getQueryData<TopicDetail>(topicKey);

      const pages = prevReplies?.pages ?? [];
      const knownTotalReplies = prevTopic?.replies ?? 0;
      const { isAtEnd, loadedCount, maxLoadedFloor } = resolveCreateReplyPlacement(
        pages,
        knownTotalReplies,
      );

      let latestMaxFloor = maxLoadedFloor;
      for (const page of prevLatestReplies?.pages ?? []) {
        for (const item of page.items) {
          if (item.floor !== undefined && item.floor > latestMaxFloor) {
            latestMaxFloor = item.floor;
          }
        }
      }

      const fallbackFloor =
        isAtEnd || sortOrder === 'latest'
          ? Math.max(latestMaxFloor, loadedCount, knownTotalReplies) + 1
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
          proTier: rawReply.member.proTier ?? cachedMe?.proTier,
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

      // Sync latest-first cache if it is populated (head page is pages[0]).
      let insertedIntoLatest = false;
      if (prevLatestReplies && prevLatestReplies.pages.length > 0) {
        const headPage = prevLatestReplies.pages[0];
        if (submission) {
          const normalizedSubPage: PaginatedResult<Reply> = {
            ...submission.bundle.replies,
            items: normalizePageRepliesFloors(submission.bundle.replies),
          };
          if (submission.page === headPage.page) {
            queryClient.setQueryData<InfiniteData<PaginatedResult<Reply>, LatestReadPage>>(
              latestRepliesKey,
              (prev) => {
                if (!prev || prev.pages.length === 0) return prev;
                return {
                  ...prev,
                  pages: [normalizedSubPage, ...prev.pages.slice(1)],
                };
              },
            );
            insertedIntoLatest = true;
          } else if (submission.page > headPage.page) {
            queryClient.setQueryData<InfiniteData<PaginatedResult<Reply>, LatestReadPage>>(
              latestRepliesKey,
              (prev) => {
                if (!prev || prev.pages.length === 0) return prev;
                const oldHead = prev.pages[0];
                const oldHeadParam: LatestReadPage = {
                  kind: 'page',
                  page: oldHead.page,
                  source: oldHead.source === 'v2' ? 'v2' : 'web',
                };
                return {
                  pages: [normalizedSubPage, ...prev.pages],
                  pageParams: [{ kind: 'latest-head' }, oldHeadParam, ...prev.pageParams.slice(1)],
                };
              },
            );
            insertedIntoLatest = true;
          }
        }

        if (!insertedIntoLatest) {
          const alreadyExists = prevLatestReplies.pages.some((p) =>
            p.items.some((item) => item.id === enrichedReply.id),
          );
          queryClient.setQueryData<InfiniteData<PaginatedResult<Reply>, LatestReadPage>>(
            latestRepliesKey,
            (prev) => {
              if (!prev || prev.pages.length === 0) return prev;
              return {
                ...prev,
                pages: prev.pages.map((page, idx) => {
                  if (idx !== 0) return page;
                  return {
                    ...page,
                    items: alreadyExists ? page.items : [...page.items, enrichedReply],
                  };
                }),
              };
            },
          );
          insertedIntoLatest = true;
        }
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
            canBoost: submission.bundle.actionState.canBoost,
            canFade: submission.bundle.actionState.canFade,
            canSticky: submission.bundle.actionState.canSticky,
            thankedReplyIds: Array.from(
              new Set([...prev.thankedReplyIds, ...submission.bundle.actionState.thankedReplyIds]),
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
            return {
              reply: enrichedReply,
              insertedIntoList: sortOrder === 'latest' ? insertedIntoLatest : false,
            };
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
      return {
        reply: enrichedReply,
        insertedIntoList: sortOrder === 'latest' ? insertedIntoLatest : false,
      };
    },
  });
}
