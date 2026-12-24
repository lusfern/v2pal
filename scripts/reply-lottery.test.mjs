// Run with node --test scripts/reply-lottery.test.mjs (Node 24).
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

const stubs = {
  'expo-crypto':
    'export function getRandomValues(arr) { for (let i = 0; i < arr.length; i++) arr[i] = (i + 1) * 2654435761; return arr; }',
};

const hooks = registerHooks({
  resolve(name, context, next) {
    if (Object.hasOwn(stubs, name)) {
      return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(stubs[name]) };
    }
    if (name.startsWith('@/')) {
      return {
        shortCircuit: true,
        url: new URL('../src/' + name.slice(2) + '.ts', import.meta.url).href,
      };
    }
    return next(name, context);
  },
});

const {
  DEFAULT_LOTTERY_TEMPLATE,
  buildLotteryCandidates,
  collectAllTopicRepliesForLottery,
  drawLotteryWinners,
  formatLotteryPublishContent,
  formatLotteryTemplatePreview,
  isLotteryAbortError,
  parseLotteryTemplate,
  publishLotteryResult,
  serializeLotteryTemplate,
  shouldShowTopicLotteryEntry,
  validateLotteryDrawCount,
} = await import('../src/utils/replyLottery.ts');
hooks.deregister();

function makeReply(id, floor, username) {
  return {
    id,
    floor,
    content: `reply ${id}`,
    created: 1_700_000_000 + id,
    member: { username },
  };
}

test('validateLotteryDrawCount validates empty, non-positive, non-integer, and upper bound', () => {
  assert.deepEqual(validateLotteryDrawCount('', 10), {
    ok: false,
    error: '请输入中奖数量',
  });
  assert.deepEqual(validateLotteryDrawCount('0', 10), {
    ok: false,
    error: '请输入大于 0 的整数',
  });
  assert.deepEqual(validateLotteryDrawCount('-3', 10), {
    ok: false,
    error: '请输入大于 0 的整数',
  });
  assert.deepEqual(validateLotteryDrawCount('2.5', 10), {
    ok: false,
    error: '请输入大于 0 的整数',
  });
  assert.deepEqual(validateLotteryDrawCount('1', 0), {
    ok: false,
    error: '当前暂无评论可开奖',
  });
  assert.deepEqual(validateLotteryDrawCount('11', 10), {
    ok: false,
    error: '中奖数量不能超过当前评论数（10）',
  });
  assert.deepEqual(validateLotteryDrawCount('3', 10), {
    ok: true,
    count: 3,
  });
  assert.deepEqual(validateLotteryDrawCount('10', 10), {
    ok: true,
    count: 10,
  });
});

test('buildLotteryCandidates filters OP (case-insensitive) and deduplicates repeat users keeping earliest floor', () => {
  const replies = [
    makeReply(105, 5, 'Alice'),
    makeReply(101, 1, 'AuthorOP'),
    makeReply(102, 2, 'alice'),
    makeReply(104, 4, 'bob'),
    makeReply(103, 3, 'authorop'),
    makeReply(106, 6, 'Bob'),
    makeReply(107, 7, 'charlie'),
    makeReply(108, undefined, 'no_floor_user'),
    makeReply(109, 9, '   '),
  ];

  const candidates = buildLotteryCandidates(replies, 'authorOP');
  assert.deepEqual(candidates, [
    { floor: 2, replyId: 102, username: 'alice' },
    { floor: 4, replyId: 104, username: 'bob' },
    { floor: 7, replyId: 107, username: 'charlie' },
  ]);
});

test('buildLotteryCandidates deduplicates identical reply IDs and prefers entries with floor', () => {
  const replies = [
    makeReply(200, undefined, 'dave'),
    makeReply(200, 12, 'dave'),
    makeReply(201, 15, 'erin'),
  ];

  const candidates = buildLotteryCandidates(replies, 'op');
  assert.deepEqual(candidates, [
    { floor: 12, replyId: 200, username: 'dave' },
    { floor: 15, replyId: 201, username: 'erin' },
  ]);
});

