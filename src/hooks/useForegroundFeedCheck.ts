import { onlineManager, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import * as Haptics from '@/utils/haptics';
import { useNavigation } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Platform, type AppStateStatus, type NativeEventSubscription } from 'react-native';
import { useIsTabFocused } from 'react-native-collapsible-tab';

import { mergeHotTopics, topics } from '@/api/api';
import { feedOptions, hotApiOptions, hotWebOptions } from '@/api/readingQueries';
import { withRequestDebugSource } from '@/api/requestDebugLogger';
import type { PaginatedResult, TopicSummary } from '@/api/types';
import { useAuth } from '@/store/AuthProvider';
import { useBrowsingHistoryViewedStore } from '@/store/BrowsingHistoryProvider';
import {
  buildFeedScopeSignature,
  hasConsumedColdStartRefresh,
  markColdStartRefreshConsumed,
  startOrJoinColdStartFeedRefresh,
  type ColdStartFeedPayload,
} from '@/utils/coldStartFeedRefresh';
import {
  collectNewTopicIds,
  countNewTopics,
  isPendingUpdateBufferFresh,
  mergeColdStartTailItems,
  selectColdStartComparisonWindow,
  shouldAutoApplyColdStartUpdate,
  shouldRunForegroundFeedCheck,
  type ForegroundCheckTrigger,
} from '@/utils/foregroundFeedCheck';
import { SNAPSHOT_STALE_UPDATED_AT } from '@/utils/homeSnapshotCache';

type PendingFeedPayload = ColdStartFeedPayload;

export type PendingFeedUpdateSource = 'cold-start' | 'foreground';

export interface PendingFeedUpdate {
  scopeSignature: string;
  count: number;
  fetchedAt: number;
  source: PendingFeedUpdateSource;
  payload: PendingFeedPayload;
}

export interface UseForegroundFeedCheckOptions {
  feedKey: string;
  currentTopics: readonly TopicSummary[];
  isFetching: boolean;
  enabled?: boolean;
  isTopicVisible?: (topic: TopicSummary) => boolean;
  hasUserInteractedRef?: React.RefObject<boolean>;
  onScrollToTop?: () => void;
  /** Called after applying a fresh buffered update (e.g. to refresh companion HotTopicsHeader and highlight newly arrived topics). */
  onAppliedUpdate?: (newTopicIds: number[]) => void;
  /** Called instead of applying the buffer when the user taps an expired (>2m) update pill. */
  onStaleApply?: () => void;
}

export interface UseForegroundFeedCheckResult {
  pendingUpdate: PendingFeedUpdate | null;
  applyPendingUpdate: () => void;
  dismissPendingUpdate: () => void;
}

// Shared foreground resume tracker across all Home feed tabs so that:
// 1. Only one AppState listener is registered regardless of how many tabs are mounted.
// 2. Resuming from background immediately checks the focused tab, while previously visited
//    tabs defer their check until the user actually switches back to them.
let wasInBackground = false;
let lastForegroundResumeAt = 0;
const consumedResumeScopes = new Set<string>();
const resumeListeners = new Set<() => void>();
let appStateSubscription: NativeEventSubscription | null = null;

function subscribeForegroundResume(listener: () => void): () => void {
  resumeListeners.add(listener);

  if (Platform.OS !== 'web' && !appStateSubscription) {
    appStateSubscription = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      if (nextState === 'background') {
        wasInBackground = true;
        return;
      }

      if (nextState === 'active' && wasInBackground) {
        wasInBackground = false;
        lastForegroundResumeAt = Date.now();
        consumedResumeScopes.clear();
        for (const cb of resumeListeners) {
          cb();
        }
      }
    });
  }

  return () => {
    resumeListeners.delete(listener);
    if (resumeListeners.size === 0 && appStateSubscription) {
      appStateSubscription.remove();
      appStateSubscription = null;
    }
  };
}

/**
 * Silently probes the active home feed when:
 * - the app returns from background to foreground (immediately for the focused tab, lazily for other visited tabs), or
 * - the user switches back to a mounted tab whose data has been idle for >= 2 minutes.
 * Buffers the fetched page and exposes a clickable update count without disrupting scroll position.
 */
