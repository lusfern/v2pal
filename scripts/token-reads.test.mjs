// Run with node --test scripts/token-reads.test.mjs (Node 24).
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test, beforeEach, after } from 'node:test';
import { setImmediate as flush } from 'node:timers/promises';
import {
  InfiniteQueryObserver,
  onlineManager,
  QueryClient,
  QueryObserver,
} from '@tanstack/react-query';
import { ReadGuard, rateLimitDeadline } from '../src/api/readPolicy.ts';

// Exercise the app's real HTTP and routing logic with no live credentials or network.
const trFiles = new Map();
globalThis.__TR_FS__ = trFiles;

const stubs = {
  'react-native': 'export const NativeModules={}, Platform={OS:"ios"}, TurboModuleRegistry={};',
  'expo-file-system': `
    export const Paths = { cache: { uri: 'file:///cache' } };
    export class File {
      constructor(...parts) {
        this.uri = parts.map((p) => (typeof p === 'string' ? p : p?.uri || '')).join('/');
      }
      get exists() { return globalThis.__TR_FS__.has(this.uri); }
      async text() { return globalThis.__TR_FS__.get(this.uri) ?? ''; }
      async write(content) { globalThis.__TR_FS__.set(this.uri, String(content)); }
      delete() { globalThis.__TR_FS__.delete(this.uri); }
    }
  `,
  '@/utils/format': 'export const normalizeAvatarUrl = x => x;',
  '@/services/backgroundNotifications': 'export const recordSeenHotTopics=()=>{};',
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
    if (Object.hasOwn(stubs, name))
      return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(stubs[name]) };
    if (name.startsWith('@/api/') || name === '@/utils/allNodesCache')
      return {
        shortCircuit: true,
        url: new URL('../src/' + name.slice(2) + '.ts', import.meta.url).href,
      };
    return next(name, context);
  },
});
const { configureApiClient, shouldRetryQuery } = await import('../src/api/client.ts');
const { resetAllNodesCacheForTests } = await import('../src/utils/allNodesCache.ts');
const { topics, nodes, nextReadPage, v2exApi, notifications } = await import('../src/api/api.ts');
const { parseTopicSupplementsHtml } = await import('../src/api/parsers.ts');
const {
  prefetchTopic,
  topicOptions,
  replyOptions,
  feedOptions,
  hotWebOptions,
  nodeDetailOptions,
  nodeTopicsOptions,
} = await import('../src/api/readingQueries.ts');
const { v2exKeys } = await import('../src/api/queryKeys.ts');
const { prefetchAdjacentFeeds } = await import('../src/api/feedPrefetch.ts');
hooks.deregister();
const originalFetch = globalThis.fetch;
const originalWebTopics = { ...v2exApi.web.topics };
globalThis.__DEV__ = false;
const requests = [];
const responses = [];
const topic = { id: 42, title: 'Example', replies: 1, created: 1 };
const ok = (result) => Response.json({ success: true, result });
const fail = (status) => new Response('', { status });
let generation = 0;
let unauthorized = 0;
let quota;
beforeEach(() => {
  trFiles.clear();
  resetAllNodesCacheForTests();
  configureApiClient({
    token: 'fixture-' + ++generation,
    onUnauthorized: () => unauthorized++,
    onRateLimit: (v) => {
      quota = v;
    },
  });
  Object.assign(v2exApi.web.topics, originalWebTopics);
  requests.length = responses.length = unauthorized = 0;
  quota = null;
  globalThis.fetch = async (url, init) => {
    requests.push([new URL(url).pathname, init]);
    const response = responses.shift();
    assert(response, 'Unexpected request');
    if (response instanceof Error) throw response;
    return response;
  };
});
after(() => {
  globalThis.fetch = originalFetch;
  delete globalThis.__DEV__;
});

test('node list keeps searchable titles and skips rows without a usable node name', async () => {
  responses.push(Response.json([
    null,
    { name: '  ' },
    { name: 'apple', title: null, topics: 5 },
    { name: 'tech', topics: 10, parent_node_name: 123 },
    { name: 'qna', title: '问与答', topics: 1, parent_node_name: 'life' },
  ]));
  const list = await nodes.list();
  assert.deepEqual(list.map((node) => node.title.toLowerCase()), ['tech', 'apple', '问与答']);
  assert.equal(list[0].parentNodeName, undefined);
  assert.equal(list[2].parentNodeName, 'life');
});

