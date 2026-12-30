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

const { v2pal, hasV2palHost, clampWeeklyHotPage, clampWeeklyHotLimit } = await import(
  '../src/api/v2pal.ts'
);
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

test('v2pal.hot.daily sends no-store GET, normalizes V2EX hot.json shape + thumbhash, and enforces platform image policy', async () => {
  assert.equal(hasV2palHost(), true);
  const seenRequests = [];
  globalThis.fetch = async (url, init) => {
    seenRequests.push({ url, init });
    return new Response(
      JSON.stringify([
        {
          id: 1265743,
          title: 'Daily hot with ready poster',
          url: 'https://www.v2ex.com/t/1265743',
          content: 'Body text',
          content_rendered: '<p>Body text</p>',
          replies: 102,
          created: 1797582575,
          last_modified: 1797582620,
          last_touched: 1797611560,
          last_reply_by: 'laminux29',
          member: {
            id: 407984,
            username: 'stark123',
            avatar_large: 'https://cdn.v2ex.com/avatar/a_large.png',
          },
          node: {
            name: 'libido',
            title: '情感问题',
            avatar_large: 'https://cdn.v2ex.com/navatar/n_large.png',
          },
          status: 'ready',
          image_url: 'https://v2ex-hot-image.wowlusitong.workers.dev/images/1265743',
          thumbhash: '  LAkOE4JAh2h8iHh4Q7AFVGg=  ',
          version: 1,
        },
        {
          id: 1265630,
          title: 'HTTP poster on iOS vs Android',
          created: 1797561687,
          replies: 98,
          status: 'ready',
          image_url: 'http://cdn.example/insecure.webp',
          thumbhash: 'XikGC4KdBSjadyWYb4UEFbY=',
        },
        {
          id: 1265631,
          title: 'Pending poster',
          created: 1797561688,
          replies: 10,
          status: 'pending',
          image_url: 'https://cdn.example/pending.webp',
          thumbhash: 'XikGC4KdBSjadyWYb4UEFbY=',
        },
        {
          id: 0,
          title: 'Invalid topic id',
        },
      ]),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  };

  const iosItems = await v2pal.hot.daily();
  assert.equal(seenRequests.length, 1);
  assert.equal(seenRequests[0].url, 'https://api.v2pal.test/api/hot/daily');
  assert.equal(seenRequests[0].init.method, 'GET');
  assert.equal(seenRequests[0].init.credentials, 'omit');
  assert.equal(seenRequests[0].init.headers['Cache-Control'], 'no-cache, no-store, max-age=0');

  assert.equal(iosItems.length, 3);
  assert.equal(iosItems[0].id, 1265743);
  assert.equal(iosItems[0].lastReplyBy, 'laminux29');
  assert.equal(iosItems[0].lastTouched, 1797611560);
  assert.equal(iosItems[0].member?.username, 'stark123');
  assert.equal(iosItems[0].node?.name, 'libido');
  assert.equal(
    iosItems[0].imageUrl,
    'https://v2ex-hot-image.wowlusitong.workers.dev/images/1265743',
  );
  assert.equal(iosItems[0].imageStatus, 'ready');
  assert.equal(iosItems[0].thumbhash, 'LAkOE4JAh2h8iHh4Q7AFVGg=');

  // iOS drops http:// poster and orphaned thumbhash
  assert.equal(iosItems[1].imageUrl, undefined);
  assert.equal(iosItems[1].thumbhash, undefined);
  // Pending status drops imageUrl and thumbhash while keeping imageStatus='pending'
  assert.equal(iosItems[2].imageUrl, undefined);
  assert.equal(iosItems[2].imageStatus, 'pending');
  assert.equal(iosItems[2].thumbhash, undefined);

  platformState.OS = 'android';
  const androidItems = await v2pal.hot.daily();
  assert.equal(androidItems[1].imageUrl, 'http://cdn.example/insecure.webp');
  assert.equal(androidItems[1].thumbhash, 'XikGC4KdBSjadyWYb4UEFbY=');
});

test('v2pal.hot.daily maps invalid shape, empty list, HTTP error, JSON parse, timeout, and network failures to V2exApiError', async () => {
  globalThis.fetch = async () => new Response(JSON.stringify({ ok: true }), { status: 200 });
  await assert.rejects(
    () => v2pal.hot.daily(),
    (err) => err instanceof V2exApiError && err.status === 502 && err.message.includes('格式无效'),
  );

  globalThis.fetch = async () => new Response(JSON.stringify([]), { status: 200 });
  await assert.rejects(
    () => v2pal.hot.daily(),
    (err) => err instanceof V2exApiError && err.status === 502 && err.message.includes('有效主题'),
  );

  globalThis.fetch = async () =>
    new Response(JSON.stringify({ message: 'upstream down' }), { status: 503 });
  await assert.rejects(
    () => v2pal.hot.daily(),
    (err) => err instanceof V2exApiError && err.status === 503 && err.message === 'upstream down',
  );

  globalThis.fetch = async () => new Response('not json', { status: 200 });
  await assert.rejects(
    () => v2pal.hot.daily(),
    (err) => err instanceof V2exApiError && err.status === 502 && err.message.includes('解析失败'),
  );

  globalThis.fetch = async () => {
    const abortErr = new Error('Aborted');
    abortErr.name = 'AbortError';
    throw abortErr;
  };
  await assert.rejects(
    () => v2pal.hot.daily(),
    (err) => err instanceof V2exApiError && err.code === 'NETWORK_ERROR' && err.message.includes('超时'),
  );

  globalThis.fetch = async () => {
    throw new Error('ENOTFOUND');
  };
  await assert.rejects(
    () => v2pal.hot.daily(),
    (err) =>
      err instanceof V2exApiError && err.code === 'NETWORK_ERROR' && err.message.includes('ENOTFOUND'),
  );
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

test('v2pal.hot.weeklyRanking hits /api/hot/weekly and preserves explicit rank with fallback', async () => {
  const seenRequests = [];
  globalThis.fetch = async (url, init) => {
    seenRequests.push({ url, init });
    return new Response(
      JSON.stringify({
        period: 'weekly',
        window_days: 7,
        sort: 'replies',
        page: 1,
        limit: 10,
        has_more: true,
        next_page: 2,
        topics: [
          {
            rank: 1,
            id: 1001,
            title: 'Top ranked weekly topic',
            status: 'ready',
            image_url: 'https://cdn.example/top1.png',
            replies: 256,
            author: 'bob',
            node: { name: 'share', title: '分享发现' },
          },
          {
            id: 1002,
            title: 'Fallback rank topic',
            replies: 120,
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  };

  const page = await v2pal.hot.weeklyRanking(1, 10);
  assert.equal(seenRequests.length, 1);
  assert.equal(seenRequests[0].url, 'https://api.v2pal.test/api/hot/weekly?page=1&limit=10');
  assert.equal(seenRequests[0].init.method, 'GET');
  assert.equal(seenRequests[0].init.credentials, 'omit');
  assert.equal(page.hasMore, true);
  assert.equal(page.nextPage, 2);
  assert.equal(page.items.length, 2);
  assert.equal(page.items[0].rank, 1);
  assert.equal(page.items[0].replies, 256);
  assert.equal(page.items[1].rank, 2);
  assert.equal(page.items[1].replies, 120);
});

test('v2pal.hot.monthlyRanking hits /api/hot/monthly and defaults period/windowDays when omitted', async () => {
  const seenRequests = [];
  globalThis.fetch = async (url, init) => {
    seenRequests.push({ url, init });
    return new Response(
      JSON.stringify({
        page: 2,
        limit: 10,
        has_more: false,
        next_page: null,
        topics: [
          {
            rank: 11,
            id: 2001,
            title: 'Top ranked monthly topic',
            status: 'ready',
            image_url: 'https://cdn.example/monthly1.png',
            replies: 512,
            author: 'alice',
            node: { name: 'create', title: '分享创造' },
          },
          {
            id: 2002,
            title: 'Monthly fallback rank topic',
            replies: 300,
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  };

  const page = await v2pal.hot.monthlyRanking(2, 10);
  assert.equal(seenRequests.length, 1);
  assert.equal(seenRequests[0].url, 'https://api.v2pal.test/api/hot/monthly?page=2&limit=10');
  assert.equal(seenRequests[0].init.method, 'GET');
  assert.equal(seenRequests[0].init.credentials, 'omit');
  assert.equal(page.period, 'monthly');
  assert.equal(page.windowDays, 30);
  assert.equal(page.hasMore, false);
  assert.equal(page.nextPage, null);
  assert.equal(page.items.length, 2);
  assert.equal(page.items[0].rank, 11);
  assert.equal(page.items[0].replies, 512);
  assert.equal(page.items[1].rank, 12);
  assert.equal(page.items[1].replies, 300);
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
  const file = 'app/(drawer)/(tabs)/(home,nodes,notifications,me,search,settings)/topic/[id].tsx';
  const { outputText } = ts.transpileModule(
    readFileSync(new URL('../src/' + file, import.meta.url), 'utf8'),
    { fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } },
  );
  const params = {
    replyId: '9',
    replyFloor: '42',
    page: '2',
    replyAuthor: 'alice',
    replySnippet: 'hello',
  };
  let markInteractiveCalls = 0;
  const imports = {
    react: { useEffect: (fn) => fn() },
    'react/jsx-runtime': { jsx: (type, props) => ({ type, props }) },
    'expo-observe': {
      useObserve: () => ({
        markInteractive: () => {
          markInteractiveCalls += 1;
        },
      }),
    },
    'expo-router': { Redirect: 'redirect', useLocalSearchParams: () => params },
    '@/components/TopicDetailContent': { TopicDetailContent: 'topic' },
  };
  const route = {};
  new Function('require', 'exports', outputText)((id) => imports[id], route);
  for (const id of [undefined, '', 'abc', '0', '-1', '1.5', '1e2', '9007199254740992', ['2']]) {
    params.id = id;
    assert.deepEqual(route.default(), { type: 'redirect', props: { href: '/' } });
  }
  assert.equal(markInteractiveCalls, 0);
  params.id = '42';
  assert.deepEqual(route.default(), {
    type: 'topic',
    props: {
      topicId: 42,
      initialReplyId: 9,
      initialReplyFloor: 42,
      initialReplyPage: 2,
      initialReplyAuthor: 'alice',
      initialReplySnippet: 'hello',
    },
  });
  assert.equal(markInteractiveCalls, 1);
});
