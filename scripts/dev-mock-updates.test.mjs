import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildMockIncomingReplies,
  buildMockIncomingTopics,
} from '../src/dev/mockUpdatePayloads.ts';

function makeTopic(id) {
  return {
    id,
    title: `Topic ${id}`,
    replies: 5,
    created: 1700000000 + id,
    member: { username: `user_${id}`, avatar: 'https://example.com/a.png' },
    node: { name: 'share', title: '分享发现' },
  };
}

function makeReply(id, floor) {
  return {
    id,
    floor,
    content: `Reply ${id}`,
    created: 1700000000 + id,
    member: { username: `replier_${id}`, avatar: 'https://example.com/r.png' },
  };
}

test('buildMockIncomingTopics creates unique negative IDs and preserves sample node/avatar', () => {
  const current = [makeTopic(100), makeTopic(99)];
  const firstBatch = buildMockIncomingTopics(current, 3, 1700005000);
  const secondBatch = buildMockIncomingTopics([...firstBatch, ...current], 2, 1700005100);

  assert.equal(firstBatch.length, 3);
  assert.equal(secondBatch.length, 2);

  const allIds = [...firstBatch, ...secondBatch].map((item) => item.id);
  assert.equal(new Set(allIds).size, 5);
  assert.ok(allIds.every((id) => id < 0));
  assert.deepEqual(firstBatch[0].node, { name: 'share', title: '分享发现' });
  assert.equal(firstBatch[0].member?.avatar, 'https://example.com/a.png');
  assert.ok(firstBatch[0].created > firstBatch[1].created);
  assert.deepEqual(buildMockIncomingTopics(current, 0), []);
});

test('buildMockIncomingReplies increments floors monotonically with unique negative IDs', () => {
  const existing = [makeReply(10, 1), makeReply(12, 5)];
  const batch = buildMockIncomingReplies(existing, 2, 1700006000);

  assert.equal(batch.length, 2);
  assert.deepEqual(
    batch.map((item) => item.floor),
    [6, 7],
  );
  assert.ok(batch.every((item) => item.id < 0));
  assert.notEqual(batch[0].id, batch[1].id);
  assert.ok(batch[0].created < batch[1].created);
  assert.equal(batch[0].member.avatar, 'https://example.com/r.png');
  assert.deepEqual(buildMockIncomingReplies(existing, 0), []);
});
