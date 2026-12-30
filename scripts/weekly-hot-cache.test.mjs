// Run with node --test scripts/weekly-hot-cache.test.mjs (Node 24).
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { after, afterEach, beforeEach, test } from 'node:test';
import { setImmediate as flush } from 'node:timers/promises';
import { InfiniteQueryObserver, onlineManager, QueryClient } from '@tanstack/react-query';

const platformState = { OS: 'ios' };
const fsState = {
  cacheAvailable: true,
  files: new Map(), // uri -> string
  readCalls: 0,
  writeCalls: 0,
  deleteCalls: 0,
  existsChecks: 0,
  textError: null,
  writeError: null,
  deleteError: null,
  pendingRead: null,
  pendingWrite: null,
};
const v2palMockState = {
  calls: [],
  handler: async (page, limit) => makePage(page, limit),
};

globalThis.__WH_TEST_PLATFORM__ = platformState;
globalThis.__WH_TEST_FS__ = fsState;
globalThis.__WH_TEST_V2PAL__ = v2palMockState;

const hooks = registerHooks({
  resolve(name, context, next) {
    if (name === 'react-native') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent(
            'export const Platform = globalThis.__WH_TEST_PLATFORM__; export const NativeModules = {}; export const TurboModuleRegistry = { get: () => null };',
          ),
      };
    }
    if (name === 'expo-file-system') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent(`
            export const Paths = {
              get cache() {
                if (!globalThis.__WH_TEST_FS__.cacheAvailable) return null;
                return { uri: 'file:///cache' };
              },
            };
            export class File {
              constructor(...parts) {
                this.uri = parts
                  .map((p) => (typeof p === 'string' ? p : p?.uri || ''))
                  .map((s) => s.replace(/\\/+$/, ''))
                  .filter(Boolean)
                  .join('/');
              }
              get exists() {
                globalThis.__WH_TEST_FS__.existsChecks += 1;
                return globalThis.__WH_TEST_FS__.files.has(this.uri);
              }
              async text() {
                const s = globalThis.__WH_TEST_FS__;
                s.readCalls += 1;
                if (s.pendingRead) {
                  return s.pendingRead();
                }
                if (s.textError) {
                  throw s.textError;
                }
                if (!s.files.has(this.uri)) {
                  throw new Error('ENOENT');
                }
                return s.files.get(this.uri);
              }
              async write(content) {
                const s = globalThis.__WH_TEST_FS__;
                s.writeCalls += 1;
                if (s.pendingWrite) {
                  await s.pendingWrite(this.uri, String(content));
                  return;
                }
                if (s.writeError) {
                  throw s.writeError;
                }
                s.files.set(this.uri, String(content));
              }
              delete() {
                const s = globalThis.__WH_TEST_FS__;
                s.deleteCalls += 1;
                if (s.deleteError) {
                  throw s.deleteError;
                }
                if (!s.files.has(this.uri)) {
                  throw new Error('ENOENT');
                }
                s.files.delete(this.uri);
              }
            }
          `),
      };
    }
    if (name === '@/api/api') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent(`
            export const nextReadPage = (lastPage) => (lastPage?.hasMore ? (lastPage.page ?? 1) + 1 : undefined);
            export const nodes = { topics: async () => ({ items: [], page: 1, hasMore: false, source: 'v1' }) };
            export const notifications = { list: async () => ({ items: [], page: 1, hasMore: false, source: 'v1' }) };
            export const topics = {
              get: async () => null,
              replies: async () => ({ items: [], page: 1, hasMore: false, source: 'v1' }),
              hot: async () => ({ items: [], page: 1, hasMore: false, source: 'v1' }),
              hotWeb: async () => ({ items: [], page: 1, hasMore: false, source: 'web' }),
              feed: async () => ({ items: [], page: 1, hasMore: false, source: 'v1' }),
            };
          `),
      };
    }
    if (name === '@/api/v2pal') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent(`
            export function clampWeeklyHotLimit(limit) {
              const t = Number.isFinite(limit) ? Math.trunc(limit) : 20;
              return Math.min(20, Math.max(1, t));
            }
            export const v2pal = {
              hot: {
                async weekly(page = 1, limit = 20) {
                  globalThis.__WH_TEST_V2PAL__.calls.push({ page, limit });
                  return globalThis.__WH_TEST_V2PAL__.handler(page, limit);
                },
                async weeklyRanking(page = 1, limit = 20) {
                  globalThis.__WH_TEST_V2PAL__.calls.push({ endpoint: 'weekly', page, limit });
                  return globalThis.__WH_TEST_V2PAL__.handler(page, limit);
                },
                async monthlyRanking(page = 1, limit = 20) {
                  globalThis.__WH_TEST_V2PAL__.calls.push({ endpoint: 'monthly', page, limit });
                  return globalThis.__WH_TEST_V2PAL__.handler(page, limit);
                },
              },
            };
          `),
      };
    }
    if (name.startsWith('@/')) {
      return {
        shortCircuit: true,
        url: new URL('../src/' + name.slice(2) + '.ts', import.meta.url).href,
      };
    }
    return next(name, context);
  },
});

