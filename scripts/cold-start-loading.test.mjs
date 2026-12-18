// Run with node --test scripts/cold-start-loading.test.mjs (Node 24).
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { after, beforeEach, test } from 'node:test';
import { setImmediate as flush } from 'node:timers/promises';
import { InfiniteQueryObserver, onlineManager, QueryClient } from '@tanstack/react-query';

const stubs = {
  'react-native': 'export const NativeModules={}, Platform={OS:"ios"}, TurboModuleRegistry={};',
  'expo-router': 'export const useIsFocused = () => false;',
  'expo-file-system': `
    export const Paths = { cache: { uri: 'file:///cache' } };
    export class File {
      constructor(...parts) {
        this.uri = parts.map((p) => (typeof p === 'string' ? p : p?.uri || '')).join('/');
      }
      get exists() { return false; }
      async text() { return ''; }
      async write() {}
      delete() {}
    }
  `,
  '@/utils/format': 'export const normalizeAvatarUrl = x => x;',
  '@/services/backgroundNotifications': 'export const recordSeenHotTopics=()=>{};',
  '@/widgets/syncHotTopicsWidget':
    'export const syncHotTopicsToWidget=()=>{}, syncLatestTopicsToWidget=()=>{};',
  '@/widgets/syncNodeTopicsWidget': 'export const syncNodeTopicsToWidget=()=>{};',
  '../../modules/v2pal-html-parser':
    'export const parseTopicPageNative = () => null, parseWebTopicsNative = () => null;',
  '../../modules/v2pal-cookie-store':
    'export const isCookieStoreNativeAvailable = () => false, getV2exAuthCookieSnapshotNative = async () => null, setV2exAuthCookieNative = async () => false;',
};

const hooks = registerHooks({
  resolve(name, context, next) {
    if (Object.hasOwn(stubs, name)) {
      return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(stubs[name]) };
    }
    if (name.startsWith('@/api/') || name === '@/utils/allNodesCache') {
      return {
        shortCircuit: true,
        url: new URL('../src/' + name.slice(2) + '.ts', import.meta.url).href,
      };
    }
    return next(name, context);
  },
});

const { resolveHasVisited } = await import('../src/hooks/useHasVisitedScreen.ts');
const { matchMemberForUsername, shouldFetchCurrentMemberForHome } = await import(
  '../src/utils/memberProfilePolicy.ts'
);
const { serializeFavoriteNodesCache, parseFavoriteNodesCache } = await import(
  '../src/utils/favoriteNodesCache.ts'
);
const { configureApiClient } = await import('../src/api/client.ts');
const { refreshFirstPage } = await import('../src/api/readingQueries.ts');
const { prefetchAdjacentFeeds } = await import('../src/api/feedPrefetch.ts');
const { HOME_FEED_TABS } = await import('../src/api/config.ts');
hooks.deregister();

const originalFetch = globalThis.fetch;
const originalXhr = globalThis.XMLHttpRequest;

beforeEach(() => {
  onlineManager.setOnline(true);
  configureApiClient({
    host: 'https://www.v2ex.com',
    token: null,
    webSession: { username: 'alice', cookie: 'A2=1', loggedInAt: 1 },
  });
});

after(() => {
  globalThis.fetch = originalFetch;
  globalThis.XMLHttpRequest = originalXhr;
});

test('resolveHasVisited activates synchronously on focus, stays true on blur, and resets on account change while unfocused', () => {
  assert.equal(resolveHasVisited(false, null, 'user:alice|1|0'), false);
  assert.equal(resolveHasVisited(true, null, 'user:alice|1|0'), true);
  assert.equal(resolveHasVisited(false, 'user:alice|1|0', 'user:alice|1|0'), true);
  assert.equal(resolveHasVisited(false, 'user:alice|1|0', 'user:bob|1|0'), false);
  assert.equal(resolveHasVisited(true, 'user:alice|1|0', 'user:bob|1|0'), true);
});

test('memberProfilePolicy skips home fetch when local avatar exists and blocks cross-account leakage', () => {
  assert.equal(shouldFetchCurrentMemberForHome('https://cdn.v2ex.com/avatar/a.png'), false);
  assert.equal(shouldFetchCurrentMemberForHome('   '), true);
  assert.equal(shouldFetchCurrentMemberForHome(undefined), true);

  const bob = { id: 2, username: 'Bob', avatar: 'https://cdn.v2ex.com/avatar/bob.png' };
  assert.equal(matchMemberForUsername(bob, 'alice'), undefined);
  assert.equal(matchMemberForUsername(bob, 'bob'), bob);
  assert.equal(matchMemberForUsername(bob, undefined), bob);
  assert.equal(matchMemberForUsername(undefined, 'alice'), undefined);
});

