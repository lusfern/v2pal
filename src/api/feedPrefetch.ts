import { noop, onlineManager, type QueryClient, type QueryKey } from '@tanstack/react-query';

import { canPrefetchFeed, getWebSession } from '@/api/client';
import { QUERY_STALE_TIME, type FeedTabConfig } from '@/api/config';
import { feedOptions, hotApiOptions, hotWebOptions, type ReadScope } from '@/api/readingQueries';

// 切换标签时旧请求可能已被前台列表复用，不取消它。等它结束后再检查新任务。
let pending = Promise.resolve();

export function prefetchAdjacentFeeds(
  client: QueryClient,
  tabs: readonly FeedTabConfig[],
  currentKey: string,
  scope: ReadScope,
  webUsername: string | undefined,
  isActive: () => boolean,
) {
  const index = tabs.findIndex((tab) => tab.key === currentKey);
  if (index < 0) return Promise.resolve();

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
      for (const tab of [tabs[index + 1], tabs[index - 1]]) {
        if (!tab) continue;
        if (!canStart()) return;
        if (tab.type === 'hot') {
          if (shouldFetch(hotApiOptions.queryKey)) {
            await client.query({ ...hotApiOptions, retry: false }).catch(noop);
          }
          if (!canStart()) return;
          const web = hotWebOptions(webUsername);
          if (shouldFetch(web.queryKey)) await client.query(web).catch(noop);
        } else {
          if (!webUsername && (tab.key === 'tab:members' || tab.key === 'tab:nodes')) continue;
          const options = feedOptions(tab.key, scope, webUsername);
          if (!shouldFetch(options.queryKey)) continue;
          const cached = client.getQueryData(options.queryKey);
          if (cached && cached.pages.length > 1) continue;
          await client.infiniteQuery({ ...options, pages: 1, retry: false }).catch(noop);
        }
      }
    })
    .catch(noop);
  return pending;
}
