import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildLastPageProbeParam,
  computeBottomOverscroll,
  computeOffsetBelowLatestHead,
  diffNewReplies,
  formatPendingRepliesMessage,
  isPendingTopicUpdateFresh,
  isScrollBelowLatestHead,
  isScrollNearBottom,
  isScrollNearLatestHead,
  isScrollNearTop,
  mergeProbedTailPages,
  shouldRunTopicBottomAutoCheck,
  shouldRunTopicForegroundCheck,
  shouldRunTopicLatestHeadAutoCheck,
  TOPIC_BOTTOM_AUTO_CHECK_COOLDOWN_MS,
  TOPIC_BOTTOM_AUTO_CHECK_STALE_MS,
  TOPIC_FOREGROUND_CHECK_COOLDOWN_MS,
  TOPIC_FOREGROUND_MIN_DATA_AGE_MS,
  TOPIC_LATEST_HEAD_AWAY_THRESHOLD,
  TOPIC_LATEST_HEAD_NEAR_THRESHOLD,
  TOPIC_PENDING_REPLY_TTL_MS,
  TOPIC_PULL_UP_TRIGGER_OFFSET,
} from '../src/utils/topicReplyRefresh.ts';

function makeReply(id, floor = id, username = 'alice') {
  return {
    id,
    floor,
    content: `Reply #${id}`,
    created: 1700000000 + id,
    member: { id: id * 10, username },
  };
}

function makePage(page, items, { hasMore = false, source = 'web' } = {}) {
  return {
    page,
    items,
    hasMore,
    source,
  };
}

test('shouldRunTopicForegroundCheck enforces preconditions, cooldown, and data age', () => {
  const now = 2_000_000;
  const base = {
    enabled: true,
    isOnline: true,
    hasPages: true,
    hasNextPage: false,
    isLoadingOrRefetching: false,
    isFetchingNextPage: false,
    isSubmittingReply: false,
    isProbeInFlight: false,
    effectiveUpdatedAt: now - TOPIC_FOREGROUND_MIN_DATA_AGE_MS,
    lastCheckedAt: now - TOPIC_FOREGROUND_CHECK_COOLDOWN_MS,
    now,
  };

  assert.equal(shouldRunTopicForegroundCheck(base), true);
  assert.equal(shouldRunTopicForegroundCheck({ ...base, enabled: false }), false);
  assert.equal(shouldRunTopicForegroundCheck({ ...base, isOnline: false }), false);
  assert.equal(shouldRunTopicForegroundCheck({ ...base, hasPages: false }), false);
  assert.equal(shouldRunTopicForegroundCheck({ ...base, hasNextPage: true }), false);
  assert.equal(shouldRunTopicForegroundCheck({ ...base, isLoadingOrRefetching: true }), false);
  assert.equal(shouldRunTopicForegroundCheck({ ...base, isFetchingNextPage: true }), false);
  assert.equal(shouldRunTopicForegroundCheck({ ...base, isSubmittingReply: true }), false);
  assert.equal(shouldRunTopicForegroundCheck({ ...base, isProbeInFlight: true }), false);
  assert.equal(
    shouldRunTopicForegroundCheck({
      ...base,
      effectiveUpdatedAt: now - TOPIC_FOREGROUND_MIN_DATA_AGE_MS + 1,
    }),
    false,
  );
  assert.equal(
    shouldRunTopicForegroundCheck({
      ...base,
      lastCheckedAt: now - TOPIC_FOREGROUND_CHECK_COOLDOWN_MS + 1,
    }),
    false,
  );

  // Near bottom uses the shorter 10s cadence; away from bottom stays at 30s.
  const tenSecAgo = now - TOPIC_BOTTOM_AUTO_CHECK_STALE_MS;
  assert.equal(
    shouldRunTopicForegroundCheck({
      ...base,
      isNearBottom: false,
      effectiveUpdatedAt: tenSecAgo,
      lastCheckedAt: tenSecAgo,
    }),
    false,
  );
  assert.equal(
    shouldRunTopicForegroundCheck({
      ...base,
      isNearBottom: true,
      effectiveUpdatedAt: tenSecAgo,
      lastCheckedAt: tenSecAgo,
    }),
    true,
  );
  assert.equal(
    shouldRunTopicForegroundCheck({
      ...base,
      isNearBottom: true,
      effectiveUpdatedAt: tenSecAgo + 1,
      lastCheckedAt: tenSecAgo,
    }),
    false,
  );
});

