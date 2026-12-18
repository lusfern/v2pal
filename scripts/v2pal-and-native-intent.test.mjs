// Run with node --test scripts/v2pal-and-native-intent.test.mjs (Node 24).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { after, beforeEach, test } from 'node:test';
import ts from 'typescript';

const originalV2palHost = process.env.EXPO_PUBLIC_V2PAL_HOST;
process.env.EXPO_PUBLIC_V2PAL_HOST = 'https://api.v2pal.test';

const platformState = { OS: 'ios' };
globalThis.__TEST_PLATFORM__ = platformState;

const stubs = {
  'react-native': `
    export const Platform = globalThis.__TEST_PLATFORM__;
    export const NativeModules = {};
    export const TurboModuleRegistry = { get: () => null };
  `,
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

const { v2pal, clampWeeklyHotPage, clampWeeklyHotLimit } = await import('../src/api/v2pal.ts');
const { V2exApiError } = await import('../src/api/client.ts');
const { WEEKLY_HOT_DEFAULT_LIMIT, WEEKLY_HOT_MAX_LIMIT, WEEKLY_HOT_MAX_PAGE } = await import(
  '../src/api/config.ts'
);
hooks.deregister();

function loadNativeIntent(phantomStub) {
  const { outputText } = ts.transpileModule(
    readFileSync(new URL('../src/app/+native-intent.ts', import.meta.url), 'utf8'),
    {
      fileName: '+native-intent.ts',
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
    },
  );
  const exportsObj = {};
  const fn = new Function('require', 'exports', outputText);
  fn((id) => {
    if (id === '@/services/solana/phantom') {
      return phantomStub;
    }
    throw new Error(`Unexpected require: ${id}`);
  }, exportsObj);
  return exportsObj.redirectSystemPath;
}

const originalFetch = globalThis.fetch;

beforeEach(() => {
  platformState.OS = 'ios';
  globalThis.fetch = originalFetch;
});

after(() => {
  globalThis.fetch = originalFetch;
  if (originalV2palHost === undefined) {
    delete process.env.EXPO_PUBLIC_V2PAL_HOST;
  } else {
    process.env.EXPO_PUBLIC_V2PAL_HOST = originalV2palHost;
  }
});

test('clampWeeklyHotPage and clampWeeklyHotLimit enforce valid bounds', () => {
  assert.equal(clampWeeklyHotPage(Number.NaN), 1);
  assert.equal(clampWeeklyHotPage(-3), 1);
  assert.equal(clampWeeklyHotPage(2.9), 2);
  assert.equal(clampWeeklyHotPage(WEEKLY_HOT_MAX_PAGE + 50), WEEKLY_HOT_MAX_PAGE);

  assert.equal(clampWeeklyHotLimit(Number.POSITIVE_INFINITY), WEEKLY_HOT_DEFAULT_LIMIT);
  assert.equal(clampWeeklyHotLimit(0), 1);
  assert.equal(clampWeeklyHotLimit(7.8), 7);
  assert.equal(clampWeeklyHotLimit(WEEKLY_HOT_MAX_LIMIT + 99), WEEKLY_HOT_MAX_LIMIT);
});

test('v2pal.hot.weekly sends no-store GET, normalizes items, and enforces platform image URL policy', async () => {
  const seenRequests = [];
  globalThis.fetch = async (url, init) => {
    seenRequests.push({ url, init });
    return new Response(
      JSON.stringify({
        period: 'weekly',
        window_days: 7,
        sort: 'replies',
        page: 2,
        limit: 10,
        has_more: true,
        next_page: 3,
        topics: [
          {
            id: 901,
            title: 'Valid HTTPS ready poster',
            status: 'ready',
            image_url: 'https://cdn.example/poster.png',
            thumbhash: '  1SgKE4IGpVlkl2iICWKcAsY=  ',
            content: '  body text  ',
            author: 'alice',
            avatar: '//cdn.v2ex.com/avatar/a.png',
            topic_created_at: '2026-12-01T00:00:00.000Z',
            replies: 42,
            node: { name: 'ios', title: 'iOS' },
          },
          {
            id: 902,
            title: 'HTTP poster + pending image',
            status: 'ready',
            image_url: 'http://cdn.example/insecure.png',
            thumbhash: '1SgKE4IGpVlkl2iICWKcAsY=',
            replies: null,
          },
          {
            id: 903,
            title: 'Non-ready poster status dropped',
            status: 'pending',
            image_url: 'https://cdn.example/not-ready.png',
            thumbhash: '1SgKE4IGpVlkl2iICWKcAsY=',
          },
          {
            // Missing numeric id -> filtered out
            title: 'Malformed entry',
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  };

  const iosPage = await v2pal.hot.weekly(2, 10);
  assert.equal(seenRequests.length, 1);
  assert.equal(seenRequests[0].url, 'https://api.v2pal.test/api/hot/random?page=2&limit=10');
  assert.equal(seenRequests[0].init.method, 'GET');
  assert.equal(seenRequests[0].init.credentials, 'omit');
  assert.equal(seenRequests[0].init.headers['Cache-Control'], 'no-cache, no-store, max-age=0');

  assert.equal(iosPage.hasMore, true);
  assert.equal(iosPage.nextPage, 3);
  assert.equal(iosPage.items.length, 3);
  assert.deepEqual(iosPage.items[0], {
    id: 901,
    rank: 11, // fallback (page - 1) * limit + index + 1
    title: 'Valid HTTPS ready poster',
    content: 'body text',
    url: 'https://www.v2ex.com/t/901',
    replies: 42,
    created: Math.floor(Date.parse('2026-12-01T00:00:00.000Z') / 1000),
    member: { username: 'alice', avatar: 'https://cdn.v2ex.com/avatar/a.png' },
    node: { name: 'ios', title: 'iOS' },
    imageUrl: 'https://cdn.example/poster.png',
    imageStatus: 'ready',
    thumbhash: '1SgKE4IGpVlkl2iICWKcAsY=',
    firstHotAt: undefined,
    lastHotAt: undefined,
  });
  // iOS drops http:// poster images and orphaned thumbhashes
  assert.equal(iosPage.items[1].imageUrl, undefined);
  assert.equal(iosPage.items[1].thumbhash, undefined);
  assert.equal(iosPage.items[1].rank, 12);
  assert.equal(iosPage.items[1].replies, 0);
  // Non-ready status drops imageUrl and thumbhash on both platforms
  assert.equal(iosPage.items[2].imageUrl, undefined);
  assert.equal(iosPage.items[2].thumbhash, undefined);

  // Android permits http:// poster images and thumbhash when status === 'ready'
  platformState.OS = 'android';
  const androidPage = await v2pal.hot.weekly(2, 10);
  assert.equal(androidPage.items[1].imageUrl, 'http://cdn.example/insecure.png');
  assert.equal(androidPage.items[1].thumbhash, '1SgKE4IGpVlkl2iICWKcAsY=');
  assert.equal(androidPage.items[2].thumbhash, undefined);
});

test('v2pal.hot.weekly maps HTTP, JSON parse, AbortError, and network failures to V2exApiError', async () => {
  globalThis.fetch = async () =>
    new Response(JSON.stringify({ error: 'invalid_page' }), { status: 400 });
  await assert.rejects(
    () => v2pal.hot.weekly(1),
    (err) => err instanceof V2exApiError && err.code === 'API_ERROR' && err.message === '分页参数无效',
  );

  globalThis.fetch = async () =>
    new Response(JSON.stringify({ error: 'invalid_limit' }), { status: 400 });
  await assert.rejects(
    () => v2pal.hot.weekly(1),
    (err) => err instanceof V2exApiError && err.message === '每页条数参数无效',
  );

  globalThis.fetch = async () => new Response('not json', { status: 200 });
  await assert.rejects(
    () => v2pal.hot.weekly(1),
    (err) =>
      err instanceof V2exApiError &&
      err.status === 502 &&
      err.code === 'API_ERROR' &&
      err.message.includes('解析失败'),
  );

  globalThis.fetch = async () => {
    const abortErr = new Error('Aborted');
    abortErr.name = 'AbortError';
    throw abortErr;
  };
  await assert.rejects(
    () => v2pal.hot.weekly(1),
    (err) => err instanceof V2exApiError && err.code === 'NETWORK_ERROR' && err.message.includes('超时'),
  );

  globalThis.fetch = async () => {
    throw new Error('ECONNRESET');
  };
  await assert.rejects(
    () => v2pal.hot.weekly(1),
    (err) =>
      err instanceof V2exApiError && err.code === 'NETWORK_ERROR' && err.message.includes('ECONNRESET'),
  );
});

test('redirectSystemPath routes Phantom solana callbacks cleanly and never requires phantom for normal routes', () => {
  let requireCount = 0;
  const handledUrls = [];
  const redirectWithTracking = (phantomImpl) => {
    const { outputText } = ts.transpileModule(
      readFileSync(new URL('../src/app/+native-intent.ts', import.meta.url), 'utf8'),
      {
        fileName: '+native-intent.ts',
        compilerOptions: {
          module: ts.ModuleKind.CommonJS,
          target: ts.ScriptTarget.ES2022,
          esModuleInterop: true,
        },
      },
    );
    const exportsObj = {};
    new Function('require', 'exports', outputText)((id) => {
      if (id === '@/services/solana/phantom') {
        requireCount += 1;
        return phantomImpl;
      }
      throw new Error(`Unexpected require: ${id}`);
    }, exportsObj);
    return exportsObj.redirectSystemPath;
  };

  const redirect = redirectWithTracking({
    isPhantomCallbackUrl: (url) => /solana-callback\/(connect|sign)/.test(url),
    handlePhantomCallbackUrl: (url) => {
      handledUrls.push(url);
      return true;
    },
  });

  // Normal paths do not trigger lazy phantom require
  assert.equal(redirect({ path: '/topic/123', initial: false }), '/topic/123');
  assert.equal(redirect({ path: '', initial: true }), '');
  assert.equal(requireCount, 0);

  // Valid Phantom callback
  const cbUrl = 'v2pal://solana-callback/connect?data=abc';
  assert.equal(redirect({ path: cbUrl, initial: true }), '/');
  assert.equal(redirect({ path: cbUrl, initial: false }), null);
  assert.deepEqual(handledUrls, [cbUrl, cbUrl]);

  // Invalid solana-callback/ path passes through
  const invalidCb = 'v2pal://solana-callback/unknown';
  assert.equal(redirect({ path: invalidCb, initial: false }), invalidCb);

  // Exception inside phantom callback is caught safely
  const throwingRedirect = loadNativeIntent({
    isPhantomCallbackUrl: () => {
      throw new Error('boom');
    },
    handlePhantomCallbackUrl: () => false,
  });
  assert.equal(throwingRedirect({ path: cbUrl, initial: false }), cbUrl);
});

test('非法主题链接返回首页，正常链接保留回复定位参数', () => {
  const file = 'app/(drawer)/(tabs)/(home,nodes,notifications,me,search)/topic/[id].tsx';
  const { outputText } = ts.transpileModule(
    readFileSync(new URL('../src/' + file, import.meta.url), 'utf8'),
    { fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } },
  );
  const params = { replyId: '9', page: '2' };
  const imports = {
    'react/jsx-runtime': { jsx: (type, props) => ({ type, props }) },
    'expo-router': { Redirect: 'redirect', useLocalSearchParams: () => params },
    '@/components/TopicDetailContent': { TopicDetailContent: 'topic' },
  };
  const route = {};
  new Function('require', 'exports', outputText)((id) => imports[id], route);
  for (const id of [undefined, '', 'abc', '0', '-1', '1.5', '1e2', '9007199254740992', ['2']]) {
    params.id = id;
    assert.deepEqual(route.default(), { type: 'redirect', props: { href: '/' } });
  }
  params.id = '42';
  assert.deepEqual(route.default(), {
    type: 'topic',
    props: { topicId: 42, initialReplyId: 9, initialReplyPage: 2 },
  });
});
