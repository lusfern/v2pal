// Run with node --test scripts/web-request-dedupe.test.mjs (Node 24).
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { after, beforeEach, test } from 'node:test';

const stubs = {
  'react-native': 'export const NativeModules={}, Platform={OS:"web"}, TurboModuleRegistry={};',
  '@/utils/format': 'export const normalizeAvatarUrl = x => x;',
  '@/widgets/syncHotTopicsWidget':
    'export const syncHotTopicsToWidget=()=>{}, syncLatestTopicsToWidget=()=>{};',
  '@/widgets/syncNodeTopicsWidget': 'export const syncNodeTopicsToWidget=()=>{};',
  '../../modules/v2pal-html-parser':
    'export const parseTopicPageNative = () => null, parseWebTopicsNative = () => null;',
  '../../modules/v2pal-cookie-store':
    'export const isCookieStoreNativeAvailable = () => false, getV2exAuthCookieSnapshotNative = async () => null, setV2exAuthCookieNative = async () => false;',
};

const hooks = registerHooks({
  resolve(name, context, next) {
    if (Object.hasOwn(stubs, name)) {
      return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(stubs[name]) };
    }
    if (name.startsWith('@/api/')) {
      return {
        shortCircuit: true,
        url: new URL('../src/' + name.slice(2) + '.ts', import.meta.url).href,
      };
    }
    return next(name, context);
  },
});

const { configureApiClient } = await import('../src/api/client.ts');
const { deductBalanceBronze } = await import('../src/api/parsers.ts');
const {
  clearWebRuntimeCaches,
  consumeTopicReplySubmission,
  getCachedWebOnce,
  subscribeWebBalance,
  subscribeWebBlacklist,
  web,
} = await import('../src/api/web.ts');
hooks.deregister();

const originalFetch = globalThis.fetch;
globalThis.__DEV__ = false;

const requests = [];
const responders = [];

function makeTopicHtml({
  topicId = 100,
  once = '10001',
  collected = false,
  thanked = false,
  parentField = 'parent_id',
  replies = [],
  balance = { gold: 1, silver: 2, bronze: 30, unread: 2 },
  blocked = [11, 22],
  ignored = [33],
  appendLink = false,
  supplements = [],
} = {}) {
  const favLink = collected
    ? `<a href="/unfavorite/topic/${topicId}?once=${once}">取消收藏</a>`
    : `<a href="/favorite/topic/${topicId}?once=${once}">加入收藏</a>`;
  const thankBlock = thanked
    ? '<div id="topic_thank"><span class="topic_thanked">感谢已发送</span></div>'
    : `<div id="topic_thank"><a onclick="thankTopic(${topicId}, '${once}')">感谢</a></div>`;
  const supplementBlocks = supplements
    .map(
      (text, idx) =>
        `<div class="subtle"><span class="fade">第 ${idx + 1} 条附言 · 2026-12-16 12:00:00 +08:00</span><div class="topic_content">${text}</div></div>`,
    )
    .join('');
  const replyBlocks = replies
    .map(
      (r, idx) => `
      <div id="r_${r.id}" class="cell">
        <table><tr><td>
          <span class="no">${r.floor ?? idx + 1}</span>
          <strong><a href="/member/${r.username}" class="dark">${r.username}</a></strong>
          <div class="reply_content">${r.content}</div>
        </td></tr></table>
      </div>`,
    )
    .join('');

  return `
    <html>
      <head>
        <title>Topic ${topicId} - V2EX</title>
        <script>
          var blocked = [${blocked.join(',')}];
          var ignored_topics = [${ignored.join(',')}];
        </script>
      </head>
      <body>
        <a href="/member/tester" class="top">tester</a>
        <a href="/notifications"> ${balance.unread} 条未读提醒 </a>
        <div class="balance_area">
          ${balance.gold} <img src="/static/img/gold@2x.png" />
          ${balance.silver} <img src="/static/img/silver@2x.png" />
          ${balance.bronze} <img src="/static/img/bronze@2x.png" />
        </div>
        <a href="/signout?once=${once}">登出</a>
        <div class="header">
          <a href="/member/author">author</a>
          <h1>Topic ${topicId}</h1>
        </div>
        <div class="topic_content">Hello Topic</div>
        ${supplementBlocks}
        ${appendLink ? `<a href="/append/topic/${topicId}">APPEND</a>` : ''}
        <div class="topic_buttons">${favLink} ${thankBlock}</div>
        <div class="reply-threads reply-threads-c">${replyBlocks}</div>
        <form method="post" action="/t/${topicId}">
          <input type="hidden" id="reply_parent_id" name="${parentField}" value="" />
          <textarea name="content"></textarea>
          <input type="hidden" name="once" value="${once}" />
        </form>
      </body>
    </html>
  `;
}

