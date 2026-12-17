// Run with node --test scripts/batch2-fixes.test.mjs (Node 24).
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { afterEach, test } from 'node:test';

const apiStub = `
  export const nextReadPage = (lastPage) => (lastPage?.hasMore ? (lastPage.page ?? 1) + 1 : undefined);
  export const nodes = {
    topics: async () => ({ items: [], page: 1, hasMore: false, source: 'v1' }),
  };
  export const notifications = {
    list: async () => ({ items: [], page: 1, hasMore: false, source: 'v1' }),
  };
  export const topics = {
    get: async () => null,
    replies: async () => ({ items: [], page: 1, hasMore: false, source: 'v1' }),
    hot: async () => ({ items: [], page: 1, hasMore: false, source: 'v1' }),
    hotWeb: async () => ({ items: [], page: 1, hasMore: false, source: 'web' }),
    feed: async () => ({ items: [], page: 1, hasMore: false, source: 'v1' }),
  };
`;

const hooks = registerHooks({
  resolve(name, context, next) {
    if (name === '@/api/api') {
      return {
        shortCircuit: true,
        url: 'data:text/javascript,' + encodeURIComponent(apiStub),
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

const { InfiniteQueryObserver, QueryClient, infiniteQueryOptions, onlineManager } = await import(
  '@tanstack/react-query'
);
const { v2exKeys } = await import('../src/api/queryKeys.ts');
const { feedOptions, refreshFirstPage } = await import('../src/api/readingQueries.ts');
const { createBrowsingHistoryCoordinator } = await import('../src/store/browsingHistoryState.ts');
const { READ_ONLY_STATUS_SYNC_THROTTLE_MS, shouldThrottleReadOnlyCheckinSync } = await import(
  '../src/utils/checkinThrottle.ts'
);
hooks.deregister();

afterEach(() => {
  onlineManager.setOnline(true);
});

test('refreshFirstPage offline keeps loaded multi-page cache intact and returns paused', async () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  let fetchCalls = 0;
  const opts = infiniteQueryOptions({
    queryKey: ['feed', 'offline-preserve'],
    queryFn: async ({ pageParam }) => {
      fetchCalls += 1;
      return { items: [{ id: pageParam }], page: pageParam, hasMore: true };
    },
    initialPageParam: 1,
    getNextPageParam: (p) => p.page + 1,
  });

  await qc.fetchInfiniteQuery({ ...opts, pages: 2 });
  assert.equal(qc.getQueryData(opts.queryKey).pages.length, 2);
  fetchCalls = 0;

  onlineManager.setOnline(false);
  const result = await refreshFirstPage(qc, opts);

  assert.equal(fetchCalls, 0);
  assert.equal(result.isPaused, true);
  assert.equal(result.isError, false);
  assert.equal(result.data?.pages.length, 2);
  assert.equal(qc.getQueryData(opts.queryKey).pages.length, 2);
});

test('refreshFirstPage online failure preserves existing pages AND keeps error status for recovery', async () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  let shouldFail = false;
  let calls = [];

  const opts = infiniteQueryOptions({
    queryKey: ['feed', 'failure-error-status'],
    queryFn: async ({ pageParam }) => {
      calls.push(pageParam);
      if (shouldFail) throw new Error('network down');
      return { items: [{ id: pageParam * 10 }], page: pageParam, hasMore: true };
    },
    initialPageParam: 1,
    getNextPageParam: (p) => p.page + 1,
  });

  await qc.fetchInfiniteQuery({ ...opts, pages: 3 });
  assert.equal(qc.getQueryData(opts.queryKey).pages.length, 3);

  shouldFail = true;
  calls = [];
  const res = await refreshFirstPage(qc, opts);

  assert.deepEqual(calls, [1]);
  assert.equal(res.isError, true);
  assert.equal(res.isPaused, false);
  assert.equal(qc.getQueryData(opts.queryKey).pages.length, 3);

  const query = qc.getQueryCache().find({ queryKey: opts.queryKey });
  assert.equal(query.state.status, 'error');
  assert.equal(query.state.error?.message, 'network down');

  // Verify failed status is recoverable when online network recovery refetches it
  shouldFail = false;
  calls = [];
  await qc.refetchQueries({
    predicate: (q) => q.state.status === 'error' && q.state.fetchStatus !== 'fetching',
  });
  assert.equal(query.state.status, 'success');
  assert.equal(calls.includes(1), true);
});

test('refreshFirstPage cancels in-flight fetchNextPage and fetches only page 1 on success', async () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  let resolvePage2;
  let page1Version = 0;
  let page2Aborted = false;
  const fetchedPages = [];

  const opts = infiniteQueryOptions({
    queryKey: ['feed', 'cancel-next-page'],
    queryFn: async ({ pageParam, signal }) => {
      fetchedPages.push(pageParam);
      if (pageParam === 2) {
        return new Promise((resolve, reject) => {
          resolvePage2 = () => resolve({ items: [{ id: 200 }], page: 2, hasMore: true });
          signal.addEventListener('abort', () => {
            page2Aborted = true;
            reject(new Error('aborted'));
          });
        });
      }
      page1Version += 1;
      return { items: [{ id: page1Version }], page: 1, hasMore: true };
    },
    initialPageParam: 1,
    getNextPageParam: (p) => p.page + 1,
  });

  const observer = new InfiniteQueryObserver(qc, opts);
  const unsub = observer.subscribe(() => {});
  await observer.refetch();

  const nextPagePromise = observer.fetchNextPage();
  await new Promise((r) => setTimeout(r, 15));

  const res = await refreshFirstPage(qc, opts);
  resolvePage2?.();
  await nextPagePromise.catch(() => {});
  unsub();

  assert.equal(page2Aborted, true);
  assert.equal(res.isError, false);
  assert.equal(res.isPaused, false);
  assert.equal(qc.getQueryData(opts.queryKey).pages.length, 1);
  assert.deepEqual(qc.getQueryData(opts.queryKey).pages[0].items, [{ id: 2 }]);
  assert.deepEqual(fetchedPages, [1, 2, 1]);
});

test('browsing history coordinator cancels pending debounce timer on iCloud push without resurrecting deleted items', async () => {
  const persistedWrites = [];
  const coordinator = createBrowsingHistoryCoordinator({
    debounceMs: 40,
    persist: (items, removedTopicId) => {
      persistedWrites.push({ ids: items.map((i) => i.id), removedTopicId });
    },
  });

  // Initial local load with topics 1, 2
  coordinator.applyLoadedSnapshot(
    [
      { id: 1, viewedAt: 100 },
      { id: 2, viewedAt: 200 },
    ],
    false,
  );
  assert.equal(persistedWrites.length, 0);

  // User opens topic 3 -> debounce timer pending
  coordinator.recordView({ id: 3, viewedAt: 300 });
  assert.equal(coordinator.hasPendingTimer(), true);
  assert.equal(persistedWrites.length, 0);

  // Before debounce fires, iCloud pushes updated list where topic 2 was deleted on another device
  const appliedWithUnpersisted = coordinator.applyLoadedSnapshot([{ id: 1, viewedAt: 100 }], true);
  assert.equal(coordinator.hasPendingTimer(), false);
  assert.equal(appliedWithUnpersisted.shouldPersist, true);
  assert.deepEqual(
    appliedWithUnpersisted.items.map((i) => i.id),
    [3, 1],
  );

  // Topic 2 must NOT come back even after original debounce delay passes
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(persistedWrites.length, 1);
  assert.deepEqual(persistedWrites[0].ids, [3, 1]);

  // If iCloud pushes when no unpersisted local views exist, never echo back to persist
  const appliedCleanCloud = coordinator.applyLoadedSnapshot([{ id: 1, viewedAt: 100 }], true);
  assert.equal(appliedCleanCloud.shouldPersist, false);
  assert.equal(persistedWrites.length, 1);
});

test('browsing history coordinator cancels pending debounce timer on removeItem, clearAll, and cold-start merge', async () => {
  const persistedWrites = [];
  const coordinator = createBrowsingHistoryCoordinator({
    debounceMs: 40,
    persist: (items, removedTopicId) => {
      persistedWrites.push({ ids: items.map((i) => i.id), removedTopicId });
    },
  });

  // Deep-link view recorded before cold-start snapshot finishes loading
  coordinator.recordView({ id: 99, viewedAt: 999 });
  assert.equal(coordinator.hasPendingTimer(), true);

  const coldStartMerged = coordinator.applyLoadedSnapshot(
    [
      { id: 10, viewedAt: 500 },
      { id: 20, viewedAt: 600 },
    ],
    false,
  );
  assert.equal(coldStartMerged.shouldPersist, true);
  assert.deepEqual(
    coldStartMerged.items.map((i) => i.id),
    [99, 20, 10],
  );
  assert.equal(coordinator.hasPendingTimer(), false);

  await new Promise((r) => setTimeout(r, 60));
  assert.equal(persistedWrites.length, 1);

  // Record a new view then immediately delete it before debounce expires
  coordinator.recordView({ id: 55, viewedAt: 1100 });
  coordinator.removeItem(55);
  assert.equal(coordinator.hasPendingTimer(), false);
  assert.equal(persistedWrites.length, 2);
  assert.equal(persistedWrites[1].removedTopicId, 55);
  assert.equal(persistedWrites[1].ids.includes(55), false);

  await new Promise((r) => setTimeout(r, 60));
  assert.equal(persistedWrites.length, 2);

  // Flush pending writes immediately on background and becomes no-op afterwards
  coordinator.recordView({ id: 77, viewedAt: 1200 });
  assert.equal(coordinator.flushPending(), true);
  assert.equal(coordinator.flushPending(), false);
  assert.equal(persistedWrites.length, 3);
  assert.equal(persistedWrites[2].ids[0], 77);

  // Clear cancels any pending timer
  coordinator.recordView({ id: 88, viewedAt: 1300 });
  await coordinator.clearAll();
  assert.equal(coordinator.hasPendingTimer(), false);
  assert.deepEqual(persistedWrites[3].ids, []);
});

test('v2exKeys invalidation prefixes match home node feeds and all section tabs after topic creation', () => {
  const qc = new QueryClient();
  const nodeFeedOpts = feedOptions('node:qna', { hasToken: true, accountKey: 'u1' }, 'alice');
  const techTabOpts = feedOptions('tab:tech', { hasToken: true, accountKey: 'u1' }, 'alice');
  const allTabOpts = feedOptions('all', { hasToken: true, accountKey: 'u1' }, 'alice');
  const latestFeedOpts = feedOptions('latest', { hasToken: true, accountKey: 'u1' }, 'alice');
  const otherNodeOpts = feedOptions('node:share', { hasToken: true, accountKey: 'u1' }, 'alice');
  const hotKey = v2exKeys.hotApi();

  for (const key of [
    nodeFeedOpts.queryKey,
    techTabOpts.queryKey,
    allTabOpts.queryKey,
    latestFeedOpts.queryKey,
    otherNodeOpts.queryKey,
    hotKey,
  ]) {
    qc.setQueryData(key, { pages: [{ items: [] }], pageParams: [1] });
  }

  void qc.invalidateQueries({ queryKey: v2exKeys.feed('latest', true, 'u1') });
  void qc.invalidateQueries({ queryKey: v2exKeys.feed('node:qna', true, 'u1') });
  void qc.invalidateQueries({ queryKey: v2exKeys.sectionTabs() });

  const isInvalidated = (key) => qc.getQueryState(key)?.isInvalidated === true;
  assert.equal(isInvalidated(latestFeedOpts.queryKey), true);
  assert.equal(isInvalidated(nodeFeedOpts.queryKey), true);
  assert.equal(isInvalidated(techTabOpts.queryKey), true);
  assert.equal(isInvalidated(allTabOpts.queryKey), true);
  assert.equal(isInvalidated(otherNodeOpts.queryKey), false);
  assert.equal(isInvalidated(hotKey), false);
});

test('shouldThrottleReadOnlyCheckinSync throttles within same UTC day but resets across UTC rollover', () => {
  const t0755Beijing = Date.UTC(2026, 11, 16, 23, 55, 0); // 2026-12-16 23:55 UTC
  const t0759Beijing = Date.UTC(2026, 11, 16, 23, 59, 0); // same UTC day, 4m later
  const t0803Beijing = Date.UTC(2026, 11, 17, 0, 3, 0); // next UTC day, only 8m later
  const t0820Beijing = Date.UTC(2026, 11, 17, 0, 20, 0); // same new UTC day, 17m after 08:03

  const lastDayRecord = { at: t0755Beijing, utcDay: '2026-12-16' };

  assert.equal(shouldThrottleReadOnlyCheckinSync(undefined, t0755Beijing, '2026-12-16'), false);
  assert.equal(shouldThrottleReadOnlyCheckinSync(lastDayRecord, t0759Beijing, '2026-12-16'), true);
  assert.equal(shouldThrottleReadOnlyCheckinSync(lastDayRecord, t0803Beijing, '2026-12-17'), false);

  const newDayRecord = { at: t0803Beijing, utcDay: '2026-12-17' };
  assert.equal(
    shouldThrottleReadOnlyCheckinSync(
      newDayRecord,
      t0803Beijing + READ_ONLY_STATUS_SYNC_THROTTLE_MS - 1,
      '2026-12-17',
    ),
    true,
  );
  assert.equal(shouldThrottleReadOnlyCheckinSync(newDayRecord, t0820Beijing, '2026-12-17'), false);
});
