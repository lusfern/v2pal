import assert from 'node:assert/strict';
import test from 'node:test';

import {
  estimateLatestReplyPage,
  getRepliesPageSize,
  mergeProbedHeadPages,
  normalizePageRepliesFloors,
  prevReadPageForLatest,
  resolveEffectiveThreadStyle,
  sortRepliesAscending,
  sortRepliesDescending,
  V2_REPLIES_PAGE_SIZE,
  WEB_REPLIES_PAGE_SIZE,
} from '../src/api/replySortUtils.ts';

function makeReply(id, floor, created = 1700000000 + id) {
  return {
    id,
    floor,
    created,
    content: `Reply #${id}`,
    member: { id: id * 10, username: `user${id}` },
  };
}

function makePage(page, items, { hasMore = false, source = 'web' } = {}) {
  return { page, items, hasMore, source };
}

test('getRepliesPageSize returns fixed page sizes for web/v2 and null for v1', () => {
  assert.equal(getRepliesPageSize('web'), WEB_REPLIES_PAGE_SIZE);
  assert.equal(getRepliesPageSize('web'), 100);
  assert.equal(getRepliesPageSize('v2'), V2_REPLIES_PAGE_SIZE);
  assert.equal(getRepliesPageSize('v2'), 20);
  assert.equal(getRepliesPageSize('v1'), null);
});

test('estimateLatestReplyPage calculates exact last page per source and handles edge counts', () => {
  // Web (100/page)
  assert.equal(estimateLatestReplyPage(0, 'web'), 1);
  assert.equal(estimateLatestReplyPage(-5, 'web'), 1);
  assert.equal(estimateLatestReplyPage(1, 'web'), 1);
  assert.equal(estimateLatestReplyPage(100, 'web'), 1);
  assert.equal(estimateLatestReplyPage(101, 'web'), 2);
  assert.equal(estimateLatestReplyPage(250, 'web'), 3);

  // API v2 (20/page)
  assert.equal(estimateLatestReplyPage(0, 'v2'), 1);
  assert.equal(estimateLatestReplyPage(1, 'v2'), 1);
  assert.equal(estimateLatestReplyPage(20, 'v2'), 1);
  assert.equal(estimateLatestReplyPage(21, 'v2'), 2);
  assert.equal(estimateLatestReplyPage(105, 'v2'), 6);

  // API v1 (unpaginated)
  assert.equal(estimateLatestReplyPage(500, 'v1'), 1);
});

test('normalizePageRepliesFloors backfills true floors for API v2 and preserves existing floors', () => {
  const v2Page5 = makePage(
    5,
    [
      { id: 501, content: 'a', created: 1, member: { username: 'a' } },
      { id: 502, content: 'b', created: 2, member: { username: 'b' } },
    ],
    { source: 'v2' },
  );
  const normalized = normalizePageRepliesFloors(v2Page5);
  assert.deepEqual(
    normalized.map((r) => r.floor),
    [81, 82],
  );

  // Already has floors -> returns original array reference without cloning
  const webPage2 = makePage(2, [makeReply(201, 101), makeReply(202, 102)], { source: 'web' });
  const preserved = normalizePageRepliesFloors(webPage2);
  assert.equal(preserved, webPage2.items);
  assert.deepEqual(
    preserved.map((r) => r.floor),
    [101, 102],
  );
});

test('sortRepliesDescending and sortRepliesAscending order strictly by floor, then created, then id', () => {
  // Simulates tree/nested HTML where child (#12) appears right after parent (#2) before #5.
  const threaded = [makeReply(102, 2, 1002), makeReply(112, 12, 1012), makeReply(105, 5, 1005)];
  assert.deepEqual(
    sortRepliesDescending(threaded).map((r) => r.floor),
    [12, 5, 2],
  );
  assert.deepEqual(
    sortRepliesAscending(threaded).map((r) => r.floor),
    [2, 5, 12],
  );

  // Fallback when floor is missing
  const noFloor = [makeReply(10, undefined, 200), makeReply(20, undefined, 300), makeReply(15, undefined, 300)];
  assert.deepEqual(
    sortRepliesDescending(noFloor).map((r) => r.id),
    [20, 15, 10],
  );
});