function makeHomeHtml({
  once = '90001',
  gold = 2,
  silver = 15,
  bronze = 80,
  unread = 4,
  blocked = [101, 202],
  ignored = [303],
  tabTopics = true,
} = {}) {
  const topicRow = tabTopics
    ? `
      <div class="cell item">
        <table><tr><td>
          <span class="item_title"><a href="/t/888#reply1">Home Topic 888</a></span>
          <a class="node" href="/go/python">Python</a>
          <strong><a href="/member/alice">alice</a></strong>
        </td></tr></table>
      </div>`
    : '';
  return `
    <html>
      <head>
        <title>V2EX</title>
        <script>
          var blocked = [${blocked.join(',')}];
          var ignored_topics = [${ignored.join(',')}];
        </script>
      </head>
      <body>
        <a href="/member/tester" class="top">tester</a>
        <a href="/notifications">${unread} 条未读提醒</a>
        <div class="balance_area">
          ${gold} <img src="/static/img/gold@2x.png" />
          ${silver} <img src="/static/img/silver@2x.png" />
          ${bronze} <img src="/static/img/bronze@2x.png" />
        </div>
        <a href="/signout?once=${once}">登出</a>
        ${topicRow}
      </body>
    </html>
  `;
}

beforeEach(() => {
  clearWebRuntimeCaches();
  configureApiClient({
    token: null,
    webSession: {
      username: 'tester',
      cookie: 'A2="test-cookie"',
      loggedInAt: Date.now(),
    },
    webSessionExpired: false,
  });
  requests.length = 0;
  responders.length = 0;
  globalThis.fetch = async (url, init) => {
    const parsed = new URL(url);
    requests.push({
      path: parsed.pathname + parsed.search,
      pathname: parsed.pathname,
      method: init?.method ?? 'GET',
      body: init?.body,
    });
    const next = responders.shift();
    assert(next, `Unexpected fetch: ${parsed.pathname}${parsed.search}`);
    if (typeof next === 'function') {
      return next(parsed, init);
    }
    if (next instanceof Error) throw next;
    return next;
  };
});

after(() => {
  globalThis.fetch = originalFetch;
  delete globalThis.__DEV__;
});

test('deductBalanceBronze handles normal subtraction, silver/gold borrowing, and zero floor', () => {
  assert.equal(deductBalanceBronze(null, 10), null);
  assert.equal(deductBalanceBronze(undefined, 10), undefined);

  const simple = deductBalanceBronze({ gold: 1, silver: 2, bronze: 35, unreadNotifications: 3 }, 10);
  assert.deepEqual(simple, { gold: 1, silver: 2, bronze: 25, unreadNotifications: 3 });

  const borrowSilver = deductBalanceBronze({ gold: 0, silver: 1, bronze: 5 }, 10);
  assert.deepEqual(borrowSilver, { gold: 0, silver: 0, bronze: 95 });

  const borrowGold = deductBalanceBronze({ gold: 1, silver: 0, bronze: 0 }, 10);
  assert.deepEqual(borrowGold, { gold: 0, silver: 99, bronze: 90 });

  const floorZero = deductBalanceBronze({ gold: 0, silver: 0, bronze: 5 }, 10);
  assert.deepEqual(floorZero, { gold: 0, silver: 0, bronze: 0 });
});

