// Run with node --test scripts/web-topics-and-runtime.test.mjs (Node 24).
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { after, beforeEach, test } from 'node:test';

const platformState = { OS: 'ios' };
const stubs = {
  'react-native': `
    export const Platform = globalThis.__WT2_PLATFORM__;
    export const AppState = { currentState: 'active', addEventListener: () => ({ remove() {} }) };
    export const TurboModuleRegistry = { get: () => null };
    export const NativeModules = { Networking: { clearCookies: (cb) => cb(true) } };
  `,
  '@/utils/format':
    'export const normalizeAvatarUrl = (url) => (!url ? undefined : url.startsWith("//") ? "https:" + url : url);',
  '@/widgets/syncHotTopicsWidget':
    'export const syncHotTopicsToWidget=()=>{}, syncLatestTopicsToWidget=()=>{};',
  '@/widgets/syncNodeTopicsWidget': 'export const syncNodeTopicsToWidget=()=>{};',
  '../../modules/v2pal-html-parser':
    `export const nativeStub = { topics: null };
     export const parseTopicPageNative = () => null, parseWebTopicsNative = () => nativeStub.topics;`,
  '../../modules/v2pal-cookie-store':
    'export const isCookieStoreNativeAvailable = () => false, getV2exAuthCookieSnapshotNative = async () => null, setV2exAuthCookieNative = async () => false;',
};

globalThis.__WT2_PLATFORM__ = platformState;
globalThis.__DEV__ = false;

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
const { nativeStub } = await import('../../modules/v2pal-html-parser');
const { web } = await import('../src/api/web.ts');
const runtime = await import('../src/api/web/runtime.ts');
hooks.deregister();

const originalFetch = globalThis.fetch;
const originalXhr = globalThis.XMLHttpRequest;
const requests = [];
const responses = [];

function createMockXhrClass() {
  return class MockXMLHttpRequest {
    headers = {};
    status = 200;
    responseURL = '';
    responseText = '';
    timeout = 0;
    withCredentials = false;
    onload = null;
    onerror = null;
    ontimeout = null;
    onabort = null;
    _method = 'GET';
    _url = '';
    _resHeaders = new Headers();

    open(method, url) {
      this._method = method;
      this._url = url;
    }
    setRequestHeader(key, value) {
      this.headers[key] = value;
    }
    getResponseHeader(name) {
      return this._resHeaders.get(name);
    }
    abort() {
      this.onabort?.();
    }
    async send(body) {
      requests.push([new URL(this._url).pathname + new URL(this._url).search, { method: this._method, body }]);
      const entry = responses.shift();
      assert(entry, `Unexpected XHR request: ${this._url}`);
      const resolved = typeof entry === 'function' ? await entry(this) : entry;
      if (resolved instanceof Error) {
        this.onerror?.();
        return;
      }
      this.status = resolved.status;
      this.responseURL = resolved.responseURL || resolved.url || this._url;
      this._resHeaders = resolved.headers;
      this.responseText = await resolved.text();
      this.onload?.();
    }
  };
}

const signedInWrap = (inner) => `<html><body><a href="/signout?once=10001">登出</a>${inner}</body></html>`;
const topicHtml = (id, title = 'Topic Title', extra = '') =>
  signedInWrap(
    `<div class="header"><a href="/go/qna">问与答</a><h1>${title}</h1>` +
      `<small class="gray"><a href="/member/alice">alice</a></small></div>` +
      `<div class="topic_content">Body ${id}</div>${extra}`,
  );

beforeEach(() => {
  nativeStub.topics = null;
  platformState.OS = 'ios';
  requests.length = 0;
  responses.length = 0;
  runtime.clearWebRuntimeCaches();
  configureApiClient({
    token: null,
    webSession: { username: 'me', once: '10001' },
    webSessionExpired: false,
  });
  globalThis.fetch = async (url, init) => {
    requests.push([url, init]);
    const entry = responses.shift();
    assert(entry, `Unexpected fetch request: ${url}`);
    const resolved = typeof entry === 'function' ? await entry(init) : entry;
    if (resolved instanceof Error) throw resolved;
    return resolved;
  };
  globalThis.XMLHttpRequest = createMockXhrClass();
});

after(() => {
  globalThis.fetch = originalFetch;
  globalThis.XMLHttpRequest = originalXhr;
});