test('drawLotteryWinners draws unique winners sorted ascending by floor with deterministic RNG', () => {
  const candidates = [
    { floor: 1, replyId: 1, username: 'u1' },
    { floor: 3, replyId: 3, username: 'u3' },
    { floor: 5, replyId: 5, username: 'u5' },
    { floor: 8, replyId: 8, username: 'u8' },
    { floor: 21, replyId: 21, username: 'u21' },
  ];

  // Pick index 4 (floor 21), then offset 1 from remaining [3,5,8,1] -> floor 5, then offset 0 -> floor 3.
  const picks = [4, 1, 0];
  let cursor = 0;
  const winners = drawLotteryWinners(candidates, 3, () => picks[cursor++] ?? 0);

  assert.deepEqual(winners, [
    { floor: 3, replyId: 3, username: 'u3' },
    { floor: 5, replyId: 5, username: 'u5' },
    { floor: 21, replyId: 21, username: 'u21' },
  ]);
});

test('drawLotteryWinners handles drawing all candidates and throws clear errors when insufficient', () => {
  const candidates = [
    { floor: 2, replyId: 2, username: 'a' },
    { floor: 9, replyId: 9, username: 'b' },
  ];

  const all = drawLotteryWinners(candidates, 2, () => 0);
  assert.deepEqual(all, candidates);

  assert.throws(
    () => drawLotteryWinners([], 1),
    /过滤楼主和重复用户后暂无有效参与评论/,
  );
  assert.throws(
    () => drawLotteryWinners(candidates, 3),
    /过滤楼主和重复用户后仅 2 位有效用户，不足 3 人/,
  );
});

test('formatLotteryPublishContent combines prefix, winners, and suffix cleanly', () => {
  const winners = [
    { floor: 1, replyId: 1, username: 'alice' },
    { floor: 5, replyId: 5, username: 'bob' },
    { floor: 21, replyId: 21, username: 'charlie' },
  ];

  assert.equal(
    formatLotteryPublishContent(winners),
    '恭喜 #1 @alice #5 @bob #21 @charlie，请联系我领奖',
  );
  assert.equal(
    formatLotteryPublishContent(winners, { prefix: '', suffix: '' }),
    '#1 @alice #5 @bob #21 @charlie',
  );
  assert.equal(
    formatLotteryPublishContent(winners, { prefix: '中奖名单：\n', suffix: '\n请私信我' }),
    '中奖名单：\n#1 @alice #5 @bob #21 @charlie\n请私信我',
  );
  assert.equal(
    formatLotteryPublishContent(winners, { prefix: '恭喜', suffix: '请联系我' }),
    '恭喜 #1 @alice #5 @bob #21 @charlie 请联系我',
  );
  assert.equal(
    formatLotteryTemplatePreview(DEFAULT_LOTTERY_TEMPLATE),
    '恭喜 #3 @xxx #12 @yyy，请联系我领奖',
  );
});

test('parseLotteryTemplate and serializeLotteryTemplate round-trip and fall back safely', () => {
  const custom = { prefix: '中奖者：', suffix: '，请尽快联系' };
  assert.deepEqual(parseLotteryTemplate(serializeLotteryTemplate(custom)), custom);
  assert.deepEqual(parseLotteryTemplate(serializeLotteryTemplate({ prefix: '', suffix: '' })), {
    prefix: '',
    suffix: '',
  });
  assert.deepEqual(parseLotteryTemplate(null), DEFAULT_LOTTERY_TEMPLATE);
  assert.deepEqual(parseLotteryTemplate('invalid-json'), DEFAULT_LOTTERY_TEMPLATE);
  assert.deepEqual(parseLotteryTemplate('{}'), DEFAULT_LOTTERY_TEMPLATE);
});

test('collectAllTopicRepliesForLottery reuses completed cached pages and refreshes tail page', async () => {
  const page1Items = Array.from({ length: 100 }, (_, i) => makeReply(i + 1, i + 1, `user_${i + 1}`));
  const cachedPages = [
    {
      page: 1,
      hasMore: true,
      source: 'web',
      items: page1Items,
    },
    {
      // Tail page (not full / hasMore=false) must be fetched fresh to avoid missing new replies.
      page: 2,
      hasMore: false,
      source: 'web',
      items: [makeReply(101, 101, 'user_101')],
    },
  ];

  const fetchedPages = [];
  const progressEvents = [];

  const allReplies = await collectAllTopicRepliesForLottery({
    cachedPages,
    totalRepliesHint: 102,
    pageDelayMs: 0,
    fetchPage: async (page, source) => {
      fetchedPages.push([page, source]);
      assert.equal(page, 2);
      assert.equal(source, 'web');
      return {
        page: 2,
        hasMore: false,
        source: 'web',
        items: [makeReply(101, undefined, 'user_101'), makeReply(102, undefined, 'user_102')],
      };
    },
    onProgress: (p) => progressEvents.push(p),
  });

  assert.deepEqual(fetchedPages, [[2, 'web']]);
  assert.equal(allReplies.length, 102);
  assert.equal(allReplies[100].floor, 101);
  assert.equal(allReplies[101].floor, 102);
  assert.deepEqual(progressEvents, [
    { loadedPages: 1, estimatedTotalPages: 2 },
    { loadedPages: 2, estimatedTotalPages: 2 },
  ]);
});

