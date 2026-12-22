// Run with node --test scripts/fade-topic.test.mjs (Node 24).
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
const { parseCanFadeFromTopicHtml, parseFadeHrefFromTopicHtml } =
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
      username: 'regular_author',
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

test('parseFadeHrefFromTopicHtml & parseCanFadeFromTopicHtml detect exact topic fade links', () => {
  const withHref =
    '<div class="topic_buttons"><a href="/fade/topic/1266760?once=63394" class="tb">FADE</a></div>';
  const withJsRedirect =
    '<a href="#;" onclick="if (confirm(\'确定？\')) { location.href = \'/fade/topic/1266760?once=63394\'; }">下沉</a>';
  const withFullUrl =
    '<a href="https://www.v2ex.com/fade/topic/1266760?once=63394&amp;foo=1">下沉</a>';
  const withOtherTopic = '<a href="/fade/topic/12667601?once=63394">下沉</a>';
  const withoutFade = '<div class="topic_buttons"><a href="/append/topic/1266760">APPEND</a></div>';

  assert.equal(parseFadeHrefFromTopicHtml(withHref, 1266760), '/fade/topic/1266760?once=63394');
  assert.equal(parseCanFadeFromTopicHtml(withHref, 1266760), true);
  assert.equal(
    parseFadeHrefFromTopicHtml(withJsRedirect, 1266760),
    '/fade/topic/1266760?once=63394',
  );
  assert.equal(
    parseFadeHrefFromTopicHtml(withFullUrl, 1266760),
    '/fade/topic/1266760?once=63394&foo=1',
  );
  assert.equal(parseFadeHrefFromTopicHtml(withOtherTopic, 1266760), undefined);
  assert.equal(parseCanFadeFromTopicHtml(withOtherTopic, 1266760), false);
  assert.equal(parseCanFadeFromTopicHtml(withoutFade, 1266760), false);
});

test('web.topics.fade uses fast path with onceOverride and succeeds on topic redirect', async () => {
  const afterFadeHtml = `
    <html><body>
      <a href="/signout">登出</a>
      <div class="message">主题已下沉</div>
      <form method="post" action="/t/1266760"><input type="hidden" name="once" value="63395" /></form>
    </body></html>
  `;
  responses.push(htmlResponse(afterFadeHtml, 'https://www.v2ex.com/t/1266760'));

  const result = await web.topics.fade(1266760, '63394');

  assert.equal(requests.length, 1);
  assert.equal(requests[0][0], '/fade/topic/1266760?once=63394');
  assert.equal(requests[0][1].method, 'GET');
  assert.equal(requests[0][1].headers.Referer, 'https://www.v2ex.com/t/1266760');
  assert.equal(result.canFade, false);
  assert.equal(result.message, '主题已下沉');
});

test('web.topics.fade does not double-fade when server returns success message alongside fade link', async () => {
  const afterFadeHtmlWithLink = `
    <html><body>
      <a href="/signout">登出</a>
      <div class="message">主题已下沉 10 天</div>
      <a href="/fade/topic/1266760?once=63395">FADE</a>
    </body></html>
  `;
  responses.push(htmlResponse(afterFadeHtmlWithLink, 'https://www.v2ex.com/t/1266760'));

  const result = await web.topics.fade(1266760, '63394');

  assert.equal(requests.length, 1);
  assert.equal(requests[0][0], '/fade/topic/1266760?once=63394');
  assert.equal(result.canFade, true);
  assert.equal(result.message, '主题已下沉 10 天');
});

test('web.topics.fade retries with fresh once when fast path silently redirects with fade link', async () => {
  const staleRedirectHtml = `
    <html><body>
      <a href="/signout">登出</a>
      <a href="/fade/topic/1266760?once=88888">FADE</a>
    </body></html>
  `;
  const fadedHtml = `
    <html><body>
      <a href="/signout">登出</a>
      <form method="post" action="/t/1266760"><input type="hidden" name="once" value="88889" /></form>
    </body></html>
  `;
  responses.push(
    htmlResponse(staleRedirectHtml, 'https://www.v2ex.com/t/1266760'),
    htmlResponse(fadedHtml, 'https://www.v2ex.com/t/1266760'),
  );

  const result = await web.topics.fade(1266760, '63394');

  assert.equal(requests.length, 2);
  assert.equal(requests[0][0], '/fade/topic/1266760?once=63394');
  assert.equal(requests[1][0], '/fade/topic/1266760?once=88888');
  assert.equal(result.canFade, false);
});

test('web.topics.fade fetches topic page first when no cached once is available', async () => {
  const topicPageHtml = `
    <html><body>
      <a href="/signout">登出</a>
      <a href="/fade/topic/1266760?once=99100">FADE</a>
    </body></html>
  `;
  const fadedHtml = `
    <html><body>
      <a href="/signout">登出</a>
      <form method="post" action="/t/1266760"><input type="hidden" name="once" value="99101" /></form>
    </body></html>
  `;
  responses.push(
    htmlResponse(topicPageHtml, 'https://www.v2ex.com/t/1266760'),
    htmlResponse(fadedHtml, 'https://www.v2ex.com/t/1266760'),
  );

  const result = await web.topics.fade(1266760);

  assert.equal(requests.length, 2);
  assert.equal(requests[0][0], '/t/1266760');
  assert.equal(requests[1][0], '/fade/topic/1266760?once=99100');
  assert.equal(result.canFade, false);
});

test('web.topics.fade rejects immediately on non-retryable problem', async () => {
  const problemHtml = `
    <html><body>
      <a href="/signout">登出</a>
      <div class="problem">请解决以下问题：<ul><li>无法对该主题执行下沉操作</li></ul></div>
    </body></html>
  `;
  responses.push(htmlResponse(problemHtml, 'https://www.v2ex.com/fade/topic/1266760?once=63394'));

  await assert.rejects(
    web.topics.fade(1266760, '63394'),
    (err) => err.status === 400 && /无法对该主题执行下沉操作/.test(err.message),
  );
  assert.equal(requests.length, 1);
});

test('topics.fade requires an active web session', () => {
  configureApiClient({
    token: 'api-token-only',
    webSession: null,
    webSessionExpired: false,
  });

  assert.throws(
    () => topics.fade(1266760),
    (err) => err.status === 401 && err.code === 'UNAUTHORIZED',
  );
  assert.equal(requests.length, 0);
});
