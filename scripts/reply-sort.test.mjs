import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import {
  estimateLatestReplyPage,
  getRepliesPageSize,
  mergeProbedHeadPages,
  normalizePageRepliesFloors,
  prevReadPageForLatest,
  resolveClampedWebReplyPage,
  resolveEffectiveThreadStyle,
  sortRepliesAscending,
  sortRepliesByHot,
  sortRepliesDescending,
  sortRepliesForLatest,
  V2_REPLIES_PAGE_SIZE,
  WEB_REPLIES_PAGE_SIZE,
} from '../src/api/replySortUtils.ts';
import { dedupeAndFilterReplies } from '../src/components/topicDetail/replyListUtils.ts';
import { buildReplyLinesLayout } from '../src/utils/replyLinesLayout.ts';
import { buildNestedGroupsLayout } from '../src/utils/replyThreadMeta.ts';
import { buildReplyTreeRows, findAncestorsToUnfold } from '../src/utils/replyTreeLayout.ts';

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

test('resolveEffectiveThreadStyle preserves all thread styles in both default and latest modes', () => {
  assert.equal(resolveEffectiveThreadStyle('tree', 'default'), 'tree');
  assert.equal(resolveEffectiveThreadStyle('nested', 'default'), 'nested');
  assert.equal(resolveEffectiveThreadStyle('lines', 'default'), 'lines');

  assert.equal(resolveEffectiveThreadStyle('tree', 'latest'), 'tree');
  assert.equal(resolveEffectiveThreadStyle('nested', 'latest'), 'nested');
  assert.equal(resolveEffectiveThreadStyle('lines', 'latest'), 'lines');

  assert.equal(resolveEffectiveThreadStyle('off', 'latest'), 'off');
  assert.equal(resolveEffectiveThreadStyle('strip', 'latest'), 'strip');
  assert.equal(resolveEffectiveThreadStyle('badge', 'latest'), 'badge');
  assert.equal(resolveEffectiveThreadStyle('quote', 'latest'), 'quote');
  assert.equal(resolveEffectiveThreadStyle(undefined, 'latest'), undefined);
});

test('resolveEffectiveThreadStyle preserves all thread styles in hot mode', () => {
  assert.equal(resolveEffectiveThreadStyle('tree', 'hot'), 'tree');
  assert.equal(resolveEffectiveThreadStyle('nested', 'hot'), 'nested');
  assert.equal(resolveEffectiveThreadStyle('lines', 'hot'), 'lines');

  assert.equal(resolveEffectiveThreadStyle('off', 'hot'), 'off');
  assert.equal(resolveEffectiveThreadStyle('strip', 'hot'), 'strip');
  assert.equal(resolveEffectiveThreadStyle('badge', 'hot'), 'badge');
  assert.equal(resolveEffectiveThreadStyle('quote', 'hot'), 'quote');
  assert.equal(resolveEffectiveThreadStyle(undefined, 'hot'), undefined);
});

test('sortRepliesByHot preserves nested groups and ranks groups by highest thanks', () => {
  const nestedReplies = [
    // Group A: root #1 (0 thanks), child #5 (10 thanks) -> group max = 10, anchor = 0
    { ...makeReply(101, 1, 1001), thanks: 0 },
    { ...makeReply(105, 5, 1005), thanks: 10, threadGroupRootId: 101, parentId: 101, threadDepth: 1 },
    // Standalone #2: 3 thanks -> group max = 3
    { ...makeReply(102, 2, 1002), thanks: 3 },
    // Group B: root #8 (10 thanks), child #9 (1 thank) -> group max = 10, anchor = 10 (beats Group A on tie)
    { ...makeReply(108, 8, 1008), thanks: 10 },
    { ...makeReply(109, 9, 1009), thanks: 1, threadGroupRootId: 108, parentId: 108, threadDepth: 1 },
    // Orphan group #11: 20 thanks -> group max = 20 (ranks first)
    {
      ...makeReply(111, 11, 1011),
      thanks: 20,
      threadGroupRootId: -1,
      threadGroupOrphan: true,
      parentId: 50,
      threadDepth: 1,
    },
  ];

  const sorted = sortRepliesByHot(nestedReplies, undefined, 'nested');
  assert.deepEqual(
    sorted.map((r) => r.floor),
    [11, 8, 9, 1, 5, 2],
  );

  const layout = buildNestedGroupsLayout(sorted);
  assert.equal(layout.rootsWithChildren.has(108), true);
  assert.equal(layout.rootsWithChildren.has(101), true);
  assert.equal(layout.groupByReplyId.get(109)?.position, 'single');
  assert.equal(layout.groupByReplyId.get(105)?.position, 'single');
  assert.equal(layout.groupByReplyId.get(111)?.isOrphan, true);
});

