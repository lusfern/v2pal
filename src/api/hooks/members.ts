import { useEffect, useState } from 'react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { auth, members } from '@/api/api';
import { QUERY_STALE_TIME } from '@/api/config';
import type { DailyCheckinStatus } from '@/api/parsers';
import { v2exKeys } from '@/api/queryKeys';
import { withRequestDebugSource } from '@/api/requestDebugLogger';
import { getCachedWebOnce, type MemberActionState } from '@/api/web';
import { useAuth } from '@/store/AuthProvider';
import { getScopedPrefItem, setScopedPrefItem, STORAGE_KEYS } from '@/store/storage';
import { parseFavoriteNodesCache, serializeFavoriteNodesCache } from '@/utils/favoriteNodesCache';

export function useTokenInfo() {
  const { hasToken } = useAuth();
  return useQuery({
    queryKey: v2exKeys.token(),
    queryFn: () => auth.tokenInfo(),
    enabled: hasToken,
    staleTime: QUERY_STALE_TIME.MEMBER,
  });
}

const MEMBER_COLD_START_DEFER_MS = 1_500;
let memberColdStartReady = false;

export function useCurrentMember(options?: { deferOnColdStart?: boolean; enabled?: boolean }) {
  const { isHydrated, isAuthenticated } = useAuth();
  const enabled = options?.enabled ?? true;
  const shouldDefer = Boolean(options?.deferOnColdStart);
  const [coldStartReady, setColdStartReady] = useState(() => !shouldDefer || memberColdStartReady);

  useEffect(() => {
    if (!enabled || !shouldDefer || coldStartReady || !isHydrated || !isAuthenticated) return;
    const timer = setTimeout(() => {
      memberColdStartReady = true;
      setColdStartReady(true);
    }, MEMBER_COLD_START_DEFER_MS);
    return () => clearTimeout(timer);
  }, [coldStartReady, enabled, isAuthenticated, isHydrated, shouldDefer]);

  return useQuery({
    queryKey: v2exKeys.me(),
    queryFn: () => withRequestDebugSource('CurrentMember', () => auth.me(), { onlyIfUnset: true }),
    enabled: isHydrated && isAuthenticated && enabled && (!shouldDefer || coldStartReady),
    staleTime: QUERY_STALE_TIME.MEMBER,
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

export function useMemberTopics(username?: string, enabled = true) {
  return useInfiniteQuery({
    queryKey: v2exKeys.memberTopics(username ?? ''),
    queryFn: ({ pageParam }) => members.topics(username!, pageParam),
    initialPageParam: 1,
    getNextPageParam: (lastPage) => (lastPage.hasMore ? lastPage.page + 1 : undefined),
    enabled: Boolean(username) && enabled,
    staleTime: QUERY_STALE_TIME.FEED,
  });
}

export function useMemberReplies(username?: string, enabled = true) {
  return useInfiniteQuery({
    queryKey: v2exKeys.memberReplies(username ?? ''),
    queryFn: ({ pageParam }) => members.replies(username!, pageParam),
    initialPageParam: 1,
    getNextPageParam: (lastPage) => (lastPage.hasMore ? lastPage.page + 1 : undefined),
    enabled: Boolean(username) && enabled,
    staleTime: QUERY_STALE_TIME.FEED,
  });
}

export function useFavoriteTopics(enabled = true) {
  const { isHydrated, hasWebSession } = useAuth();
  return useInfiniteQuery({
    queryKey: v2exKeys.favoriteTopics(),
    queryFn: ({ pageParam }) =>
      withRequestDebugSource('FavoriteTopics', () => members.favoriteTopics(pageParam), {
        onlyIfUnset: true,
      }),
    initialPageParam: 1,
    getNextPageParam: (lastPage) => (lastPage.hasMore ? lastPage.page + 1 : undefined),
    enabled: isHydrated && hasWebSession && enabled,
    staleTime: QUERY_STALE_TIME.FEED,
  });
}

const FAVORITE_NODES_CACHE_WARMUP_DELAY_MS = 1_200;
const FAVORITE_NODES_CACHE_STALE_UPDATED_AT = 1;

export function useFavoriteNodes(enabled = true) {
  const { isHydrated, hasWebSession, accountKey } = useAuth();
  const queryClient = useQueryClient();

  useEffect(() => {
    if (
      !isHydrated ||
      !hasWebSession ||
      accountKey === 'guest' ||
      enabled ||
      queryClient.getQueryData(v2exKeys.favoriteNodes())
    ) {
      return;
    }
    let active = true;
    const timer = setTimeout(() => {
      void getScopedPrefItem(STORAGE_KEYS.FAVORITE_NODES_CACHE, accountKey).then((raw) => {
        if (!active) return;
        const parsed = parseFavoriteNodesCache(raw);
        if (!parsed) return;
        if (queryClient.getQueryData(v2exKeys.favoriteNodes())) return;
        queryClient.setQueryData(v2exKeys.favoriteNodes(), parsed, {
          updatedAt: FAVORITE_NODES_CACHE_STALE_UPDATED_AT,
        });
      });
    }, FAVORITE_NODES_CACHE_WARMUP_DELAY_MS);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [accountKey, enabled, hasWebSession, isHydrated, queryClient]);

  return useQuery({
    queryKey: v2exKeys.favoriteNodes(),
    queryFn: async () => {
      const items = await withRequestDebugSource('FavoriteNodes', () => members.favoriteNodes(), {
        onlyIfUnset: true,
      });
      if (accountKey !== 'guest') {
        void setScopedPrefItem(
          STORAGE_KEYS.FAVORITE_NODES_CACHE,
          accountKey,
          serializeFavoriteNodesCache(items),
        );
      }
      return items;
    },
    enabled: isHydrated && hasWebSession && enabled,
    staleTime: QUERY_STALE_TIME.NODE,
  });
}

const BALANCE_COLD_START_DEFER_MS = 1_000;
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
    queryFn: () => withRequestDebugSource('MyBalance', () => members.balance(), { onlyIfUnset: true }),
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
      return members.toggleFollow(username, params.currentlyFollowing, params.memberId, cachedOnce);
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
