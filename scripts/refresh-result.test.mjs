import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildRefreshFeedback,
  didRefreshSucceed,
  extractQueryDataIds,
  extractRefreshItemIds,
} from '../src/utils/refreshResult.ts';

test('didRefreshSucceed handles primitive outcomes', () => {
  assert.equal(didRefreshSucceed(undefined), true);
  assert.equal(didRefreshSucceed(null), true);
  assert.equal(didRefreshSucceed(true), true);
  assert.equal(didRefreshSucceed(false), false);
});

test('didRefreshSucceed handles React Query QueryObserverResult shapes', () => {
  assert.equal(
    didRefreshSucceed({
      status: 'success',
      fetchStatus: 'idle',
      isError: false,
      isRefetchError: false,
      isPaused: false,
    }),
    true,
  );
  assert.equal(didRefreshSucceed({ status: 'error', isError: true }), false);
  assert.equal(didRefreshSucceed({ status: 'success', isRefetchError: true }), false);
  assert.equal(didRefreshSucceed({ status: 'pending', isPaused: true }), false);
  assert.equal(didRefreshSucceed({ status: 'pending', fetchStatus: 'paused' }), false);
});

test('didRefreshSucceed handles PromiseSettledResult values', () => {
  assert.equal(
    didRefreshSucceed({ status: 'fulfilled', value: { status: 'success', isError: false } }),
    true,
  );
  assert.equal(
    didRefreshSucceed({ status: 'fulfilled', value: { status: 'error', isError: true } }),
    false,
  );
  assert.equal(didRefreshSucceed({ status: 'rejected', reason: new Error('network') }), false);
});

test('didRefreshSucceed handles arrays of PromiseSettledResult', () => {
  assert.equal(didRefreshSucceed([]), true);
  assert.equal(
    didRefreshSucceed([
      { status: 'fulfilled', value: { status: 'success', isError: false } },
      { status: 'fulfilled', value: { status: 'success', isError: false } },
    ]),
    true,
  );
  assert.equal(
    didRefreshSucceed([
      { status: 'fulfilled', value: { status: 'error', isError: true } },
      { status: 'fulfilled', value: { status: 'success', isError: false } },
    ]),
    true,
  );
  assert.equal(
    didRefreshSucceed([
      { status: 'rejected', reason: new Error('timeout') },
      { status: 'fulfilled', value: { status: 'error', isError: true } },
    ]),
    false,
  );
});

test('extractQueryDataIds extracts ids from arrays, PaginatedResult, and InfiniteData', () => {
  assert.equal(extractQueryDataIds(undefined), null);
  assert.equal(extractQueryDataIds({ id: 123, title: 'single topic' }), null);

  assert.deepEqual(extractQueryDataIds([{ id: 1 }, { id: 2 }, { name: 'python' }]), [
    1,
    2,
    'python',
  ]);
  assert.deepEqual(extractQueryDataIds([]), []);

  assert.deepEqual(
    extractQueryDataIds({
      items: [{ id: 10 }, { id: 20 }],
    }),
    [10, 20],
  );

  assert.deepEqual(
    extractQueryDataIds({
      pages: [{ items: [{ id: 100 }, { id: 101 }] }, { items: [{ id: 'reply-1' }] }],
    }),
    [100, 101, 'reply-1'],
  );
});

test('extractRefreshItemIds extracts list ids from QueryObserverResult and PromiseSettledResult arrays', () => {
  assert.equal(extractRefreshItemIds({ status: 'error', isError: true, data: [{ id: 1 }] }), null);
  assert.equal(
    extractRefreshItemIds({ status: 'pending', isPaused: true, data: [{ id: 1 }] }),
    null,
  );
  assert.equal(extractRefreshItemIds({ status: 'rejected', reason: new Error('fail') }), null);

  assert.deepEqual(
    extractRefreshItemIds({
      status: 'fulfilled',
      value: {
        status: 'success',
        isError: false,
        data: { pages: [{ items: [{ id: 11 }, { id: 12 }] }] },
      },
    }),
    [11, 12],
  );

  // Single entity result followed by list result (e.g. TopicDetailContent / MemberProfileContent)
  assert.deepEqual(
    extractRefreshItemIds([
      { status: 'fulfilled', value: { status: 'success', isError: false, data: { id: 999 } } },
      {
        status: 'fulfilled',
        value: {
          status: 'success',
          isError: false,
          data: { pages: [{ items: [{ id: 501 }, { id: 502 }] }] },
        },
      },
    ]),
    [501, 502],
  );
});

test('buildRefreshFeedback computes updated count, up-to-date state, and fallback copy', () => {
  assert.deepEqual(buildRefreshFeedback(null, [1, 2]), {
    message: '已更新',
    tone: 'updated',
  });
  assert.deepEqual(buildRefreshFeedback([], [1, 2]), {
    message: '已更新',
    tone: 'updated',
  });
  assert.deepEqual(buildRefreshFeedback([1, 2], null, '刷新完成'), {
    message: '刷新完成',
    tone: 'updated',
  });

  // Deduplicates repeated new keys
  assert.deepEqual(buildRefreshFeedback([1, 2], [3, 4, 3, 2, 1]), {
    message: '更新了 2 条',
    tone: 'updated',
  });

  // Same or subset items -> 已是最新
  assert.deepEqual(buildRefreshFeedback([1, 2, 3], [1, 2]), {
    message: '已是最新',
    tone: 'upToDate',
  });
});

test('buildRefreshFeedback subtracts ignored (e.g. already-viewed) keys from the count prompt', () => {
  const viewed = new Set([3, 4]);
  const isViewed = (key) => typeof key === 'number' && viewed.has(key);

  // 3, 4, 5 are not in beforeIds, but 3 and 4 are already viewed -> only 5 counts
  assert.deepEqual(buildRefreshFeedback([1, 2], [5, 4, 3, 2, 1], '已更新', isViewed), {
    message: '更新了 1 条',
    tone: 'updated',
  });

  // All newly surfaced items were already viewed in history -> 已是最新
  assert.deepEqual(buildRefreshFeedback([1, 2], [4, 3, 2, 1], '已更新', isViewed), {
    message: '已是最新',
    tone: 'upToDate',
  });

  // Duplicate unviewed key is still counted once
  assert.deepEqual(buildRefreshFeedback([1, 2], [6, 6, 3, 2, 1], '已更新', isViewed), {
    message: '更新了 1 条',
    tone: 'updated',
  });
});
