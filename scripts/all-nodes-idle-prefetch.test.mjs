// Run with node --test scripts/all-nodes-idle-prefetch.test.mjs (Node 24).
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { beforeEach, test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { onlineManager, QueryClient } from '@tanstack/react-query';

const stubs = {
  'react-native': `
    export const Platform = { OS: 'ios' };
    export const AppState = { currentState: 'active' };
  `,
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
  '@/api/api': 'export const nodes = { list: async () => [] };',
  '@/api/requestDebugLogger': 'export const withRequestDebugSource = (_src, fn) => fn();',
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

const { v2exKeys } = await import('../src/api/queryKeys.ts');
const { prefetchAllNodesWhenIdle, scheduleAllNodesIdlePrefetch } = await import(
  '../src/api/allNodesPrefetch.ts'
);
hooks.deregister();

const SAMPLE_NODES = [
  { id: 1, name: 'python', title: 'Python' },
  { id: 2, name: 'apple', title: 'Apple' },
];
const FRESH_NODES = [
  { id: 1, name: 'python', title: 'Python' },
  { id: 3, name: 'swift', title: 'Swift' },
];

beforeEach(() => {
  onlineManager.setOnline(true);
});

test('prefetchAllNodesWhenIdle skips disk and network when query cache is already fresh', async () => {
  const qc = new QueryClient();
  const now = 1_700_000_000_000;
  qc.setQueryData(v2exKeys.allNodes(), SAMPLE_NODES, { updatedAt: now - 60_000 });

  let diskCalls = 0;
  let fetchCalls = 0;
  const result = await prefetchAllNodesWhenIdle(qc, {
    now,
    canStart: () => true,
    readDiskCache: async () => {
      diskCalls += 1;
      return null;
    },
    fetchNodes: async () => {
      fetchCalls += 1;
      return FRESH_NODES;
    },
  });

  assert.equal(result, 'already-fresh');
  assert.equal(diskCalls, 0);
  assert.equal(fetchCalls, 0);
});

test('prefetchAllNodesWhenIdle hydrates fresh disk cache without hitting network', async () => {
  const qc = new QueryClient();
  const now = 1_700_000_000_000;
  let fetchCalls = 0;

  const result = await prefetchAllNodesWhenIdle(qc, {
    now,
    canStart: () => true,
    readDiskCache: async () => ({
      items: SAMPLE_NODES,
      savedAt: now - 3_600_000,
      isFresh: true,
    }),
    fetchNodes: async () => {
      fetchCalls += 1;
      return FRESH_NODES;
    },
  });

  assert.equal(result, 'disk-fresh');
  assert.equal(fetchCalls, 0);
  assert.deepEqual(qc.getQueryData(v2exKeys.allNodes()), SAMPLE_NODES);
});

test('prefetchAllNodesWhenIdle hydrates stale disk cache and revalidates in background', async () => {
  const qc = new QueryClient();
  const now = 1_700_000_000_000;
  let fetchCalls = 0;

  const result = await prefetchAllNodesWhenIdle(qc, {
    now,
    canStart: () => true,
    readDiskCache: async () => ({
      items: SAMPLE_NODES,
      savedAt: now - 36 * 3_600_000,
      isFresh: false,
    }),
    fetchNodes: async (opts) => {
      fetchCalls += 1;
      opts?.onRevalidated?.(FRESH_NODES);
      return SAMPLE_NODES;
    },
  });

  assert.equal(result, 'disk-revalidating');
  assert.equal(fetchCalls, 1);
  assert.deepEqual(qc.getQueryData(v2exKeys.allNodes()), FRESH_NODES);
});

test('prefetchAllNodesWhenIdle fetches from network on cold cache and returns skipped on failure or offline', async () => {
  const qc = new QueryClient();
  let fetchCalls = 0;

  onlineManager.setOnline(false);
  const offlineResult = await prefetchAllNodesWhenIdle(qc, {
    canStart: () => true,
    readDiskCache: async () => null,
    fetchNodes: async () => {
      fetchCalls += 1;
      return FRESH_NODES;
    },
  });
  assert.equal(offlineResult, 'skipped');
  assert.equal(fetchCalls, 0);

  onlineManager.setOnline(true);
  const failedResult = await prefetchAllNodesWhenIdle(qc, {
    canStart: () => true,
    readDiskCache: async () => null,
    fetchNodes: async () => {
      fetchCalls += 1;
      throw new Error('network down');
    },
  });
  assert.equal(failedResult, 'skipped');
  assert.equal(fetchCalls, 1);
  assert.equal(qc.getQueryData(v2exKeys.allNodes()), undefined);

  const okResult = await prefetchAllNodesWhenIdle(qc, {
    canStart: () => true,
    readDiskCache: async () => null,
    fetchNodes: async () => {
      fetchCalls += 1;
      return FRESH_NODES;
    },
  });
  assert.equal(okResult, 'network-prefetched');
  assert.equal(fetchCalls, 2);
  assert.deepEqual(qc.getQueryData(v2exKeys.allNodes()), FRESH_NODES);
});

test('scheduleAllNodesIdlePrefetch defers while other queries are fetching and supports cancellation', async () => {
  const qc = new QueryClient();
  let resolveOther;
  const otherQuery = qc.fetchQuery({
    queryKey: ['v2ex', 'home-feed'],
    queryFn: () =>
      new Promise((resolve) => {
        resolveOther = () => resolve(['ok']);
      }),
  });

  let fetchCalls = 0;
  let completedResult = null;
  const cancel = scheduleAllNodesIdlePrefetch(qc, {
    initialDelayMs: 15,
    retryDelayMs: 25,
    maxDefers: 2,
    canStart: () => true,
    scheduleIdle: (task) => {
      task();
      return { cancel: () => {} };
    },
    readDiskCache: async () => null,
    fetchNodes: async () => {
      fetchCalls += 1;
      return FRESH_NODES;
    },
    onComplete: (res) => {
      completedResult = res;
    },
  });

  // Still fetching home-feed at 20ms -> should defer rather than fetch immediately
  await delay(25);
  assert.equal(fetchCalls, 0);

  // Finish home-feed before retry fires
  resolveOther();
  await otherQuery;
  await delay(40);
  assert.equal(fetchCalls, 1);
  assert.equal(completedResult, 'network-prefetched');
  cancel();

  // Cancellation before delay prevents any prefetch
  const qc2 = new QueryClient();
  let cancelledFetchCalls = 0;
  const cancelEarly = scheduleAllNodesIdlePrefetch(qc2, {
    initialDelayMs: 30,
    canStart: () => true,
    scheduleIdle: (task) => {
      task();
      return { cancel: () => {} };
    },
    readDiskCache: async () => null,
    fetchNodes: async () => {
      cancelledFetchCalls += 1;
      return FRESH_NODES;
    },
  });
  cancelEarly();
  await delay(50);
  assert.equal(cancelledFetchCalls, 0);
});
