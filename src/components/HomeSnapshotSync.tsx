import {
  hashKey,
  onlineManager,
  useQueryClient,
  type InfiniteData,
  type QueryKey,
} from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { AppState, type AppStateStatus } from 'react-native';

import { QUERY_STALE_TIME, v2exKeys, type PaginatedResult, type TopicSummary } from '@/api';
import { feedOptions, hotApiOptions, hotWebOptions } from '@/api/readingQueries';
import { withRequestDebugSource } from '@/api/requestDebugLogger';
import { useAuth } from '@/store/AuthProvider';
import { useHomeTabs } from '@/store/HomeTabsProvider';
import { useAppTheme } from '@/theme/ThemeProvider';
import {
  buildFeedScopeSignature,
  resetColdStartFeedRefreshState,
  startOrJoinColdStartFeedRefresh,
} from '@/utils/coldStartFeedRefresh';
import {
  buildHomeSnapshot,
  clearHomeSnapshot,
  flushHomeSnapshotSave,
  getPreloadedHomeSnapshot,
  preloadHomeSnapshot,
  scheduleHomeSnapshotSave,
  seedHomeSnapshotToQueryClient,
  SNAPSHOT_STALE_UPDATED_AT,
  type HomeSnapshotKeyBuilders,
  type HomeSnapshotScope,
} from '@/utils/homeSnapshotCache';

const SNAPSHOT_KEY_BUILDERS: HomeSnapshotKeyBuilders = {
  hotApiKey: v2exKeys.hotApi(),
  hotWebKey: (username) => hotWebOptions(username).queryKey,
  feedKey: (fk, scope, username) => feedOptions(fk, scope, username).queryKey,
};

