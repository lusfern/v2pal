// Run with node --test scripts/notification-reply-jump.test.mjs (Node 24).
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { after, test } from 'node:test';

const hooks = registerHooks({
  resolve(name, context, next) {
    if (name.startsWith('@/api/') || name.startsWith('@/utils/')) {
      return {
        shortCircuit: true,
        url: new URL('../src/' + name.slice(2) + '.ts', import.meta.url).href,
      };
    }
    return next(name, context);
  },
});

const { parseNotification, parseNotificationTopicLink, parseWebNotificationsHtml } = await import(
  '../src/api/parsers/notifications.ts'
);
const {
  buildNotificationReplyTarget,
  buildTopicRouteWithReplyTarget,
  chooseInitialReplyTargetSort,
  findMatchingReply,
  formatInitialReplyLocateMessage,
  INITIAL_REPLY_LOCATE_BANNER_DELAY_MS,
  isTargetBeyondFirstPage,
  MAX_AUTO_PAGES_WITH_HINT,
  MAX_AUTO_PAGES_WITHOUT_HINT,
  MAX_REPLY_SNIPPET_LENGTH,
  resolveTargetPageForSource,
  shouldAutoFetchMoreForTarget,
} = await import('../src/utils/notificationReplyTarget.ts');
const { resolveInitialTopicReplySort } = await import('../src/utils/topicReplySortState.ts');

after(() => {
  hooks.deregister();
});

function makeReply(overrides) {
  return {
    id: 1000,
    content: 'default reply',
    created: 1700000000,
    floor: 1,
    member: { username: 'alice' },
    ...overrides,
  };
}

test('parseNotificationTopicLink extracts replyFloor, replyId, and replyPage from V2EX links', () => {
  assert.deepEqual(
    parseNotificationTopicLink('<a href="/t/100002#reply42">Topic Title</a>'),
    { topicId: 100002, topicTitle: 'Topic Title', replyFloor: 42 },
  );

  assert.deepEqual(
    parseNotificationTopicLink('<a href="https://www.v2ex.com/t/888?p=3#r_999001">Deep</a>'),
    { topicId: 888, topicTitle: 'Deep', replyId: 999001, replyPage: 3 },
  );

  // #reply0 is not a valid reply floor
  assert.deepEqual(
    parseNotificationTopicLink('<a href="/t/500#reply0">Zero</a>'),
    { topicId: 500, topicTitle: 'Zero' },
  );
});

test('parseNotification and parseWebNotificationsHtml populate reply anchor fields', () => {
  const apiItem = parseNotification({
    id: 1,
    text: '<a href="/member/alice">alice</a> 在 <a href="https://www.v2ex.com/t/777#reply128">Hot Topic</a> 里回复了你',
    payload: '很有道理！',
    created: 1700000000,
    member: { username: 'alice' },
  });
  assert.equal(apiItem.topicId, 777);
  assert.equal(apiItem.replyFloor, 128);
  assert.equal(apiItem.replyId, undefined);

  const webHtml = `
    <div id="n_301" class="cell">
      <table><tr>
        <td><a href="/member/bob">bob</a> 在 <a href="/t/888?p=2#reply155">Multi Page</a> 里回复了你
        <div class="payload">第二页回复内容</div></td>
      </tr></table>
    </div>
  `;
  const webParsed = parseWebNotificationsHtml(webHtml, 1);
  assert.equal(webParsed.items.length, 1);
  assert.equal(webParsed.items[0].topicId, 888);
  assert.equal(webParsed.items[0].replyFloor, 155);
  assert.equal(webParsed.items[0].replyPage, 2);
});