test('sortRepliesByHot preserves DFS trees and rebases detached orphan subtrees', () => {
  const treeReplies = [
    // Tree A: max thanks = 8 (on descendant #12)
    { ...makeReply(1, 1, 1001), threadDepth: 0, thanks: 1 },
    { ...makeReply(5, 5, 1005), threadDepth: 1, parentId: 1, thanks: 2 },
    { ...makeReply(12, 12, 1012), threadDepth: 2, parentId: 5, thanks: 8 },
    // Detached orphan subtree: max thanks = 15 (should rebase to depth 0 -> 1 and rank first)
    { ...makeReply(14, 14, 1014), threadDepth: 1, parentId: 999, thanks: 4 },
    { ...makeReply(15, 15, 1015), threadDepth: 2, parentId: 14, thanks: 15 },
    // Tree B: max thanks = 0
    { ...makeReply(3, 3, 1003), threadDepth: 0, thanks: 0 },
    { ...makeReply(20, 20, 1020), threadDepth: 1, parentId: 3, thanks: 0 },
  ];

  const sorted = sortRepliesByHot(treeReplies, undefined, 'tree');
  assert.deepEqual(
    sorted.map((r) => r.floor),
    [14, 15, 1, 5, 12, 3, 20],
  );
  assert.equal(sorted[0].threadDepth, 0);
  assert.equal(sorted[1].threadDepth, 1);

  const rows = buildReplyTreeRows(sorted, new Set(), 5);
  assert.equal(rows[2].descendantCount, 2);
});

test('sortRepliesByHot sorts by thanks count descending with chronological tie-breaking and actionState map merge', () => {
  assert.deepEqual(sortRepliesByHot([]), []);
  const single = [makeReply(1, 1)];
  assert.deepEqual(sortRepliesByHot(single), single);

  const replies = [
    { ...makeReply(1, 1, 1001), thanks: 0 },
    { ...makeReply(2, 2, 1002), thanks: 5 },
    { ...makeReply(3, 3, 1003), thanks: undefined },
    { ...makeReply(4, 4, 1004), thanks: 12 },
    { ...makeReply(5, 5, 1005), thanks: 5 },
    { ...makeReply(6, 6, 1006), thanks: 2 },
  ];

  // Without replyThanksMap: 12 (#4), 5 (#2), 5 (#5), 2 (#6), 0 (#1), 0 (#3)
  assert.deepEqual(
    sortRepliesByHot(replies).map((r) => r.id),
    [4, 2, 5, 6, 1, 3],
  );

  // With replyThanksMap (e.g. optimistic thank on #6 bumped to 15, #3 bumped to 5, lower map value ignored for #4)
  const thanksMap = { 6: 15, 3: 5, 4: 1 };
  assert.deepEqual(
    sortRepliesByHot(replies, thanksMap).map((r) => r.id),
    [6, 4, 2, 3, 5, 1],
  );

  // Handles negative / NaN values safely as 0
  const malformed = [
    { ...makeReply(10, 1, 1001), thanks: Number.NaN },
    { ...makeReply(11, 2, 1002), thanks: -3 },
    { ...makeReply(12, 3, 1003), thanks: 1 },
  ];
  assert.deepEqual(
    sortRepliesByHot(malformed, { 11: Number.NaN }).map((r) => r.id),
    [12, 10, 11],
  );
});