const cache = await import('../src/utils/weeklyHotCache.ts');
const queries = await import('../src/api/weeklyHotQueries.ts');
const { v2exKeys } = await import('../src/api/queryKeys.ts');

const CACHE_FILE_URI = `file:///cache/${cache.WEEKLY_HOT_CACHE_FILENAME}`;

function makeTopic(id, overrides = {}) {
  return {
    id,
    rank: id,
    title: `Hot topic ${id}`,
    content: `Preview body ${id}`,
    url: `https://www.v2ex.com/t/${id}`,
    replies: 10 + id,
    created: 1_700_000_000 + id,
    member: { username: `user${id}`, avatar: `https://cdn.example/a/${id}.png` },
    node: { name: 'python', title: 'Python' },
    imageUrl: `https://cdn.example/cover/${id}.png`,
    imageStatus: 'ready',
    ...overrides,
  };
}

function makePage(page = 1, limit = 20, overrides = {}) {
  const baseId = page * 100;
  return {
    period: 'weekly',
    windowDays: 7,
    sort: 'replies',
    page,
    limit,
    hasMore: page < 5,
    nextPage: page < 5 ? page + 1 : null,
    items: [makeTopic(baseId + 1), makeTopic(baseId + 2)],
    ...overrides,
  };
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const createdQueryClients = new Set();

function createTestQueryClient() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  createdQueryClients.add(client);
  return client;
}

function clearTrackedQueryClients() {
  for (const client of createdQueryClients) {
    client.clear();
  }
  createdQueryClients.clear();
}

beforeEach(() => {
  platformState.OS = 'ios';
  fsState.cacheAvailable = true;
  fsState.files.clear();
  fsState.readCalls = 0;
  fsState.writeCalls = 0;
  fsState.deleteCalls = 0;
  fsState.existsChecks = 0;
  fsState.textError = null;
  fsState.writeError = null;
  fsState.deleteError = null;
  fsState.pendingRead = null;
  fsState.pendingWrite = null;
  v2palMockState.calls = [];
  v2palMockState.handler = async (page, limit) => makePage(page, limit);
  onlineManager.setOnline(true);
  cache.resetWeeklyHotCacheForTests();
});

afterEach(() => {
  clearTrackedQueryClients();
});

after(() => {
  clearTrackedQueryClients();
  onlineManager.setOnline(true);
  cache.resetWeeklyHotCacheForTests();
  hooks.deregister();
});

