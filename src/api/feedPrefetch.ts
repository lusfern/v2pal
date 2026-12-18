import { noop, onlineManager, type QueryClient, type QueryKey } from '@tanstack/react-query';

import { canPrefetchFeed, getWebSession } from '@/api/client';
import { QUERY_STALE_TIME, type FeedTabConfig } from '@/api/config';
import { feedOptions, hotApiOptions, hotWebOptions, type ReadScope } from '@/api/readingQueries';
import { withRequestDebugSource } from '@/api/requestDebugLogger';

// 切换标签时旧请求可能已被前台列表复用，不取消它。等它结束后再检查新任务。
let pending = Promise.resolve();

export function prefetchAdjacentFeeds(
  client: QueryClient,
  tabs: readonly FeedTabConfig[],
  currentKey: string,
  scope: ReadScope,
  webUsername: string | undefined,
  isActive: () => boolean,
  options?: { maxNeighbors?: number },
) {
  const index = tabs.findIndex((tab) => tab.key === currentKey);
  if (index < 0) return Promise.resolve();

  const neighbors = [tabs[index + 1], tabs[index - 1]].filter((tab): tab is FeedTabConfig =>
    Boolean(tab),
  );
  const limit = options?.maxNeighbors ?? neighbors.length;
  const targets = neighbors.slice(0, Math.max(0, limit));

  const canStart = () =>
    isActive() &&
    onlineManager.isOnline() &&
    canPrefetchFeed() &&
    getWebSession()?.username === webUsername;

  const shouldFetch = (key: QueryKey) => {
    const state = client.getQueryState(key);
    if (!state) return true;
    if (state.fetchStatus !== 'idle') return false;
    // 失败后留给用户主动进入或刷新，避免来回滑动反复请求。
    return state.status !== 'error' || Date.now() - state.errorUpdatedAt >= QUERY_STALE_TIME.FEED;
  };

  pending = pending
    .then(async () => {
      for (const tab of targets) {
        if (!canStart()) return;
        if (tab.type === 'hot') {
          if (shouldFetch(hotApiOptions.queryKey)) {
            await withRequestDebugSource('AdjacentPrefetch', () =>
              client.query({ ...hotApiOptions, retry: false }),
            ).catch(noop);
          }
          if (!canStart()) return;
          const web = hotWebOptions(webUsername);
          if (shouldFetch(web.queryKey)) {
            await withRequestDebugSource('AdjacentPrefetch', () => client.query(web)).catch(noop);
          }
        } else {
          if (!webUsername && (tab.key === 'tab:members' || tab.key === 'tab:nodes')) continue;
          const feedOpts = feedOptions(tab.key, scope, webUsername);
          if (!shouldFetch(feedOpts.queryKey)) continue;
          const cached = client.getQueryData(feedOpts.queryKey);
          if (cached && cached.pages.length > 1) continue;
          await withRequestDebugSource('AdjacentPrefetch', () =>
            client.infiniteQuery({ ...feedOpts, pages: 1, retry: false }),
          ).catch(noop);
        }
      }
    })
    .catch(noop);
  return pending;
}
