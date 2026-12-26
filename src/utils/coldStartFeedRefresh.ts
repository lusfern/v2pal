import { topics } from '@/api/api';
import { withRequestDebugSource } from '@/api/requestDebugLogger';
import type { PaginatedResult, TopicSummary } from '@/api/types';

export type ColdStartFeedPayload =
  | {
      kind: 'standard';
      page: PaginatedResult<TopicSummary>;
      hotApi?: PaginatedResult<TopicSummary>;
    }
  | {
      kind: 'hot';
      hotApi?: PaginatedResult<TopicSummary>;
      hotWeb?: PaginatedResult<TopicSummary>;
    };

export interface ColdStartFeedResult {
  scopeSignature: string;
  fetchedAt: number;
  payload: ColdStartFeedPayload;
}

interface ColdStartFeedEntry {
  scopeSignature: string;
  promise: Promise<ColdStartFeedResult | null>;
}

const inFlightEntries = new Map<string, ColdStartFeedEntry>();
const consumedScopes = new Set<string>();

export function buildFeedScopeSignature(params: {
  accountKey: string;
  feedKey: string;
  hasToken: boolean;
  webUsername?: string;
}): string {
  return `${params.accountKey}|${params.feedKey}|${params.hasToken}|${params.webUsername ?? ''}`;
}

export function hasConsumedColdStartRefresh(scopeSignature: string): boolean {
  return consumedScopes.has(scopeSignature);
}

export function markColdStartRefreshConsumed(scopeSignature: string): void {
  consumedScopes.add(scopeSignature);
  inFlightEntries.delete(scopeSignature);
}

/**
 * Start or join a buffered cold-start refresh for a snapshot-seeded Home feed so that
 * network fetching begins immediately in HomeSnapshotSync without overwriting the visible
 * cached list before FeedTabPanel decides whether to auto-apply or show PendingUpdatePill.
 */
export function startOrJoinColdStartFeedRefresh(params: {
  scopeSignature: string;
  feedKey: string;
  isHotFeed: boolean;
  includeHotApi: boolean;
  fetcher?: {
    feed: (feedKey: string) => Promise<PaginatedResult<TopicSummary>>;
    hot: () => Promise<PaginatedResult<TopicSummary>>;
    hotWeb: () => Promise<PaginatedResult<TopicSummary>>;
  };
}): Promise<ColdStartFeedResult | null> {
  const { scopeSignature, feedKey, isHotFeed, includeHotApi, fetcher } = params;
  const existing = inFlightEntries.get(scopeSignature);
  if (existing) {
    return existing.promise;
  }

  const runFeed = fetcher?.feed ?? ((key: string) => topics.feed(key, 1, true));
  const runHot = fetcher?.hot ?? (() => topics.hot());
  const runHotWeb = fetcher?.hotWeb ?? (() => topics.hotWeb());

  const promise: Promise<ColdStartFeedResult | null> = withRequestDebugSource(
    'ColdStartFeedRefresh',
    async (): Promise<ColdStartFeedResult | null> => {
      try {
        if (isHotFeed) {
          const [apiRes, webRes] = await Promise.allSettled([runHot(), runHotWeb()]);
          const hotApi = apiRes.status === 'fulfilled' ? apiRes.value : undefined;
          const hotWeb = webRes.status === 'fulfilled' ? webRes.value : undefined;
          if (!hotApi && !hotWeb) return null;
          return {
            scopeSignature,
            fetchedAt: Date.now(),
            payload: { kind: 'hot', hotApi, hotWeb },
          };
        }

        const feedPromise = runFeed(feedKey);
        const hotPromise = includeHotApi ? runHot().catch(() => undefined) : Promise.resolve(undefined);
        const [page, hotApi] = await Promise.all([feedPromise, hotPromise]);
        return {
          scopeSignature,
          fetchedAt: Date.now(),
          payload: {
            kind: 'standard',
            page,
            ...(hotApi ? { hotApi } : {}),
          },
        };
      } catch {
        return null;
      }
    },
  );

  inFlightEntries.set(scopeSignature, { scopeSignature, promise });
  void promise.then((result) => {
    if (!result && inFlightEntries.get(scopeSignature)?.promise === promise) {
      inFlightEntries.delete(scopeSignature);
    }
  });
  return promise;
}

/** Clear cached cold-start refresh state (e.g. on account switch or unit tests). */
export function resetColdStartFeedRefreshState(): void {
  inFlightEntries.clear();
  consumedScopes.clear();
}
