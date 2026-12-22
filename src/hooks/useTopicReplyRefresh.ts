import { onlineManager, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { useIsFocused } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, type AppStateStatus } from 'react-native';

import { nextReadPage, topics, type ReadPage } from '@/api/api';
import { v2exKeys } from '@/api/queryKeys';
import { withRequestDebugSource } from '@/api/requestDebugLogger';
import type { PaginatedResult, Reply, TopicDetail } from '@/api/types';
import { useAuth } from '@/store/AuthProvider';
import {
  buildLastPageProbeParam,
  diffNewReplies,
  isPendingTopicUpdateFresh,
  mergeProbedTailPages,
  shouldRunTopicBottomAutoCheck,
  shouldRunTopicForegroundCheck,
} from '@/utils/topicReplyRefresh';

export interface PendingTopicReplyUpdate {
  scopeSignature: string;
  count: number;
  firstNewReplyId: number;
  firstNewFloor?: number;
  fetchedAt: number;
  probedPages: PaginatedResult<Reply>[];
  probedPageParams: ReadPage[];
}

export type TopicBottomRefreshState =
  | { scopeSignature: string; kind: 'idle' }
  | { scopeSignature: string; kind: 'checking'; source: 'auto' | 'manual' }
  | { scopeSignature: string; kind: 'updated'; count: number }
  | { scopeSignature: string; kind: 'upToDate' }
  | { scopeSignature: string; kind: 'error' };

interface ProbeTailResult {
  probedPages: PaginatedResult<Reply>[];
  probedPageParams: ReadPage[];
  diff: ReturnType<typeof diffNewReplies>;
}

export interface UseTopicReplyRefreshOptions {
  topicId: number;
  enabled: boolean;
  repliesData: InfiniteData<PaginatedResult<Reply>, unknown> | undefined;
  repliesDataUpdatedAt: number;
  hasNextPage: boolean;
  isLoadingOrRefetching: boolean;
  isFetchingNextPage: boolean;
  isSubmittingReply: boolean;
  excludedReplyIds: ReadonlySet<number>;
  isReplyHidden: (replyId: number) => boolean;
  isUserBlocked: (username?: string, memberId?: number) => boolean;
  isNearBottomRef: React.RefObject<boolean>;
  onScrollToNewReply: (replyId: number) => void;
}

export interface UseTopicReplyRefreshResult {
  pendingReplyUpdate: PendingTopicReplyUpdate | null;
  bottomRefreshState: TopicBottomRefreshState;
  applyPendingReplyUpdate: () => void;
  dismissPendingReplyUpdate: () => void;
  notifyReachedBottom: () => void;
  triggerManualBottomRefresh: () => void;
  resetOnManualPullRefresh: () => void;
}

const BOTTOM_STATUS_RESET_MS = 2400;

