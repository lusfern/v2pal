// Run with node --test scripts/hooks-cache.test.mjs (Node 24).
import assert from 'node:assert/strict';
import { test } from 'node:test';

const { findReplyInInfinitePages, patchReplyInInfinitePages, resolveCreateReplyPlacement } =
  await import('../src/api/hooks/cache.ts');

function makeReply(id, overrides = {}) {
  return {
    id,
    content: `reply ${id}`,
    created: 1_700_000_000 + id,
    member: { username: `user${id}` },
    ...overrides,
  };
}

test('findReplyInInfinitePages finds replies across pages and handles undefined', () => {
  assert.equal(findReplyInInfinitePages(undefined, 1), undefined);

  const data = {
    pageParams: [1, 2],
    pages: [
      { items: [makeReply(1), makeReply(2)], page: 1, hasMore: true, source: 'web' },
      { items: [makeReply(3), makeReply(4)], page: 2, hasMore: false, source: 'web' },
    ],
  };

  assert.equal(findReplyInInfinitePages(data, 3)?.id, 3);
  assert.equal(findReplyInInfinitePages(data, 999), undefined);
});

test('patchReplyInInfinitePages updates only the page containing the target reply', () => {
  assert.equal(
    patchReplyInInfinitePages(undefined, 1, (reply) => reply),
    undefined,
  );

  const page1 = { items: [makeReply(1), makeReply(2)], page: 1, hasMore: true, source: 'web' };
  const page2 = {
    items: [makeReply(3, { thanks: 1 }), makeReply(4)],
    page: 2,
    hasMore: false,
    source: 'web',
  };
  const data = { pageParams: [1, 2], pages: [page1, page2] };

  const patched = patchReplyInInfinitePages(data, 3, (item) => ({
    ...item,
    thanked: true,
    thanks: (item.thanks ?? 0) + 1,
  }));

  assert.ok(patched);
  assert.equal(patched.pages[0], page1);
  assert.notEqual(patched.pages[1], page2);
  assert.equal(patched.pages[1].items[0].thanked, true);
  assert.equal(patched.pages[1].items[0].thanks, 2);
  assert.equal(patched.pages[1].items[1], page2.items[1]);
});

test('resolveCreateReplyPlacement detects end of replies and computes maxLoadedFloor', () => {
  assert.deepEqual(resolveCreateReplyPlacement([], 10), {
    isAtEnd: false,
    loadedCount: 0,
    maxLoadedFloor: 0,
  });

  const partialPages = [
    {
      items: [makeReply(1, { floor: 1 }), makeReply(2, { floor: 2 })],
      page: 1,
      hasMore: true,
      source: 'web',
    },
  ];
  assert.deepEqual(resolveCreateReplyPlacement(partialPages, 50), {
    isAtEnd: false,
    loadedCount: 2,
    maxLoadedFloor: 2,
  });

  const fullPages = [
    {
      items: [makeReply(1, { floor: 1 }), makeReply(2, { floor: 2 })],
      page: 1,
      hasMore: true,
      source: 'web',
    },
    {
      items: [makeReply(3, { floor: 3 })],
      page: 2,
      hasMore: false,
      source: 'web',
    },
  ];
  assert.deepEqual(resolveCreateReplyPlacement(fullPages, 3), {
    isAtEnd: true,
    loadedCount: 3,
    maxLoadedFloor: 3,
  });
});