test('shouldRunTopicBottomAutoCheck requires 10s stale cache and respects cooldown', () => {
  const now = 3_000_000;
  const base = {
    enabled: true,
    isOnline: true,
    hasPages: true,
    hasNextPage: false,
    isLoadingOrRefetching: false,
    isFetchingNextPage: false,
    isSubmittingReply: false,
    isProbeInFlight: false,
    effectiveUpdatedAt: now - TOPIC_BOTTOM_AUTO_CHECK_STALE_MS,
    lastCheckedAt: now - TOPIC_BOTTOM_AUTO_CHECK_COOLDOWN_MS,
    now,
  };

  assert.equal(shouldRunTopicBottomAutoCheck(base), true);
  assert.equal(
    shouldRunTopicBottomAutoCheck({
      ...base,
      effectiveUpdatedAt: now - TOPIC_BOTTOM_AUTO_CHECK_STALE_MS + 1000,
    }),
    false,
  );
  assert.equal(
    shouldRunTopicBottomAutoCheck({
      ...base,
      lastCheckedAt: now - TOPIC_BOTTOM_AUTO_CHECK_COOLDOWN_MS + 1000,
    }),
    false,
  );
  assert.equal(shouldRunTopicBottomAutoCheck({ ...base, hasNextPage: true }), false);
});

test('buildLastPageProbeParam preserves source for web/v2 and falls back to numeric page for v1', () => {
  assert.deepEqual(buildLastPageProbeParam(makePage(3, [], { source: 'web' }), 3), {
    page: 3,
    source: 'web',
  });
  assert.deepEqual(buildLastPageProbeParam(makePage(2, [], { source: 'v2' }), 2), {
    page: 2,
    source: 'v2',
  });
  assert.equal(buildLastPageProbeParam(makePage(1, [], { source: 'v1' }), 1), 1);
});

test('diffNewReplies counts new visible replies across page boundary and filters hidden/blocked/self', () => {
  const existingPages = [makePage(1, [makeReply(1, 1), makeReply(2, 2)])];
  const probedPages = [
    makePage(
      1,
      [
        makeReply(1, 1),
        makeReply(2, 2),
        makeReply(3, 3, 'self'),
        makeReply(4, 4, 'blocked_user'),
        makeReply(5, 5, 'bob'),
      ],
      { hasMore: true },
    ),
    makePage(2, [makeReply(5, 5, 'bob'), makeReply(6, 6, 'hidden_reply'), makeReply(7, 7, 'carol')]),
  ];

  const diff = diffNewReplies(existingPages, probedPages, {
    excludedReplyIds: new Set([3]),
    isReplyHidden: (id) => id === 6,
    isUserBlocked: (username) => username === 'blocked_user',
  });

  assert.equal(diff.count, 2);
  assert.equal(diff.firstNewReplyId, 5);
  assert.equal(diff.firstNewFloor, 5);
  assert.deepEqual(
    diff.newReplies.map((r) => r.id),
    [5, 7],
  );
});

test('mergeProbedTailPages replaces tail page cleanly, appends newly opened page, and guards mismatch', () => {
  const page1 = makePage(1, [makeReply(1, 1)], { hasMore: true, source: 'web' });
  const page2Old = makePage(2, [makeReply(2, 2)], { hasMore: false, source: 'web' });
  const current = {
    pages: [page1, page2Old],
    pageParams: [1, { page: 2, source: 'web' }],
  };

  const page2New = makePage(2, [makeReply(2, 2), makeReply(3, 3)], {
    hasMore: true,
    source: 'web',
  });
  const page3New = makePage(3, [makeReply(4, 4)], { hasMore: false, source: 'web' });

  const merged = mergeProbedTailPages(
    current,
    [page2New, page3New],
    [
      { page: 2, source: 'web' },
      { page: 3, source: 'web' },
    ],
  );

  assert.ok(merged);
  assert.equal(merged.pages.length, 3);
  assert.equal(merged.pages[0], page1);
  assert.equal(merged.pages[1], page2New);
  assert.equal(merged.pages[2], page3New);
  assert.deepEqual(merged.pageParams, [1, { page: 2, source: 'web' }, { page: 3, source: 'web' }]);

  // Mismatched tail page (e.g. user pulled down to refresh back to page 1 mid-probe): no-op.
  const mismatched = mergeProbedTailPages(
    { pages: [page1], pageParams: [1] },
    [page2New],
    [{ page: 2, source: 'web' }],
  );
  assert.equal(mismatched?.pages.length, 1);
  assert.equal(mismatched?.pages[0], page1);
});

