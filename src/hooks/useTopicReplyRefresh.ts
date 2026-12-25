import { onlineManager, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import * as Haptics from '@/utils/haptics';
import { useIsFocused } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, type AppStateStatus } from 'react-native';

import { nextReadPage, topics, type ReadPage } from '@/api/api';
import { v2exKeys } from '@/api/queryKeys';
import { withRequestDebugSource } from '@/api/requestDebugLogger';
import type { PaginatedResult, Reply, TopicDetail } from '@/api/types';
import {
  mergeProbedHeadPages,
  normalizePageRepliesFloors,
  type ReplySortOrder,
} from '@/api/replySortUtils';
import { useAuth } from '@/store/AuthProvider';
import {
  buildLastPageProbeParam,
  diffNewReplies,
  isPendingTopicUpdateFresh,
  mergeProbedTailPages,
  shouldRunTopicBottomAutoCheck,
  shouldRunTopicForegroundCheck,
  shouldRunTopicLatestHeadAutoCheck,
} from '@/utils/topicReplyRefresh';

export interface PendingTopicReplyUpdate {
  scopeSignature: string;
  count: number;
  newReplyIds: number[];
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
  sortOrder?: ReplySortOrder;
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
  isNearTopRef?: React.RefObject<boolean>;
  onScrollToNewReply: (replyId: number) => void;
  onAutoLatestHeadUpdated?: (count: number) => void;
  onNewRepliesCommitted?: (replyIds: number[]) => void;
}

export type LatestHeadManualRefreshResult =
  | { outcome: 'updated'; count: number }
  | { outcome: 'upToDate' }
  | { outcome: 'error' }
  | { outcome: 'skipped' };

export interface UseTopicReplyRefreshResult {
  pendingReplyUpdate: PendingTopicReplyUpdate | null;
  bottomRefreshState: TopicBottomRefreshState;
  isRefreshingLatestHead: boolean;
  applyPendingReplyUpdate: () => void;
  dismissPendingReplyUpdate: () => void;
  notifyReachedBottom: () => void;
  triggerManualBottomRefresh: () => void;
  notifyReachedLatestHead: () => void;
  triggerManualLatestHeadRefresh: () => Promise<LatestHeadManualRefreshResult>;
  resetOnManualPullRefresh: () => void;
}

const BOTTOM_STATUS_RESET_MS = 2400;