test('legacy native feeds recover PRO tiers by topic ID while preserving ordinary badges and native data', async () => {
  const badge = (tier) =>
    `<div class="badge pro pro-t${tier}">PRO</div><div class="badge pro-cap pro-t${tier}-cap"></div>`;
  const cell = (id, badges) => `<div class="cell item">
    <span class="item_title"><a href="/t/${id}">Topic ${id}</a></span>
    <strong><a href="/member/user${id}">user${id}</a></strong>${badges}
  </div>`;
  const html = signedInWrap(
    cell(1, badge(2)) + cell(2, badge(5)) + cell(3, '<div class="badge pro">PRO</div>') +
      cell(4, badge(6)) + cell(5, badge(7)) + cell(6, ''),
  );
  nativeStub.topics = {
    items: [6, 4, 3, 2, 1].map((id) => ({
      id,
      title: 'native',
      member: { username: 'user' + id, isPro: id !== 6 },
    })),
    page: 1,
    source: 'web',
    hasMore: false,
  };
  responses.push(new Response(html));
  const { items } = await web.topics.all();
  assert.deepEqual(
    items.map(({ id, member }) => [id, member.isPro, member.proTier]),
    [
      [6, false, undefined],
      [4, true, 6],
      [3, true, undefined],
      [2, true, 5],
      [1, true, 2],
    ],
  );
  assert.ok(items.every((t) => t.title === 'native'));
  assert.equal(requests.length, 1);
});

test('legacy native feeds recover item-pinned flags by topic ID without overwriting native data', async () => {
  const cell = (id, extraClass = '') => `<div class="cell item${extraClass ? ' ' + extraClass : ''}">
    <span class="item_title"><a href="/t/${id}">Topic ${id}</a></span>
    <strong><a href="/member/user${id}">user${id}</a></strong>
  </div>`;
  const html = signedInWrap(
    cell(10, 'item-pinned') + cell(11, 'not-item-pinned') + cell(12, 'from_5 item-pinned') + cell(13),
  );
  nativeStub.topics = {
    items: [13, 12, 11, 10].map((id) => ({
      id,
      title: 'native',
      replies: 0,
      created: 0,
      member: { username: 'user' + id },
    })),
    page: 1,
    source: 'web',
    hasMore: false,
  };
  responses.push(new Response(html));
  const { items } = await web.topics.all();
  assert.deepEqual(
    items.map(({ id, isPinned }) => [id, isPinned]),
    [
      [13, undefined],
      [12, true],
      [11, undefined],
      [10, true],
    ],
  );
  assert.ok(items.every((t) => t.title === 'native'));
});

test('node pages match publication times by topic ID and retain the visible activity time', async () => {
  const cell = (id) => `<div class="cell item">
    <span class="item_title"><a href="/t/${id}#reply2">Topic ${id}</a></span>
    <span class="topic_info"><span title="2026-07-20 10:18:28 +08:00">Jul 20</span></span>
  </div>`;
  const html = signedInWrap(`<title>V2EX &rsaquo; Python</title><script type="application/ld+json">{"mainEntity":{"itemListElement":[
    {"url":"https://www.v2ex.com/t/3","item":{"datePublished":"2026-01-01T00:00:00Z"}},
    {"url":"https://www.v2ex.com/t/2","item":{"datePublished":"2026-06-26T03:10:42Z"}},
    {"url":"https://www.v2ex.com/t/1","item":{"datePublished":"invalid"}}
  ]}}</script>${cell(1)}${cell(2)}`);
  responses.push(new Response(html));
  const { items } = await web.topics.byNode('python', 2);
  const activity = Date.parse('2026-07-20T02:18:28Z') / 1000;
  assert.deepEqual(items.map((item) => item.id), [1, 2]);
  assert.equal(items[0].created, activity);
  assert.equal(items[0].node?.title, 'Python');
  assert.equal(items[1].created, Date.parse('2026-06-26T03:10:42Z') / 1000);
  assert.equal(items[1].lastTouched, activity);

  // Breadcrumb node title takes precedence and Cloudflare challenge throws
  const breadcrumbHtml = signedInWrap(
    `<div class="node-breadcrumb"><a href="/">V2EX</a> <span class="chevron">&nbsp;›&nbsp;</span> 问与答</div>${cell(9)}`,
  );
  responses.push(new Response(breadcrumbHtml));
  const qnaResult = await web.topics.byNode('qna', 1);
  assert.equal(qnaResult.items[0].node?.name, 'qna');
  assert.equal(qnaResult.items[0].node?.title, '问与答');

  responses.push(new Response('<title>Just a moment...</title>', { status: 200 }));
  await assert.rejects(() => web.topics.byNode('qna', 1), /Cloudflare/);

  // Login-gated node returning signin form throws 401 UNAUTHORIZED, while a normal empty node returns []
  configureApiClient({ webSession: null });
  responses.push(
    new Response('<form method="post" action="/signin"><input name="u" /></form>', { status: 200 }),
  );
  await assert.rejects(() => web.topics.byNode('flamewar', 1), (err) => err.status === 401);

  responses.push(
    new Response('<div class="header"><a href="/signin">登录</a></div><div id="TopicsNode"></div>', {
      status: 200,
    }),
  );
  const emptyPublic = await web.topics.byNode('empty', 1);
  assert.deepEqual(emptyPublic.items, []);
});