export function useTopicReplyRefresh({
  topicId,
  enabled,
  repliesData,
  repliesDataUpdatedAt,
  hasNextPage,
  isLoadingOrRefetching,
  isFetchingNextPage,
  isSubmittingReply,
  excludedReplyIds,
  isReplyHidden,
  isUserBlocked,
  isNearBottomRef,
  onScrollToNewReply,
}: UseTopicReplyRefreshOptions): UseTopicReplyRefreshResult {
  const queryClient = useQueryClient();
  const isScreenFocused = useIsFocused();
  const { hasToken, accountKey, webSession } = useAuth();
  const webUsername = webSession?.username;

  const repliesQueryKey = useMemo(
    () => v2exKeys.topicReplies(topicId, hasToken, accountKey, webUsername),
    [topicId, hasToken, accountKey, webUsername],
  );
  const topicQueryKey = useMemo(
    () => v2exKeys.topic(topicId, hasToken, accountKey),
    [topicId, hasToken, accountKey],
  );
  const scopeSignature = `${topicId}:${hasToken ? '1' : '0'}:${accountKey}:${webUsername ?? ''}`;

  const [pendingUpdateState, setPendingUpdateState] = useState<PendingTopicReplyUpdate | null>(
    null,
  );
  const [bottomRefreshRaw, setBottomRefreshRaw] = useState<TopicBottomRefreshState>({
    scopeSignature,
    kind: 'idle',
  });

  const pendingUpdateRef = useRef<PendingTopicReplyUpdate | null>(null);
  const probeInFlightRef = useRef(false);
  const lastCheckedAtRef = useRef(0);
  const statusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);
  const appStateRef = useRef<AppStateStatus>(
    (AppState.currentState as AppStateStatus | null | undefined) ?? 'active',
  );
  const prevScopeRef = useRef(scopeSignature);

  const latestRef = useRef({
    topicId,
    enabled,
    isScreenFocused,
    hasToken,
    repliesData,
    repliesDataUpdatedAt,
    hasNextPage,
    isLoadingOrRefetching,
    isFetchingNextPage,
    isSubmittingReply,
    excludedReplyIds,
    isReplyHidden,
    isUserBlocked,
    repliesQueryKey,
    topicQueryKey,
    scopeSignature,
    onScrollToNewReply,
  });

  useEffect(() => {
    latestRef.current = {
      topicId,
      enabled,
      isScreenFocused,
      hasToken,
      repliesData,
      repliesDataUpdatedAt,
      hasNextPage,
      isLoadingOrRefetching,
      isFetchingNextPage,
      isSubmittingReply,
      excludedReplyIds,
      isReplyHidden,
      isUserBlocked,
      repliesQueryKey,
      topicQueryKey,
      scopeSignature,
      onScrollToNewReply,
    };
  });

  useEffect(() => {
    if (prevScopeRef.current !== scopeSignature) {
      prevScopeRef.current = scopeSignature;
      pendingUpdateRef.current = null;
      probeInFlightRef.current = false;
      lastCheckedAtRef.current = 0;
      if (statusTimerRef.current) {
        clearTimeout(statusTimerRef.current);
        statusTimerRef.current = null;
      }
    }
  }, [scopeSignature]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (statusTimerRef.current) {
        clearTimeout(statusTimerRef.current);
        statusTimerRef.current = null;
      }
    };
  }, []);

  const setPendingUpdateSynced = useCallback((next: PendingTopicReplyUpdate | null) => {
    pendingUpdateRef.current = next;
    setPendingUpdateState(next);
  }, []);

  const setTransientBottomState = useCallback(
    (next: TopicBottomRefreshState, autoResetMs?: number) => {
      if (statusTimerRef.current) {
        clearTimeout(statusTimerRef.current);
        statusTimerRef.current = null;
      }
      setBottomRefreshRaw(next);
      if (autoResetMs && autoResetMs > 0) {
        const expectedScope = next.scopeSignature;
        statusTimerRef.current = setTimeout(() => {
          statusTimerRef.current = null;
          if (!mountedRef.current) return;
          setBottomRefreshRaw((curr) =>
            curr.scopeSignature === expectedScope ? { scopeSignature: expectedScope, kind: 'idle' } : curr,
          );
        }, autoResetMs);
      }
    },
    [],
  );

  const commitProbedTail = useCallback(
    (probedPages: PaginatedResult<Reply>[], probedPageParams: ReadPage[], addedCount: number) => {
      const { repliesQueryKey: rKey, topicQueryKey: tKey } = latestRef.current;
      queryClient.setQueryData<InfiniteData<PaginatedResult<Reply>, unknown>>(rKey, (prev) =>
        mergeProbedTailPages(prev, probedPages, probedPageParams),
      );
      if (addedCount > 0) {
        queryClient.setQueryData<TopicDetail>(tKey, (prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            replies: prev.replies + addedCount,
          };
        });
      }
    },
    [queryClient],
  );

  const probeTailPages = useCallback(async (debugSource: string): Promise<ProbeTailResult | null> => {
    const snapshot = latestRef.current;
    const currentData =
      queryClient.getQueryData<InfiniteData<PaginatedResult<Reply>, unknown>>(
        snapshot.repliesQueryKey,
      ) ?? snapshot.repliesData;
    if (!currentData || currentData.pages.length === 0) return null;

    const lastIndex = currentData.pages.length - 1;
    const lastPage = currentData.pages[lastIndex];
    const lastPageParam = currentData.pageParams[lastIndex];
    const probeParam = buildLastPageProbeParam(lastPage, lastPageParam);

    const refreshedLastPage = await withRequestDebugSource(debugSource, () =>
      topics.replies(snapshot.topicId, probeParam, () => true),
    );

    const probedPages: PaginatedResult<Reply>[] = [refreshedLastPage];
    const probedPageParams: ReadPage[] = [probeParam];

    // If new replies crossed into a brand new page, fetch that next page too so we capture them seamlessly.
    if (refreshedLastPage.hasMore) {
      const nextParam = nextReadPage(refreshedLastPage, snapshot.hasToken);
      if (nextParam !== undefined) {
        try {
          const nextPage = await withRequestDebugSource(debugSource, () =>
            topics.replies(snapshot.topicId, nextParam, () => true),
          );
          probedPages.push(nextPage);
          probedPageParams.push(nextParam);
        } catch {
          // Keep refreshedLastPage even if the newly opened next page fails; user can paginate it normally.
        }
      }
    }

    if (!mountedRef.current || latestRef.current.scopeSignature !== snapshot.scopeSignature) {
      return null;
    }

    const freshCurrentData =
      queryClient.getQueryData<InfiniteData<PaginatedResult<Reply>, unknown>>(
        snapshot.repliesQueryKey,
      ) ?? currentData;

    const diff = diffNewReplies(freshCurrentData.pages, probedPages, {
      isReplyHidden: latestRef.current.isReplyHidden,
      isUserBlocked: latestRef.current.isUserBlocked,
      excludedReplyIds: latestRef.current.excludedReplyIds,
    });

    return {
      probedPages,
      probedPageParams,
      diff,
    };
  }, [queryClient]);

  const runForegroundProbe = useCallback(async () => {
    const snap = latestRef.current;
    const now = Date.now();
    const effectiveUpdatedAt = Math.max(snap.repliesDataUpdatedAt, lastCheckedAtRef.current);

    if (
      !shouldRunTopicForegroundCheck({
        enabled: snap.enabled && snap.isScreenFocused,
        isOnline: onlineManager.isOnline(),
        hasPages: Boolean(snap.repliesData?.pages.length),
        hasNextPage: snap.hasNextPage,
        isLoadingOrRefetching: snap.isLoadingOrRefetching,
        isFetchingNextPage: snap.isFetchingNextPage,
        isSubmittingReply: snap.isSubmittingReply,
        isProbeInFlight: probeInFlightRef.current,
        isNearBottom: isNearBottomRef.current,
        effectiveUpdatedAt,
        lastCheckedAt: lastCheckedAtRef.current,
        now,
      })
    ) {
      return;
    }

    probeInFlightRef.current = true;
    lastCheckedAtRef.current = now;
    const targetScope = snap.scopeSignature;

    try {
      const result = await probeTailPages('TopicForegroundCheck');
      if (!result || !mountedRef.current || latestRef.current.scopeSignature !== targetScope) {
        return;
      }

      if (result.diff.count > 0 && result.diff.firstNewReplyId !== null) {
        if (isNearBottomRef.current) {
          // User is already at the bottom: append directly without requiring a manual tap or haptic.
          setPendingUpdateSynced(null);
          commitProbedTail(result.probedPages, result.probedPageParams, result.diff.count);
          setTransientBottomState(
            { scopeSignature: targetScope, kind: 'updated', count: result.diff.count },
            BOTTOM_STATUS_RESET_MS,
          );
        } else {
          setPendingUpdateSynced({
            scopeSignature: targetScope,
            count: result.diff.count,
            firstNewReplyId: result.diff.firstNewReplyId,
            firstNewFloor: result.diff.firstNewFloor,
            fetchedAt: Date.now(),
            probedPages: result.probedPages,
            probedPageParams: result.probedPageParams,
          });
        }
      }
    } catch {
      // Foreground probe is silent and best-effort.
    } finally {
      probeInFlightRef.current = false;
    }
  }, [commitProbedTail, isNearBottomRef, probeTailPages, setPendingUpdateSynced, setTransientBottomState]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState) => {
      const prevState = appStateRef.current;
      appStateRef.current = nextState;
      if (prevState !== 'active' && nextState === 'active') {
        void runForegroundProbe();
      }
    });
    return () => {
      subscription.remove();
    };
  }, [runForegroundProbe]);

  const runBottomCheck = useCallback(
    async (source: 'auto' | 'manual') => {
      const snap = latestRef.current;
      const now = Date.now();
      const targetScope = snap.scopeSignature;

      // If we already have a fresh buffered update from a foreground check, apply it immediately.
      const buffered = pendingUpdateRef.current;
      if (
        buffered &&
        buffered.scopeSignature === targetScope &&
        isPendingTopicUpdateFresh(buffered.fetchedAt, now)
      ) {
        setPendingUpdateSynced(null);
        commitProbedTail(buffered.probedPages, buffered.probedPageParams, buffered.count);
        lastCheckedAtRef.current = now;
        if (source === 'manual') {
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        }
        setTransientBottomState(
          { scopeSignature: targetScope, kind: 'updated', count: buffered.count },
          BOTTOM_STATUS_RESET_MS,
        );
        return;
      }

      if (source === 'auto') {
        const effectiveUpdatedAt = Math.max(snap.repliesDataUpdatedAt, lastCheckedAtRef.current);
        if (
          !shouldRunTopicBottomAutoCheck({
            enabled: snap.enabled && snap.isScreenFocused,
            isOnline: onlineManager.isOnline(),
            hasPages: Boolean(snap.repliesData?.pages.length),
            hasNextPage: snap.hasNextPage,
            isLoadingOrRefetching: snap.isLoadingOrRefetching,
            isFetchingNextPage: snap.isFetchingNextPage,
            isSubmittingReply: snap.isSubmittingReply,
            isProbeInFlight: probeInFlightRef.current,
            effectiveUpdatedAt,
            lastCheckedAt: lastCheckedAtRef.current,
            now,
          })
        ) {
          return;
        }
      } else {
        if (
          !snap.enabled ||
          !snap.repliesData?.pages.length ||
          snap.hasNextPage ||
          snap.isLoadingOrRefetching ||
          snap.isFetchingNextPage ||
          snap.isSubmittingReply ||
          probeInFlightRef.current
        ) {
          return;
        }
        if (!onlineManager.isOnline()) {
          setTransientBottomState(
            { scopeSignature: targetScope, kind: 'error' },
            BOTTOM_STATUS_RESET_MS,
          );
          return;
        }
      }

      probeInFlightRef.current = true;
      lastCheckedAtRef.current = now;
      setTransientBottomState({ scopeSignature: targetScope, kind: 'checking', source });

      try {
        const result = await probeTailPages(
          source === 'auto' ? 'TopicBottomAutoCheck' : 'TopicBottomPullRefresh',
        );
        if (!result || !mountedRef.current || latestRef.current.scopeSignature !== targetScope) {
          return;
        }

        if (result.diff.count > 0) {
          setPendingUpdateSynced(null);
          commitProbedTail(result.probedPages, result.probedPageParams, result.diff.count);
          if (source === 'manual') {
            void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          }
          setTransientBottomState(
            { scopeSignature: targetScope, kind: 'updated', count: result.diff.count },
            BOTTOM_STATUS_RESET_MS,
          );
        } else if (source === 'manual') {
          void Haptics.selectionAsync();
          setTransientBottomState(
            { scopeSignature: targetScope, kind: 'upToDate' },
            BOTTOM_STATUS_RESET_MS,
          );
        } else {
          setTransientBottomState({ scopeSignature: targetScope, kind: 'idle' });
        }
      } catch {
        if (!mountedRef.current || latestRef.current.scopeSignature !== targetScope) return;
        if (source === 'manual') {
          setTransientBottomState(
            { scopeSignature: targetScope, kind: 'error' },
            BOTTOM_STATUS_RESET_MS,
          );
        } else {
          setTransientBottomState({ scopeSignature: targetScope, kind: 'idle' });
        }
      } finally {
        probeInFlightRef.current = false;
      }
    },
    [commitProbedTail, probeTailPages, setPendingUpdateSynced, setTransientBottomState],
  );

  const notifyReachedBottom = useCallback(() => {
    void runBottomCheck('auto');
  }, [runBottomCheck]);

  const triggerManualBottomRefresh = useCallback(() => {
    void runBottomCheck('manual');
  }, [runBottomCheck]);

  const applyPendingReplyUpdate = useCallback(() => {
    const current = pendingUpdateRef.current;
    const snap = latestRef.current;
    if (!current || current.scopeSignature !== snap.scopeSignature) return;

    setPendingUpdateSynced(null);
    void Haptics.selectionAsync();

    if (isPendingTopicUpdateFresh(current.fetchedAt, Date.now())) {
      commitProbedTail(current.probedPages, current.probedPageParams, current.count);
      lastCheckedAtRef.current = Date.now();
      snap.onScrollToNewReply(current.firstNewReplyId);
      return;
    }

    // Buffer expired (>2m): run a fresh probe and jump to the first newly arrived reply.
    if (probeInFlightRef.current) return;
    probeInFlightRef.current = true;
    lastCheckedAtRef.current = Date.now();
    const targetScope = snap.scopeSignature;

    void probeTailPages('TopicPendingUpdateStaleApply')
      .then((result) => {
        if (!result || !mountedRef.current || latestRef.current.scopeSignature !== targetScope) {
          return;
        }
        if (result.diff.count > 0 && result.diff.firstNewReplyId !== null) {
          commitProbedTail(result.probedPages, result.probedPageParams, result.diff.count);
          latestRef.current.onScrollToNewReply(result.diff.firstNewReplyId);
        } else {
          // Even if count became 0 (e.g. deleted), still fall back to jumping to the original floor if present.
          commitProbedTail(result.probedPages, result.probedPageParams, 0);
        }
      })
      .catch(() => {
        // Silent failure; user can still pull up at the bottom or pull down at the top.
      })
      .finally(() => {
        probeInFlightRef.current = false;
      });
  }, [commitProbedTail, probeTailPages, setPendingUpdateSynced]);

  const dismissPendingReplyUpdate = useCallback(() => {
    setPendingUpdateSynced(null);
  }, [setPendingUpdateSynced]);

  const resetOnManualPullRefresh = useCallback(() => {
    setPendingUpdateSynced(null);
    lastCheckedAtRef.current = Date.now();
    setTransientBottomState({ scopeSignature: latestRef.current.scopeSignature, kind: 'idle' });
  }, [setPendingUpdateSynced, setTransientBottomState]);

  const activePendingUpdate =
    pendingUpdateState?.scopeSignature === scopeSignature ? pendingUpdateState : null;
  const activeBottomRefreshState: TopicBottomRefreshState =
    bottomRefreshRaw.scopeSignature === scopeSignature
      ? bottomRefreshRaw
      : { scopeSignature, kind: 'idle' };

  return {
    pendingReplyUpdate: activePendingUpdate,
    bottomRefreshState: activeBottomRefreshState,
    applyPendingReplyUpdate,
    dismissPendingReplyUpdate,
    notifyReachedBottom,
    triggerManualBottomRefresh,
    resetOnManualPullRefresh,
  };
}