test('sortRepliesForLatest preserves nested groups ordered by root/anchor reply descending', () => {
  // Mirrors webpage structure: [157, 176], [175], [177] -> latest puts 177, 175, then [157, 176]
  const nestedReplies = [
    { ...makeReply(101, 1, 1001) },
    { ...makeReply(105, 5, 1005), threadGroupRootId: 101, parentId: 101, threadDepth: 1 },
    { ...makeReply(112, 12, 1012), threadGroupRootId: 101, parentId: 105, threadDepth: 1 },
    { ...makeReply(102, 2, 1002) },
    { ...makeReply(108, 8, 1008) },
    { ...makeReply(109, 9, 1009), threadGroupRootId: 108, parentId: 108, threadDepth: 1 },
    { ...makeReply(110, 10, 1010) },
    {
      ...makeReply(111, 11, 1011),
      threadGroupRootId: -1,
      threadGroupOrphan: true,
      parentId: 50,
      threadDepth: 1,
    },
  ];

  const sorted = sortRepliesForLatest(nestedReplies, 'nested');
  assert.deepEqual(
    sorted.map((r) => r.floor),
    [11, 10, 8, 9, 2, 1, 5, 12],
  );

  const layout = buildNestedGroupsLayout(sorted);
  assert.equal(layout.rootsWithChildren.has(101), true);
  assert.equal(layout.rootsWithChildren.has(108), true);
  assert.equal(layout.groupByReplyId.get(105)?.position, 'first');
  assert.equal(layout.groupByReplyId.get(112)?.position, 'last');
  assert.equal(layout.groupByReplyId.get(111)?.position, 'single');
  assert.equal(layout.groupByReplyId.get(111)?.isOrphan, true);
  assert.equal(layout.groupByReplyId.get(109)?.position, 'single');
});

test('dedupeAndFilterReplies prevents cross-page orphan group ID collisions in nested mode', () => {
  const page2 = {
    items: [
      {
        ...makeReply(201, 101, 2001),
        threadGroupRootId: -1,
        threadGroupOrphan: true,
        parentId: 10,
      },
    ],
  };
  const page1 = {
    items: [
      {
        ...makeReply(101, 100, 1999),
        threadGroupRootId: -1,
        threadGroupOrphan: true,
        parentId: 5,
      },
    ],
  };

  const merged = dedupeAndFilterReplies(
    [page2, page1],
    () => false,
    () => false,
  );
  assert.notEqual(merged[0].threadGroupRootId, merged[1].threadGroupRootId);

  const sorted = sortRepliesForLatest(merged, 'nested');
  const layout = buildNestedGroupsLayout(sorted);
  assert.equal(layout.groupByReplyId.get(201)?.position, 'single');
  assert.equal(layout.groupByReplyId.get(101)?.position, 'single');
});

test('sortRepliesForLatest preserves DFS trees and rebases detached orphan subtrees', () => {
  const treeReplies = [
    // Tree A (max floor 12)
    { ...makeReply(1, 1, 1001), threadDepth: 0 },
    { ...makeReply(5, 5, 1005), threadDepth: 1, parentId: 1 },
    { ...makeReply(12, 12, 1012), threadDepth: 2, parentId: 5 },
    { ...makeReply(8, 8, 1008), threadDepth: 1, parentId: 1 },
    // Detached orphan subtree from another page or blocked parent (max floor 15)
    { ...makeReply(14, 14, 1014), threadDepth: 1, parentId: 999 },
    { ...makeReply(15, 15, 1015), threadDepth: 2, parentId: 14 },
    // Tree B (max floor 20)
    { ...makeReply(3, 3, 1003), threadDepth: 0 },
    { ...makeReply(20, 20, 1020), threadDepth: 1, parentId: 3 },
    // Standalone root (max floor 2)
    { ...makeReply(2, 2, 1002), threadDepth: 0 },
  ];

  const sorted = sortRepliesForLatest(treeReplies, 'tree');
  assert.deepEqual(
    sorted.map((r) => r.floor),
    [14, 15, 3, 20, 2, 1, 5, 12, 8],
  );
  // Detached orphan subtree was rebased to depth 0 -> 1 so it won't attach to an unrelated tree
  assert.equal(sorted[0].threadDepth, 0);
  assert.equal(sorted[1].threadDepth, 1);

  const rows = buildReplyTreeRows(sorted, new Set([1]), 5);
  assert.deepEqual(
    rows.map((r) => r.reply.floor),
    [14, 15, 3, 20, 2, 1],
  );
  assert.equal(rows[2].hasTopDivider, true);
  assert.equal(rows[5].isFolded, true);
  assert.equal(rows[5].descendantCount, 3);
  assert.deepEqual(findAncestorsToUnfold(sorted, 12, new Set([1])), [1]);
});

