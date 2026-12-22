import test from 'node:test';
import assert from 'node:assert/strict';

import {
  computeReplyItemType,
  dedupeAndFilterReplies,
  resolveTopicSupplements,
} from '../src/components/topicDetail/replyListUtils.ts';
import { buildReplyMoreMenuConfig } from '../src/components/topicDetail/replyMoreMenuUtils.ts';

test('resolveTopicSupplements chooses longer actionSupplements or falls back to topicSupplements', () => {
  const s1 = { id: 1, content: 'sup 1' };
  const s2 = { id: 2, content: 'sup 2' };

  assert.equal(resolveTopicSupplements(undefined, undefined), undefined);
  assert.deepEqual(resolveTopicSupplements([s1], undefined), [s1]);
  assert.deepEqual(resolveTopicSupplements([s1], []), [s1]);
  assert.deepEqual(resolveTopicSupplements([], [s1]), [s1]);
  assert.deepEqual(resolveTopicSupplements([s1], [s1, s2]), [s1, s2]);
  assert.deepEqual(resolveTopicSupplements([s1, s2], [s1]), [s1, s2]);
});

test('dedupeAndFilterReplies deduplicates by id, backfills sequential floors, and filters hidden/blocked', () => {
  const pages = [
    {
      items: [
        { id: 101, member: { id: 1, username: 'alice' } },
        { id: 102, floor: 5, member: { id: 2, username: 'bob' } },
      ],
    },
    {
      items: [
        { id: 102, floor: 5, member: { id: 2, username: 'bob' } },
        { id: 103, member: { id: 3, username: 'charlie' } },
        { id: 104, member: { id: 4, username: 'dave' } },
      ],
    },
  ];

  const result = dedupeAndFilterReplies(
    pages,
    (id) => id === 103,
    (username) => username === 'bob',
  );

  assert.deepEqual(
    result.map((r) => ({ id: r.id, floor: r.floor })),
    [
      { id: 101, floor: 1 },
      { id: 104, floor: 4 },
    ],
  );
  assert.deepEqual(
    dedupeAndFilterReplies(
      undefined,
      () => false,
      () => false,
    ),
    [],
  );
});

test('computeReplyItemType classifies style prefixes and media/quote/text buckets', () => {
  assert.equal(
    computeReplyItemType({ content: 'hello ![](https://i.imgur.com/a.png)' }, 'tree', true),
    'tree-media',
  );
  assert.equal(
    computeReplyItemType({ contentRendered: '<img src="a.jpg">' }, 'lines', false),
    'lines-media',
  );
  assert.equal(
    computeReplyItemType({ content: 'see https://example.com/pic.WEBP' }, 'nested', false),
    'nested-media',
  );
  assert.equal(computeReplyItemType({ content: '@alice thanks' }, 'strip', true), 'flat-quote');
  assert.equal(computeReplyItemType({ content: 'plain text' }, undefined, false), 'flat-text');
  assert.equal(
    computeReplyItemType(
      {
        content: 'Option Description',
        contentRendered: '<div class="markdown_body"><table><tr><th>Option</th></tr></table></div>',
      },
      'tree',
      false,
    ),
    'tree-markdown',
  );
  assert.equal(
    computeReplyItemType(
      {
        content: 'just a simple reply',
        contentRendered: '<div class="markdown_body"><p>just a simple reply</p></div>',
      },
      undefined,
      false,
    ),
    'flat-text',
  );
});

test('buildReplyMoreMenuConfig includes report and block for other users and omits block for self', () => {
  const otherUserMenu = buildReplyMoreMenuConfig('alice', 'bob');
  assert.equal(otherUserMenu.title, 'alice');
  assert.deepEqual(otherUserMenu.options, [
    {
      id: 'report',
      label: '举报此回复',
      icon: 'exclamationmark.bubble',
    },
    {
      id: 'block',
      label: '屏蔽用户',
      icon: 'hand.raised',
      destructive: true,
    },
  ]);

  const selfCaseInsensitiveMenu = buildReplyMoreMenuConfig('Alice', 'alice');
  assert.equal(selfCaseInsensitiveMenu.title, 'Alice');
  assert.deepEqual(selfCaseInsensitiveMenu.options, [
    {
      id: 'report',
      label: '举报此回复',
      icon: 'exclamationmark.bubble',
    },
  ]);

  const guestMenu = buildReplyMoreMenuConfig('alice', undefined);
  assert.equal(guestMenu.options.length, 2);
  assert.equal(guestMenu.options[1]?.id, 'block');
});