export function useForegroundFeedCheck({
  feedKey,
  currentTopics,
  isFetching,
  enabled = true,
  isTopicVisible,
  hasUserInteractedRef,
  onScrollToTop,
  onAppliedUpdate,
  onStaleApply,
}: UseForegroundFeedCheckOptions): UseForegroundFeedCheckResult {
  const queryClient = useQueryClient();
  const navigation = useNavigation();
  const isScreenFocusedRef = useRef(navigation.isFocused());
  const isTabFocused = useIsTabFocused(feedKey);
  const viewedStore = useBrowsingHistoryViewedStore();
  const { isHydrated, hasToken, accountKey, webSession } = useAuth();
  const webUsername = webSession?.username;
  const isHotFeed = feedKey === 'hot' || feedKey === 'tab:hot';
  const scopeSignature = buildFeedScopeSignature({
    accountKey,
    feedKey,
    hasToken,
    webUsername,
  });
  const hasCurrentTopics = currentTopics.length > 0;

  const standardFeedOpts = useMemo(
    () => feedOptions(feedKey, { hasToken, accountKey }, webUsername),
    [accountKey, feedKey, hasToken, webUsername],
  );
  const hotWebOpts = useMemo(() => hotWebOptions(webUsername), [webUsername]);

  const [pendingUpdate, setPendingUpdate] = useState<PendingFeedUpdate | null>(null);
  const pendingUpdateRef = useRef<PendingFeedUpdate | null>(null);

  const setPendingUpdateSynced = useCallback((next: PendingFeedUpdate | null) => {
    pendingUpdateRef.current = next;
    setPendingUpdate(next);
  }, []);

  const isCheckingRef = useRef(false);
  const lastCheckAtRef = useRef(0);
  const requestSeqRef = useRef(0);
  const firstPaintedAtRef = useRef(0);
  const mountedRef = useRef(true);

  const latestRef = useRef({
    isHydrated,
    isTabFocused,
    isFetching,
    enabled,
    currentTopics,
    isTopicVisible,
    hasUserInteractedRef,
    isHotFeed,
    feedKey,
    scopeSignature,
    standardFeedOpts,
    hotWebOpts,
    webUsername,
    onScrollToTop,
    onAppliedUpdate,
    onStaleApply,
  });

  useEffect(() => {
    latestRef.current = {
      isHydrated,
      isTabFocused,
      isFetching,
      enabled,
      currentTopics,
      isTopicVisible,
      hasUserInteractedRef,
      isHotFeed,
      feedKey,
      scopeSignature,
      standardFeedOpts,
      hotWebOpts,
      webUsername,
      onScrollToTop,
      onAppliedUpdate,
      onStaleApply,
    };
  }, [
    currentTopics,
    enabled,
    feedKey,
    hasUserInteractedRef,
    hotWebOpts,
    isFetching,
    isHotFeed,
    isHydrated,
    isTabFocused,
    isTopicVisible,
    onAppliedUpdate,
    onScrollToTop,
    onStaleApply,
    scopeSignature,
    standardFeedOpts,
    webUsername,
  ]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      requestSeqRef.current += 1;
    };
  }, []);

  // Invalidate in-flight checks and reset cooldown when switching accounts or feed scope.
  useEffect(() => {
    requestSeqRef.current += 1;
    lastCheckAtRef.current = 0;
    firstPaintedAtRef.current = 0;
  }, [scopeSignature]);

  useEffect(() => {
    if (hasCurrentTopics && firstPaintedAtRef.current === 0) {
      firstPaintedAtRef.current = Date.now();
    }
  }, [hasCurrentTopics, scopeSignature]);

  useEffect(() => {
    if (!enabled) {
      requestSeqRef.current += 1;
      pendingUpdateRef.current = null;
    }
  }, [enabled]);

  const applyPayloadToCache = useCallback(
    (payload: PendingFeedPayload, fetchedAt: number): readonly TopicSummary[] => {
      const { standardFeedOpts: feedOpts, hotWebOpts: webOpts } = latestRef.current;
      if (payload.kind === 'standard') {
        queryClient.setQueryData<InfiniteData<PaginatedResult<TopicSummary>>>(
          feedOpts.queryKey,
          {
            pages: [payload.page],
            pageParams: [1],
          },
          { updatedAt: fetchedAt },
        );
        if (payload.hotApi) {
          queryClient.setQueryData<PaginatedResult<TopicSummary>>(
            hotApiOptions.queryKey,
            payload.hotApi,
            { updatedAt: fetchedAt },
          );
        }
        return payload.page.items;
      }

      const incomingTopics = mergeHotTopics(
        payload.hotApi?.items ?? [],
        payload.hotWeb?.items ?? [],
      );
      if (payload.hotApi) {
        queryClient.setQueryData<PaginatedResult<TopicSummary>>(
          hotApiOptions.queryKey,
          payload.hotApi,
          { updatedAt: fetchedAt },
        );
      }
      if (payload.hotWeb) {
        queryClient.setQueryData<PaginatedResult<TopicSummary>>(
          webOpts.queryKey,
          payload.hotWeb,
          { updatedAt: fetchedAt },
        );
      }
      return incomingTopics;
    },
    [queryClient],
  );

  const dismissPendingUpdate = useCallback(() => {
    requestSeqRef.current += 1;
    consumedResumeScopes.add(latestRef.current.scopeSignature);
    markColdStartRefreshConsumed(latestRef.current.scopeSignature);
    setPendingUpdateSynced(null);
  }, [setPendingUpdateSynced]);

  const applyPendingUpdate = useCallback(() => {
    const current = pendingUpdateRef.current;
    const {
      scopeSignature: activeScope,
      currentTopics: activeTopics,
      isTopicVisible: activeIsTopicVisible,
      onScrollToTop: scrollToTop,
      onAppliedUpdate: notifyApplied,
      onStaleApply: staleApply,
    } = latestRef.current;
    if (!current || current.scopeSignature !== activeScope) return;

    consumedResumeScopes.add(activeScope);
    markColdStartRefreshConsumed(activeScope);
    setPendingUpdateSynced(null);

    if (Platform.OS === 'ios') {
      void Haptics.selectionAsync().catch(() => {});
    } else if (Platform.OS === 'android') {
      void Haptics.performAndroidHapticsAsync(Haptics.AndroidHaptics.Context_Click).catch(() => {});
    }

    // If the buffered snapshot is already stale (>2m), trigger a real refetch instead of applying old data.
    if (!isPendingUpdateBufferFresh(current.fetchedAt) && staleApply) {
      scrollToTop?.();
      staleApply();
      return;
    }

    const incomingTopics = applyPayloadToCache(current.payload, current.fetchedAt);
    const comparisonTopics =
      current.source === 'cold-start'
        ? selectColdStartComparisonWindow(incomingTopics, activeTopics.length, activeIsTopicVisible)
        : incomingTopics;
    const newTopicIds = collectNewTopicIds(activeTopics, comparisonTopics, activeIsTopicVisible);
    scrollToTop?.();
    notifyApplied?.(newTopicIds);
  }, [applyPayloadToCache, setPendingUpdateSynced]);

  const runCheckIfEligible = useCallback(
    async (trigger: ForegroundCheckTrigger) => {
      if (Platform.OS === 'web') return;
      if (AppState.currentState !== 'active') return;

      const state = latestRef.current;
      if (!state.isHydrated || !state.enabled) return;

      const getLastDataUpdatedAt = () => {
        if (state.isHotFeed) {
          const apiAt = queryClient.getQueryState(hotApiOptions.queryKey)?.dataUpdatedAt ?? 0;
          const webAt = queryClient.getQueryState(state.hotWebOpts.queryKey)?.dataUpdatedAt ?? 0;
          return Math.max(apiAt, webAt);
        }
        return queryClient.getQueryState(state.standardFeedOpts.queryKey)?.dataUpdatedAt ?? 0;
      };

      const now = Date.now();
      const lastDataUpdatedAt = getLastDataUpdatedAt();
      const isScreenFocused = isScreenFocusedRef.current;
      const canRun = shouldRunForegroundFeedCheck({
        trigger,
        isScreenFocused,
        isTabFocused: state.isTabFocused,
        lastForegroundResumeAt,
        isResumeConsumed: consumedResumeScopes.has(state.scopeSignature),
        isOnline: onlineManager.isOnline(),
        hasExistingData: state.currentTopics.length > 0,
        isFetching: state.isFetching,
        isChecking: isCheckingRef.current,
        lastDataUpdatedAt,
        lastCheckAt: lastCheckAtRef.current,
        now,
      });

      if (!canRun) {
        if (
          isScreenFocused &&
          state.isTabFocused &&
          lastForegroundResumeAt > 0 &&
          (state.currentTopics.length === 0 ||
            state.isFetching ||
            lastDataUpdatedAt >= lastForegroundResumeAt)
        ) {
          consumedResumeScopes.add(state.scopeSignature);
        }
        return;
      }

      if (lastForegroundResumeAt > 0) {
        consumedResumeScopes.add(state.scopeSignature);
      }
      isCheckingRef.current = true;
      lastCheckAtRef.current = now;
      const seq = requestSeqRef.current + 1;
      requestSeqRef.current = seq;

      try {
        if (state.isHotFeed) {
          const [apiRes, webRes] = await withRequestDebugSource('ForegroundFeedCheck', () =>
            Promise.allSettled([topics.hot(), topics.hotWeb()]),
          );
          if (!mountedRef.current || requestSeqRef.current !== seq) return;

          const hotApi = apiRes.status === 'fulfilled' ? apiRes.value : undefined;
          const hotWeb = webRes.status === 'fulfilled' ? webRes.value : undefined;
          if (!hotApi && !hotWeb) return;

          const merged = mergeHotTopics(hotApi?.items ?? [], hotWeb?.items ?? []);
          const latest = latestRef.current;
          const newCount = countNewTopics(
            latest.currentTopics,
            merged,
            latest.isTopicVisible,
            (topic) => viewedStore.isViewed(topic.id),
          );

          if (newCount > 0) {
            setPendingUpdateSynced({
              scopeSignature: state.scopeSignature,
              count: newCount,
              fetchedAt: Date.now(),
              source:
                lastDataUpdatedAt === SNAPSHOT_STALE_UPDATED_AT ? 'cold-start' : 'foreground',
              payload: { kind: 'hot', hotApi, hotWeb },
            });
          } else {
            setPendingUpdateSynced(null);
          }
          return;
        }

        const page = await withRequestDebugSource('ForegroundFeedCheck', () =>
          topics.feed(state.feedKey, 1, true),
        );
        if (!mountedRef.current || requestSeqRef.current !== seq) return;

        const latest = latestRef.current;
        const newCount = countNewTopics(
          latest.currentTopics,
          page.items,
          latest.isTopicVisible,
          (topic) => viewedStore.isViewed(topic.id),
        );

        if (newCount > 0) {
          setPendingUpdateSynced({
            scopeSignature: state.scopeSignature,
            count: newCount,
            fetchedAt: Date.now(),
            source:
              lastDataUpdatedAt === SNAPSHOT_STALE_UPDATED_AT ? 'cold-start' : 'foreground',
            payload: { kind: 'standard', page },
          });
        } else {
          setPendingUpdateSynced(null);
        }
      } catch {
        // Best-effort silent check; keep existing UI untouched on network/API failure.
      } finally {
        isCheckingRef.current = false;
      }
    },
    [queryClient, setPendingUpdateSynced, viewedStore],
  );

  // Cold-start snapshot refresh: join the buffered network fetch started by HomeSnapshotSync.
  // If the response arrives quickly while the user is still idle at the top, apply silently;
  // otherwise keep the cached list intact and surface a persistent PendingUpdatePill.
  useEffect(() => {
    if (Platform.OS === 'web') return;
    if (!enabled || !isHydrated || !isTabFocused || !hasCurrentTopics) return;
    if (!onlineManager.isOnline()) return;
    if (hasConsumedColdStartRefresh(scopeSignature)) return;

    const state = latestRef.current;
    const isSeededFromSnapshot = state.isHotFeed
      ? queryClient.getQueryState(hotApiOptions.queryKey)?.dataUpdatedAt ===
          SNAPSHOT_STALE_UPDATED_AT ||
        queryClient.getQueryState(state.hotWebOpts.queryKey)?.dataUpdatedAt ===
          SNAPSHOT_STALE_UPDATED_AT
      : queryClient.getQueryState(state.standardFeedOpts.queryKey)?.dataUpdatedAt ===
        SNAPSHOT_STALE_UPDATED_AT;

    if (!isSeededFromSnapshot || isCheckingRef.current) return;

    if (firstPaintedAtRef.current === 0) {
      firstPaintedAtRef.current = Date.now();
    }

    isCheckingRef.current = true;
    const seq = requestSeqRef.current + 1;
    requestSeqRef.current = seq;

    const includeHotApi =
      !state.isHotFeed &&
      queryClient.getQueryState(hotApiOptions.queryKey)?.dataUpdatedAt ===
        SNAPSHOT_STALE_UPDATED_AT;

    void startOrJoinColdStartFeedRefresh({
      scopeSignature,
      feedKey: state.feedKey,
      isHotFeed: state.isHotFeed,
      includeHotApi,
    })
      .then((result) => {
        if (!mountedRef.current || requestSeqRef.current !== seq) return;
        const latest = latestRef.current;
        if (latest.scopeSignature !== scopeSignature || !result) return;

        markColdStartRefreshConsumed(scopeSignature);
        lastCheckAtRef.current = Date.now();

        const incomingTopics =
          result.payload.kind === 'standard'
            ? result.payload.page.items
            : mergeHotTopics(
                result.payload.hotApi?.items ?? [],
                result.payload.hotWeb?.items ?? [],
              );

        const comparisonTopics = selectColdStartComparisonWindow(
          incomingTopics,
          latest.currentTopics.length,
          latest.isTopicVisible,
        );

        const visibleNewTopicIds = collectNewTopicIds(
          latest.currentTopics,
          comparisonTopics,
          latest.isTopicVisible,
        );

        const newCount = countNewTopics(
          latest.currentTopics,
          comparisonTopics,
          latest.isTopicVisible,
          (topic) => viewedStore.isViewed(topic.id),
        );

        const canAutoApply = shouldAutoApplyColdStartUpdate({
          isScreenFocused: isScreenFocusedRef.current,
          isTabFocused: latest.isTabFocused,
          hasUserInteracted: Boolean(latest.hasUserInteractedRef?.current),
          firstPaintedAt: firstPaintedAtRef.current,
        });

        if (newCount === 0) {
          if (canAutoApply) {
            applyPayloadToCache(result.payload, result.fetchedAt);
          } else if (result.payload.kind === 'standard') {
            const incomingPage = result.payload.page;
            queryClient.setQueryData<InfiniteData<PaginatedResult<TopicSummary>>>(
              latest.standardFeedOpts.queryKey,
              (existing) => {
                if (!existing || existing.pages.length === 0 || visibleNewTopicIds.length > 0) {
                  return existing;
                }
                const firstPage = existing.pages[0];
                const mergedItems = mergeColdStartTailItems(firstPage.items, incomingPage.items);
                if (mergedItems === firstPage.items && firstPage.hasMore === incomingPage.hasMore) {
                  return existing;
                }
                return {
                  ...existing,
                  pages: [
                    { ...firstPage, items: mergedItems, hasMore: incomingPage.hasMore },
                    ...existing.pages.slice(1),
                  ],
                };
              },
              { updatedAt: result.fetchedAt },
            );
          } else {
            if (queryClient.getQueryData(hotApiOptions.queryKey)) {
              queryClient.setQueryData<PaginatedResult<TopicSummary>>(
                hotApiOptions.queryKey,
                (existing) => existing,
                { updatedAt: result.fetchedAt },
              );
            }
            if (queryClient.getQueryData(latest.hotWebOpts.queryKey)) {
              queryClient.setQueryData<PaginatedResult<TopicSummary>>(
                latest.hotWebOpts.queryKey,
                (existing) => existing,
                { updatedAt: result.fetchedAt },
              );
            }
          }
          setPendingUpdateSynced(null);
          return;
        }

        if (canAutoApply) {
          applyPayloadToCache(result.payload, result.fetchedAt);
          setPendingUpdateSynced(null);
          latest.onAppliedUpdate?.(visibleNewTopicIds);
          return;
        }

        setPendingUpdateSynced({
          scopeSignature,
          count: newCount,
          fetchedAt: result.fetchedAt,
          source: 'cold-start',
          payload: result.payload,
        });
      })
      .finally(() => {
        if (requestSeqRef.current === seq) {
          isCheckingRef.current = false;
        }
      });
  }, [
    applyPayloadToCache,
    enabled,
    hasCurrentTopics,
    isHydrated,
    isTabFocused,
    queryClient,
    scopeSignature,
    setPendingUpdateSynced,
    viewedStore,
  ]);

  // Trigger immediately when the app returns from background while this tab is focused.
  useEffect(() => {
    return subscribeForegroundResume(() => {
      void runCheckIfEligible('resume');
    });
  }, [runCheckIfEligible]);

  // Track screen focus via navigation listeners instead of reactive focus state so pushing/popping
  // a topic detail screen does not force all mounted home FeedTabPanels to re-render during transition.
  useEffect(() => {
    isScreenFocusedRef.current = navigation.isFocused();
    const unsubFocus = navigation.addListener('focus', () => {
      isScreenFocusedRef.current = true;
      const state = latestRef.current;
      if (state.isHydrated && state.isTabFocused) {
        void runCheckIfEligible('tab-focus');
      }
    });
    const unsubBlur = navigation.addListener('blur', () => {
      isScreenFocusedRef.current = false;
    });
    return () => {
      unsubFocus();
      unsubBlur();
    };
  }, [navigation, runCheckIfEligible]);

  // Trigger lazily when the user switches to a previously visited tab (after background resume
  // or after >= 2m of in-app idle time on that tab).
  useEffect(() => {
    if (!isHydrated || !isScreenFocusedRef.current || !isTabFocused) return;
    void runCheckIfEligible('tab-focus');
  }, [isHydrated, isTabFocused, runCheckIfEligible, scopeSignature]);

  // Dev-only hook to inject synthetic pending updates into the currently active home tab.
  useEffect(() => {
    if (__DEV__) {
      const { buildMockIncomingTopics } =
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        require('@/dev/mockUpdatePayloads') as typeof import('@/dev/mockUpdatePayloads');
      const { subscribeDevMockHomeFeedUpdate } =
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        require('@/dev/mockUpdates') as typeof import('@/dev/mockUpdates');
      return subscribeDevMockHomeFeedUpdate((count) => {
        const state = latestRef.current;
        if (!state.isTabFocused || state.currentTopics.length === 0) return false;

        const mockTopics = buildMockIncomingTopics(state.currentTopics, count);
        if (mockTopics.length === 0) return false;

        const merged = [...mockTopics, ...state.currentTopics];
        const fetchedAt = Date.now();
        if (state.isHotFeed) {
          setPendingUpdateSynced({
            scopeSignature: state.scopeSignature,
            count: mockTopics.length,
            fetchedAt,
            source: 'foreground',
            payload: {
              kind: 'hot',
              hotApi: { items: merged, page: 1, hasMore: false, source: 'v1' },
            },
          });
        } else {
          setPendingUpdateSynced({
            scopeSignature: state.scopeSignature,
            count: mockTopics.length,
            fetchedAt,
            source: 'foreground',
            payload: {
              kind: 'standard',
              page: { items: merged, page: 1, hasMore: true, source: 'web' },
            },
          });
        }
        return true;
      });
    }
    return undefined;
  }, [setPendingUpdateSynced]);

  const activePendingUpdate =
    enabled && pendingUpdate?.scopeSignature === scopeSignature ? pendingUpdate : null;

  return {
    pendingUpdate: activePendingUpdate,
    applyPendingUpdate,
    dismissPendingUpdate,
  };
}