test('web.topics covers hot, all, tab auth guard, byUsername, get auth gates, and create', async () => {
  // Auth-required tab without session -> 401
  configureApiClient({ webSession: null });
  await assert.rejects(() => web.topics.tab('nodes'), /网页登录/);

  // Auth-required tab with session
  configureApiClient({ webSession: { username: 'me', once: '10001' } });
  responses.push(
    new Response(signedInWrap('<div class="cell item"><span class="item_title"><a href="/t/1">T1</a></span></div>'), {
      status: 200,
    }),
    new Response('<div class="cell item"><span class="item_title"><a href="/t/2">T2</a></span></div>', { status: 200 }),
    new Response('<div class="cell item"><span class="item_title"><a href="/t/3">T3</a></span></div>', { status: 200 }),
    new Response('<div class="cell item"><span class="item_title"><a href="/t/4">T4</a></span></div>', { status: 200 }),
  );
  assert.equal((await web.topics.tab('nodes')).items[0].id, 1);
  assert.equal((await web.topics.hot()).items[0].id, 2);
  assert.equal((await web.topics.all()).items[0].id, 3);
  assert.equal((await web.topics.byUsername('alice', 2)).items[0].id, 4);

  // web.topics.get signin-page gate with and without webSession
  responses.push(new Response('<a href="/signin">登录</a>', { status: 200 }));
  await assert.rejects(() => web.topics.get(100), /登录态已过期/);
  configureApiClient({ webSession: null });
  responses.push(new Response('<a href="/signin">登录</a>', { status: 200 }));
  await assert.rejects(() => web.topics.get(100), /需要登录 V2EX/);

  // web.topics.get caches replyParentFieldName & parses topic
  configureApiClient({ webSession: { username: 'me', once: '10001' } });
  const topicWithReplyForm = topicHtml(
    101,
    'Hello',
    '<form action="/t/101"><textarea name="content"></textarea><input type="hidden" name="parent_reply_id" value=""></form>',
  );
  responses.push(new Response(topicWithReplyForm, { status: 200 }));
  const detail = await web.topics.get(101);
  assert.equal(detail.id, 101);

  // web.topics.replies gate checks (Cloudflare, 2FA, signin)
  responses.push(new Response('<title>Just a moment...</title>', { status: 200 }));
  await assert.rejects(() => web.topics.replies(102, 2), /Cloudflare/);
  responses.push(new Response('<form action="/2fa"></form>', { status: 200 }));
  await assert.rejects(() => web.topics.replies(102, 2), /两步验证/);
  responses.push(new Response('<a href="/signin">signin</a>', { status: 200 }));
  await assert.rejects(() => web.topics.replies(102, 2), /登录态已过期/);

  configureApiClient({ webSession: null });
  responses.push(new Response('<form action="/2fa"></form>', { status: 200 }));
  await assert.rejects(() => web.topics.replies(102, 2), /完成两步验证/);
  responses.push(new Response('<a href="/signin">signin</a>', { status: 200 }));
  await assert.rejects(() => web.topics.replies(102, 2), /需要登录 V2EX/);

  // web.topics.create: happy path, problem error, missing once
  configureApiClient({ webSession: { username: 'me', once: '10001' } });
  const createdRes = new Response(topicHtml(98765, 'Created Topic'), { status: 200 });
  createdRes.responseURL = 'https://www.v2ex.com/t/98765';
  responses.push(
    new Response(signedInWrap('<form action="/new/qna"><input type="hidden" name="once" value="20001"></form>'), {
      status: 200,
    }),
    createdRes,
  );
  const created = await web.topics.create({
    title: ' My Title ',
    content: ' My Body ',
    nodeName: 'qna',
    syntax: 'default',
  });
  assert.equal(created.topicId, 98765);
  assert.equal(created.topic?.title, 'Created Topic');

  responses.push(
    new Response(signedInWrap('<form action="/new/qna"><input type="hidden" name="once" value="20002"></form>'), {
      status: 200,
    }),
    new Response(signedInWrap('<div class="problem"><ul><li>标题太短</li></ul></div>'), { status: 200 }),
  );
  await assert.rejects(
    () => web.topics.create({ title: 'x', content: 'y', nodeName: 'qna' }),
    /标题太短/,
  );

  // web.topics.append empty content throws
  await assert.rejects(() => web.topics.append(101, { content: '   ' }), /请输入附言内容/);
});

