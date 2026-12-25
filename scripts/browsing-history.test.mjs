import assert from 'node:assert/strict';
import test from 'node:test';

import {
  MAX_HISTORY_ITEMS,
  mergeHistoryLists,
  sanitizeHistory,
  serializeHistoryItems,
  toHistoryItem,
} from '../src/store/browsingHistoryState.ts';

test('MAX_HISTORY_ITEMS is expanded to 1000', () => {
  assert.equal(MAX_HISTORY_ITEMS, 1000);
});

test('toHistoryItem and serializeHistoryItems strip unused TopicSummary fields while keeping UI/moderation/widget fields', () => {
  const fullTopic = {
    id: 1123456,
    title: '  精简历史记录测试  ',
    url: 'https://www.v2ex.com/t/1123456',
    content: '很长的正文内容...'.repeat(20),
    contentRendered: '<p>HTML 正文</p>',
    replies: 42,
    created: 1740000000,
    lastModified: 1740001000,
    lastTouched: 1740002000,
    lastReplyBy: 'bob',
    isPinned: true,
    member: {
      id: 9876,
      username: 'alice',
      avatar: 'https://cdn.v2ex.com/avatar/9876_large.png',
      isPro: true,
      proTier: 2,
    },
    node: {
      name: 'apple',
      title: 'Apple',
      avatar: 'https://cdn.v2ex.com/navatar/apple_large.png',
    },
  };

  const item = toHistoryItem(fullTopic, 1740009999000);
  assert.deepEqual(item, {
    id: 1123456,
    title: '精简历史记录测试',
    replies: 42,
    created: 0,
    member: {
      id: 9876,
      username: 'alice',
      avatar: 'https://cdn.v2ex.com/avatar/9876_large.png',
      isPro: true,
      proTier: 2,
    },
    node: {
      name: 'apple',
      title: 'Apple',
    },
    viewedAt: 1740009999000,
  });

  const serialized = JSON.parse(serializeHistoryItems([item]));
  assert.deepEqual(serialized, [
    {
      id: 1123456,
      title: '精简历史记录测试',
      replies: 42,
      member: {
        id: 9876,
        username: 'alice',
        avatar: 'https://cdn.v2ex.com/avatar/9876_large.png',
        isPro: true,
        proTier: 2,
      },
      node: {
        name: 'apple',
        title: 'Apple',
      },
      viewedAt: 1740009999000,
    },
  ]);

  // Non-Pro member omits isPro and proTier
  const regularItem = toHistoryItem(
    {
      ...fullTopic,
      id: 2,
      member: { username: 'carol', isPro: false, proTier: 1 },
    },
    1740009999001,
  );
  assert.deepEqual(regularItem.member, { username: 'carol' });
});

test('sanitizeHistory parses legacy and compact records, deduplicates, and caps at MAX_HISTORY_ITEMS', () => {
  const legacyRaw = [
    {
      id: 101,
      title: '旧格式记录',
      url: 'https://www.v2ex.com/t/101',
      replies: 5,
      created: 1730000000,
      lastTouched: 1730000100,
      lastReplyBy: 'someone',
      member: { id: 1, username: 'alice', isPro: false },
      node: { name: 'v2ex', title: 'V2EX', avatar: 'https://cdn.v2ex.com/navatar/v2ex.png' },
      viewedAt: 1730000200000,
    },
    // Duplicate id should be skipped
    {
      id: 101,
      title: '重复记录',
      replies: 9,
      viewedAt: 1730000100000,
    },
    // Compact record without created/url/lastReplyBy
    {
      id: 102,
      title: '新紧凑记录',
      replies: 0,
      node: { name: 'share', title: '分享发现' },
      viewedAt: 1730000300000,
    },
    // Invalid entries skipped
    { id: 0, title: 'bad id' },
    { id: 103, title: '   ' },
    null,
  ];

  const sanitized = sanitizeHistory(legacyRaw);
  assert.equal(sanitized.length, 2);
  assert.deepEqual(sanitized[0], {
    id: 101,
    title: '旧格式记录',
    replies: 5,
    created: 0,
    member: { id: 1, username: 'alice' },
    node: { name: 'v2ex', title: 'V2EX' },
    viewedAt: 1730000200000,
  });
  assert.deepEqual(sanitized[1], {
    id: 102,
    title: '新紧凑记录',
    replies: 0,
    created: 0,
    node: { name: 'share', title: '分享发现' },
    viewedAt: 1730000300000,
  });

  // Cap at MAX_HISTORY_ITEMS (1000)
  const oversized = Array.from({ length: MAX_HISTORY_ITEMS + 25 }, (_, i) => ({
    id: i + 1,
    title: `Topic ${i + 1}`,
    replies: 1,
    viewedAt: 1730000000000 + i,
  }));
  assert.equal(sanitizeHistory(oversized).length, MAX_HISTORY_ITEMS);
  assert.equal(mergeHistoryLists(oversized).length, MAX_HISTORY_ITEMS);
});