test('resolveEffectiveThreadStyle degrades structural layouts to off in latest mode and preserves others', () => {
  assert.equal(resolveEffectiveThreadStyle('tree', 'default'), 'tree');
  assert.equal(resolveEffectiveThreadStyle('nested', 'default'), 'nested');
  assert.equal(resolveEffectiveThreadStyle('lines', 'default'), 'lines');

  assert.equal(resolveEffectiveThreadStyle('tree', 'latest'), 'off');
  assert.equal(resolveEffectiveThreadStyle('nested', 'latest'), 'off');
  assert.equal(resolveEffectiveThreadStyle('lines', 'latest'), 'off');

  assert.equal(resolveEffectiveThreadStyle('off', 'latest'), 'off');
  assert.equal(resolveEffectiveThreadStyle('strip', 'latest'), 'strip');
  assert.equal(resolveEffectiveThreadStyle('badge', 'latest'), 'badge');
  assert.equal(resolveEffectiveThreadStyle('quote', 'latest'), 'quote');
  assert.equal(resolveEffectiveThreadStyle(undefined, 'latest'), undefined);
});

test('prevReadPageForLatest steps backward until page 1 and stops for v1', () => {
  assert.deepEqual(prevReadPageForLatest(makePage(3, [makeReply(1, 201)], { source: 'web' })), {
    kind: 'page',
    page: 2,
    source: 'web',
  });
  assert.deepEqual(prevReadPageForLatest(makePage(2, [makeReply(1, 21)], { source: 'v2' })), {
    kind: 'page',
    page: 1,
    source: 'v2',
  });
  assert.equal(prevReadPageForLatest(makePage(1, [makeReply(1, 1)], { source: 'web' })), undefined);
  assert.equal(prevReadPageForLatest(makePage(2, [makeReply(1, 1)], { source: 'v1' })), undefined);
});

test('mergeProbedHeadPages updates pages[0] in place and prepends newly opened page ahead of it', () => {
  const page2Old = makePage(2, [makeReply(101, 101)], { hasMore: false, source: 'web' });
  const page1Old = makePage(1, [makeReply(1, 1)], { hasMore: true, source: 'web' });
  const current = {
    pages: [page2Old, page1Old],
    pageParams: [{ kind: 'latest-head' }, { kind: 'page', page: 1, source: 'web' }],
  };

  // Same-page update
  const page2Updated = makePage(2, [makeReply(101, 101), makeReply(102, 102)], {
    hasMore: false,
    source: 'web',
  });
  const mergedSame = mergeProbedHeadPages(current, [page2Updated], [{ page: 2, source: 'web' }]);
  assert.equal(mergedSame.pages.length, 2);
  assert.equal(mergedSame.pages[0], page2Updated);
  assert.equal(mergedSame.pages[1], page1Old);
  assert.deepEqual(mergedSame.pageParams[0], { kind: 'latest-head' });

  // Spillover into new page 3 -> page 3 prepended ahead of updated page 2, page 1 preserved
  const page2Full = makePage(2, [makeReply(101, 101), makeReply(200, 200)], {
    hasMore: true,
    source: 'web',
  });
  const page3New = makePage(3, [makeReply(201, 201)], { hasMore: false, source: 'web' });
  const mergedSpillover = mergeProbedHeadPages(
    current,
    [page2Full, page3New],
    [
      { page: 2, source: 'web' },
      { page: 3, source: 'web' },
    ],
  );
  assert.deepEqual(
    mergedSpillover.pages.map((p) => p.page),
    [3, 2, 1],
  );
  assert.equal(mergedSpillover.pages[0], page3New);
  assert.equal(mergedSpillover.pages[1], page2Full);
  assert.equal(mergedSpillover.pages[2], page1Old);

  // Page mismatch guard returns original reference
  const mismatched = mergeProbedHeadPages(current, [page3New], [{ page: 3, source: 'web' }]);
  assert.equal(mismatched, current);
});