export function useTopicReplyRefresh({
  topicId,
  enabled,
  sortOrder = 'default',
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
  isNearTopRef,
  onScrollToNewReply,
  onAutoLatestHeadUpdated,
  onNewRepliesCommitted,
}: UseTopicReplyRefreshOptions): UseTopicReplyRefreshResult {
  const queryClient = useQueryClient();
  const isScreenFocused = useIsFocused();
  const { hasToken, accountKey, webSession } = useAuth();
  const webUsername = webSession?.username;

  const repliesQueryKey = useMemo(
    () =>
      sortOrder === 'latest'
        ? v2exKeys.topicRepliesLatest(topicId, hasToken, accountKey, webUsername)
        : v2exKeys.topicReplies(topicId, hasToken, accountKey, webUsername),
    [sortOrder, topicId, hasToken, accountKey, webUsername],
  );
  const siblingRepliesQueryKey = useMemo(
    () =>
      sortOrder === 'latest'
        ? v2exKeys.topicReplies(topicId, hasToken, accountKey, webUsername)
        : v2exKeys.topicRepliesLatest(topicId, hasToken, accountKey, webUsername),
    [sortOrder, topicId, hasToken, accountKey, webUsername],
  );
  const topicQueryKey = useMemo(
    () => v2exKeys.topic(topicId, hasToken, accountKey),
    [topicId, hasToken, accountKey],
  );
  const scopeSignature = `${topicId}:${sortOrder}:${hasToken ? '1' : '0'}:${accountKey}:${webUsername ?? ''}`;

  const [pendingUpdateState, setPendingUpdateState] = useState<PendingTopicReplyUpdate | null>(
    null,
  );
  const [bottomRefreshRaw, setBottomRefreshRaw] = useState<TopicBottomRefreshState>({
    scopeSignature,
    kind: 'idle',
  });
  const [latestHeadRefreshingScope, setLatestHeadRefreshingScope] = useState<string | null>(null);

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
    sortOrder,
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
    siblingRepliesQueryKey,
    topicQueryKey,
    scopeSignature,
    onScrollToNewReply,
    onAutoLatestHeadUpdated,
    onNewRepliesCommitted,
  });

  useEffect(() => {
    latestRef.current = {
      topicId,
      enabled,
      sortOrder,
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
      siblingRepliesQueryKey,
      topicQueryKey,
      scopeSignature,
      onScrollToNewReply,
      onAutoLatestHeadUpdated,
      onNewRepliesCommitted,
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

  const commitProbedPages = useCallback(
    (
      probedPages: PaginatedResult<Reply>[],
      probedPageParams: ReadPage[],
      addedCount: number,
      newReplyIds?: number[],
    ) => {
      const {
        repliesQueryKey: rKey,
        siblingRepliesQueryKey: sKey,
        topicQueryKey: tKey,
        sortOrder: currentSort,
        onNewRepliesCommitted: notifyCommitted,
      } = latestRef.current;
      queryClient.setQueryData<InfiniteData<PaginatedResult<Reply>, unknown>>(rKey, (prev) =>
        currentSort === 'latest'
          ? mergeProbedHeadPages(prev, probedPages, probedPageParams)
          : mergeProbedTailPages(prev, probedPages, probedPageParams),
      );
      // Keep single-page sibling sort cache in sync when already populated, so toggling sort shows fresh replies.
      if (probedPages.length === 1 && probedPages[0].page === 1 && !probedPages[0].hasMore) {
        const sibling = queryClient.getQueryData<InfiniteData<PaginatedResult<Reply>, unknown>>(sKey);
        if (sibling && sibling.pages.length === 1 && sibling.pages[0].page === 1) {
          const syncedPage =
            currentSort === 'default'
              ? { ...probedPages[0], items: normalizePageRepliesFloors(probedPages[0]) }
              : probedPages[0];
          queryClient.setQueryData<InfiniteData<PaginatedResult<Reply>, unknown>>(sKey, {
            ...sibling,
            pages: [syncedPage],
          });
        }
      }
      if (addedCount > 0) {
        queryClient.setQueryData<TopicDetail>(tKey, (prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            replies: prev.replies + addedCount,
          };
        });
        if (newReplyIds && newReplyIds.length > 0) {
          notifyCommitted?.(newReplyIds);
        }
      }
    },
    [queryClient],
  );

  const probeNewestPages = useCallback(async (debugSource: string): Promise<ProbeTailResult | null> => {
    const snapshot = latestRef.current;
    const currentData =
      queryClient.getQueryData<InfiniteData<PaginatedResult<Reply>, unknown>>(
        snapshot.repliesQueryKey,
      ) ?? snapshot.repliesData;
    if (!currentData || currentData.pages.length === 0) return null;

    const targetIndex = snapshot.sortOrder === 'latest' ? 0 : currentData.pages.length - 1;
    const targetPage = currentData.pages[targetIndex];
    const targetPageParam = currentData.pageParams[targetIndex];
    const probeParam = buildLastPageProbeParam(targetPage, targetPageParam);

    const rawRefreshedPage = await withRequestDebugSource(debugSource, () =>
      topics.replies(snapshot.topicId, probeParam, () => true),
    );
    const refreshedPage: PaginatedResult<Reply> =
      snapshot.sortOrder === 'latest'
        ? { ...rawRefreshedPage, items: normalizePageRepliesFloors(rawRefreshedPage) }
        : rawRefreshedPage;

    const probedPages: PaginatedResult<Reply>[] = [refreshedPage];
    const probedPageParams: ReadPage[] = [probeParam];

    // If new replies crossed into a brand new page, fetch that next page too so we capture them seamlessly.
    if (refreshedPage.hasMore) {
      const nextParam = nextReadPage(refreshedPage, snapshot.hasToken);
      if (nextParam !== undefined) {
        try {
          const rawNextPage = await withRequestDebugSource(debugSource, () =>
            topics.replies(snapshot.topicId, nextParam, () => true),
          );
          const nextPage: PaginatedResult<Reply> =
            snapshot.sortOrder === 'latest'
              ? { ...rawNextPage, items: normalizePageRepliesFloors(rawNextPage) }
              : rawNextPage;
          probedPages.push(nextPage);
          probedPageParams.push(nextParam);
        } catch {
          // Keep refreshedPage even if the newly opened next page fails; user can paginate it normally.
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
    const nearTop = Boolean(isNearTopRef?.current);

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
        isNearTop: nearTop,
        sortOrder: snap.sortOrder,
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
      const result = await probeNewestPages('TopicForegroundCheck');
      if (!result || !mountedRef.current || latestRef.current.scopeSignature !== targetScope) {
        return;
      }

      if (result.diff.count > 0 && result.diff.firstNewReplyId !== null) {
        const newReplyIds = result.diff.newReplies.map((r) => r.id);
        const isAtFreshEdge =
          snap.sortOrder === 'latest' ? Boolean(isNearTopRef?.current) : isNearBottomRef.current;
        if (isAtFreshEdge) {
          // User is already at the fresh edge (top for latest, bottom for default): merge directly.
          setPendingUpdateSynced(null);
          commitProbedPages(
            result.probedPages,
            result.probedPageParams,
            result.diff.count,
            newReplyIds,
          );
          if (snap.sortOrder !== 'latest') {
            setTransientBottomState(
              { scopeSignature: targetScope, kind: 'updated', count: result.diff.count },
              BOTTOM_STATUS_RESET_MS,
            );
          }
        } else {
          const jumpTarget =
            snap.sortOrder === 'latest'
              ? result.diff.newReplies[result.diff.newReplies.length - 1]
              : result.diff.newReplies[0];
          setPendingUpdateSynced({
            scopeSignature: targetScope,
            count: result.diff.count,
            newReplyIds,
            firstNewReplyId: jumpTarget?.id ?? result.diff.firstNewReplyId,
            firstNewFloor: jumpTarget?.floor ?? result.diff.firstNewFloor,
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
  }, [
    commitProbedPages,
    isNearBottomRef,
    isNearTopRef,
    probeNewestPages,
    setPendingUpdateSynced,
    setTransientBottomState,
  ]);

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
      // In latest-first sort, newest replies live at the top; bottom refresh is disabled.
      if (snap.sortOrder === 'latest') {
        return;
      }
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
        commitProbedPages(
          buffered.probedPages,
          buffered.probedPageParams,
          buffered.count,
          buffered.newReplyIds,
        );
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
        const result = await probeNewestPages(
          source === 'auto' ? 'TopicBottomAutoCheck' : 'TopicBottomPullRefresh',
        );
        if (!result || !mountedRef.current || latestRef.current.scopeSignature !== targetScope) {
          return;
        }

        if (result.diff.count > 0) {
          setPendingUpdateSynced(null);
          commitProbedPages(
            result.probedPages,
            result.probedPageParams,
            result.diff.count,
            result.diff.newReplies.map((r) => r.id),
          );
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
    [commitProbedPages, probeNewestPages, setPendingUpdateSynced, setTransientBottomState],
  );

  const notifyReachedBottom = useCallback(() => {
    void runBottomCheck('auto');
  }, [runBottomCheck]);

  const triggerManualBottomRefresh = useCallback(() => {
    void runBottomCheck('manual');
  }, [runBottomCheck]);

  const notifyReachedLatestHead = useCallback(() => {
    const snap = latestRef.current;
    if (snap.sortOrder !== 'latest') return;
    const now = Date.now();
    const targetScope = snap.scopeSignature;

    const buffered = pendingUpdateRef.current;
    if (
      buffered &&
      buffered.scopeSignature === targetScope &&
      isPendingTopicUpdateFresh(buffered.fetchedAt, now)
    ) {
      setPendingUpdateSynced(null);
      commitProbedPages(
        buffered.probedPages,
        buffered.probedPageParams,
        buffered.count,
        buffered.newReplyIds,
      );
      lastCheckedAtRef.current = now;
      latestRef.current.onAutoLatestHeadUpdated?.(buffered.count);
      return;
    }

    const effectiveUpdatedAt = Math.max(snap.repliesDataUpdatedAt, lastCheckedAtRef.current);
    if (
      !shouldRunTopicLatestHeadAutoCheck({
        enabled: snap.enabled && snap.isScreenFocused,
        isOnline: onlineManager.isOnline(),
        hasPages: Boolean(snap.repliesData?.pages.length),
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

    probeInFlightRef.current = true;
    lastCheckedAtRef.current = now;

    void probeNewestPages('TopicLatestHeadAutoCheck')
      .then((result) => {
        if (!result || !mountedRef.current || latestRef.current.scopeSignature !== targetScope) {
          return;
        }
        if (result.diff.count > 0) {
          setPendingUpdateSynced(null);
          commitProbedPages(
            result.probedPages,
            result.probedPageParams,
            result.diff.count,
            result.diff.newReplies.map((r) => r.id),
          );
          latestRef.current.onAutoLatestHeadUpdated?.(result.diff.count);
        }
      })
      .catch(() => {
        // Silent best-effort auto-check when scrolling back up near the first reply.
      })
      .finally(() => {
        probeInFlightRef.current = false;
      });
  }, [commitProbedPages, probeNewestPages, setPendingUpdateSynced]);

  const triggerManualLatestHeadRefresh = useCallback(async (): Promise<LatestHeadManualRefreshResult> => {
    const snap = latestRef.current;
    if (
      snap.sortOrder !== 'latest' ||
      !snap.enabled ||
      !snap.repliesData?.pages.length ||
      snap.isLoadingOrRefetching ||
      snap.isSubmittingReply ||
      probeInFlightRef.current
    ) {
      return { outcome: 'skipped' };
    }

    const now = Date.now();
    const targetScope = snap.scopeSignature;

    const buffered = pendingUpdateRef.current;
    if (
      buffered &&
      buffered.scopeSignature === targetScope &&
      isPendingTopicUpdateFresh(buffered.fetchedAt, now)
    ) {
      setPendingUpdateSynced(null);
      commitProbedPages(
        buffered.probedPages,
        buffered.probedPageParams,
        buffered.count,
        buffered.newReplyIds,
      );
      lastCheckedAtRef.current = now;
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      return { outcome: 'updated', count: buffered.count };
    }

    if (!onlineManager.isOnline()) {
      return { outcome: 'error' };
    }

    probeInFlightRef.current = true;
    lastCheckedAtRef.current = now;
    setLatestHeadRefreshingScope(targetScope);

    try {
      const result = await probeNewestPages('TopicLatestHeadManualRefresh');
      if (!result || !mountedRef.current || latestRef.current.scopeSignature !== targetScope) {
        return { outcome: 'skipped' };
      }

      if (result.diff.count > 0) {
        setPendingUpdateSynced(null);
        commitProbedPages(
          result.probedPages,
          result.probedPageParams,
          result.diff.count,
          result.diff.newReplies.map((r) => r.id),
        );
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        return { outcome: 'updated', count: result.diff.count };
      }

      void Haptics.selectionAsync();
      return { outcome: 'upToDate' };
    } catch {
      return { outcome: 'error' };
    } finally {
      probeInFlightRef.current = false;
      if (mountedRef.current) {
        setLatestHeadRefreshingScope((curr) => (curr === targetScope ? null : curr));
      }
    }
  }, [commitProbedPages, probeNewestPages, setPendingUpdateSynced]);

  const applyPendingReplyUpdate = useCallback(() => {
    const current = pendingUpdateRef.current;
    const snap = latestRef.current;
    if (!current || current.scopeSignature !== snap.scopeSignature) return;

    setPendingUpdateSynced(null);
    void Haptics.selectionAsync();

    if (isPendingTopicUpdateFresh(current.fetchedAt, Date.now())) {
      commitProbedPages(
        current.probedPages,
        current.probedPageParams,
        current.count,
        current.newReplyIds,
      );
      lastCheckedAtRef.current = Date.now();
      snap.onScrollToNewReply(current.firstNewReplyId);
      return;
    }

    // Buffer expired (>2m): run a fresh probe and jump to the newly arrived reply.
    if (probeInFlightRef.current) return;
    probeInFlightRef.current = true;
    lastCheckedAtRef.current = Date.now();
    const targetScope = snap.scopeSignature;

    void probeNewestPages('TopicPendingUpdateStaleApply')
      .then((result) => {
        if (!result || !mountedRef.current || latestRef.current.scopeSignature !== targetScope) {
          return;
        }
        if (result.diff.count > 0 && result.diff.firstNewReplyId !== null) {
          commitProbedPages(
            result.probedPages,
            result.probedPageParams,
            result.diff.count,
            result.diff.newReplies.map((r) => r.id),
          );
          const jumpTarget =
            latestRef.current.sortOrder === 'latest'
              ? result.diff.newReplies[result.diff.newReplies.length - 1]
              : result.diff.newReplies[0];
          latestRef.current.onScrollToNewReply(jumpTarget?.id ?? result.diff.firstNewReplyId);
        } else {
          // Even if count became 0 (e.g. deleted), still sync the refreshed page.
          commitProbedPages(result.probedPages, result.probedPageParams, 0);
        }
      })
      .catch(() => {
        // Silent failure; user can still pull to refresh.
      })
      .finally(() => {
        probeInFlightRef.current = false;
      });
  }, [commitProbedPages, probeNewestPages, setPendingUpdateSynced]);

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
    isRefreshingLatestHead: latestHeadRefreshingScope === scopeSignature,
    applyPendingReplyUpdate,
    dismissPendingReplyUpdate,
    notifyReachedBottom,
    triggerManualBottomRefresh,
    notifyReachedLatestHead,
    triggerManualLatestHeadRefresh,
    resetOnManualPullRefresh,
  };
}