test('serializeWeeklyHotCache and parseWeeklyHotCache validate schema, age, page contiguity, trimming, and image policy', () => {
  const now = 1_760_000_000_000;

  assert.equal(cache.parseWeeklyHotCache(null, now), null);
  assert.equal(cache.parseWeeklyHotCache('not-json', now), null);
  assert.equal(
    cache.parseWeeklyHotCache(JSON.stringify({ version: 2, limit: 20, savedAt: now, pages: [] }), now),
    null,
  );
  assert.equal(
    cache.parseWeeklyHotCache(JSON.stringify({ version: 1, limit: 0, savedAt: now, pages: [makePage(1)] }), now),
    null,
  );

  // Expired (> 7 days) rejected; future skew > 5 minutes rejected
  const validRaw = cache.serializeWeeklyHotCache(20, [makePage(1)], now);
  assert.ok(validRaw);
  assert.equal(cache.parseWeeklyHotCache(validRaw, now + cache.WEEKLY_HOT_MAX_AGE_MS + 1), null);
  assert.equal(cache.parseWeeklyHotCache(validRaw, now - cache.MAX_FUTURE_SKEW_MS - 1), null);

  // Within 1h is fresh; between 1h and 7d is stale but usable
  assert.equal(cache.parseWeeklyHotCache(validRaw, now + cache.WEEKLY_HOT_FRESH_TTL_MS)?.isFresh, true);
  assert.equal(cache.parseWeeklyHotCache(validRaw, now + cache.WEEKLY_HOT_FRESH_TTL_MS + 1)?.isFresh, false);
  assert.equal(cache.parseWeeklyHotCache(validRaw, now + cache.WEEKLY_HOT_MAX_AGE_MS)?.isFresh, false);

  // Caps at 3 contiguous pages & rejects non-contiguous start
  assert.equal(cache.serializeWeeklyHotCache(20, [makePage(2)], now), null);
  const fourPagesRaw = cache.serializeWeeklyHotCache(
    20,
    [makePage(1), makePage(2), makePage(3), makePage(4)],
    now,
  );
  const fourParsed = cache.parseWeeklyHotCache(fourPagesRaw, now);
  assert.equal(fourParsed?.pages.length, 3);
  assert.deepEqual(
    fourParsed?.pages.map((p) => p.page),
    [1, 2, 3],
  );

  // Trims long preview content, dedupes ids, and enforces iOS HTTPS-only image + thumbhash policy
  const messyPage = makePage(1, 20, {
    items: [
      makeTopic(1, {
        content: '  hello\n\n  world   ' + 'x'.repeat(400),
        member: { username: 'alice', isPro: true, proTier: 6 },
        imageUrl: 'https://cdn.example/ok.png',
        thumbhash: '  1SgKE4IGpVlkl2iICWKcAsY=  ',
      }),
      makeTopic(1, { title: 'Duplicate id should be ignored' }),
      makeTopic(2, {
        imageUrl: 'http://cdn.example/insecure.png',
        imageStatus: 'ready',
        thumbhash: '1SgKE4IGpVlkl2iICWKcAsY=',
      }),
      makeTopic(3, {
        imageUrl: 'https://cdn.example/pending.png',
        imageStatus: 'pending',
        thumbhash: '1SgKE4IGpVlkl2iICWKcAsY=',
      }),
      makeTopic(4, {
        imageUrl: 'https://cdn.example/no-hash.png',
        imageStatus: 'ready',
      }),
      { id: 0, title: 'Invalid id' },
    ],
  });
  const messyRaw = cache.serializeWeeklyHotCache(20, [messyPage], now);
  const iosParsed = cache.parseWeeklyHotCache(messyRaw, now);
  assert.equal(iosParsed?.pages[0].items.length, 4);
  assert.equal(iosParsed?.pages[0].items[0].member.proTier, 6);
  assert.equal(iosParsed?.pages[0].items[0].content?.length, cache.WEEKLY_HOT_MAX_PREVIEW_CHARS);
  assert.equal(iosParsed?.pages[0].items[0].imageUrl, 'https://cdn.example/ok.png');
  assert.equal(iosParsed?.pages[0].items[0].thumbhash, '1SgKE4IGpVlkl2iICWKcAsY=');
  assert.equal(iosParsed?.pages[0].items[1].imageUrl, undefined);
  assert.equal(iosParsed?.pages[0].items[1].thumbhash, undefined);
  assert.equal(iosParsed?.pages[0].items[2].imageUrl, undefined);
  assert.equal(iosParsed?.pages[0].items[2].thumbhash, undefined);
  assert.equal(iosParsed?.pages[0].items[3].imageUrl, 'https://cdn.example/no-hash.png');
  assert.equal(iosParsed?.pages[0].items[3].thumbhash, undefined);

  // Android permits http:// and preserves thumbhash when status is ready
  platformState.OS = 'android';
  const androidRaw = cache.serializeWeeklyHotCache(20, [messyPage], now);
  const androidParsed = cache.parseWeeklyHotCache(androidRaw, now);
  assert.equal(androidParsed?.pages[0].items[1].imageUrl, 'http://cdn.example/insecure.png');
  assert.equal(androidParsed?.pages[0].items[1].thumbhash, '1SgKE4IGpVlkl2iICWKcAsY=');
  assert.equal(androidParsed?.pages[0].items[2].imageUrl, undefined);
  assert.equal(androidParsed?.pages[0].items[2].thumbhash, undefined);

  const rawHttpJson = JSON.stringify({
    version: 1,
    limit: 20,
    savedAt: now,
    pages: [messyPage],
  });
  assert.equal(
    cache.parseWeeklyHotCache(rawHttpJson, now)?.pages[0].items[1].imageUrl,
    'http://cdn.example/insecure.png',
  );
  platformState.OS = 'ios';
  assert.equal(cache.parseWeeklyHotCache(rawHttpJson, now)?.pages[0].items[1].imageUrl, undefined);
});