test('429 obeys server cooldown, V1 does not inherit Authorization or overwrite V2 quota', async () => {
  responses.push(
    new Response('', {
      status: 429,
      headers: { 'Retry-After': '60', 'X-Rate-Limit-Limit': '120', 'X-Rate-Limit-Remaining': '0' },
    }),
    Response.json([topic], {
      headers: { 'X-Rate-Limit-Limit': '40', 'X-Rate-Limit-Remaining': '22' },
    }),
    Response.json([topic]),
  );
  assert.equal((await topics.get(42)).id, 42);
  await topics.get(42);
  assert.deepEqual(
    requests.map(([p]) => p),
    ['/api/v2/topics/42', '/api/topics/show.json', '/api/topics/show.json'],
  );
  assert.equal(requests[1][1].headers.Authorization, undefined);
  assert.equal(quota.remaining, 0);
  await assert.rejects(notifications.list(), { status: 429 });
  assert.equal(requests.length, 3);
  configureApiClient({ token: 'changed' });
  responses.push(ok(topic));
  await topics.get(42);
  assert.equal(requests.at(-1)[0], '/api/v2/topics/42');
});
test('Reset and Retry-After deadlines and recovery after temporary suspension', () => {
  const now = 1700000000000;
  assert.equal(
    rateLimitDeadline(
      new Headers({ 'X-Rate-Limit-Reset': '1700000120', 'Retry-After': '30' }),
      now,
    ),
    now + 120000,
  );
  assert.equal(
    rateLimitDeadline(new Headers({ 'Retry-After': new Date(now + 10000).toUTCString() }), now),
    now + 10000,
  );
  const guard = new ReadGuard();
  guard.failure(now);
  guard.success();
  guard.failure(now);
  guard.failure(now);
  assert.equal(guard.suspended(now), false);
  guard.failure(now);
  assert.equal(guard.suspended(now + 29999), true);
  assert.equal(guard.suspended(now + 30000), false);
});
test('timeout, 503 and broken JSON fall back; after three failures public reads skip V2', async () => {
  for (const failure of [new DOMException('timeout', 'AbortError'), fail(503), new Response('{')]) {
    responses.push(failure, Response.json([topic]));
    assert.equal((await topics.get(42)).title, 'Example');
  }
  responses.push(Response.json({ name: 'test', title: 'Test' }));
  await nodes.get('test');
  assert.equal(requests.at(-1)[0], '/api/nodes/show.json');
});
test('authorization errors do not trigger public fallback; missing topic falls back to V1 while missing node does not', async () => {
  for (const status of [401, 403]) {
    responses.push(fail(status));
    await assert.rejects(topics.get(42), { status });
  }
  responses.push(fail(404));
  await assert.rejects(nodes.get('missing'), { status: 404 });
  assert.equal(unauthorized, 1);
  assert.equal(requests.length, 3);

  responses.push(fail(404), Response.json([topic]));
  assert.equal((await topics.get(42)).id, 42);
  assert.deepEqual(
    requests.slice(-2).map(([p]) => p),
    ['/api/v2/topics/42', '/api/topics/show.json'],
  );
});
test('a stale 401 cannot sign out a different Token', async () => {
  responses.push(fail(401));
  const stale = topics.get(42);
  configureApiClient({ token: 'new-login' });
  await assert.rejects(stale, { status: 401 });
  assert.equal(unauthorized, 0);
});
test('no duplicate POST after transport failure', async () => {
  responses.push(fail(503));
  await assert.rejects(topics.reply(42, 'text'), { status: 503 });
  assert.equal(requests.length, 1);
  assert.equal(requests[0][1].method, 'POST');
});
test('a real zero-reply topic stays empty; missing known replies use V1 then HTML', async () => {
  responses.push(ok([]));
  assert.equal((await topics.replies(42)).items.length, 0);
  assert.equal(requests.length, 1);
  responses.push(ok([]), Response.json([]));
  v2exApi.web.topics.replies = async (id, page) => ({
    items: [{ id: page }],
    source: 'web',
    hasMore: true,
    page,
  });
  const first = await topics.replies(42, 1, () => true);
  assert.equal(first.source, 'web');
  assert.equal((await topics.replies(42, nextReadPage(first))).page, 2);
  assert.equal(requests.length, 3);
});
test('V1 to HTML pagination keeps extra page-one topics and skips duplicates', async () => {
  const items = Array.from({ length: 10 }, (_, i) => ({ ...topic, id: i + 1 }));
  responses.push(fail(500), Response.json(items));
  const initial = await topics.latest();
  assert.equal(initial.source, 'v1');
  v2exApi.web.topics.recent = async (page) => ({
    items: [...items, topic],
    source: 'web',
    page,
    hasMore: true,
  });
  const next = await topics.latest(nextReadPage(initial));
  assert.deepEqual(
    next.items.map((t) => t.id),
    [42],
  );
  assert.equal(nextReadPage(next).page, 2);
});
test('guest node pagination uses web directly without calling V1 API', async () => {
  configureApiClient({ token: null });
  const items = Array.from({ length: 20 }, (_, i) => ({ ...topic, id: i + 1 }));
  v2exApi.web.topics.byNode = async (name, page) => ({
    items: page === 1 ? items : [topic],
    source: 'web',
    page,
    hasMore: page === 1,
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const result = await client.fetchInfiniteQuery({
    ...nodeTopicsOptions('qna', { hasToken: false, accountKey: 'guest' }),
    pages: 2,
  });
  assert.deepEqual(result.pages.flatMap((p) => p.items.map((t) => t.id)), [...items, topic].map((t) => t.id));
  assert.equal(requests.length, 0);
  client.clear();
});
test('failed refresh preserves cached data, V2 page 2 never silently switches source', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  const options = {
    queryKey: ['test'],
    queryFn: ({ pageParam }) => nodes.topics('test', pageParam, true),
    initialPageParam: 1,
    getNextPageParam: nextReadPage,
  };
  responses.push(ok(Array.from({ length: 20 }, (_, i) => ({ ...topic, id: i + 1 }))));
  const cached = await client.fetchInfiniteQuery(options);
  responses.push(fail(503));
  await assert.rejects(nodes.topics('test', nextReadPage(cached.pages[0])), { status: 503 });
  assert.equal(requests.length, 2);
  responses.push(ok([]));
  v2exApi.web.topics.byNode = async () => ({ items: [], source: 'web', page: 1, hasMore: false });
  await assert.rejects(client.fetchInfiniteQuery(options));
  assert.equal(client.getQueryData(options.queryKey), cached);
  client.clear();
});

test('guest and token reads have separate cache keys and guest pagination remains unchanged', async () => {
  assert.notDeepEqual(v2exKeys.topic(42, true, 'user:a'), v2exKeys.topic(42, true, 'user:b'));
  assert.notDeepEqual(
    v2exKeys.topicReplies(42, true, 'user:a'),
    v2exKeys.topicReplies(42, false, 'user:a'),
  );
  configureApiClient({ token: null });
  responses.push(Response.json([topic]));
  const page = await topics.latest();
  assert.equal(requests[0][0], '/api/topics/latest.json');
  assert.deepEqual(nextReadPage(page, false), { source: 'web', page: 2 });
});
test('an empty V2 response is retried using Web, a real empty node is left alone', async () => {
  responses.push(ok(null), ok([]));
  v2exApi.web.topics.byNode = async () => ({
    items: [topic],
    source: 'web',
    page: 1,
    hasMore: false,
  });
  assert.equal((await nodes.topics('test')).source, 'web');
  assert.deepEqual((await nodes.topics('empty')).items, []);
  assert.equal(requests.length, 2);
});

test('token node topics request edge.v2ex.com to include member avatar and username while other V2 endpoints stay on www.v2ex.com', async () => {
  const seenUrls = [];
  globalThis.fetch = async (url) => {
    seenUrls.push(String(url));
    const response = responses.shift();
    assert(response, 'Unexpected request');
    return response;
  };
  responses.push(
    ok([
      {
        ...topic,
        member: {
          id: 510131,
          username: 'alice',
          avatar: 'https://cdn.v2ex.com/avatar/01d5/38d4/510131_xxxlarge.png',
          pro: 1,
          pro_tier: 2,
        },
      },
    ]),
    ok([topic]),
    ok({ name: 'python', title: 'Python' }),
  );

  const page1 = await nodes.topics('python', 1);
  assert.equal(page1.source, 'v2');
  assert.equal(page1.items[0].member?.username, 'alice');
  assert.equal(
    page1.items[0].member?.avatar,
    'https://cdn.v2ex.com/avatar/01d5/38d4/510131_xxxlarge.png',
  );
  assert.equal(page1.items[0].member?.isPro, true);
  assert.equal(page1.items[0].member?.proTier, 2);

  await nodes.topics('python', { source: 'v2', page: 2 });
  await nodes.get('python');

  assert.deepEqual(seenUrls, [
    'https://edge.v2ex.com/api/v2/nodes/python/topics?p=1',
    'https://edge.v2ex.com/api/v2/nodes/python/topics?p=2',
    'https://www.v2ex.com/api/v2/nodes/python',
  ]);
});

test('Token first page runs V2, V1, then Web serially with 2s / 2s / 4s timeouts', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  globalThis.fetch = (url, { signal }) =>
    new Promise((_, reject) => {
      requests.push(new URL(url).pathname);
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
  globalThis.XMLHttpRequest = class {
    open(method, url) {
      this.path = new URL(url).pathname;
    }
    setRequestHeader() {}
    send() {
      requests.push(this.path);
      setTimeout(() => this.ontimeout(), this.timeout);
    }
  };
  t.after(() => delete globalThis.XMLHttpRequest);

  const result = assert.rejects(topics.latest(), {
    code: 'NETWORK_ERROR',
    fallbackExhausted: true,
  });
  for (const [index, path] of [
    '/api/v2/topics/latest',
    '/api/topics/latest.json',
    '/recent',
  ].entries()) {
    t.mock.timers.tick(index === 2 ? 3999 : 1999);
    await flush();
    assert.equal(requests.length, index + 1);
    assert.equal(requests[index], path);
    t.mock.timers.tick(1);
    await flush();
  }
  await result;
});

test('immediate failures switch sources without waiting and leave pinned Web pages at 12s', async (t) => {
  const webCalls = [];
  globalThis.XMLHttpRequest = class {
    open(method, url) {
      this.url = url;
    }
    setRequestHeader() {}
    getResponseHeader() {
      return 'text/html';
    }
    send() {
      webCalls.push([new URL(this.url).pathname, this.timeout]);
      this.status = 200;
      this.responseText =
        '<div class="cell item"><span class="item_title"><a href="/t/42">Example</a></span></div>';
      this.onload();
    }
  };
  t.after(() => delete globalThis.XMLHttpRequest);
  responses.push(fail(503), fail(502), fail(503));
  assert.equal((await nodes.topics('test')).items[0].id, 42);
  await topics.replies(42);
  await topics.latest({ source: 'web', page: 2 });
  assert.deepEqual(webCalls, [
    ['/go/test', 4000],
    ['/t/42', 4000],
    ['/recent', 12000],
  ]);
});

test('detail fallbacks use 2s, while pagination, private calls, writes and guests keep their limits', async (t) => {
  const timers = t.mock.method(globalThis, 'setTimeout');
  responses.push(
    fail(503),
    Response.json([topic]),
    fail(503),
    Response.json({ name: 'test', title: 'Test' }),
  );
  await topics.get(42);
  await nodes.get('test');
  responses.push(ok([]), ok([]), ok([]), ok({}), ok([]), fail(503));
  await topics.latest({ source: 'v2', page: 2 });
  await nodes.topics('test', 2);
  await topics.replies(42, 2);
  await v2exApi.auth.tokenInfo();
  await notifications.list();
  await assert.rejects(topics.reply(42, 'text'), { status: 503, fallbackExhausted: false });
  configureApiClient({ token: null });
  responses.push(Response.json([topic]), Response.json([]));
  await topics.get(42);
  await topics.replies(42);
  assert.deepEqual(
    timers.mock.calls.map((c) => c.arguments[1]),
    [2000, 2000, 2000, 2000, 5000, 5000, 5000, 12000, 12000, 12000, 12000, 4500],
  );
});

test('stale cache remains visible during a failed background refresh without replaying the chain', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
  const queryKey = ['cached-topic', 42];
  client.setQueryData(queryKey, topic);
  responses.push(fail(503), fail(502));
  const observer = new QueryObserver(client, {
    queryKey,
    queryFn: () => topics.get(42),
    retry: shouldRetryQuery,
    retryDelay: 0,
  });
  const unsubscribe = observer.subscribe(() => {});
  try {
    assert.equal(observer.getCurrentResult().data, topic);
    assert.equal(observer.getCurrentResult().isRefetching, true);
    await flush();
    assert.equal(observer.getCurrentResult().error.fallbackExhausted, true);
    assert.equal(observer.getCurrentResult().data, topic);
    assert.equal(requests.length, 2);
  } finally {
    unsubscribe();
    client.clear();
  }
});

test('only exhausted Token fallbacks suppress ordinary server-error retries', async () => {
  responses.push(fail(503), new Response('{'), fail(503));
  await assert.rejects(topics.get(42), (error) => !shouldRetryQuery(0, error));
  await assert.rejects(
    topics.latest(2),
    (error) => shouldRetryQuery(0, error) && !shouldRetryQuery(1, error),
  );
  configureApiClient({ token: null });
  responses.push(fail(503));
  await assert.rejects(topics.get(42), (error) => shouldRetryQuery(0, error));
});

test('Web 登录从已有的主题操作请求读取多条附言，保留图片和 Markdown 嵌套内容', async (t) => {
  configureApiClient({ token: null, webSession: { username: 'example' } });
  t.after(() => {
    configureApiClient({ webSession: null });
    delete globalThis.XMLHttpRequest;
  });
  const image = '<img src="https://example.org/pic.jpg">';
  const first = '<div class="markdown_body"><p>A &amp; B</p><div>第二段</div></div><br>结尾';
  globalThis.XMLHttpRequest = class {
    open(method, url) {
      requests.push([new URL(url).pathname]);
    }
    setRequestHeader() {}
    getResponseHeader() {
      return 'text/html';
    }
    send() {
      this.status = 200;
      this.responseText = `
        <div class="topic_content">正文</div>
        <div class="subtle">
          <span class="fade">第 1 条附言 &nbsp;·&nbsp;
            <span title="2026-03-01 12:34:56 +08:00">1 小时前</span>
          </span>
          <div class="sep5"></div>
          <div class="topic_content">${first}</div>
        </div>
        <div class='subtle extra'><span>第 2 条附言 · 5 分钟前</span>
          <div class='topic_content'>${image}</div>
        </div>
        <a href="/unfavorite/topic/42">取消收藏</a>
        <div id="r_123"><div class="reply_content">回复</div></div>`;
      this.onload();
    }
  };
  responses.push(Response.json([topic]));
  const [detail, state] = await Promise.all([topics.get(42), topics.actionState(42)]);
  assert.equal(detail.supplements, undefined);
  assert.equal(state.isCollected, true);
  assert.equal(state.supplements.length, 2);
  assert.equal(state.supplements[0].content, 'A & B\n第二段\n结尾');
  assert.equal(state.supplements[0].content_rendered, first);
  assert.equal(state.supplements[0].created, Date.parse('2026-03-01T04:34:56Z') / 1000);
  assert.equal(state.supplements[1].content_rendered, image);
  assert.equal(state.supplements[1].createdText, '5 分钟前');
  assert.deepEqual(
    requests.map(([path]) => path),
    ['/api/topics/show.json', '/t/42'],
  );
});

test('正文、空附言、其他提示框和回复不会被误识别为附言', () => {
  assert.deepEqual(
    parseTopicSupplementsHtml(`
    <div class="subtle">旧帖提示</div>
    <div class="topic_content">正文提到第 1 条附言</div>
    <div class="subtle"><div class="topic_content"><br /></div></div>
    <div id="r_1"><div class="reply_content">回复</div></div>
  `),
    [],
  );
});

test('Token 详情保留接口原始附言且不额外请求网页', async () => {
  const supplements = [{ id: 99, created: 123, content: '原始附言' }];
  responses.push(ok({ ...topic, supplements }));
  assert.deepEqual((await topics.get(42)).supplements, supplements);
  assert.equal(requests.length, 1);
});

const scope = { hasToken: true, accountKey: 'user:example' };
const tabs = [
  { key: 'latest', type: 'latest' },
  { key: 'tab:all', type: 'tab' },
  { key: 'hot', type: 'hot' },
  { key: 'tab:tech', type: 'tab' },
];
const page = { items: [topic], page: 1, hasMore: true, source: 'v2' };

test('点击节点立即缓存列表信息，详情共用一次请求，重开保留完整数据', async (t) => {
  const client = new QueryClient();
  t.after(() => client.clear());
  const node = { name: 'python', title: 'Python', avatar: 'py.png', header: '列表描述', topics: 12 };
  const slow = Promise.withResolvers();
  responses.push(slow.promise);
  const opening = client.query(nodeDetailOptions(client, node, scope));
  const detail = nodeDetailOptions(client, node.name, scope);
  assert.deepEqual(client.getQueryData(detail.queryKey), node);
  const observer = new QueryObserver(client, detail);
  t.after(observer.subscribe(() => {}));
  assert.deepEqual(observer.getCurrentResult().data, node);
  assert.equal(observer.getCurrentResult().isRefetching, true);
  assert.equal(client.getQueryData(v2exKeys.nodeDetail(node.name, true, 'user:other')), undefined);
  assert.equal(client.getQueryData(v2exKeys.nodeDetail(node.name, false, scope.accountKey)), undefined);
  slow.resolve(ok({ ...node, header: '最新描述', stars: 50 }));
  await opening;
  assert.equal(observer.getCurrentResult().data.header, '最新描述');
  const reopened = await client.query(nodeDetailOptions(client, node, scope));
  assert.equal(reopened.stars, 50);
  assert.deepEqual(requests.map(([path]) => path), ['/api/v2/nodes/python']);
});

test('按名称打开时复用全站或收藏节点，分屏切换和请求失败时保留对应节点', async (t) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  t.after(() => client.clear());
  const python = { name: 'python', title: 'Python', header: '描述' };
  const rust = { name: 'rust', title: 'Rust', avatar: 'rust.png' };
  client.setQueryData(v2exKeys.allNodes(), [python]);
  client.setQueryData(v2exKeys.favoriteNodes(), [rust]);
  const webScope = { ...scope, webUsername: 'example' };
  const slow = Promise.withResolvers();
  responses.push(slow.promise, fail(404));
  const observer = new QueryObserver(client, nodeDetailOptions(client, 'Python', webScope));
  t.after(observer.subscribe(() => {}));
  assert.deepEqual(observer.getCurrentResult().data, python);
  observer.setOptions(nodeDetailOptions(client, 'rust', webScope));
  assert.deepEqual(observer.getCurrentResult().data, rust);
  slow.resolve(ok({ ...python, stars: 45 }));
  await flush();
  assert.equal(observer.getCurrentResult().isRefetchError, true);
  assert.deepEqual(observer.getCurrentResult().data, rust);
  const guest = { hasToken: false, accountKey: 'guest' };
  const uncached = new QueryObserver(client, nodeDetailOptions(client, 'rust', guest));
  assert.equal(uncached.getCurrentResult().data, undefined);
  assert.equal(uncached.getCurrentResult().isPending, true);
});