test('web.topics toggleFavorite, thank, thankReply, and actionState cover retry and edge paths', async () => {
  // actionState
  responses.push(new Response(topicHtml(201, 'State Test', '<a href="/unfavorite/topic/201?once=30001">取消收藏</a>'), { status: 200 }));
  const act = await web.topics.actionState(201);
  assert.equal(act.isCollected, true);

  // toggleFavorite fast path returns HTML without topic action hint -> triggers fresh GET /t/201
  responses.push(
    new Response(signedInWrap('<div>neutral page</div>'), { status: 200 }),
    new Response(signedInWrap('<a href="/unfavorite/topic/201?once=30002">取消收藏</a>'), { status: 200 }),
  );
  assert.equal(await web.topics.toggleFavorite(201, false, '30001'), true);

  // toggleFavorite fast path: response still has opposite link -> executeFromPageHtml executes & succeeds without once (invalidates session once)
  responses.push(
    new Response(signedInWrap('<a href="/unfavorite/topic/201?once=30003">取消收藏</a>'), { status: 200 }),
    new Response('<html><body><a href="/signout">登出</a><a href="/favorite/topic/201">加入收藏</a></body></html>', { status: 200 }),
  );
  assert.equal(await web.topics.toggleFavorite(201, true, '30002'), false);

  // toggleFavorite when candidateOnce is cleared: fetches /t/201, already collected short-circuit
  runtime.invalidateSessionOnce();
  responses.push(
    new Response(signedInWrap('<a href="/unfavorite/topic/201?once=30004">取消收藏</a>'), { status: 200 }),
  );
  assert.equal(await web.topics.toggleFavorite(201, false), true);

  // toggleFavorite verification failure throws
  responses.push(
    new Response(signedInWrap('<a href="/favorite/topic/201?once=30005">加入收藏</a>'), { status: 200 }),
    new Response(signedInWrap('<a href="/favorite/topic/201?once=30006">加入收藏</a>'), { status: 200 }),
  );
  await assert.rejects(() => web.topics.toggleFavorite(201, false), /收藏操作未生效/);

  // thank: non-retryable 403 error rethrows immediately
  runtime.recordSessionOnce('30006');
  responses.push(new Response('forbidden', { status: 403 }));
  await assert.rejects(() => web.topics.thank(201, '30006'), (err) => err.status === 403);

  // thank: retryable error falls back to GET /t/201; sees topic_thanked and returns early
  responses.push(
    new Response(JSON.stringify({ success: false, message: 'once expired' }), { status: 200 }),
    new Response(signedInWrap('<div id="topic_thank" class="topic_thanked">感谢已发送</div>'), { status: 200 }),
  );
  await web.topics.thank(201, '30006');

  // thank: success without once invalidates once
  responses.push(new Response(JSON.stringify({ success: true }), { status: 200 }));
  await web.topics.thank(201, '30006');

  // thankReply: retryable failure falls back to GET /t/201 and retries POST
  responses.push(
    new Response(signedInWrap('<a href="/signout?once=30007">登出</a>'), { status: 200 }),
    new Response(JSON.stringify({ success: true }), { status: 200 }),
  );
  await web.topics.thankReply(201, 555);
});

