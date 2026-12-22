// Run with node --test scripts/boost-topic.test.mjs (Node 24).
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
const { parseBoostHrefFromTopicHtml, parseCanBoostFromTopicHtml } =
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

test('parseBoostHrefFromTopicHtml & parseCanBoostFromTopicHtml detect exact topic boost links', () => {
  const withHref =
    '<div class="topic_buttons"><a href="/t/1266760/boost?once=56168" class="tb">放到首页</a></div>';
  const withJsRedirect =
    '<a href="#;" onclick="if (confirm(\'确定？\')) { location.href = \'/t/1266760/boost?once=56168\'; }">放到首页</a>';
  const withFullUrl =
    '<a href="https://www.v2ex.com/t/1266760/boost?once=56168&amp;foo=1">放到首页</a>';
  const withOtherTopic = '<a href="/t/12667601/boost?once=56168">放到首页</a>';
  const withoutBoost = '<div class="topic_buttons"><a href="/append/topic/1266760">APPEND</a></div>';

  assert.equal(parseBoostHrefFromTopicHtml(withHref, 1266760), '/t/1266760/boost?once=56168');
  assert.equal(parseCanBoostFromTopicHtml(withHref, 1266760), true);
  assert.equal(parseBoostHrefFromTopicHtml(withJsRedirect, 1266760), '/t/1266760/boost?once=56168');
  assert.equal(
    parseBoostHrefFromTopicHtml(withFullUrl, 1266760),
    '/t/1266760/boost?once=56168&foo=1',
  );
  assert.equal(parseBoostHrefFromTopicHtml(withOtherTopic, 1266760), undefined);
  assert.equal(parseCanBoostFromTopicHtml(withOtherTopic, 1266760), false);
  assert.equal(parseCanBoostFromTopicHtml(withoutBoost, 1266760), false);
});

test('web.topics.boost uses fast path with onceOverride and succeeds on topic redirect', async () => {
  const afterBoostHtml = `
    <html><body>
      <a href="/signout">登出</a>
      <div class="message">主题已放到首页</div>
      <form method="post" action="/t/1266760"><input type="hidden" name="once" value="56169" /></form>
    </body></html>
  `;
  responses.push(htmlResponse(afterBoostHtml, 'https://www.v2ex.com/t/1266760'));

  const result = await web.topics.boost(1266760, '56168');

  assert.equal(requests.length, 1);
  assert.equal(requests[0][0], '/t/1266760/boost?once=56168');
  assert.equal(requests[0][1].method, 'GET');
  assert.equal(requests[0][1].headers.Referer, 'https://www.v2ex.com/t/1266760');
  assert.equal(result.canBoost, false);
  assert.equal(result.message, '主题已放到首页');
});

test('web.topics.boost succeeds when redirecting to homepage', async () => {
  const homeHtml = `
    <html><body>
      <a href="/signout">登出</a>
      <div class="cell item"><span class="item_title"><a href="/t/1266760">My Topic</a></span></div>
    </body></html>
  `;
  responses.push(htmlResponse(homeHtml, 'https://www.v2ex.com/'));

  const result = await web.topics.boost(1266760, '56168');

  assert.equal(requests.length, 1);
  assert.equal(requests[0][0], '/t/1266760/boost?once=56168');
  assert.equal(result.canBoost, false);
});

test('web.topics.boost retries with fresh once when fast path returns topic with boost link', async () => {
  const staleRedirectHtml = `
    <html><body>
      <a href="/signout">登出</a>
      <a href="/t/1266760/boost?once=77777">放到首页</a>
    </body></html>
  `;
  const boostedHtml = `
    <html><body>
      <a href="/signout">登出</a>
      <form method="post" action="/t/1266760"><input type="hidden" name="once" value="77778" /></form>
    </body></html>
  `;
  responses.push(
    htmlResponse(staleRedirectHtml, 'https://www.v2ex.com/t/1266760'),
    htmlResponse(boostedHtml, 'https://www.v2ex.com/t/1266760'),
  );

  const result = await web.topics.boost(1266760, '56168');

  assert.equal(requests.length, 2);
  assert.equal(requests[0][0], '/t/1266760/boost?once=56168');
  assert.equal(requests[1][0], '/t/1266760/boost?once=77777');
  assert.equal(result.canBoost, false);
});

test('web.topics.boost fetches topic page first when no cached once is available', async () => {
  const topicPageHtml = `
    <html><body>
      <a href="/signout">登出</a>
      <a href="/t/1266760/boost?once=99001">放到首页</a>
    </body></html>
  `;
  const boostedHtml = `
    <html><body>
      <a href="/signout">登出</a>
      <form method="post" action="/t/1266760"><input type="hidden" name="once" value="99002" /></form>
    </body></html>
  `;
  responses.push(
    htmlResponse(topicPageHtml, 'https://www.v2ex.com/t/1266760'),
    htmlResponse(boostedHtml, 'https://www.v2ex.com/t/1266760'),
  );

  const result = await web.topics.boost(1266760);

  assert.equal(requests.length, 2);
  assert.equal(requests[0][0], '/t/1266760');
  assert.equal(requests[1][0], '/t/1266760/boost?once=99001');
  assert.equal(result.canBoost, false);
});

test('web.topics.boost rejects immediately on non-retryable problem', async () => {
  const problemHtml = `
    <html><body>
      <a href="/signout">登出</a>
      <div class="problem">请解决以下问题：<ul><li>铜币余额不足，无法放到首页</li></ul></div>
    </body></html>
  `;
  responses.push(htmlResponse(problemHtml, 'https://www.v2ex.com/t/1266760/boost?once=56168'));

  await assert.rejects(
    web.topics.boost(1266760, '56168'),
    (err) => err.status === 400 && /铜币余额不足/.test(err.message),
  );
  assert.equal(requests.length, 1);
});

test('topics.boost requires an active web session', async () => {
  configureApiClient({
    token: 'api-token-only',
    webSession: null,
    webSessionExpired: false,
  });

  assert.throws(
    () => topics.boost(1266760),
    (err) => err.status === 401 && err.code === 'UNAUTHORIZED',
  );
  assert.equal(requests.length, 0);
});