test('toggleFavorite uses 1 GET request with cached once, seeds topic cache, and retries once if stale', async () => {
  responders.push(
    new Response(makeTopicHtml({ topicId: 101, once: '20002', collected: true }), { status: 200 }),
  );

  const collected = await web.topics.toggleFavorite(101, false, '20001');
  assert.equal(collected, true);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].path, '/favorite/topic/101?once=20001');
  assert.equal(getCachedWebOnce(), '20002');

  // Subsequent actionState hits seeded topicPageCache -> 0 network requests
  const state = await web.topics.actionState(101);
  assert.equal(state.isCollected, true);
  assert.equal(state.once, '20002');
  assert.equal(requests.length, 1);

  // Stale once: first GET returns uncollected page with fresh once=20003 -> retries directly
  requests.length = 0;
  responders.push(
    new Response(makeTopicHtml({ topicId: 102, once: '20003', collected: false }), { status: 200 }),
    new Response(makeTopicHtml({ topicId: 102, once: '20004', collected: true }), { status: 200 }),
  );

  const retried = await web.topics.toggleFavorite(102, false);
  assert.equal(retried, true);
  assert.equal(requests.length, 2);
  assert.equal(requests[0].path, '/favorite/topic/102?once=20002');
  assert.equal(requests[1].path, '/favorite/topic/102?once=20003');
  assert.equal(getCachedWebOnce(), '20004');
});

test('thank and thankReply use 1 AJAX POST, rotate once, serialize concurrent calls, and do not retry business errors', async () => {
  responders.push(
    new Response(JSON.stringify({ success: true, once: 30002 }), { status: 200 }),
    new Response(JSON.stringify({ success: true, once: 30003 }), { status: 200 }),
    new Response(JSON.stringify({ success: true, once: 30004 }), { status: 200 }),
  );

  await web.topics.thank(201, '30001');
  assert.equal(requests.length, 1);
  assert.equal(requests[0].method, 'POST');
  assert.equal(requests[0].path, '/thank/topic/201?once=30001');
  assert.equal(getCachedWebOnce(), '30002');

  // Rapid concurrent thankReply calls run sequentially and chain rotated once values
  await Promise.all([
    web.topics.thankReply(201, 7001),
    web.topics.thankReply(201, 7002),
  ]);
  assert.equal(requests.length, 3);
  assert.equal(requests[1].path, '/thank/reply/7001?once=30002');
  assert.equal(requests[2].path, '/thank/reply/7002?once=30003');
  assert.equal(getCachedWebOnce(), '30004');

  // Business error must not retry
  requests.length = 0;
  responders.push(
    new Response(JSON.stringify({ success: false, message: '不能感谢自己的回复' }), {
      status: 200,
    }),
  );
  await assert.rejects(
    web.topics.thankReply(201, 7003),
    (err) => err.status === 400 && /不能感谢自己的回复/.test(err.message),
  );
  assert.equal(requests.length, 1);

  // Generic/stale once failure falls back to 1 GET /t/:id and retries once
  requests.length = 0;
  responders.push(
    new Response(JSON.stringify({ success: false, message: '请重试' }), { status: 200 }),
    new Response(makeTopicHtml({ topicId: 202, once: '30009' }), { status: 200 }),
    new Response(JSON.stringify({ success: true, once: '30010' }), { status: 200 }),
  );
  await web.topics.thank(202);
  assert.equal(requests.length, 3);
  assert.equal(requests[0].path, '/thank/topic/202?once=30004');
  assert.equal(requests[1].path, '/t/202');
  assert.equal(requests[2].path, '/thank/topic/202?once=30009');
  assert.equal(getCachedWebOnce(), '30010');
});