test('web runtime helpers cover extractCreatedTopicId, extractSubmittedReplyFromHtml, cache eviction, and listeners', async () => {
  // extractCreatedTopicId across all patterns
  assert.equal(runtime.extractCreatedTopicId('https://www.v2ex.com/t/11', ''), 11);
  assert.equal(runtime.extractCreatedTopicId('https://www.v2ex.com/new', '<link rel="canonical" href="https://www.v2ex.com/t/22">'), 22);
  assert.equal(runtime.extractCreatedTopicId('', '<link href="https://www.v2ex.com/t/33" rel="canonical">'), 33);
  assert.equal(runtime.extractCreatedTopicId('', '<meta property="og:url" content="https://www.v2ex.com/t/44">'), 44);
  assert.equal(runtime.extractCreatedTopicId('', '<meta content="https://www.v2ex.com/t/55" property="og:url">'), 55);
  assert.equal(runtime.extractCreatedTopicId('', '<form action="/t/66#reply"></form>'), 66);
  assert.equal(runtime.extractCreatedTopicId('', '<div id="topic_77_votes"></div>'), 77);
  assert.equal(runtime.extractCreatedTopicId('', '<a href="/favorite/topic/88">fav</a>'), 88);
  assert.equal(runtime.extractCreatedTopicId('', '<div>none</div>'), undefined);

  // extractSubmittedReplyFromHtml
  assert.equal(runtime.extractSubmittedReplyFromHtml([], 'hi', 'alice'), undefined);
  const nowSec = Math.floor(Date.now() / 1000);
  const recentByTime = runtime.extractSubmittedReplyFromHtml(
    [
      { id: 1, content: 'other', created: nowSec - 10, member: { username: 'bob' } },
      { id: 2, content: 'server normalized', created: nowSec - 10, member: { username: 'alice' } },
    ],
    'different text',
    'alice',
    'fallback.png',
  );
  assert.equal(recentByTime?.id, 2);
  assert.equal(recentByTime?.member.avatar, 'fallback.png');

  const recentByText = runtime.extractSubmittedReplyFromHtml(
    [{ id: 3, content: '', created: 0, createdText: '刚刚', member: { username: 'alice' } }],
    'typed body',
    'alice',
  );
  assert.equal(recentByText?.content, 'typed body');
  assert.ok(recentByText?.created > 0);

  const highestFallback = runtime.extractSubmittedReplyFromHtml(
    [
      { id: 4, content: 'old 1', created: 100, member: { username: 'alice' } },
      { id: 9, content: 'old 2', created: 100, member: { username: 'alice' } },
    ],
    'something else',
    'alice',
  );
  assert.equal(highestFallback?.id, 9);
  assert.equal(
    runtime.extractSubmittedReplyFromHtml([{ id: 4, content: 'x', created: 100, member: { username: 'bob' } }], 'y', 'alice'),
    undefined,
  );

  // Cache eviction (> MAX_TOPIC_PAGE_CACHE_SIZE = 4) and expired purge
  const sessionRef = null;
  runtime.setTopicPageCache(1, { html: '1', fetchedAt: Date.now() - 10_000, sessionRef });
  for (let i = 2; i <= 7; i += 1) {
    runtime.setTopicPageCache(i, { html: String(i), fetchedAt: Date.now(), sessionRef });
  }
  assert.equal(runtime.topicPageCache.size, 4);
  assert.equal(runtime.topicPageCache.has(1), false);

  // parseAjaxSuccessJson invalid JSON & success: false
  assert.throws(() => runtime.parseAjaxSuccessJson('{bad', 'fallback'), /fallback/);
  assert.throws(() => runtime.parseAjaxSuccessJson(JSON.stringify({ success: false, message: 'nope' }), 'fallback'), /nope/);

  // assertActionOnce signed-in problem & fallback
  assert.throws(() => runtime.assertActionOnce(signedInWrap('<div class="problem">bad</div>'), undefined, 'fb'), /bad/);
  assert.throws(() => runtime.assertActionOnce(signedInWrap('<div>ok</div>'), undefined, 'fb'), /fb/);

  // Listener error isolation
  const unsubBl = runtime.subscribeWebBlacklist(() => {
    throw new Error('listener err');
  });
  const unsubBal = runtime.subscribeWebBalance(() => {
    throw new Error('balance listener err');
  });
  runtime.captureWebPageMeta(
    signedInWrap(
      '<div class="balance_area">1 <img src="/static/img/gold.png"></div><script>let blocked = [1];</script>',
    ),
  );
  unsubBl();
  unsubBal();

  // runWithSolanaNetworkRetry exhaustion
  const { V2exApiError } = await import('../src/api/client.ts');
  await assert.rejects(
    () =>
      runtime.runWithSolanaNetworkRetry(
        async () => {
          throw new V2exApiError('net', 0, 'NETWORK_ERROR');
        },
        [1],
      ),
    /net/,
  );
});