test('loadWeeklyHotPageWithCache serves fresh cache within 1h and triggers SWR background refresh after 1h', async () => {
  const t0 = 1_760_000_000_000;
  let fetchCount = 0;

  const first = await cache.loadWeeklyHotPageWithCache(
    1,
    20,
    async () => {
      fetchCount += 1;
      return makePage(1, 20, { items: [makeTopic(101)] });
    },
    { now: t0 },
  );
  await cache.flushWeeklyHotCacheWritesForTests();

  assert.equal(fetchCount, 1);
  assert.equal(first.items[0].id, 101);
  assert.ok(fsState.files.has(CACHE_FILE_URI));

  // Clear in-memory cache to verify cold disk hit within 1h makes 0 network calls
  const diskSnapshot = fsState.files.get(CACHE_FILE_URI);
  cache.resetWeeklyHotCacheForTests();
  fsState.files.set(CACHE_FILE_URI, diskSnapshot);

  const within1h = await cache.loadWeeklyHotPageWithCache(
    1,
    20,
    async () => {
      fetchCount += 1;
      return makePage(1, 20, { items: [makeTopic(999)] });
    },
    { now: t0 + 30 * 60 * 1000 },
  );
  assert.equal(fetchCount, 1);
  assert.equal(within1h.items[0].id, 101);

  // Between 1h and 7d: returns stale cached data immediately + dedupes background revalidation
  const bgDeferred = deferred();
  let bgFetches = 0;
  const revalidated = [];
  const tStale = t0 + 2 * 60 * 60 * 1000;

  const [staleA, staleB] = await Promise.all([
    cache.loadWeeklyHotPageWithCache(
      1,
      20,
      async () => {
        bgFetches += 1;
        return bgDeferred.promise;
      },
      {
        now: tStale,
        onRevalidated: (page, savedAt) => revalidated.push({ page, savedAt }),
      },
    ),
    cache.loadWeeklyHotPageWithCache(
      1,
      20,
      async () => {
        bgFetches += 1;
        return bgDeferred.promise;
      },
      {
        now: tStale,
        onRevalidated: (page, savedAt) => revalidated.push({ page, savedAt }),
      },
    ),
  ]);

  assert.equal(staleA.items[0].id, 101);
  assert.equal(staleB.items[0].id, 101);
  assert.equal(bgFetches, 1);

  bgDeferred.resolve(makePage(1, 20, { items: [makeTopic(201)] }));
  await flush();
  await cache.flushWeeklyHotCacheWritesForTests();

  assert.equal(revalidated.length, 2);
  assert.equal(revalidated[0].page.items[0].id, 201);
  assert.equal(revalidated[0].savedAt, tStale);
  assert.equal(cache.peekWeeklyHotMemoryCache(20, tStale)?.pages[0].items[0].id, 201);
});

