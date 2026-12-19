import assert from 'node:assert/strict';
import test from 'node:test';

import {
  applyReplyInputEdit,
  collectReplyMentionCandidates,
  deletedReplyMention,
  extractMentionedUsernames,
  extractReplyPreviewText,
  filterMentionCandidates,
  formatMentionFloors,
  formatReplyMentionSpacing,
  getMentionDisplaySnippet,
  insertMentionsIntoText,
  removeReplyMention,
  replyMentionRanges,
} from '../src/utils/replyMentions.ts';

function makeReply(overrides = {}) {
  return {
    id: 1,
    content: 'hello',
    created: 1700000000,
    member: {
      username: 'Alice',
    },
    ...overrides,
  };
}

test('extractReplyPreviewText normalizes whitespace, images, and rendered HTML entities', () => {
  assert.equal(
    extractReplyPreviewText({
      content: '第一行\n\n  第二行 ![图](https://i.imgur.com/a.png) 结尾',
    }),
    '第一行 第二行 [图片] 结尾',
  );

  assert.equal(
    extractReplyPreviewText({
      content: '',
      contentRendered: '<p>A &amp; B &lt;C&gt;&nbsp;<img src="https://x.test/1.png" /></p>',
    }),
    'A & B <C> [图片]',
  );

  assert.equal(
    extractReplyPreviewText({
      content: '   ',
      contentRendered: '<img src="https://x.test/only.png">',
    }),
    '[图片]',
  );
});

test('collectReplyMentionCandidates deduplicates case-insensitively and aggregates floors, snippets, avatar, OP and Pro', () => {
  const replies = [
    makeReply({
      id: 1,
      floor: 5,
      content: '第一次回复内容',
      member: { username: 'Alice', avatar: '', isPro: false },
    }),
    makeReply({
      id: 2,
      floor: 2,
      content: '楼主说得对',
      member: { username: 'bob', avatar: 'https://a.test/bob.png' },
    }),
    makeReply({
      id: 3,
      floor: 1,
      content: '第二次补充说明',
      member: { username: 'alice', avatar: 'https://a.test/alice.png', isPro: true, proTier: 6 },
    }),
    makeReply({ id: 4, floor: 5, content: '', member: { username: 'Alice' } }),
    makeReply({ id: 5, floor: 12, content: 'ignored', member: { username: '   ' } }),
    makeReply({ id: 6, floor: 0, content: '沙发先占', member: { username: 'Charlie' } }),
    makeReply({ id: 7, content: '再来一条', member: { username: 'Charlie' } }),
  ];

  const candidates = collectReplyMentionCandidates(replies, { opUsername: 'BOB' });

  assert.equal(candidates.length, 3);
  assert.deepEqual(candidates[0], {
    username: 'Alice',
    avatar: 'https://a.test/alice.png',
    isPro: true,
    proTier: 6,
    isOp: false,
    floors: [1, 5],
    replyCount: 3,
    latestReplyText: '第二次补充说明',
    replySnippets: [
      { floor: 5, text: '第一次回复内容' },
      { floor: 1, text: '第二次补充说明' },
    ],
  });
  assert.deepEqual(candidates[1], {
    username: 'bob',
    avatar: 'https://a.test/bob.png',
    isPro: undefined,
    isOp: true,
    floors: [2],
    replyCount: 1,
    latestReplyText: '楼主说得对',
    replySnippets: [{ floor: 2, text: '楼主说得对' }],
  });
  assert.deepEqual(candidates[2], {
    username: 'Charlie',
    avatar: undefined,
    isPro: undefined,
    isOp: false,
    floors: [],
    replyCount: 2,
    latestReplyText: '再来一条',
    replySnippets: [
      { floor: undefined, text: '沙发先占' },
      { floor: undefined, text: '再来一条' },
    ],
  });
});