test('isPendingTopicUpdateFresh and formatPendingRepliesMessage behave as expected', () => {
  const now = 5_000_000;
  assert.equal(isPendingTopicUpdateFresh(now - TOPIC_PENDING_REPLY_TTL_MS + 1, now), true);
  assert.equal(isPendingTopicUpdateFresh(now - TOPIC_PENDING_REPLY_TTL_MS, now), false);
  assert.equal(isPendingTopicUpdateFresh(0, now), false);

  assert.equal(formatPendingRepliesMessage(1), '有 1 条新回复');
  assert.equal(formatPendingRepliesMessage(5), '有 5 条新回复');
  assert.equal(formatPendingRepliesMessage(0), '有 1 条新回复');
});

test('computeBottomOverscroll and isScrollNearBottom handle long and short topics with top insets', () => {
  // Long topic: content 2000, viewport 800 -> maxScrollY = 1200
  assert.equal(
    computeBottomOverscroll({ contentOffsetY: 1150, layoutHeight: 800, contentHeight: 2000 }),
    0,
  );
  assert.equal(
    computeBottomOverscroll({ contentOffsetY: 1260, layoutHeight: 800, contentHeight: 2000 }),
    60,
  );
  assert.equal(
    computeBottomOverscroll({ contentOffsetY: 1260, layoutHeight: 800, contentHeight: 2000 }) >=
      TOPIC_PULL_UP_TRIGGER_OFFSET,
    true,
  );

  assert.equal(
    isScrollNearBottom({ contentOffsetY: 1050, layoutHeight: 800, contentHeight: 2000 }),
    false,
  );
  assert.equal(
    isScrollNearBottom({ contentOffsetY: 1120, layoutHeight: 800, contentHeight: 2000 }),
    true,
  );

  // Short topic on iOS with automatic nav bar inset (restOffsetY = -98), content 400 < viewport 800
  assert.equal(
    computeBottomOverscroll({
      contentOffsetY: -98,
      layoutHeight: 800,
      contentHeight: 400,
      restOffsetY: -98,
    }),
    0,
  );
  assert.equal(
    computeBottomOverscroll({
      contentOffsetY: -38,
      layoutHeight: 800,
      contentHeight: 400,
      restOffsetY: -98,
    }),
    60,
  );
});

test('shouldRunTopicForegroundCheck supports latest sortOrder even when older pages remain', () => {
  const now = 2_000_000;
  const tenSecAgo = now - TOPIC_BOTTOM_AUTO_CHECK_STALE_MS;
  const baseLatest = {
    enabled: true,
    isOnline: true,
    hasPages: true,
    hasNextPage: true,
    sortOrder: 'latest',
    isLoadingOrRefetching: false,
    isFetchingNextPage: false,
    isSubmittingReply: false,
    isProbeInFlight: false,
    isNearTop: false,
    effectiveUpdatedAt: now - TOPIC_FOREGROUND_MIN_DATA_AGE_MS,
    lastCheckedAt: now - TOPIC_FOREGROUND_CHECK_COOLDOWN_MS,
    now,
  };

  assert.equal(shouldRunTopicForegroundCheck(baseLatest), true);
  // Near top uses the shorter 10s cadence; away from top uses 30s.
  assert.equal(
    shouldRunTopicForegroundCheck({
      ...baseLatest,
      isNearTop: false,
      effectiveUpdatedAt: tenSecAgo,
      lastCheckedAt: tenSecAgo,
    }),
    false,
  );
  assert.equal(
    shouldRunTopicForegroundCheck({
      ...baseLatest,
      isNearTop: true,
      effectiveUpdatedAt: tenSecAgo,
      lastCheckedAt: tenSecAgo,
    }),
    true,
  );

  // Hot sort paginates forward like default: skip foreground probe until the tail page is loaded.
  assert.equal(
    shouldRunTopicForegroundCheck({
      ...baseLatest,
      sortOrder: 'hot',
      hasNextPage: true,
    }),
    false,
  );
  assert.equal(
    shouldRunTopicForegroundCheck({
      ...baseLatest,
      sortOrder: 'hot',
      hasNextPage: false,
    }),
    true,
  );
});