test('loadWeeklyHotPageWithCache handles pagination caching (up to 3 pages), force refresh reset, and clear races', async () => {
  const t0 = 1_760_000_000_000;
  let calls = 0;

  await cache.loadWeeklyHotPageWithCache(1, 20, async () => {
    calls += 1;
    return makePage(1, 20);
  }, { now: t0 });
  await cache.loadWeeklyHotPageWithCache(2, 20, async () => {
    calls += 1;
    return makePage(2, 20);
  }, { now: t0 + 1000 });
  await cache.loadWeeklyHotPageWithCache(3, 20, async () => {
    calls += 1;
    return makePage(3, 20);
  }, { now: t0 + 2000 });
  // Page 4 should not be persisted
  await cache.loadWeeklyHotPageWithCache(4, 20, async () => {
    calls += 1;
    return makePage(4, 20);
  }, { now: t0 + 3000 });
  await cache.flushWeeklyHotCacheWritesForTests();

  assert.equal(calls, 4);
  const mem = cache.peekWeeklyHotMemoryCache(20, t0 + 4000);
  assert.equal(mem?.pages.length, 3);
  // Appending page 2/3 must preserve page 1 savedAt
  assert.equal(mem?.savedAt, t0);

  // Page 2 & 3 hit cache without network when fresh
  const p2Hit = await cache.loadWeeklyHotPageWithCache(2, 20, async () => {
    calls += 1;
    return makePage(2, 20);
  }, { now: t0 + 5000 });
  assert.equal(calls, 4);
  assert.equal(p2Hit.page, 2);

  // Force refresh replaces pages 1..3 with fresh page 1
  const forced = await cache.loadWeeklyHotPageWithCache(
    1,
    20,
    async () => {
      calls += 1;
      return makePage(1, 20, { items: [makeTopic(501)] });
    },
    { force: true, now: t0 + 6000 },
  );
  await cache.flushWeeklyHotCacheWritesForTests();

  assert.equal(calls, 5);
  assert.equal(forced.items[0].id, 501);
  assert.equal(cache.peekWeeklyHotMemoryCache(20, t0 + 6000)?.pages.length, 1);

  // Clear race during in-flight fetch must not pollute memory or disk
  const inFlight = deferred();
  const pendingLoad = cache.loadWeeklyHotPageWithCache(
    1,
    20,
    () => inFlight.promise,
    { force: true, now: t0 + 7000 },
  );
  cache.clearWeeklyHotCache();
  inFlight.resolve(makePage(1, 20, { items: [makeTopic(777)] }));
  await pendingLoad;
  await cache.flushWeeklyHotCacheWritesForTests();

  assert.equal(cache.peekWeeklyHotMemoryCache(20, t0 + 8000), null);
  assert.equal(fsState.files.has(CACHE_FILE_URI), false);
});