export function HomeSnapshotSync() {
  const queryClient = useQueryClient();
  const { isHydrated, accountKey, hasToken, webSession } = useAuth();
  const { defaultTabKey, isLoaded: isTabsLoaded } = useHomeTabs();
  const {
    showHotTopics,
    homeFeedUpdatePrompt,
    isHydrated: isThemeHydrated,
  } = useAppTheme();
  const webUsername = webSession?.username;
  const prevAccountKeyRef = useRef<string | null>(null);
  const prefetchedSignatureRef = useRef<string | null>(null);

  useEffect(() => {
    if (!isHydrated) return;
    if (prevAccountKeyRef.current !== null && prevAccountKeyRef.current !== accountKey) {
      resetColdStartFeedRefreshState();
      void clearHomeSnapshot();
    }
    prevAccountKeyRef.current = accountKey;
  }, [accountKey, isHydrated]);

  useEffect(() => {
    if (!isHydrated) return;
    const scope: HomeSnapshotScope = { accountKey, hasToken, webUsername };
    const preloaded = getPreloadedHomeSnapshot();

    if (preloaded.loaded) {
      if (preloaded.snapshot) {
        seedHomeSnapshotToQueryClient(
          queryClient,
          preloaded.snapshot,
          scope,
          SNAPSHOT_KEY_BUILDERS,
        );
      }
      return;
    }

    let active = true;
    void preloadHomeSnapshot().then((snapshot) => {
      if (active && snapshot) {
        seedHomeSnapshotToQueryClient(queryClient, snapshot, scope, SNAPSHOT_KEY_BUILDERS);
      }
    });

    return () => {
      active = false;
    };
  }, [accountKey, hasToken, isHydrated, queryClient, webUsername]);

  useEffect(() => {
    if (!isHydrated || !isTabsLoaded || !isThemeHydrated || !onlineManager.isOnline()) return;

    const signature = `${accountKey}|${hasToken}|${webUsername ?? ''}|${defaultTabKey}|${showHotTopics}|${homeFeedUpdatePrompt}`;
    if (prefetchedSignatureRef.current === signature) return;
    prefetchedSignatureRef.current = signature;

    const shouldPrefetch = (key: QueryKey) => {
      const state = queryClient.getQueryState(key);
      return (
        state?.fetchStatus !== 'fetching' &&
        (!state ||
          state.dataUpdatedAt <= SNAPSHOT_STALE_UPDATED_AT ||
          Date.now() - state.dataUpdatedAt >= QUERY_STALE_TIME.FEED)
      );
    };

    const isSnapshotSeeded = (key: QueryKey) => {
      const state = queryClient.getQueryState(key);
      return (
        state?.status === 'success' &&
        state.dataUpdatedAt === SNAPSHOT_STALE_UPDATED_AT &&
        state.data !== undefined
      );
    };

    const scopeSignature = buildFeedScopeSignature({
      accountKey,
      feedKey: defaultTabKey,
      hasToken,
      webUsername,
    });

    withRequestDebugSource('HomeSnapshotSync', () => {
      if (defaultTabKey === 'hot' || defaultTabKey === 'tab:hot') {
        const hw = hotWebOptions(webUsername);
        const seededHot =
          isSnapshotSeeded(hotApiOptions.queryKey) || isSnapshotSeeded(hw.queryKey);
        if (seededHot) {
          if (homeFeedUpdatePrompt) {
            void startOrJoinColdStartFeedRefresh({
              scopeSignature,
              feedKey: defaultTabKey,
              isHotFeed: true,
              includeHotApi: true,
            });
          }
          return;
        }
        if (shouldPrefetch(hotApiOptions.queryKey)) {
          void queryClient.prefetchQuery(hotApiOptions);
        }
        if (shouldPrefetch(hw.queryKey)) {
          void queryClient.prefetchQuery(hw);
        }
        return;
      }

      const canFetchStandard = !(
        (defaultTabKey === 'tab:members' || defaultTabKey === 'tab:nodes') &&
        !webUsername
      );
      if (canFetchStandard) {
        const opts = feedOptions(defaultTabKey, { hasToken, accountKey }, webUsername);
        if (isSnapshotSeeded(opts.queryKey)) {
          const hotApiSeeded = showHotTopics && isSnapshotSeeded(hotApiOptions.queryKey);
          if (homeFeedUpdatePrompt) {
            void startOrJoinColdStartFeedRefresh({
              scopeSignature,
              feedKey: defaultTabKey,
              isHotFeed: false,
              includeHotApi: hotApiSeeded,
            });
          }
          if (showHotTopics && !hotApiSeeded && shouldPrefetch(hotApiOptions.queryKey)) {
            void queryClient.prefetchQuery(hotApiOptions);
          }
          return;
        }
        if (shouldPrefetch(opts.queryKey)) {
          void queryClient.prefetchInfiniteQuery({ ...opts, pages: 1 });
        }
      }

      if (showHotTopics && !isSnapshotSeeded(hotApiOptions.queryKey) && shouldPrefetch(hotApiOptions.queryKey)) {
        void queryClient.prefetchQuery(hotApiOptions);
      }
    });
  }, [
    accountKey,
    defaultTabKey,
    hasToken,
    homeFeedUpdatePrompt,
    isHydrated,
    isTabsLoaded,
    isThemeHydrated,
    queryClient,
    showHotTopics,
    webUsername,
  ]);

  useEffect(() => {
    if (!isHydrated || !isTabsLoaded) return;

    const hotApiKey = v2exKeys.hotApi();
    const hotApiHash = hashKey(hotApiKey);
    const isHotTab = defaultTabKey === 'hot' || defaultTabKey === 'tab:hot';
    const hotWebKey = isHotTab ? hotWebOptions(webUsername).queryKey : null;
    const hotWebHash = hotWebKey ? hashKey(hotWebKey) : null;
    const feedKey = !isHotTab
      ? feedOptions(defaultTabKey, { hasToken, accountKey }, webUsername).queryKey
      : null;
    const feedHash = feedKey ? hashKey(feedKey) : null;

    const captureAndSchedule = () => {
      const hotApiState = queryClient.getQueryState(hotApiKey);
      const hotApiData = queryClient.getQueryData<PaginatedResult<TopicSummary>>(hotApiKey);
      const hotApiPage =
        hotApiState?.status === 'success' &&
        hotApiState.dataUpdatedAt > SNAPSHOT_STALE_UPDATED_AT &&
        hotApiData?.items.length
          ? hotApiData
          : undefined;

      let hotWebPage: PaginatedResult<TopicSummary> | undefined;
      if (hotWebKey) {
        const hotWebState = queryClient.getQueryState(hotWebKey);
        const hotWebData = queryClient.getQueryData<PaginatedResult<TopicSummary>>(hotWebKey);
        if (
          hotWebState?.status === 'success' &&
          hotWebState.dataUpdatedAt > SNAPSHOT_STALE_UPDATED_AT &&
          hotWebData?.items.length
        ) {
          hotWebPage = hotWebData;
        }
      }

      let feedPage: PaginatedResult<TopicSummary> | undefined;
      if (feedKey) {
        const feedState = queryClient.getQueryState(feedKey);
        const feedData =
          queryClient.getQueryData<InfiniteData<PaginatedResult<TopicSummary>>>(feedKey);
        const firstPage = feedData?.pages[0];
        if (
          feedState?.status === 'success' &&
          feedState.dataUpdatedAt > SNAPSHOT_STALE_UPDATED_AT &&
          firstPage?.items.length
        ) {
          feedPage = firstPage;
        }
      }

      const snapshot = buildHomeSnapshot({
        scope: { accountKey, hasToken, webUsername },
        defaultTabKey,
        feedPage,
        hotApiPage,
        hotWebPage,
      });
      if (snapshot) {
        scheduleHomeSnapshotSave(snapshot);
      }
    };

    captureAndSchedule();

    const unsubscribe = queryClient.getQueryCache().subscribe((event) => {
      if (
        event.type !== 'updated' ||
        event.action.type !== 'success' ||
        event.query.state.dataUpdatedAt <= SNAPSHOT_STALE_UPDATED_AT
      ) {
        return;
      }

      const targetHash = event.query.queryHash;
      if (targetHash === hotApiHash || targetHash === hotWebHash || targetHash === feedHash) {
        captureAndSchedule();
      }
    });

    const appStateSub = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      if (nextState !== 'active') {
        void flushHomeSnapshotSave();
      }
    });

    return () => {
      unsubscribe();
      appStateSub.remove();
      void flushHomeSnapshotSave();
    };
  }, [accountKey, defaultTabKey, hasToken, isHydrated, isTabsLoaded, queryClient, webUsername]);

  return null;
}
