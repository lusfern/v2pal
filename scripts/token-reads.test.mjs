// Run with node --test scripts/token-reads.test.mjs (Node 24).
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test, beforeEach, after } from 'node:test';
import { QueryClient } from '@tanstack/react-query';
import { ReadGuard, rateLimitDeadline } from '../src/api/readPolicy.ts';

// Exercise the app's real HTTP and routing logic with no live credentials or network.
const stubs = {
  'react-native': 'export const NativeModules={}, Platform={OS:"ios"}, TurboModuleRegistry={};',
  '@/utils/format': 'export const normalizeAvatarUrl = x => x;',
  '@/api/parsers': 'export const stripHtml=x=>x, parseNotification=x=>x;',
  '@/api/web': 'export const web={topics:{}};',
  '@/widgets/syncHotTopicsWidget':
    'export const syncHotTopicsToWidget=()=>{}, syncLatestTopicsToWidget=()=>{};',
  '@/widgets/syncNodeTopicsWidget': 'export const syncNodeTopicsToWidget=()=>{};',
};
const hooks = registerHooks({
  resolve(name, context, next) {
    if (Object.hasOwn(stubs, name))
      return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(stubs[name]) };
    if (name.startsWith('@/api/'))
      return {
        shortCircuit: true,
        url: new URL('../src/' + name.slice(2) + '.ts', import.meta.url).href,
      };
    return next(name, context);
  },
});
const { configureApiClient } = await import('../src/api/client.ts');
const { topics, nodes, nextReadPage, v2exApi, notifications } = await import('../src/api/api.ts');
hooks.deregister();
const originalFetch = globalThis.fetch;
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
  configureApiClient({
    token: 'fixture-' + ++generation,
    onUnauthorized: () => unauthorized++,
    onRateLimit: (v) => {
      quota = v;
    },
  });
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
test('authorization and missing topics do not trigger public fallback', async () => {
  for (const status of [401, 403, 404]) {
    responses.push(fail(status));
    await assert.rejects(topics.get(42), { status });
  }
  assert.equal(unauthorized, 1);
  assert.equal(requests.length, 3);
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
  const initial = await nodes.topics('test');
  assert.equal(initial.source, 'v1');
  v2exApi.web.topics.byNode = async (name, page) => ({
    items: [...items, topic],
    source: 'web',
    page,
    hasMore: true,
  });
  const next = await nodes.topics('test', nextReadPage(initial));
  assert.deepEqual(
    next.items.map((t) => t.id),
    [42],
  );
  assert.equal(nextReadPage(next).page, 2);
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
  responses.push(ok([]), Response.json([]));
  v2exApi.web.topics.byNode = async () => ({ items: [], source: 'web', page: 1, hasMore: false });
  await assert.rejects(client.fetchInfiniteQuery(options));
  assert.equal(client.getQueryData(options.queryKey), cached);
  client.clear();
});

test('guest and token reads have separate cache keys and guest pagination remains unchanged', async () => {
  const { v2exKeys } = await import('../src/api/queryKeys.ts');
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
test('an empty V2 response is retried using V1, a real empty node is left alone', async () => {
  responses.push(ok(null), Response.json([topic]), ok([]));
  assert.equal((await nodes.topics('test')).source, 'v1');
  assert.deepEqual((await nodes.topics('empty')).items, []);
  assert.equal(requests.length, 3);
});