test('buildNotificationReplyTarget handles reply, mention, thank-on-reply, collect, and legacy snapshots', () => {
  // Reply with floor + snippet
  const replyTarget = buildNotificationReplyTarget(
    {
      id: 1,
      kind: 'reply',
      actorUsername: 'alice',
      topicId: 1001,
      replyFloor: 42,
      summary: 'alice 回复了你',
      payload: '  这是一条   多空格的回复  ',
      created: 0,
      rawText: '',
    },
    'me',
  );
  assert.deepEqual(replyTarget, {
    floor: 42,
    author: 'alice',
    snippet: '这是一条 多空格的回复',
  });

  // Thank on reply uses currentUsername, NOT actorUsername
  const thankReplyTarget = buildNotificationReplyTarget(
    {
      id: 2,
      kind: 'thank',
      targetKind: 'reply',
      actorUsername: 'Retas',
      topicId: 1002,
      summary: 'Retas 感谢了你的回复',
      payload: '@Retas 好建议，会在阅读与排版里面加个配置。',
      created: 0,
      rawText: '',
    },
    'myuser',
  );
  assert.deepEqual(thankReplyTarget, {
    author: 'myuser',
    snippet: '@Retas 好建议，会在阅读与排版里面加个配置。',
  });

  // Collect and thank-on-topic return undefined (open at top of topic)
  assert.equal(
    buildNotificationReplyTarget(
      {
        id: 3,
        kind: 'collect',
        targetKind: 'topic',
        actorUsername: 'carol',
        topicId: 1003,
        summary: 'carol 收藏了你的主题',
        created: 0,
        rawText: '',
      },
      'myuser',
    ),
    undefined,
  );
  assert.equal(
    buildNotificationReplyTarget(
      {
        id: 4,
        kind: 'thank',
        targetKind: 'topic',
        actorUsername: 'dave',
        topicId: 1004,
        summary: 'dave 感谢了你的主题',
        created: 0,
        rawText: '',
      },
      'myuser',
    ),
    undefined,
  );

  // Legacy cached snapshot missing replyFloor falls back to rawText
  const legacyTarget = buildNotificationReplyTarget(
    {
      id: 5,
      kind: 'reply',
      actorUsername: 'eve',
      topicId: 1005,
      summary: 'eve 回复了你',
      payload: 'x'.repeat(200),
      created: 0,
      rawText: '<a href="/member/eve">eve</a> 在 <a href="/t/1005#reply233">Old</a> 里回复了你',
    },
    'myuser',
  );
  assert.equal(legacyTarget?.floor, 233);
  assert.equal(legacyTarget?.author, 'eve');
  assert.equal(legacyTarget?.snippet?.length, MAX_REPLY_SNIPPET_LENGTH);

  // Route serialization for push notifications
  const route = buildTopicRouteWithReplyTarget(1001, replyTarget);
  assert.ok(route.startsWith('/topic/1001?'));
  const parsedUrl = new URL(route, 'https://v2pal.local');
  assert.equal(parsedUrl.searchParams.get('replyFloor'), '42');
  assert.equal(parsedUrl.searchParams.get('replyAuthor'), 'alice');
  assert.equal(parsedUrl.searchParams.get('replySnippet'), '这是一条 多空格的回复');
});

test('resolveTargetPageForSource and chooseInitialReplyTargetSort pick optimal pagination direction', () => {
  // Web: 100 per page; v2: 20 per page; v1: unpaginated
  assert.equal(resolveTargetPageForSource({ floor: 1 }, 'web'), 1);
  assert.equal(resolveTargetPageForSource({ floor: 100 }, 'web'), 1);
  assert.equal(resolveTargetPageForSource({ floor: 101 }, 'web'), 2);
  assert.equal(resolveTargetPageForSource({ floor: 245 }, 'v2'), 13);
  assert.equal(resolveTargetPageForSource({ page: 2 }, 'v2'), 6);
  assert.equal(resolveTargetPageForSource({ floor: 999 }, 'v1'), 1);

  assert.equal(isTargetBeyondFirstPage({ floor: 100 }, 'web'), false);
  assert.equal(isTargetBeyondFirstPage({ floor: 101 }, 'web'), true);
  assert.equal(isTargetBeyondFirstPage({ floor: 20 }, 'v2'), false);
  assert.equal(isTargetBeyondFirstPage({ floor: 21 }, 'v2'), true);
  assert.equal(isTargetBeyondFirstPage({ floor: 500 }, 'v1'), false);
  assert.equal(isTargetBeyondFirstPage({ snippet: 'no floor' }, 'web'), false);

  // Single-page topic stays default
  assert.equal(
    chooseInitialReplyTargetSort({ target: { floor: 85 }, totalReplies: 90, source: 'web' }),
    'default',
  );

  // Multi-page topic: reply in second half picks latest (1 request to land on last page!)
  assert.equal(
    chooseInitialReplyTargetSort({ target: { floor: 780 }, totalReplies: 800, source: 'web' }),
    'latest',
  );
  assert.equal(
    chooseInitialReplyTargetSort({ target: { floor: 245 }, totalReplies: 250, source: 'v2' }),
    'latest',
  );

  // Multi-page topic: reply in first half stays default
  assert.equal(
    chooseInitialReplyTargetSort({ target: { floor: 150 }, totalReplies: 800, source: 'web' }),
    'default',
  );

  // Unknown totalReplies returns null
  assert.equal(
    chooseInitialReplyTargetSort({ target: { floor: 250 }, totalReplies: 0, source: 'web' }),
    null,
  );

  // resolveInitialTopicReplySort accepts boolean target flag without overwriting saved preference
  const savedMap = new Map([[1001, 'latest']]);
  assert.equal(resolveInitialTopicReplySort(savedMap, 1001, true), 'default');
  assert.equal(resolveInitialTopicReplySort(savedMap, 1001, false), 'latest');
});