test('isScrollNearTop respects top resting inset', () => {
  assert.equal(isScrollNearTop({ contentOffsetY: 0, restOffsetY: 0 }), true);
  assert.equal(isScrollNearTop({ contentOffsetY: 96, restOffsetY: 0 }), true);
  assert.equal(isScrollNearTop({ contentOffsetY: 97, restOffsetY: 0 }), false);
  assert.equal(isScrollNearTop({ contentOffsetY: -10, restOffsetY: -98 }), true);
  assert.equal(isScrollNearTop({ contentOffsetY: 50, restOffsetY: -98 }), false);
});

test('shouldRunTopicLatestHeadAutoCheck mirrors bottom auto-check with 10s stale & cooldown without requiring !hasNextPage', () => {
  const now = 4_000_000;
  const base = {
    enabled: true,
    isOnline: true,
    hasPages: true,
    isLoadingOrRefetching: false,
    isFetchingNextPage: false,
    isSubmittingReply: false,
    isProbeInFlight: false,
    effectiveUpdatedAt: now - TOPIC_BOTTOM_AUTO_CHECK_STALE_MS,
    lastCheckedAt: now - TOPIC_BOTTOM_AUTO_CHECK_COOLDOWN_MS,
    now,
  };

  assert.equal(shouldRunTopicLatestHeadAutoCheck(base), true);
  assert.equal(shouldRunTopicLatestHeadAutoCheck({ ...base, enabled: false }), false);
  assert.equal(shouldRunTopicLatestHeadAutoCheck({ ...base, isOnline: false }), false);
  assert.equal(shouldRunTopicLatestHeadAutoCheck({ ...base, hasPages: false }), false);
  assert.equal(shouldRunTopicLatestHeadAutoCheck({ ...base, isProbeInFlight: true }), false);
  assert.equal(
    shouldRunTopicLatestHeadAutoCheck({
      ...base,
      lastCheckedAt: now - TOPIC_BOTTOM_AUTO_CHECK_COOLDOWN_MS + 1,
    }),
    false,
  );
  assert.equal(
    shouldRunTopicLatestHeadAutoCheck({
      ...base,
      effectiveUpdatedAt: now - TOPIC_BOTTOM_AUTO_CHECK_STALE_MS + 1,
    }),
    false,
  );
});

test('latest-head scroll geometry detects scrolling below first reply and returning near it on long topics', () => {
  // Long topic header = 1200pt, iOS automatic nav bar restOffsetY = -98pt
  // First reply sits flush under nav bar at contentOffsetY = 1200 + (-98) = 1102
  assert.equal(
    computeOffsetBelowLatestHead({ contentOffsetY: 1102, repliesStartY: 1200, restOffsetY: -98 }),
    0,
  );

  // Scrolled deep into comments (delta = 300 > 280)
  assert.equal(
    isScrollBelowLatestHead({
      contentOffsetY: 1102 + TOPIC_LATEST_HEAD_AWAY_THRESHOLD + 20,
      repliesStartY: 1200,
      restOffsetY: -98,
    }),
    true,
  );
  assert.equal(
    isScrollBelowLatestHead({
      contentOffsetY: 1102 + TOPIC_LATEST_HEAD_AWAY_THRESHOLD,
      repliesStartY: 1200,
      restOffsetY: -98,
    }),
    false,
  );

  // Scrolled back up near the first reply (without reaching the top of the long topic body)
  assert.equal(
    isScrollNearLatestHead({
      contentOffsetY: 1102 + TOPIC_LATEST_HEAD_NEAR_THRESHOLD,
      repliesStartY: 1200,
      layoutHeight: 800,
      restOffsetY: -98,
    }),
    true,
  );
  assert.equal(
    isScrollNearLatestHead({
      contentOffsetY: 1102 + TOPIC_LATEST_HEAD_NEAR_THRESHOLD + 1,
      repliesStartY: 1200,
      layoutHeight: 800,
      restOffsetY: -98,
    }),
    false,
  );
  // Still reading the very top of a long topic body (first reply is below the viewport) -> false
  assert.equal(
    isScrollNearLatestHead({
      contentOffsetY: -98,
      repliesStartY: 1200,
      layoutHeight: 800,
      restOffsetY: -98,
    }),
    false,
  );
  // Short topic (header = 200pt, viewport = 800pt): first reply is already in view at top -> true
  assert.equal(
    isScrollNearLatestHead({
      contentOffsetY: -98,
      repliesStartY: 200,
      layoutHeight: 800,
      restOffsetY: -98,
    }),
    true,
  );
});