test('reply reuses cached once & replyParentFieldName in 1 POST, handles multi-page redirect, and avoids duplicate POST on non-CSRF errors', async () => {
  responders.push(
    new Response(
      makeTopicHtml({
        topicId: 301,
        once: '40001',
        parentField: 'reply_parent_id',
        replies: [{ id: 1, username: 'alice', content: 'first' }],
      }),
      { status: 200 },
    ),
    new Response(
      makeTopicHtml({
        topicId: 301,
        once: '40002',
        parentField: 'reply_parent_id',
        replies: [
          { id: 1, username: 'alice', content: 'first' },
          { id: 2, username: 'tester', content: 'hello parent' },
        ],
      }),
      { status: 200 },
    ),
  );

  // Initial topic load caches once & replyParentFieldName
  await web.topics.replies(301, 1);
  assert.equal(requests.length, 1);

  const posted = await web.topics.reply(301, 'hello parent', { parentReplyId: 1 });
  assert.equal(posted.id, 2);
  assert.equal(requests.length, 2);
  assert.equal(requests[1].method, 'POST');
  assert.equal(requests[1].path, '/t/301');
  const postBody = new URLSearchParams(requests[1].body);
  assert.equal(postBody.get('once'), '40001');
  assert.equal(postBody.get('reply_parent_id'), '1');
  assert.equal(getCachedWebOnce(), '40002');

  const submission = consumeTopicReplySubmission(301);
  assert.ok(submission);
  assert.equal(submission.page, 1);
  assert.equal(submission.bundle.replies.items.length, 2);
  assert.equal(consumeTopicReplySubmission(301), null);

  // Subsequent actionState/replies hits seeded page-1 cache (0 network requests)
  const cachedAction = await web.topics.actionState(301);
  assert.equal(cachedAction.once, '40002');
  assert.equal(requests.length, 2);

  // Multi-page redirect (?p=3) does NOT overwrite page-1 cache
  requests.length = 0;
  responders.push(
    () => {
      const res = new Response(
        makeTopicHtml({
          topicId: 301,
          once: '40003',
          replies: [{ id: 301, username: 'tester', content: 'page 3 reply', floor: 201 }],
        }),
        { status: 200 },
      );
      Object.defineProperty(res, 'url', { value: 'https://www.v2ex.com/t/301?p=3' });
      return res;
    },
    new Response(
      makeTopicHtml({
        topicId: 301,
        once: '40003',
        replies: [{ id: 1, username: 'alice', content: 'first' }],
      }),
      { status: 200 },
    ),
  );

  const page3Reply = await web.topics.reply(301, 'page 3 reply');
  assert.equal(page3Reply.id, 301);
  const sub3 = consumeTopicReplySubmission(301);
  assert.equal(sub3?.page, 3);
  // Page 1 cache was invalidated on multi-page redirect so next page-1 read fetches fresh
  await web.topics.replies(301, 1);
  assert.equal(requests.length, 2);

  // CSRF / once problem retries once; generic problem or network error never retries POST
  requests.length = 0;
  responders.push(
    new Response('<a href="/signout">登出</a><div class="problem">once 已过期</div>', {
      status: 200,
    }),
    new Response(makeTopicHtml({ topicId: 302, once: '40010' }), { status: 200 }),
    new Response(
      makeTopicHtml({
        topicId: 302,
        once: '40011',
        replies: [{ id: 9, username: 'tester', content: 'recovered' }],
      }),
      { status: 200 },
    ),
  );
  const recovered = await web.topics.reply(302, 'recovered');
  assert.equal(recovered.id, 9);
  assert.equal(requests.length, 3);
  assert.equal(requests[0].method, 'POST');
  assert.equal(requests[1].method, 'GET');
  assert.equal(requests[2].method, 'POST');

  requests.length = 0;
  responders.push(
    new Response('<a href="/signout">登出</a><div class="problem">请勿重复回复</div>', {
      status: 200,
    }),
  );
  await assert.rejects(web.topics.reply(302, 'dup'), /请勿重复回复/);
  assert.equal(requests.length, 1);

  requests.length = 0;
  clearWebRuntimeCaches();
  responders.push(
    new Response(makeTopicHtml({ topicId: 303, once: '40020' }), { status: 200 }),
    new Error('socket hangup'),
  );
  await assert.rejects(web.topics.reply(303, 'net fail'));
  assert.equal(requests.length, 2);
});

