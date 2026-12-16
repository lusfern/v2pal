import assert from 'node:assert/strict';
import test from 'node:test';

import {
  MAX_NODE_HISTORY_ITEMS,
  mergeNodeHistoryLists,
  parseRawNodeHistory,
  sanitizeNodeHistory,
  upsertNodeHistory,
} from '../src/utils/nodeHistory.ts';

test('sanitizeNodeHistory filters invalid entries, normalizes title/avatar, and deduplicates case-insensitively', () => {
  const raw = parseRawNodeHistory(
    JSON.stringify([
      null,
      { name: '   ' },
      { name: 'python', title: 'Python', avatar: ' https://cdn/py.png ', viewedAt: 100 },
      { name: 'Python', title: 'Duplicate', viewedAt: 200 },
      { name: 'ios', title: '', viewedAt: 50 },
    ]),
  );

  assert.deepEqual(sanitizeNodeHistory(raw), [
    { name: 'python', title: 'Python', avatar: 'https://cdn/py.png', viewedAt: 100 },
    { name: 'ios', title: 'ios', viewedAt: 50 },
  ]);
});

test('upsertNodeHistory inserts new visits at top, moves revisits to top, and enriches without reordering', () => {
  let items = upsertNodeHistory([], { name: 'python' }, 100);
  items = upsertNodeHistory(items, { name: 'apple', title: 'Apple' }, 200);
  assert.deepEqual(items, [
    { name: 'apple', title: 'Apple', viewedAt: 200 },
    { name: 'python', title: 'python', viewedAt: 100 },
  ]);

  // Enrich existing item in place without changing order or viewedAt
  const enriched = upsertNodeHistory(
    items,
    { name: 'python', title: 'Python', avatar: 'https://cdn/py.png' },
    250,
    { preserveOrderIfExisting: true },
  );
  assert.deepEqual(enriched, [
    { name: 'apple', title: 'Apple', viewedAt: 200 },
    { name: 'python', title: 'Python', avatar: 'https://cdn/py.png', viewedAt: 100 },
  ]);

  // No-op enrichment returns exact same array reference
  const noop = upsertNodeHistory(
    enriched,
    { name: 'python', title: 'Python', avatar: 'https://cdn/py.png' },
    300,
    { preserveOrderIfExisting: true },
  );
  assert.equal(noop, enriched);

  // Revisit moves node to index 0 and preserves existing richer title/avatar
  const revisited = upsertNodeHistory(enriched, { name: 'PYTHON' }, 400);
  assert.deepEqual(revisited, [
    { name: 'PYTHON', title: 'Python', avatar: 'https://cdn/py.png', viewedAt: 400 },
    { name: 'apple', title: 'Apple', viewedAt: 200 },
  ]);
});

test('mergeNodeHistoryLists merges lists by latest viewedAt, keeps richer metadata, and enforces cap', () => {
  const listA = [
    { name: 'python', title: 'Python', avatar: 'https://cdn/py.png', viewedAt: 100 },
    { name: 'swift', title: 'Swift', viewedAt: 200 },
  ];
  const listB = [
    { name: 'Python', title: 'Python', viewedAt: 300 },
    { name: 'rust', title: 'Rust', viewedAt: 250 },
  ];

  assert.deepEqual(mergeNodeHistoryLists(listA, listB), [
    { name: 'Python', title: 'Python', avatar: 'https://cdn/py.png', viewedAt: 300 },
    { name: 'rust', title: 'Rust', viewedAt: 250 },
    { name: 'swift', title: 'Swift', viewedAt: 200 },
  ]);

  const many = Array.from({ length: MAX_NODE_HISTORY_ITEMS + 10 }, (_, i) => ({
    name: `node${i}`,
    title: `Node ${i}`,
    viewedAt: i + 1,
  }));
  const capped = mergeNodeHistoryLists(many);
  assert.equal(capped.length, MAX_NODE_HISTORY_ITEMS);
  assert.equal(capped[0].name, `node${MAX_NODE_HISTORY_ITEMS + 9}`);
});