test('filterMentionCandidates matches username, @username, #floor, numeric floor, content, and ranks properly', () => {
  const candidates = [
    {
      username: 'x12user',
      isOp: false,
      floors: [3],
      replyCount: 1,
      latestReplyText: '普通讨论',
      replySnippets: [{ floor: 3, text: '普通讨论' }],
    },
    {
      username: 'dev12',
      isOp: false,
      floors: [8],
      replyCount: 1,
      latestReplyText: '关于 SwiftUI 的技巧',
      replySnippets: [{ floor: 8, text: '关于 SwiftUI 的技巧' }],
    },
    {
      username: '12_helper',
      isOp: false,
      floors: [9],
      replyCount: 1,
      latestReplyText: '路过看看',
      replySnippets: [{ floor: 9, text: '路过看看' }],
    },
    {
      username: 'target',
      isOp: false,
      floors: [12],
      replyCount: 1,
      latestReplyText: '我推荐这个方案',
      replySnippets: [{ floor: 12, text: '我推荐这个方案' }],
    },
    {
      username: '12',
      isOp: false,
      floors: [20],
      replyCount: 1,
      latestReplyText: '数字用户名',
      replySnippets: [{ floor: 20, text: '数字用户名' }],
    },
    {
      username: 'writer',
      isOp: false,
      floors: [25],
      replyCount: 1,
      latestReplyText: '提到了 12 个细节和 swiftui',
      replySnippets: [{ floor: 25, text: '提到了 12 个细节和 swiftui' }],
    },
  ];

  assert.equal(filterMentionCandidates(candidates, '   ').length, 6);

  // @ prefix stripped and exact match beats prefix/substring
  const atSearch = filterMentionCandidates(candidates, '@12');
  assert.deepEqual(
    atSearch.map((c) => c.username),
    ['12', '12_helper', 'x12user', 'dev12'],
  );

  // #floor search only matches exact floor, not content containing "12"
  const hashFloor = filterMentionCandidates(candidates, '#12');
  assert.deepEqual(
    hashFloor.map((c) => c.username),
    ['target'],
  );

  // Bare numeric query ranks exact username > prefix username > exact floor > substring username > content
  const numericSearch = filterMentionCandidates(candidates, '12');
  assert.deepEqual(
    numericSearch.map((c) => c.username),
    ['12', '12_helper', 'target', 'x12user', 'dev12', 'writer'],
  );

  // Content keyword search matches case-insensitively
  const contentSearch = filterMentionCandidates(candidates, 'SwiftUI');
  assert.deepEqual(
    contentSearch.map((c) => c.username),
    ['dev12', 'writer'],
  );
});

test('getMentionDisplaySnippet picks latest reply, matched floor reply, or matched keyword snippet', () => {
  const candidate = {
    latestReplyText: '最后一条回复',
    replySnippets: [
      { floor: 2, text: '早先提到 PostgreSQL 索引' },
      { floor: 7, text: '后来聊到 Redis 缓存' },
      { floor: 11, text: '最后一条回复' },
    ],
  };

  assert.equal(getMentionDisplaySnippet(candidate, ''), '最后一条回复');
  assert.equal(getMentionDisplaySnippet(candidate, '#2'), '早先提到 PostgreSQL 索引');
  assert.equal(getMentionDisplaySnippet(candidate, 'redis'), '#7: 后来聊到 Redis 缓存');
  assert.equal(getMentionDisplaySnippet(candidate, '不存在'), '最后一条回复');

  const singleReplyCandidate = {
    latestReplyText: '单条回复提到 Redis',
    replySnippets: [{ floor: 4, text: '单条回复提到 Redis' }],
  };
  assert.equal(getMentionDisplaySnippet(singleReplyCandidate, 'redis'), '单条回复提到 Redis');
});

test('formatMentionFloors formats 0, 1-3, and >3 floors cleanly', () => {
  assert.equal(formatMentionFloors([], 1), '');
  assert.equal(formatMentionFloors([], 3), '3 条回复');
  assert.equal(formatMentionFloors([4], 1), '#4');
  assert.equal(formatMentionFloors([2, 8], 3), '#2、#8 · 共 3 条');
  assert.equal(formatMentionFloors([1, 3, 7], 3), '#1、#3、#7');
  assert.equal(formatMentionFloors([1, 3, 7, 15], 5), '#1、#3、#7 等 5 条');
});

test('extractMentionedUsernames normalizes case and deduplicates', () => {
  const set = extractMentionedUsernames('Hi @Alice and @bob_1, also @alice!');
  assert.deepEqual([...set], ['alice', 'bob_1']);
});