function makeDailyMissionHtml({
  once = '90001',
  gold = 2,
  silver = 15,
  bronze = 80,
  unread = 4,
} = {}) {
  return `
    <html>
      <head>
        <title>日常任务 - V2EX</title>
      </head>
      <body>
        <a href="/member/tester" class="top">tester</a>
        <a href="/notifications">${unread} 条未读提醒</a>
        <div class="balance_area">
          ${gold} <img src="/static/img/gold@2x.png" />
          ${silver} <img src="/static/img/silver@2x.png" />
          ${bronze} <img src="/static/img/bronze@2x.png" />
        </div>
        <a href="/signout?once=${once}">登出</a>
        <input type="button" onclick="location.href = '/mission/daily/redeem?once=${once}';" value="领取 X 铜币" />
      </body>
    </html>
  `;
}

test('balance dedupes GET /mission/daily, reuses in-flight GET / and /?tab=all, and preserves blacklist isolation', async () => {
  const balances = [];
  const blacklists = [];
  const unsubBalance = subscribeWebBalance((b) => balances.push(b));
  const unsubBlacklist = subscribeWebBlacklist((bl) => blacklists.push(bl));

  try {
    // 1. Concurrent balance() calls share a single GET /mission/daily without triggering blacklist listeners
    responders.push(async () => {
      await new Promise((r) => setTimeout(r, 15));
      return new Response(makeDailyMissionHtml({ once: '50000', gold: 1, silver: 2, bronze: 3, unread: 4 }), {
        status: 200,
      });
    });

    const [bal0a, bal0b] = await Promise.all([web.members.balance(), web.members.balance()]);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].path, '/mission/daily');
    assert.deepEqual(bal0a, { gold: 1, silver: 2, bronze: 3, unreadNotifications: 4 });
    assert.deepEqual(bal0b, { gold: 1, silver: 2, bronze: 3, unreadNotifications: 4 });
    assert.equal(getCachedWebOnce(), '50000');
    assert.equal(balances.length, 1);
    assert.equal(blacklists.length, 0);

    // 2. Concurrent blacklist() + balance() share a single GET / without hitting /mission/daily
    clearWebRuntimeCaches();
    requests.length = 0;
    balances.length = 0;
    blacklists.length = 0;

    responders.push(async () => {
      await new Promise((r) => setTimeout(r, 15));
      return new Response(makeHomeHtml({ once: '50001', gold: 3, silver: 4, bronze: 5, unread: 7 }), {
        status: 200,
      });
    });

    const [bl1, bal1] = await Promise.all([web.members.blacklist(), web.members.balance()]);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].path, '/');
    assert.deepEqual(bal1, { gold: 3, silver: 4, bronze: 5, unreadNotifications: 7 });
    assert.deepEqual(bl1.blockedMemberIds, [101, 202]);
    assert.deepEqual(bl1.ignoredTopicIds, [303]);

    // 3. Passive capture from in-flight /?tab=all satisfies both balance() and blacklist() with 0 extra requests
    clearWebRuntimeCaches();
    requests.length = 0;
    balances.length = 0;
    blacklists.length = 0;

    responders.push(async () => {
      await new Promise((r) => setTimeout(r, 15));
      return new Response(
        makeHomeHtml({
          once: '50002',
          gold: 5,
          silver: 6,
          bronze: 7,
          unread: 2,
          blocked: [77],
          ignored: [88],
        }),
        { status: 200 },
      );
    });

    const [tabRes, bal2, bl2] = await Promise.all([
      web.topics.tab('all'),
      web.members.balance(),
      web.members.blacklist(),
    ]);
    assert.equal(tabRes.items.length, 1);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].path, '/?tab=all');
    assert.deepEqual(bal2, { gold: 5, silver: 6, bronze: 7, unreadNotifications: 2 });
    assert.deepEqual(bl2.blockedMemberIds, [77]);
    assert.equal(balances.length, 1);
    assert.equal(blacklists.length, 1);
    assert.equal(getCachedWebOnce(), '50002');

    // 4. force: true bypasses passive cache and fetches GET /mission/daily
    responders.push(
      new Response(makeDailyMissionHtml({ once: '50003', gold: 9, silver: 0, bronze: 1, unread: 0 }), {
        status: 200,
      }),
    );
    const balForced = await web.members.balance({ force: true });
    assert.equal(requests.length, 2);
    assert.equal(requests[1].path, '/mission/daily');
    assert.deepEqual(balForced, { gold: 9, silver: 0, bronze: 1, unreadNotifications: 0 });
  } finally {
    unsubBalance();
    unsubBlacklist();
  }
});