test('点击与详情页复用请求，摘要不替代正式详情，切帖和切账号隔离', async (t) => {
  const client = new QueryClient();
  t.after(() => client.clear());
  responses.push(ok({ ...topic, content: '完整正文' }), ok([{ id: 1, content: 'reply' }]));
  prefetchTopic(client, topic, scope);
  prefetchTopic(client, topic, scope);
  const detail = topicOptions(client, topic.id, scope);
  const observer = new QueryObserver(client, detail);
  const replies = new InfiniteQueryObserver(client, replyOptions(topic.id, scope));
  t.after(observer.subscribe(() => {}));
  t.after(replies.subscribe(() => {}));
  assert.equal(observer.getCurrentResult().isPlaceholderData, true);
  assert.equal(observer.getCurrentResult().data.title, topic.title);
  assert.equal(client.getQueryData(detail.queryKey), undefined);
  assert.equal(topicOptions(client, 43, scope).placeholderData(), undefined);
  assert.equal(
    topicOptions(client, 42, { ...scope, accountKey: 'user:other' }).placeholderData(),
    undefined,
  );
  await flush();
  assert.equal(observer.getCurrentResult().isPlaceholderData, false);
  assert.equal(observer.getCurrentResult().data.content, '完整正文');
  assert.equal(replies.getCurrentResult().data.pages[0].items.length, 1);
  prefetchTopic(client, topic, scope);
  assert.deepEqual(
    requests.map(([path]) => path),
    ['/api/v2/topics/42', '/api/v2/topics/42/replies'],
  );
});