test('buildReplyLinesLayout connects parent-below-child conversations in latest mode', () => {
  // Descending order: #5 -> #3 -> #1 (same conv), #4 standalone, #2 -> #1 (same conv)
  const descendingLines = [
    { ...makeReply(5, 5, 1005), parentId: 3 },
    { ...makeReply(4, 4, 1004) },
    { ...makeReply(3, 3, 1003), parentId: 1 },
    { ...makeReply(2, 2, 1002), parentId: 1 },
    { ...makeReply(1, 1, 1001) },
    { ...makeReply(6, 0, 1000), parentId: 999 }, // unlined (parent not loaded)
  ];

  const layout = buildReplyLinesLayout(descendingLines, 5);
  assert.equal(layout.totalLanes, 1);
  // #5 (idx 0), #3 (idx 2), #2 (idx 3), #1 (idx 4) share convId 0 on lane 0
  assert.equal(layout.rows[0].convId, 0);
  assert.equal(layout.rows[2].convId, 0);
  assert.equal(layout.rows[3].convId, 0);
  assert.equal(layout.rows[4].convId, 0);
  assert.equal(layout.rows[0].parentRowIndex, 2);
  assert.equal(layout.rows[0].showJumpBadge, false); // next station down is direct parent #3 (idx 2)
  assert.equal(layout.rows[2].parentRowIndex, 4);
  assert.equal(layout.rows[2].showJumpBadge, true); // #2 (idx 3) sits between #3 (idx 2) and parent #1 (idx 4)
  assert.equal(layout.rows[3].parentRowIndex, 4);
  assert.equal(layout.rows[3].showJumpBadge, false); // next station down is direct parent #1 (idx 4)
  assert.equal(layout.rows[1].convId, undefined);
  assert.equal(layout.rows[1].passThroughLanes.length, 1);
  assert.equal(layout.rows[5].isUnlined, true);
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
  // pageParams[0] MUST remain latest-head while displaced page 2 gets explicit { kind: 'page' }
  assert.deepEqual(mergedSpillover.pageParams, [
    { kind: 'latest-head' },
    { kind: 'page', page: 2, source: 'web' },
    { kind: 'page', page: 1, source: 'web' },
  ]);

  // Page mismatch guard returns original reference
  const mismatched = mergeProbedHeadPages(current, [page3New], [{ page: 3, source: 'web' }]);
  assert.equal(mismatched, current);
});

test('resolveClampedWebReplyPage corrects clamped web page numbers without altering real pages', () => {
  // Overestimated page 3 clamped by V2EX to page 2 (firstFloor 171 <= 200)
  const clamped = makePage(3, [makeReply(171, 171), makeReply(200, 200)], {
    hasMore: false,
    source: 'web',
  });
  assert.equal(resolveClampedWebReplyPage(clamped).page, 2);

  // Genuine page 3 (firstFloor 201 > 200) stays page 3
  const realPage3 = makePage(3, [makeReply(201, 201), makeReply(250, 250)], {
    hasMore: false,
    source: 'web',
  });
  assert.equal(resolveClampedWebReplyPage(realPage3).page, 3);

  // Genuine page 3 after earlier deletions (firstFloor 211 > 200) stays page 3
  const realAfterDeletes = makePage(3, [makeReply(211, 211), makeReply(250, 250)], {
    hasMore: false,
    source: 'web',
  });
  assert.equal(resolveClampedWebReplyPage(realAfterDeletes).page, 3);

  // TopicDetailContent dismisses pending reply buffer when user posts a reply
  const detailSource = fs.readFileSync(
    path.resolve(import.meta.dirname, '..', 'src', 'components', 'TopicDetailContent.tsx'),
    'utf8',
  );
  assert.match(
    detailSource,
    /\.then\(\(\{ reply, insertedIntoList \}\) => \{[\s\S]{0,200}dismissPendingReplyUpdate\(\);/,
  );

  // Sibling menu buttons in TopicDetailHeader must use distinct keys to avoid duplicate-key errors
  const headerSource = fs.readFileSync(
    path.resolve(import.meta.dirname, '..', 'src', 'components', 'topicDetail', 'TopicDetailHeader.tsx'),
    'utf8',
  );
  const styleKeyMatch = headerSource.match(/<ReplyStyleMenuButton[\s\S]*?key=\{([^}]+)\}/);
  const sortKeyMatch = headerSource.match(/<ReplySortMenuButton[\s\S]*?key=\{([^}]+)\}/);
  assert.ok(styleKeyMatch && sortKeyMatch);
  assert.notEqual(styleKeyMatch[1].trim(), sortKeyMatch[1].trim());
});