test('shouldAutoFetchMoreForTarget handles default, latest, boundary tolerance, and page caps', () => {
  // Default mode targeting page 3 (floor 250): keeps fetching through page 4 (targetPage + 1)
  assert.equal(
    shouldAutoFetchMoreForTarget({
      target: { floor: 250 },
      sortOrder: 'default',
      loadedPages: [{ page: 1, source: 'web' }],
      hasNextPage: true,
    }),
    true,
  );
  assert.equal(
    shouldAutoFetchMoreForTarget({
      target: { floor: 250 },
      sortOrder: 'default',
      loadedPages: [
        { page: 1, source: 'web' },
        { page: 2, source: 'web' },
        { page: 3, source: 'web' },
      ],
      hasNextPage: true,
    }),
    true, // boundary page 4 allowed in case floor shifted
  );
  assert.equal(
    shouldAutoFetchMoreForTarget({
      target: { floor: 250 },
      sortOrder: 'default',
      loadedPages: [
        { page: 1, source: 'web' },
        { page: 2, source: 'web' },
        { page: 3, source: 'web' },
        { page: 4, source: 'web' },
      ],
      hasNextPage: true,
    }),
    false,
  );

  // Latest mode targeting page 6 (floor 550) starting from page 8: loads 8 -> 7 -> 6 -> 5 (boundary)
  assert.equal(
    shouldAutoFetchMoreForTarget({
      target: { floor: 550 },
      sortOrder: 'latest',
      loadedPages: [
        { page: 8, source: 'web' },
        { page: 7, source: 'web' },
      ],
      hasNextPage: true,
    }),
    true,
  );
  assert.equal(
    shouldAutoFetchMoreForTarget({
      target: { floor: 550 },
      sortOrder: 'latest',
      loadedPages: [
        { page: 8, source: 'web' },
        { page: 7, source: 'web' },
        { page: 6, source: 'web' },
        { page: 5, source: 'web' },
      ],
      hasNextPage: true,
    }),
    false,
  );

  // Enforces MAX_AUTO_PAGES_WITH_HINT and MAX_AUTO_PAGES_WITHOUT_HINT
  const tenPages = Array.from({ length: MAX_AUTO_PAGES_WITH_HINT }, (_, idx) => ({
    page: idx + 1,
    source: 'web',
  }));
  assert.equal(
    shouldAutoFetchMoreForTarget({
      target: { floor: 1500 },
      sortOrder: 'default',
      loadedPages: tenPages,
      hasNextPage: true,
    }),
    false,
  );

  const fivePages = Array.from({ length: MAX_AUTO_PAGES_WITHOUT_HINT }, (_, idx) => ({
    page: idx + 1,
    source: 'web',
  }));
  assert.equal(
    shouldAutoFetchMoreForTarget({
      target: { snippet: 'some reply' },
      sortOrder: 'default',
      loadedPages: fivePages,
      hasNextPage: true,
    }),
    false,
  );
});

test('findMatchingReply resolves exact id, exact floor, shifted floor, duplicate snippets, and thank-on-reply', () => {
  const replies = [
    makeReply({ id: 101, floor: 5, member: { username: 'alice' }, content: '+1' }),
    makeReply({ id: 102, floor: 41, member: { username: 'alice' }, content: '我的真实回复内容' }),
    makeReply({ id: 103, floor: 42, member: { username: 'bob' }, content: '别人的回复' }),
    makeReply({ id: 104, floor: 43, member: { username: 'alice' }, content: '+1' }),
    makeReply({
      id: 105,
      floor: 60,
      member: { username: 'myuser' },
      content: '@Retas 好建议，会在阅读与排版里面加个配置。',
    }),
  ];

  // 1. Exact replyId
  assert.equal(findMatchingReply(replies, { replyId: 103 })?.id, 103);

  // 2. Floor shifted by 1 due to deletion: #reply42 -> matches alice at floor 41
  assert.equal(
    findMatchingReply(replies, {
      floor: 42,
      author: 'alice',
      snippet: '我的真实回复内容',
    })?.id,
    102,
  );

  // 3. Duplicate "+1" by alice disambiguated by closest floor to 42 -> floor 43 (not floor 5)
  assert.equal(
    findMatchingReply(replies, {
      floor: 42,
      author: 'alice',
      snippet: '+1',
    })?.id,
    104,
  );

  // 4. Thank on reply (no floor, matched by author + snippet)
  assert.equal(
    findMatchingReply(replies, {
      author: 'myuser',
      snippet: '@Retas 好建议，会在阅读与排版里面加个配置。',
    })?.id,
    105,
  );

  // 5. Floor-only fallback is deferred until allowFloorFallback is true
  assert.equal(
    findMatchingReply(
      replies,
      { floor: 42, author: 'charlie', snippet: 'not here' },
      { allowFloorFallback: false },
    ),
    undefined,
  );
  assert.equal(
    findMatchingReply(
      replies,
      { floor: 42, author: 'charlie', snippet: 'not here' },
      { allowFloorFallback: true },
    )?.id,
    103,
  );
});