test('快速切换分屏主题时旧请求迟到不会覆盖新主题，失败后可重试', async (t) => {
  const client = new QueryClient();
  t.after(() => client.clear());
  const slow = Promise.withResolvers();
  responses.push(slow.promise, ok([{ id: 1 }]), fail(404), ok([]));
  prefetchTopic(client, topic, scope);
  const observer = new QueryObserver(client, topicOptions(client, 42, scope));
  t.after(observer.subscribe(() => {}));
  const next = { ...topic, id: 43, title: 'Next' };
  prefetchTopic(client, next, scope);
  observer.setOptions(topicOptions(client, 43, scope));
  assert.equal(observer.getCurrentResult().data.title, 'Next');
  slow.resolve(ok(topic));
  await flush();
  assert.equal(observer.getCurrentResult().isError, true);
  assert.equal(observer.getCurrentResult().data, undefined);
  responses.push(ok(next));
  assert.equal((await observer.refetch()).data.id, 43);
});

test('已加载多页的回复与相邻列表不被首屏预取截断', async (t) => {
  const client = new QueryClient();
  t.after(() => client.clear());
  const stale = { updatedAt: 1 };
  const multi = { pages: [page, { ...page, page: 2 }], pageParams: [1, 2] };
  const repliesKey = replyOptions(42, scope).queryKey;
  const feedKey = feedOptions('latest', scope).queryKey;
  client.setQueryData(topicOptions(client, 42, scope).queryKey, topic);
  client.setQueryData(repliesKey, multi, stale);
  client.setQueryData(feedKey, multi, stale);
  prefetchTopic(client, 42, scope);
  await prefetchAdjacentFeeds(client, tabs.slice(0, 2), 'tab:all', scope, undefined, () => true);
  assert.equal(requests.length, 0);
  assert.equal(client.getQueryData(repliesKey).pages.length, 2);
  assert.equal(client.getQueryData(feedKey).pages.length, 2);
});

