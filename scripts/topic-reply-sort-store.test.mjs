import assert from 'node:assert/strict';
import test from 'node:test';

import {
  parseTopicReplySortEntries,
  resolveInitialTopicReplySort,
  serializeTopicReplySortEntries,
  updateTopicReplySortMap,
} from '../src/utils/topicReplySortState.ts';

test('parseTopicReplySortEntries handles null, corrupt JSON, invalid rows, dedupe, and LRU cap', () => {
  assert.equal(parseTopicReplySortEntries(null).size, 0);
  assert.equal(parseTopicReplySortEntries('not-json').size, 0);
  assert.equal(parseTopicReplySortEntries('{"100":"latest"}').size, 0);

  const raw = JSON.stringify([
    [101, 'latest'],
    [102, 'default'], // non-persisted value ignored
    [-1, 'latest'], // invalid topicId ignored
    ['103', 'latest'], // non-number topicId ignored
    [104, 'latest'],
    [101, 'latest'], // duplicate moves 101 to most recent
    [105, 'latest'],
  ]);

  const parsed = parseTopicReplySortEntries(raw, 2);
  // Most recent 2 entries: 101 then 105 (104 evicted)
  assert.deepEqual(Array.from(parsed.entries()), [
    [101, 'latest'],
    [105, 'latest'],
  ]);
});

test('updateTopicReplySortMap maintains LRU order, removes default entries, and enforces maxEntries', () => {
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

test('resolveInitialTopicReplySort restores saved preference and temporarily uses default for initialReplyId', () => {
  const map = new Map([
    [888, 'latest'],
    [777, 'hot'],
  ]);

  assert.equal(resolveInitialTopicReplySort(map, 888), 'latest');
  assert.equal(resolveInitialTopicReplySort(map, 777), 'hot');
  assert.equal(resolveInitialTopicReplySort(map, 999), 'default');
  assert.equal(resolveInitialTopicReplySort(map, 0), 'default');

  // Deep-linking to a specific reply opens in default order without mutating the saved preference
  assert.equal(resolveInitialTopicReplySort(map, 888, 123456), 'default');
  assert.equal(map.get(888), 'latest');
  assert.equal(resolveInitialTopicReplySort(map, 777, 123456), 'default');
  assert.equal(map.get(777), 'hot');
});

test('persists and round-trips hot sortOrder alongside latest in LRU store', () => {
  const map = new Map();
  assert.equal(updateTopicReplySortMap(map, 100, 'hot', 3), true);
  assert.equal(updateTopicReplySortMap(map, 200, 'latest', 3), true);
  assert.equal(updateTopicReplySortMap(map, 100, 'latest', 3), true);
  assert.equal(updateTopicReplySortMap(map, 300, 'hot', 3), true);

  const serialized = serializeTopicReplySortEntries(map, 3);
  assert.deepEqual(Array.from(parseTopicReplySortEntries(serialized, 3).entries()), [
    [200, 'latest'],
    [100, 'latest'],
    [300, 'hot'],
  ]);
});