test('insertMentionsIntoText handles empty draft, spacing, cursor selection, and duplicates', () => {
  assert.deepEqual(insertMentionsIntoText('', ['Alice']), {
    text: '@Alice ',
    inserted: true,
    cursor: 7,
  });

  assert.deepEqual(insertMentionsIntoText('赞同', ['Alice']), {
    text: '赞同 @Alice ',
    inserted: true,
    cursor: 10,
  });

  assert.deepEqual(insertMentionsIntoText('赞同 ', ['Alice']), {
    text: '赞同 @Alice ',
    inserted: true,
    cursor: 10,
  });

  assert.deepEqual(insertMentionsIntoText('Hello world', ['Alice'], { start: 5, end: 6 }), {
    text: 'Hello @Alice world',
    inserted: true,
    cursor: 13,
  });

  assert.deepEqual(insertMentionsIntoText('Hi @alice ', ['Alice'], { start: 3, end: 3 }), {
    text: 'Hi @alice ',
    inserted: false,
    cursor: 3,
  });
});

test('batch mentions replace the selection once and skip existing and repeated names', () => {
  assert.deepEqual(
    insertMentionsIntoText('@Bob hello!', ['Carl', 'bob', 'Alice', 'CARL'], { start: 5, end: 10 }),
    { text: '@Bob @Carl @Alice !', inserted: true, cursor: 18 },
  );
  assert.deepEqual(insertMentionsIntoText('草稿', [], { start: 0, end: 1 }), {
    text: '草稿',
    inserted: false,
    cursor: 1,
  });
});

test('reply highlights follow picked names across emoji and newlines, skipping email and other names', () => {
  const text = '😀 @Alice\n@bob-2 @Alice2 foo@Alice.com @manual';
  assert.deepEqual(replyMentionRanges(text, ['Alice', 'bob-2']), [
    { type: 'mention-user', start: 3, length: 6 },
    { type: 'mention-user', start: 10, length: 6 },
  ]);
  assert.deepEqual(replyMentionRanges(text, []), []);
});

test('one backspace removes a picked mention and its separator but preserves adjacent text', () => {
  const text = 'Hi @Alice @Bob 你好';
  const ranges = replyMentionRanges(text, ['Alice', 'Bob']);
  for (const next of ['Hi @Alic @Bob 你好', 'Hi @Alice@Bob 你好', 'Hi @Alce @Bob 你好']) {
    const deleted = deletedReplyMention(text, next, ranges);
    assert.equal(deleted, ranges[0]);
    assert.deepEqual(removeReplyMention(text, deleted), { text: 'Hi @Bob 你好', cursor: 3 });
  }
  assert.deepEqual(removeReplyMention(text, ranges[1]), { text: 'Hi @Alice 你好', cursor: 10 });
  assert.equal(deletedReplyMention(text, 'Hi @Alice @Bob 你', ranges), undefined);
  assert.equal(deletedReplyMention(text, 'Hi @Alice @Bob 再', ranges), undefined);
  assert.equal(deletedReplyMention(text, 'Hi @Alice 你好', ranges), undefined);
});

test('removing the last mention preserves a previous mention separator and cleans up plain text', () => {
  for (const [text, expected] of [
    ['@Bob ', ''],
    ['@Alice @Bob ', '@Alice '],
    ['你好 @Bob ', '你好'],
    ['你好\n@Bob ', '你好\n'],
  ]) {
    const [range] = replyMentionRanges(text, ['Bob']);
    assert.deepEqual(removeReplyMention(text, range), { text: expected, cursor: expected.length });
  }
});

test('mention spacing keeps native selection offsets intact across emoji and newlines', () => {
  const text = '😀 @Alice @Bob hi\n@C ';
  const names = ['Alice', 'Bob', 'C'];
  const ranges = replyMentionRanges(text, names);
  const display = formatReplyMentionSpacing(text, ranges);
  assert.equal(display, '😀\u2002@Alice\u2003@Bob\u2002hi\n@C\u2002');
  assert.deepEqual(replyMentionRanges(display, names), ranges);
  assert.equal(display.length, text.length);
  assert.equal(applyReplyInputEdit(text, display, display + '回复'), text + '回复');
  assert.equal(
    applyReplyInputEdit(text, display, display.replace('hi', 'a\u2003b')),
    text.replace('hi', 'a\u2003b'),
  );
  assert.equal(applyReplyInputEdit(text, display, display.slice(0, -1)), text.slice(0, -1));
  assert.equal(formatReplyMentionSpacing(text, []), text);
});