test('weeklyHotQueries hydrates from disk, avoids refetch when fresh, revalidates page 1 when stale, and refreshes page 1 only', async () => {
  const qc = createTestQueryClient();
  const key = v2exKeys.hotWeekly(20);

  // 1. Seed fresh 2-page disk cache
  const now = Date.now();
  const freshSavedAt = now - 10 * 60 * 1000;
  const freshSerialized = cache.serializeWeeklyHotCache(
    20,
    [makePage(1, 20, { items: [makeTopic(101)] }), makePage(2, 20, { items: [makeTopic(201)] })],
    freshSavedAt,
  );
  fsState.files.set(CACHE_FILE_URI, freshSerialized);

  const hydratedFresh = await queries.hydrateWeeklyHotQueryFromDisk(qc, 20);
  assert.equal(hydratedFresh?.length, 2);

  const observer = new InfiniteQueryObserver(qc, queries.weeklyHotOptions(20));
  const unsubscribeFresh = observer.subscribe(() => {});
  await flush();
  assert.equal(v2palMockState.calls.length, 0);
  assert.equal(observer.getCurrentResult().data?.pages.length, 2);
  assert.deepEqual(queries.collectWeeklyHotCoverUrls(observer.getCurrentResult().data?.pages, 1), [
    'https://cdn.example/cover/101.png',
  ]);

  // 2. Refresh after multi-page load fetches ONLY page 1 and resets pages to 1
  v2palMockState.handler = async (page, limit) =>
    makePage(page, limit, { items: [makeTopic(301), makeTopic(302)] });
  const refreshRes = await queries.refreshWeeklyHotFirstPage(qc, 20);
  await cache.flushWeeklyHotCacheWritesForTests();

  assert.equal(refreshRes.isError, false);
  assert.deepEqual(v2palMockState.calls, [{ page: 1, limit: 20 }]);
  assert.equal(qc.getQueryData(key)?.pages.length, 1);
  assert.equal(qc.getQueryData(key)?.pages[0].items[0].id, 301);

  // 3. Offline refresh preserves cached data and reports paused
  onlineManager.setOnline(false);
  const pausedRes = await queries.refreshWeeklyHotFirstPage(qc, 20);
  assert.equal(pausedRes.isPaused, true);
  assert.equal(pausedRes.data?.pages[0].items[0].id, 301);
  assert.equal(v2palMockState.calls.length, 1);
  onlineManager.setOnline(true);

  unsubscribeFresh();
  observer.destroy();

  // 4. Stale (>1h, <7d) disk cache hydrates ONLY page 1 and triggers single page-1 background refetch
  const qcStale = createTestQueryClient();
  cache.resetWeeklyHotCacheForTests();
  v2palMockState.calls = [];
  const staleSavedAt = Date.now() - 3 * 60 * 60 * 1000;
  fsState.files.set(
    CACHE_FILE_URI,
    cache.serializeWeeklyHotCache(
      20,
      [makePage(1, 20, { items: [makeTopic(401)] }), makePage(2, 20, { items: [makeTopic(402)] })],
      staleSavedAt,
    ),
  );

  const hydratedStale = await queries.hydrateWeeklyHotQueryFromDisk(qcStale, 20);
  assert.equal(hydratedStale?.length, 1);
  assert.equal(hydratedStale?.[0].items[0].id, 401);

  const staleDeferred = deferred();
  v2palMockState.handler = () => staleDeferred.promise;

  const staleObserver = new InfiniteQueryObserver(qcStale, queries.weeklyHotOptions(20));
  const unsubscribeStale = staleObserver.subscribe(() => {});
  await flush();
  assert.deepEqual(v2palMockState.calls, [{ page: 1, limit: 20 }]);
  // While refetching, stale cached data remains visible
  assert.equal(staleObserver.getCurrentResult().data?.pages[0].items[0].id, 401);

  staleDeferred.resolve(makePage(1, 20, { items: [makeTopic(501)] }));
  await flush();
  assert.equal(staleObserver.getCurrentResult().data?.pages[0].items[0].id, 501);
  unsubscribeStale();
  staleObserver.destroy();
});

test('prefetchWeeklyHotTopics returns fresh pages with 0 network and prefetches page 1 on stale or cold cache', async () => {
  const qc = createTestQueryClient();
  const now = Date.now();
  fsState.files.set(
    CACHE_FILE_URI,
    cache.serializeWeeklyHotCache(20, [makePage(1, 20, { items: [makeTopic(601)] })], now - 60_000),
  );

  // Cold query + fresh disk cache -> hydrates & skips network
  assert.equal(queries.prefetchWeeklyHotTopics(qc, 20), undefined);
  await flush();
  assert.equal(v2palMockState.calls.length, 0);

  // Subsequent click sees query data synchronously -> returns pages with 0 network
  const syncPages = queries.prefetchWeeklyHotTopics(qc, 20);
  assert.equal(syncPages?.[0].items[0].id, 601);
  assert.equal(v2palMockState.calls.length, 0);

  // Cold query + missing disk cache -> prefetches page 1 when online
  const qcCold = createTestQueryClient();
  cache.resetWeeklyHotCacheForTests();
  v2palMockState.handler = async (page, limit) =>
    makePage(page, limit, { items: [makeTopic(701)] });
  assert.equal(queries.prefetchWeeklyHotTopics(qcCold, 20), undefined);
  await flush();
  await flush();
  assert.deepEqual(v2palMockState.calls, [{ page: 1, limit: 20 }]);
  assert.equal(qcCold.getQueryData(v2exKeys.hotWeekly(20))?.pages[0].items[0].id, 701);
});