test('refreshFirstPage with reuseInFlight deduplicates initial observer fetch and still cancels fetchNextPage', async () => {
  const qc = new QueryClient();
  let calls = 0;
  let aborted = 0;
  const resolvers = [];

  const options = {
    queryKey: ['v2ex', 'notifications'],
    queryFn: ({ pageParam, signal }) => {
      calls += 1;
      signal?.addEventListener('abort', () => {
        aborted += 1;
      });
      return new Promise((resolve) => {
        resolvers.push(() =>
          resolve({
            items: [{ id: pageParam * 10 }],
            page: pageParam,
            hasMore: pageParam === 1,
            source: 'web',
          }),
        );
      });
    },
    initialPageParam: 1,
    getNextPageParam: (last) => (last.hasMore ? last.page + 1 : undefined),
    staleTime: 60_000,
  };

  const observer = new InfiniteQueryObserver(qc, { ...options, enabled: true });
  const unsub = observer.subscribe(() => {});

  const refreshPromise = refreshFirstPage(qc, options, { reuseInFlight: true });
  assert.equal(calls, 1);
  assert.equal(aborted, 0);

  resolvers.shift()();
  const result = await refreshPromise;
  assert.equal(result.isError, false);
  assert.equal(result.data?.pages.length, 1);
  assert.equal(aborted, 0);

  const nextPagePromise = observer.fetchNextPage();
  assert.equal(calls, 2);

  const pullRefreshPromise = refreshFirstPage(qc, options);
  await flush();
  assert.equal(aborted, 1);
  assert.equal(calls, 3);
  resolvers.pop()();
  await pullRefreshPromise;
  await nextPagePromise.catch(() => {});

  unsub();
  qc.clear();
});

test('prefetchAdjacentFeeds limits cellular prefetch to 1 neighbor and never truncates multi-page cache', async () => {
  const requestedPaths = [];
  globalThis.XMLHttpRequest = class MockXMLHttpRequest {
    method = 'GET';
    url = '';
    status = 200;
    responseURL = '';
    responseText =
      '<html><body><div class="cell item"><span class="item_title"><a href="/t/100">Title</a></span></div></body></html>';
    response = null;
    responseType = '';
    timeout = 0;
    withCredentials = false;
    onload = null;
    onerror = null;
    ontimeout = null;
    onabort = null;
    open(method, url) {
      this.method = method;
      this.url = url;
      this.responseURL = url;
    }
    setRequestHeader() {}
    getResponseHeader() {
      return 'text/html';
    }
    send() {
      const parsed = new URL(String(this.url));
      requestedPaths.push(parsed.pathname + parsed.search);
      queueMicrotask(() => this.onload?.());
    }
  };

  const qcCellular = new QueryClient();
  await prefetchAdjacentFeeds(
    qcCellular,
    HOME_FEED_TABS,
    'hot',
    { hasToken: false, accountKey: 'user:alice' },
    'alice',
    () => true,
    { maxNeighbors: 1 },
  );
  assert.deepEqual(requestedPaths, ['/?tab=tech']);

  requestedPaths.length = 0;
  const qcWifi = new QueryClient();
  // Pre-seed tab:tech with 2 pages so prefetch must not truncate it
  qcWifi.setQueryData(['v2ex', 'feed', 'tab', 'tech', 'alice'], {
    pageParams: [1, 2],
    pages: [
      { items: [{ id: 1 }], page: 1, hasMore: true, source: 'web' },
      { items: [{ id: 2 }], page: 2, hasMore: false, source: 'web' },
    ],
  });

  await prefetchAdjacentFeeds(
    qcWifi,
    HOME_FEED_TABS,
    'hot',
    { hasToken: false, accountKey: 'user:alice' },
    'alice',
    () => true,
    { maxNeighbors: 2 },
  );
  assert.deepEqual(requestedPaths, ['/?tab=all']);
  assert.equal(qcWifi.getQueryData(['v2ex', 'feed', 'tab', 'tech', 'alice']).pages.length, 2);

  qcCellular.clear();
  qcWifi.clear();
});

test('favoriteNodesCache serializes trimmed node fields and rejects invalid or corrupt payloads', () => {
  const serialized = serializeFavoriteNodesCache([
    {
      id: 1,
      name: ' python ',
      title: ' Python ',
      avatar: ' https://cdn.v2ex.com/python.png ',
      header: 'ignored',
      topics: 123,
    },
    { name: '   ', title: 'Empty Name' },
    { name: 'swift', title: '' },
  ]);

  const parsed = parseFavoriteNodesCache(serialized);
  assert.deepEqual(parsed, [
    { name: 'python', title: 'Python', avatar: 'https://cdn.v2ex.com/python.png', topics: 123 },
    { name: 'swift', title: 'swift' },
  ]);

  assert.deepEqual(parseFavoriteNodesCache('[]'), []);
  assert.equal(parseFavoriteNodesCache(null), null);
  assert.equal(parseFavoriteNodesCache('{bad json'), null);
  assert.equal(parseFavoriteNodesCache('{}'), null);
  assert.equal(parseFavoriteNodesCache('[{"name":"python"}]'), null);
});