test('nodes.toggleFavorite, members.toggleFollow, notifications.remove, and topics.append reuse once and responses', async () => {
  // Node favorite fast path (1 GET)
  responders.push(
    new Response('<a href="/signout?once=60002">登出</a><a href="/unfavorite/node/12?once=60002">取消收藏</a>', {
      status: 200,
    }),
  );
  const favNode = await web.nodes.toggleFavorite('python', false, 12, '60001');
  assert.equal(favNode, true);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].path, '/favorite/node/12?once=60001');
  assert.equal(getCachedWebOnce(), '60002');

  // Member follow fast path (1 GET)
  requests.length = 0;
  responders.push(
    new Response('<a href="/signout?once=60003">登出</a><a href="/unfollow/99?once=60003">取消关注</a>', {
      status: 200,
    }),
  );
  const followed = await web.members.toggleFollow('alice', false, 99);
  assert.equal(followed, true);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].path, '/follow/99?once=60002');
  assert.equal(getCachedWebOnce(), '60003');

  // Notification remove fast path (1 POST)
  requests.length = 0;
  responders.push(new Response(JSON.stringify({ success: true, once: '60004' }), { status: 200 }));
  await web.notifications.remove(555);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].method, 'POST');
  assert.equal(requests[0].path, '/delete/notification/555?once=60003');
  assert.equal(getCachedWebOnce(), '60004');

  // Topic append seeds topicPageCache and emits passive balance
  requests.length = 0;
  const balances = [];
  const unsub = subscribeWebBalance((b) => balances.push(b));
  try {
    responders.push(
      new Response(
        '<a href="/signout?once=60005">登出</a><form method="post" action="/append/topic/777"><textarea name="content"></textarea><input type="hidden" name="once" value="60005" /></form>',
        { status: 200 },
      ),
      new Response(
        makeTopicHtml({
          topicId: 777,
          once: '60006',
          appendLink: true,
          supplements: ['new note'],
          balance: { gold: 0, silver: 1, bronze: 10, unread: 0 },
        }),
        { status: 200 },
      ),
    );
    const appendRes = await web.topics.append(777, { content: 'new note' });
    assert.equal(appendRes.supplements.length, 1);
    assert.equal(balances.length, 1);
    assert.equal(balances[0].silver, 1);

    // Follow-up actionState hits seeded topicPageCache -> 0 extra requests
    const state = await web.topics.actionState(777);
    assert.equal(state.supplements?.length, 1);
    assert.equal(requests.length, 2);
  } finally {
    unsub();
  }
});

test('topicPageCache evicts least-recently-used entries beyond MAX_TOPIC_PAGE_CACHE_SIZE (4)', async () => {
  for (const id of [101, 102, 103, 104, 105]) {
    responders.push(
      new Response(makeTopicHtml({ topicId: id, once: `70${id}` }), { status: 200 }),
    );
    await web.topics.actionState(id);
  }
  assert.equal(requests.length, 5);

  // Topics 102..105 remain cached -> 0 network requests
  requests.length = 0;
  for (const id of [102, 103, 104, 105]) {
    const state = await web.topics.actionState(id);
    assert.equal(state.once, `70${id}`);
  }
  assert.equal(requests.length, 0);

  // Topic 101 was evicted as oldest -> triggers fresh request
  responders.push(
    new Response(makeTopicHtml({ topicId: 101, once: '80101' }), { status: 200 }),
  );
  const evictedState = await web.topics.actionState(101);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].path, '/t/101');
  assert.equal(evictedState.once, '80101');
});