test('weeklyHotRankingOptions fetches /api/hot/weekly independently and refreshes page 1', async () => {
  const qc = createTestQueryClient();
  const key = v2exKeys.hotWeeklyRanking(20);
  v2palMockState.handler = async (page, limit) =>
    makePage(page, limit, {
      items: [makeTopic(800 + page, { rank: (page - 1) * limit + 1, replies: 100 - page })],
      hasMore: page === 1,
      nextPage: page === 1 ? 2 : null,
    });

  const observer = new InfiniteQueryObserver(qc, queries.weeklyHotRankingOptions(20));
  const unsubscribe = observer.subscribe(() => {});
  await flush();
  await flush();

  assert.deepEqual(v2palMockState.calls, [{ endpoint: 'weekly', page: 1, limit: 20 }]);
  assert.equal(qc.getQueryData(key)?.pages[0].items[0].id, 801);
  assert.equal(qc.getQueryData(v2exKeys.hotWeekly(20)), undefined);

  await observer.fetchNextPage();
  assert.equal(qc.getQueryData(key)?.pages.length, 2);
  assert.equal(qc.getQueryData(key)?.pages[1].items[0].id, 802);

  v2palMockState.handler = async (page, limit) =>
    makePage(page, limit, {
      items: [makeTopic(901, { rank: 1, replies: 300 })],
      hasMore: true,
      nextPage: 2,
    });

  await queries.refreshWeeklyHotRankingFirstPage(qc, 20);
  assert.equal(qc.getQueryData(key)?.pages.length, 1);
  assert.equal(qc.getQueryData(key)?.pages[0].items[0].id, 901);

  unsubscribe();
  observer.destroy();
});

test('monthlyHotRankingOptions fetches /api/hot/monthly independently and refreshes page 1', async () => {
  const qc = createTestQueryClient();
  const key = v2exKeys.hotMonthlyRanking(20);
  v2palMockState.handler = async (page, limit) =>
    makePage(page, limit, {
      period: 'monthly',
      windowDays: 30,
      items: [makeTopic(1000 + page, { rank: (page - 1) * limit + 1, replies: 500 - page })],
      hasMore: page === 1,
      nextPage: page === 1 ? 2 : null,
    });

  const observer = new InfiniteQueryObserver(qc, queries.monthlyHotRankingOptions(20));
  const unsubscribe = observer.subscribe(() => {});
  await flush();
  await flush();

  assert.deepEqual(v2palMockState.calls, [{ endpoint: 'monthly', page: 1, limit: 20 }]);
  assert.equal(qc.getQueryData(key)?.pages[0].items[0].id, 1001);
  assert.equal(qc.getQueryData(key)?.pages[0].windowDays, 30);
  assert.equal(qc.getQueryData(v2exKeys.hotWeeklyRanking(20)), undefined);
  assert.equal(qc.getQueryData(v2exKeys.hotWeekly(20)), undefined);

  await observer.fetchNextPage();
  assert.equal(qc.getQueryData(key)?.pages.length, 2);
  assert.equal(qc.getQueryData(key)?.pages[1].items[0].id, 1002);

  v2palMockState.handler = async (page, limit) =>
    makePage(page, limit, {
      period: 'monthly',
      windowDays: 30,
      items: [makeTopic(1101, { rank: 1, replies: 600 })],
      hasMore: true,
      nextPage: 2,
    });

  await queries.refreshMonthlyHotRankingFirstPage(qc, 20);
  assert.equal(qc.getQueryData(key)?.pages.length, 1);
  assert.equal(qc.getQueryData(key)?.pages[0].items[0].id, 1101);

  unsubscribe();
  observer.destroy();
});
