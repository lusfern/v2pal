// Run with node --test scripts/sticky-topic.test.mjs (Node 24).
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { after, beforeEach, test } from 'node:test';

const stubs = {
  'react-native': 'export const NativeModules={}, Platform={OS:"web"}, TurboModuleRegistry={};',
  '@/utils/format': 'export const normalizeAvatarUrl = x => x;',
  '@/utils/allNodesCache': 'export const loadAllNodesWithCache = async () => [];',
  '@/services/backgroundNotifications': 'export const recordSeenHotTopics = () => {};',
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
const { topics } = await import('../src/api/api.ts');
const { clearWebRuntimeCaches, web } = await import('../src/api/web.ts');
const { parseCanStickyFromTopicHtml, parseStickyHrefFromTopicHtml } =
  await import('../src/api/parsers.ts');
hooks.deregister();

const originalFetch = globalThis.fetch;
globalThis.__DEV__ = false;

const requests = [];
const responses = [];

function htmlResponse(body, url, status = 200) {
  const res = new Response(body, { status });
  Object.defineProperty(res, 'url', { value: url, configurable: true });
  return res;
}

beforeEach(() => {
  clearWebRuntimeCaches();
  configureApiClient({
    token: null,
    webSession: {
      username: 'pro_author',
      cookie: 'A2="test-cookie"',
      loggedInAt: Date.now(),
    },
    webSessionExpired: false,
  });
  requests.length = 0;
  responses.length = 0;
  globalThis.fetch = async (url, init) => {
    const parsed = new URL(url);
    requests.push([parsed.pathname + parsed.search, init]);
    const response = responses.shift();
    assert(response, `Unexpected request: ${url}`);
    if (response instanceof Error) throw response;
    return response;
  };
});

after(() => {
  globalThis.fetch = originalFetch;
  delete globalThis.__DEV__;
});

test('parseStickyHrefFromTopicHtml & parseCanStickyFromTopicHtml detect exact topic sticky links', () => {
  const withHref =
    '<div class="topic_buttons"><a href="/sticky_1hr/topic/1267040?once=26567" class="tb">置顶 1 小时</a></div>';
  const withJsRedirect =
    '<a href="#;" onclick="if (confirm(\'确定？\')) { location.href = \'/sticky_1hr/topic/1267040?once=26567\'; }">置顶 1 小时</a>';
  const withFullUrl =
    '<a href="https://www.v2ex.com/sticky_1hr/topic/1267040?once=26567&amp;foo=1">置顶 1 小时</a>';
  const withOtherTopic = '<a href="/sticky_1hr/topic/12670401?once=26567">置顶 1 小时</a>';
  const withoutSticky =
    '<div class="topic_buttons"><a href="/append/topic/1267040">APPEND</a></div>';

  assert.equal(
    parseStickyHrefFromTopicHtml(withHref, 1267040),
    '/sticky_1hr/topic/1267040?once=26567',
  );
  assert.equal(parseCanStickyFromTopicHtml(withHref, 1267040), true);
  assert.equal(
    parseStickyHrefFromTopicHtml(withJsRedirect, 1267040),
    '/sticky_1hr/topic/1267040?once=26567',
  );
  assert.equal(
    parseStickyHrefFromTopicHtml(withFullUrl, 1267040),
    '/sticky_1hr/topic/1267040?once=26567&foo=1',
  );
  assert.equal(parseStickyHrefFromTopicHtml(withOtherTopic, 1267040), undefined);
  assert.equal(parseCanStickyFromTopicHtml(withOtherTopic, 1267040), false);
  assert.equal(parseCanStickyFromTopicHtml(withoutSticky, 1267040), false);
});

test('web.topics.sticky uses fast path with onceOverride and succeeds on topic redirect', async () => {
  const afterStickyHtml = `
    <html><body>
      <a href="/signout">登出</a>
      <div class="message">主题已置顶 1 小时</div>
      <form method="post" action="/t/1267040"><input type="hidden" name="once" value="26568" /></form>
    </body></html>
  `;
  responses.push(htmlResponse(afterStickyHtml, 'https://www.v2ex.com/t/1267040'));

  const result = await web.topics.sticky(1267040, '26567');

  assert.equal(requests.length, 1);
  assert.equal(requests[0][0], '/sticky_1hr/topic/1267040?once=26567');
  assert.equal(requests[0][1].method, 'GET');
  assert.equal(requests[0][1].headers.Referer, 'https://www.v2ex.com/t/1267040');
  assert.equal(result.canSticky, false);
  assert.equal(result.message, '主题已置顶 1 小时');
});

test('web.topics.sticky succeeds when redirecting to homepage', async () => {
  const homeHtml = `
    <html><body>
      <a href="/signout">登出</a>
      <div class="cell item"><span class="item_title"><a href="/t/1267040">My Topic</a></span></div>
    </body></html>
  `;
  responses.push(htmlResponse(homeHtml, 'https://www.v2ex.com/'));

  const result = await web.topics.sticky(1267040, '26567');

  assert.equal(requests.length, 1);
  assert.equal(requests[0][0], '/sticky_1hr/topic/1267040?once=26567');
  assert.equal(result.canSticky, false);
});

test('web.topics.sticky retries with fresh once when fast path returns topic with sticky link', async () => {
  const staleRedirectHtml = `
    <html><body>
      <a href="/signout">登出</a>
      <a href="/sticky_1hr/topic/1267040?once=77777">置顶 1 小时</a>
    </body></html>
  `;
  const stickiedHtml = `
    <html><body>
      <a href="/signout">登出</a>
      <form method="post" action="/t/1267040"><input type="hidden" name="once" value="77778" /></form>
    </body></html>
  `;
  responses.push(
    htmlResponse(staleRedirectHtml, 'https://www.v2ex.com/t/1267040'),
    htmlResponse(stickiedHtml, 'https://www.v2ex.com/t/1267040'),
  );

  const result = await web.topics.sticky(1267040, '26567');

  assert.equal(requests.length, 2);
  assert.equal(requests[0][0], '/sticky_1hr/topic/1267040?once=26567');
  assert.equal(requests[1][0], '/sticky_1hr/topic/1267040?once=77777');
  assert.equal(result.canSticky, false);
});

test('web.topics.sticky fetches topic page first when no cached once is available', async () => {
  const topicPageHtml = `
    <html><body>
      <a href="/signout">登出</a>
      <a href="/sticky_1hr/topic/1267040?once=99001">置顶 1 小时</a>
    </body></html>
  `;
  const stickiedHtml = `
    <html><body>
      <a href="/signout">登出</a>
      <form method="post" action="/t/1267040"><input type="hidden" name="once" value="99002" /></form>
    </body></html>
  `;
  responses.push(
    htmlResponse(topicPageHtml, 'https://www.v2ex.com/t/1267040'),
    htmlResponse(stickiedHtml, 'https://www.v2ex.com/t/1267040'),
  );

  const result = await web.topics.sticky(1267040);

  assert.equal(requests.length, 2);
  assert.equal(requests[0][0], '/t/1267040');
  assert.equal(requests[1][0], '/sticky_1hr/topic/1267040?once=99001');
  assert.equal(result.canSticky, false);
});

test('web.topics.sticky rejects immediately on non-retryable problem', async () => {
  const problemHtml = `
    <html><body>
      <a href="/signout">登出</a>
      <div class="problem">请解决以下问题：<ul><li>铜币余额不足，无法置顶</li></ul></div>
    </body></html>
  `;
  responses.push(
    htmlResponse(problemHtml, 'https://www.v2ex.com/sticky_1hr/topic/1267040?once=26567'),
  );

  await assert.rejects(
    web.topics.sticky(1267040, '26567'),
    (err) => err.status === 400 && /铜币余额不足/.test(err.message),
  );
  assert.equal(requests.length, 1);
});

test('topics.sticky requires an active web session', async () => {
  configureApiClient({
    token: 'api-token-only',
    webSession: null,
    webSessionExpired: false,
  });

  assert.throws(
    () => topics.sticky(1267040),
    (err) => err.status === 401 && err.code === 'UNAUTHORIZED',
  );
  assert.equal(requests.length, 0);
});
