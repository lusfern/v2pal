import assert from 'node:assert/strict';
import test from 'node:test';

import {
  parseReplySortOrder,
  parseReplySortScope,
  parseTopicReplySortEntries,
  resolveInitialTopicReplySort,
  serializeTopicReplySortEntries,
  updateTopicReplySortMap,
} from '../src/utils/topicReplySortState.ts';

test('parseReplySortOrder and parseReplySortScope validate persisted values with safe fallbacks', () => {
  assert.equal(parseReplySortOrder('default'), 'default');
  assert.equal(parseReplySortOrder('latest'), 'latest');
  assert.equal(parseReplySortOrder('hot'), 'hot');
  assert.equal(parseReplySortOrder('invalid'), 'default');
  assert.equal(parseReplySortOrder(null), 'default');
  assert.equal(parseReplySortOrder(undefined), 'default');

  assert.equal(parseReplySortScope('global'), 'global');
  assert.equal(parseReplySortScope('per_topic'), 'per_topic');
  assert.equal(parseReplySortScope('invalid'), 'per_topic');
  assert.equal(parseReplySortScope(null), 'per_topic');
  assert.equal(parseReplySortScope(undefined), 'per_topic');
});

test('parseTopicReplySortEntries handles null, corrupt JSON, invalid rows, dedupe, and LRU cap', () => {
  assert.equal(parseTopicReplySortEntries(null).size, 0);
  assert.equal(parseTopicReplySortEntries('not-json').size, 0);
  assert.equal(parseTopicReplySortEntries('{"100":"latest"}').size, 0);

  const raw = JSON.stringify([
    [101, 'latest'],
    [102, 'default'], // valid override when global default is non-default
    [-1, 'latest'], // invalid topicId ignored
    ['103', 'latest'], // non-number topicId ignored
    [106, 'unknown'], // invalid sortOrder ignored
    [104, 'hot'],
    [101, 'latest'], // duplicate moves 101 to most recent
    [105, 'latest'],
  ]);

  const parsed = parseTopicReplySortEntries(raw, 2);
  // Most recent 2 entries: 101 then 105 (102 and 104 evicted)
  assert.deepEqual(Array.from(parsed.entries()), [
    [101, 'latest'],
    [105, 'latest'],
  ]);
});

test('updateTopicReplySortMap maintains LRU order, removes entries matching defaultSortOrder, and enforces maxEntries', () => {
  const map = new Map();

  assert.equal(updateTopicReplySortMap(map, 0, 'latest', 3), false);
  assert.equal(updateTopicReplySortMap(map, 100, 'default', 3), false);

  assert.equal(updateTopicReplySortMap(map, 100, 'latest', 3), true);
  assert.equal(updateTopicReplySortMap(map, 200, 'latest', 3), true);
  assert.equal(updateTopicReplySortMap(map, 300, 'latest', 3), true);
  // Touch 100 again -> moves 100 to most recent (200 becomes oldest)
  assert.equal(updateTopicReplySortMap(map, 100, 'latest', 3), true);
  // Insert 400 -> evicts 200
  assert.equal(updateTopicReplySortMap(map, 400, 'latest', 3), true);

  assert.deepEqual(Array.from(map.keys()), [300, 100, 400]);

  // Resetting 100 back to default deletes it from the map
  assert.equal(updateTopicReplySortMap(map, 100, 'default', 3), true);
  assert.equal(updateTopicReplySortMap(map, 100, 'default', 3), false);
  assert.deepEqual(Array.from(map.keys()), [300, 400]);

  const serialized = serializeTopicReplySortEntries(map, 3);
  assert.deepEqual(Array.from(parseTopicReplySortEntries(serialized, 3).entries()), [
    [300, 'latest'],
    [400, 'latest'],
  ]);
});

test('updateTopicReplySortMap persists explicit default override when defaultSortOrder is hot or latest', () => {
  const map = new Map();

  // With defaultSortOrder = 'hot', toggling a topic to 'default' must be persisted as an override
  assert.equal(updateTopicReplySortMap(map, 500, 'default', 10, 'hot'), true);
  assert.equal(map.get(500), 'default');
  assert.equal(
    resolveInitialTopicReplySort(map, 500, undefined, {
      defaultSortOrder: 'hot',
      scope: 'per_topic',
    }),
    'default',
  );
  // Another topic without override falls back to 'hot'
  assert.equal(
    resolveInitialTopicReplySort(map, 501, undefined, {
      defaultSortOrder: 'hot',
      scope: 'per_topic',
    }),
    'hot',
  );

  // Switching topic 500 back to 'hot' removes its override entry
  assert.equal(updateTopicReplySortMap(map, 500, 'hot', 10, 'hot'), true);
  assert.equal(map.has(500), false);
});

test('resolveInitialTopicReplySort supports per_topic, global scope, custom default, and deep-link override', () => {
  const map = new Map([
    [888, 'latest'],
    [777, 'hot'],
  ]);

  assert.equal(resolveInitialTopicReplySort(map, 888), 'latest');
  assert.equal(resolveInitialTopicReplySort(map, 777), 'hot');
  assert.equal(resolveInitialTopicReplySort(map, 999), 'default');
  assert.equal(resolveInitialTopicReplySort(map, 0), 'default');

  // Global scope ignores per-topic map and always uses defaultSortOrder
  assert.equal(
    resolveInitialTopicReplySort(map, 888, undefined, {
      defaultSortOrder: 'hot',
      scope: 'global',
    }),
    'hot',
  );
  assert.equal(
    resolveInitialTopicReplySort(map, 999, undefined, {
      defaultSortOrder: 'latest',
      scope: 'global',
    }),
    'latest',
  );

  // Deep-linking to a specific reply opens in default order without mutating saved preferences
  assert.equal(resolveInitialTopicReplySort(map, 888, 123456), 'default');
  assert.equal(map.get(888), 'latest');
  assert.equal(
    resolveInitialTopicReplySort(map, 777, 123456, {
      defaultSortOrder: 'hot',
      scope: 'global',
    }),
    'default',
  );
  assert.equal(map.get(777), 'hot');
});

test('persists and round-trips hot, latest, and default overrides in LRU store', () => {
  const map = new Map();
  assert.equal(updateTopicReplySortMap(map, 100, 'hot', 3), true);
  assert.equal(updateTopicReplySortMap(map, 200, 'latest', 3), true);
  assert.equal(updateTopicReplySortMap(map, 300, 'default', 3, 'hot'), true);

  const serialized = serializeTopicReplySortEntries(map, 3);
  assert.deepEqual(Array.from(parseTopicReplySortEntries(serialized, 3).entries()), [
    [100, 'hot'],
    [200, 'latest'],
    [300, 'default'],
  ]);
});