test('collectAllTopicRepliesForLottery respects AbortSignal cancellation', async () => {
  const controller = new AbortController();
  let calls = 0;

  await assert.rejects(
    () =>
      collectAllTopicRepliesForLottery({
        cachedPages: [],
        pageDelayMs: 0,
        signal: controller.signal,
        fetchPage: async (page) => {
          calls += 1;
          if (page === 1) {
            controller.abort();
            return {
              page: 1,
              hasMore: true,
              source: 'web',
              items: [makeReply(1, 1, 'alice')],
            };
          }
          throw new Error('should not fetch page 2');
        },
      }),
    (err) => isLotteryAbortError(err),
  );
  assert.equal(calls, 1);
});

test('publishLotteryResult falls back to reply with identical content when append fails', async () => {
  const calls = [];
  const content = '#3 @alice\n#5 @bob';

  const appendOk = await publishLotteryResult({
    publishMode: 'append',
    content,
    publishAppend: async (body) => {
      calls.push(['append', body]);
    },
    publishReply: async (body) => {
      calls.push(['reply', body]);
      return { id: 1 };
    },
  });
  assert.deepEqual(appendOk, { actualMode: 'append', fellBackFromAppend: false });
  assert.deepEqual(calls, [['append', content]]);

  calls.length = 0;
  const fallback = await publishLotteryResult({
    publishMode: 'append',
    content,
    publishAppend: async (body) => {
      calls.push(['append', body]);
      throw new Error('附言次数已达上限');
    },
    publishReply: async (body) => {
      calls.push(['reply', body]);
      return { id: 42 };
    },
  });
  assert.deepEqual(fallback, {
    actualMode: 'reply',
    fellBackFromAppend: true,
    replyResult: { id: 42 },
  });
  assert.deepEqual(calls, [
    ['append', content],
    ['reply', content],
  ]);

  calls.length = 0;
  const directReply = await publishLotteryResult({
    publishMode: 'reply',
    content,
    publishAppend: async () => {
      throw new Error('should not call append');
    },
    publishReply: async (body) => {
      calls.push(['reply', body]);
      return { id: 99 };
    },
  });
  assert.deepEqual(directReply, {
    actualMode: 'reply',
    fellBackFromAppend: false,
    replyResult: { id: 99 },
  });
  assert.deepEqual(calls, [['reply', content]]);
});

test('shouldShowTopicLotteryEntry detects 抽奖 in topic or >5 分子/分母 replies', () => {
  assert.equal(
    shouldShowTopicLotteryEntry({
      topic: { title: '周末分享一个工具', content: '欢迎大家试用' },
      replies: [{ content: '支持一下' }, { content: '分母' }],
    }),
    false,
  );

  // Title or content or supplement contains 抽奖 -> true
  assert.equal(
    shouldShowTopicLotteryEntry({
      topic: { title: '新年抽奖送码', content: '回复参与' },
      replies: [],
    }),
    true,
  );
  assert.equal(
    shouldShowTopicLotteryEntry({
      topic: { title: '送点福利', content: '晚上 8 点抽奖' },
      replies: [],
    }),
    true,
  );
  assert.equal(
    shouldShowTopicLotteryEntry({
      topic: { title: '送点福利', content: '回复参与' },
      supplements: [{ id: 1, content: '补充：改为明天抽奖', created: 1 }],
      replies: [],
    }),
    true,
  );

  // Exactly 5 replies with 分子/分母 -> false (must be > 5)
  assert.equal(
    shouldShowTopicLotteryEntry({
      topic: { title: '发点福利', content: '随机送' },
      replies: [
        { content: '分子' },
        { content: '分母' },
        { content: '重在参与分母' },
        { content: '来当分子' },
        { content: '分母+1' },
      ],
    }),
    false,
  );

  // 6 replies with 分子/分母 -> true
  assert.equal(
    shouldShowTopicLotteryEntry({
      topic: { title: '发点福利', content: '随机送' },
      replies: [
        { content: '分子' },
        { content: '分母' },
        { content: '重在参与分母' },
        { content: '来当分子' },
        { content: '分母+1' },
        { content: '我也来分母' },
      ],
    }),
    true,
  );
});
