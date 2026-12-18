// Run with node --test scripts/append-topic.test.mjs (Node 24).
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
const { web } = await import('../src/api/web.ts');
const { parseAppendTopicFormHtml, parseCanAppendFromTopicHtml } =
  await import('../src/api/parsers.ts');
hooks.deregister();

const originalFetch = globalThis.fetch;
globalThis.__DEV__ = false;

const requests = [];
const responses = [];

beforeEach(() => {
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
  responses.length = 0;
  globalThis.fetch = async (url, init) => {
    requests.push([new URL(url).pathname, init]);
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

test('parseCanAppendFromTopicHtml detects append link for target topic only', () => {
  const withLink =
    '<div class="inner"><a href="/signout">登出</a><a href="/append/topic/12345">APPEND</a></div>';
  const withQueryLink = '<a href="/append/topic/12345?once=99">添加附言</a>';
  const withOtherTopic = '<a href="/append/topic/123456">APPEND</a>';
  const withoutLink = '<div class="inner"><a href="/signout">登出</a></div>';

  assert.equal(parseCanAppendFromTopicHtml(withLink, 12345), true);
  assert.equal(parseCanAppendFromTopicHtml(withQueryLink, 12345), true);
  assert.equal(parseCanAppendFromTopicHtml(withOtherTopic, 12345), false);
  assert.equal(parseCanAppendFromTopicHtml(withoutLink, 12345), false);
});

test('parseAppendTopicFormHtml parses numeric, named, missing syntax, redirected page, and problems', () => {
  const numericHtml = `
    <a href="/signout">登出</a>
    <form method="post" action="/append/topic/100">
      <textarea name="content"></textarea>
      <select name="syntax">
        <option value="0">Default</option>
        <option value="1">Markdown</option>
      </select>
      <input type="hidden" name="once" value="88123" />
    </form>
  `;
  assert.deepEqual(parseAppendTopicFormHtml(numericHtml, 100), {
    hasForm: true,
    once: '88123',
    syntaxFieldMode: 'numeric',
    problem: undefined,
    message: undefined,
  });

  const namedHtml = `
    <form action="/append/topic/101" method="post">
      <select name="syntax">
        <option value="default">Default</option>
        <option value="markdown">Markdown</option>
      </select>
      <input type="hidden" value="99234" name="once" />
    </form>
  `;
  assert.deepEqual(parseAppendTopicFormHtml(namedHtml, 101), {
    hasForm: true,
    once: '99234',
    syntaxFieldMode: 'named',
    problem: undefined,
    message: undefined,
  });

  const noSyntaxHtml = `
    <form action="/append/topic/102" method="post">
      <textarea name="content"></textarea>
      <input type="hidden" name="once" value="77321" />
    </form>
  `;
  assert.deepEqual(parseAppendTopicFormHtml(noSyntaxHtml, 102), {
    hasForm: true,
    once: '77321',
    syntaxFieldMode: 'none',
    problem: undefined,
    message: undefined,
  });

  const redirectedTopicHtml = `
    <a href="/signout">登出</a>
    <div class="problem">请解决以下问题后再继续：<ul><li>每个主题最多添加 3 条附言</li></ul></div>
    <form method="post" action="/t/103">
      <textarea name="content"></textarea>
      <input type="hidden" name="once" value="55555" />
    </form>
  `;
  const parsedRedirect = parseAppendTopicFormHtml(redirectedTopicHtml, 103);
  assert.equal(parsedRedirect.hasForm, false);
  assert.match(parsedRedirect.problem ?? '', /最多添加 3 条附言/);
});

test('web.topics.append fetches form, submits content/once/syntax, and parses returned supplements', async () => {
  const appendFormHtml = `
    <html><body>
      <a href="/signout">登出</a>
      <form method="post" action="/append/topic/555">
        <textarea name="content"></textarea>
        <select name="syntax">
          <option value="0">V2EX</option>
          <option value="1">Markdown</option>
        </select>
        <input type="hidden" name="once" value="424242" />
      </form>
    </body></html>
  `;
  const topicAfterAppendHtml = `
    <html><body>
      <a href="/signout">登出</a>
      <a href="/append/topic/555">APPEND</a>
      <div class="subtle">
        <span class="fade">第 1 条附言 &nbsp;·&nbsp; 2026-12-13 10:40:00 +08:00</span>
        <div class="topic_content">这是追加的附言内容</div>
      </div>
    </body></html>
  `;

  responses.push(
    new Response(appendFormHtml, { status: 200 }),
    new Response(topicAfterAppendHtml, { status: 200 }),
  );

  const result = await web.topics.append(555, {
    content: '  这是追加的附言内容  ',
    syntax: 'markdown',
  });

  assert.equal(requests.length, 2);
  assert.equal(requests[0][0], '/append/topic/555');
  assert.equal(requests[0][1].method, 'GET');
  assert.equal(requests[1][0], '/append/topic/555');
  assert.equal(requests[1][1].method, 'POST');

  const bodyParams = new URLSearchParams(requests[1][1].body);
  assert.equal(bodyParams.get('content'), '这是追加的附言内容');
  assert.equal(bodyParams.get('once'), '424242');
  assert.equal(bodyParams.get('syntax'), '1');

  assert.equal(result.canAppend, true);
  assert.equal(result.supplements.length, 1);
  assert.equal(result.supplements[0].content, '这是追加的附言内容');
});

test('web.topics.append rejects when GET redirects without append form or POST returns problem', async () => {
  const redirectedHtml = `
    <html><body>
      <a href="/signout">登出</a>
      <div class="message">只有主题作者才能添加附言</div>
      <form method="post" action="/t/777">
        <input type="hidden" name="once" value="111" />
      </form>
    </body></html>
  `;
  responses.push(new Response(redirectedHtml, { status: 200 }));

  await assert.rejects(
    web.topics.append(777, { content: 'hello' }),
    (err) => err.status === 400 && /只有主题作者才能添加附言/.test(err.message),
  );
  assert.equal(requests.length, 1);

  const appendFormHtml = `
    <html><body>
      <a href="/signout">登出</a>
      <form method="post" action="/append/topic/778">
        <input type="hidden" name="once" value="222" />
      </form>
    </body></html>
  `;
  const postProblemHtml = `
    <html><body>
      <a href="/signout">登出</a>
      <div class="problem">请解决以下问题：<ul><li>铜币余额不足</li></ul></div>
      <form method="post" action="/append/topic/778">
        <input type="hidden" name="once" value="223" />
      </form>
    </body></html>
  `;
  responses.push(
    new Response(appendFormHtml, { status: 200 }),
    new Response(postProblemHtml, { status: 200 }),
  );

  await assert.rejects(
    web.topics.append(778, { content: 'hello' }),
    (err) => err.status === 400 && /铜币余额不足/.test(err.message),
  );
  assert.equal(requests.length, 3);
});