test('actionState reuses in-flight and cached page-N topic HTML without refetching page 1', async () => {
  const topicId = 1266501;
  const page3Html = topicHtml(
    topicId,
    'Multi-page topic',
    '<a href="/unfavorite/topic/1266501?once=20002">取消收藏</a>' +
      '<div id="topic_thank"><span class="topic_thanked">感谢已发送</span></div>' +
      '<div class="subtle"><span class="fade">第 1 条附言 · 1 分钟前</span><div class="topic_content">Sup body</div></div>' +
      '<div id="r_301" class="cell"><span class="no">201</span><strong><a href="/member/bob">bob</a></strong>' +
      '<div class="reply_content">Page 3 reply</div></div>',
  );
  const page1Html = topicHtml(
    topicId,
    'Multi-page topic',
    '<a href="/favorite/topic/1266501?once=20003">加入收藏</a>' +
      '<div id="r_101" class="cell"><span class="no">1</span><strong><a href="/member/carol">carol</a></strong>' +
      '<div class="reply_content">Page 1 reply</div></div>',
  );

  // 1. Concurrent page-3 replies + actionState share a single /t/:id?p=3 request.
  let releasePage3;
  responses.push(
    () =>
      new Promise((resolve) => {
        releasePage3 = () => resolve(new Response(page3Html, { status: 200 }));
      }),
  );

  const repliesPromise = web.topics.replies(topicId, 3);
  const actionPromise = web.topics.actionState(topicId);
  releasePage3();
  const [repliesRes, actionRes] = await Promise.all([repliesPromise, actionPromise]);

  assert.deepEqual(
    requests.map(([url]) => url),
    [`/t/${topicId}?p=3`],
  );
  assert.equal(repliesRes.items.length, 1);
  assert.equal(repliesRes.items[0].id, 301);
  assert.equal(actionRes.isCollected, true);
  assert.equal(actionRes.isThanked, true);
  assert.equal(actionRes.once, '20002');
  assert.equal(actionRes.supplements?.length, 1);
  assert.equal(actionRes.supplements?.[0]?.content, 'Sup body');

  // 2. Subsequent actionState within TTL hits page-3 cache with zero network requests.
  const cachedAction = await web.topics.actionState(topicId);
  assert.equal(requests.length, 1);
  assert.equal(cachedAction.isCollected, true);

  // 3. Page-3 cache never pollutes page-1 replies fetch.
  responses.push(new Response(page1Html, { status: 200 }));
  const page1Replies = await web.topics.replies(topicId, 1);
  assert.deepEqual(
    requests.map(([url]) => url),
    [`/t/${topicId}?p=3`, `/t/${topicId}`],
  );
  assert.equal(page1Replies.items[0]?.id, 101);

  // 4. invalidateTopicPageCache clears page-N cache so actionState fetches page 1 when idle.
  runtime.invalidateTopicPageCache(topicId);
  responses.push(new Response(page1Html, { status: 200 }));
  const freshAction = await web.topics.actionState(topicId);
  assert.deepEqual(
    requests.map(([url]) => url),
    [`/t/${topicId}?p=3`, `/t/${topicId}`, `/t/${topicId}`],
  );
  assert.equal(freshAction.isCollected, false);
});

test('actionState falls back to page 1 when in-flight page-N fetch fails', async () => {
  const topicId = 1266502;
  const page1Html = topicHtml(
    topicId,
    'Fallback topic',
    '<a href="/unfavorite/topic/1266502?once=30001">取消收藏</a>',
  );

  let rejectPage3;
  responses.push(
    () =>
      new Promise((resolve) => {
        rejectPage3 = () => resolve(new Response('not found', { status: 500 }));
      }),
  );
  responses.push(new Response(page1Html, { status: 200 }));

  const repliesPromise = web.topics.replies(topicId, 3);
  const actionPromise = web.topics.actionState(topicId);
  rejectPage3();

  await assert.rejects(() => repliesPromise);
  const actionRes = await actionPromise;
  assert.equal(actionRes.isCollected, true);
  assert.deepEqual(
    requests.map(([url]) => url),
    [`/t/${topicId}?p=3`, `/t/${topicId}`],
  );
});