test('相邻标签按顺序加载最热双来源和最新，重复触发不重复请求', async (t) => {
  const client = new QueryClient();
  t.after(() => client.clear());
  const hold = Promise.withResolvers();
  const hot = t.mock.method(topics, 'hot', () => hold.promise);
  const web = t.mock.method(topics, 'hotWeb', async () => page);
  const feed = t.mock.method(topics, 'feed', async () => page);
  const run = () => prefetchAdjacentFeeds(client, tabs, 'tab:all', scope, undefined, () => true);
  const first = run();
  const second = run();
  await flush();
  assert.equal(hot.mock.callCount(), 1);
  assert.equal(web.mock.callCount() + feed.mock.callCount(), 0);
  hold.resolve(page);
  await Promise.all([first, second]);
  assert.equal(hot.mock.callCount(), 1);
  assert.equal(web.mock.callCount(), 1);
  assert.equal(feed.mock.callCount(), 1);
  assert.deepEqual(feed.mock.calls[0].arguments, ['latest', 1, false]);
  assert.equal(client.getQueryData(hotWebOptions('other').queryKey), undefined);
  assert.equal(client.getQueryData(feedOptions('latest', scope).queryKey).pages.length, 1);
});

test('失焦、离线、登录态切换或 429 时停止相邻预取，不重试失败请求', async (t) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: true, retryDelay: 0 } } });
  t.after(() => {
    client.clear();
    onlineManager.setOnline(true);
  });
  const run = (active = true, username) =>
    prefetchAdjacentFeeds(client, tabs, 'tab:all', scope, username, () => active);
  onlineManager.setOnline(false);
  prefetchTopic(client, topic, scope);
  await run();
  onlineManager.setOnline(true);
  await run(false);
  await run(true, 'old-user');
  assert.equal(requests.length, 0);
  responses.push(fail(429));
  await run();
  await run();
  assert.deepEqual(
    requests.map(([path]) => path),
    ['/api/topics/hot.json'],
  );
});