test('formatInitialReplyLocateMessage formats progress for floor, page, latest sort, refetch, and snippet targets', () => {
  assert.ok(INITIAL_REPLY_LOCATE_BANNER_DELAY_MS >= 100 && INITIAL_REPLY_LOCATE_BANNER_DELAY_MS <= 500);

  // Waiting for topic detail / direction
  assert.equal(
    formatInitialReplyLocateMessage({
      target: { floor: 248 },
      source: 'web',
      sortOrder: 'default',
      loadedPagesCount: 0,
      isWaitingForDirection: true,
    }),
    '正在定位 #248 楼…',
  );

  // Default pagination: floor 248 -> page 3 (100/page)
  assert.equal(
    formatInitialReplyLocateMessage({
      target: { floor: 248 },
      source: 'web',
      sortOrder: 'default',
      loadedPagesCount: 1,
      totalReplies: 800,
    }),
    '正在前往 #248 楼 · 1/3 页',
  );
  assert.equal(
    formatInitialReplyLocateMessage({
      target: { floor: 248 },
      source: 'web',
      sortOrder: 'default',
      loadedPagesCount: 2,
      totalReplies: 800,
    }),
    '正在前往 #248 楼 · 2/3 页',
  );
  // Boundary page beyond estimated page count
  assert.equal(
    formatInitialReplyLocateMessage({
      target: { floor: 248 },
      source: 'web',
      sortOrder: 'default',
      loadedPagesCount: 3,
      totalReplies: 800,
    }),
    '正在定位 #248 楼 · 已加载 3 页',
  );

  // Latest pagination: total 800 (8 pages), floor 550 -> page 6 => 3 steps (8 -> 7 -> 6)
  assert.equal(
    formatInitialReplyLocateMessage({
      target: { floor: 550 },
      source: 'web',
      sortOrder: 'latest',
      loadedPagesCount: 1,
      totalReplies: 800,
    }),
    '正在前往 #550 楼 · 1/3 页',
  );

  // Page-only target
  assert.equal(
    formatInitialReplyLocateMessage({
      target: { page: 4 },
      source: 'web',
      sortOrder: 'default',
      loadedPagesCount: 0,
    }),
    '正在前往第 4 页…',
  );
  assert.equal(
    formatInitialReplyLocateMessage({
      target: { page: 4 },
      source: 'web',
      sortOrder: 'default',
      loadedPagesCount: 2,
    }),
    '正在前往第 4 页 · 2/4 页',
  );

  // Snippet-only target (e.g. thank on reply without floor)
  assert.equal(
    formatInitialReplyLocateMessage({
      target: { author: 'myuser', snippet: '好建议' },
      source: 'web',
      sortOrder: 'default',
      loadedPagesCount: 0,
    }),
    '正在查找目标回复…',
  );
  assert.equal(
    formatInitialReplyLocateMessage({
      target: { author: 'myuser', snippet: '好建议' },
      source: 'web',
      sortOrder: 'default',
      loadedPagesCount: 2,
    }),
    '正在查找目标回复 · 已加载 2 页',
  );

  // Stale cache refetch state
  assert.equal(
    formatInitialReplyLocateMessage({
      target: { floor: 248 },
      source: 'web',
      sortOrder: 'default',
      loadedPagesCount: 3,
      isRefetching: true,
    }),
    '正在刷新回复以定位 #248 楼…',
  );
  assert.equal(
    formatInitialReplyLocateMessage({
      target: { snippet: '好建议' },
      source: 'web',
      sortOrder: 'default',
      loadedPagesCount: 1,
      isRefetching: true,
    }),
    '正在刷新最新回复以定位…',
  );
});
