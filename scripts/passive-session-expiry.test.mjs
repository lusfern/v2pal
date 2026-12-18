// Run with node --test scripts/passive-session-expiry.test.mjs (Node 24).
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { after, beforeEach, test } from 'node:test';
import { setImmediate as flush } from 'node:timers/promises';

const platformState = { OS: 'ios' };
const cookieStoreState = {
  available: false,
  snapshot: null,
  setCalls: [],
  setResult: true,
};

globalThis.__PSE_PLATFORM__ = platformState;
globalThis.__PSE_STORE__ = cookieStoreState;

const stubs = {
  'react-native': `
    export const Platform = globalThis.__PSE_PLATFORM__;
    export const TurboModuleRegistry = { get: () => null };
    export const NativeModules = {
      Networking: {
        clearCookies(cb) {
          cb(true);
        },
      },
    };
  `,
  '@/utils/format': 'export const normalizeAvatarUrl = x => x;',
  '@/widgets/syncHotTopicsWidget':
    'export const syncHotTopicsToWidget=()=>{}, syncLatestTopicsToWidget=()=>{};',
  '@/widgets/syncNodeTopicsWidget': 'export const syncNodeTopicsToWidget=()=>{};',
  '../../modules/v2pal-html-parser':
    'export const parseTopicPageNative = () => null, parseWebTopicsNative = () => null;',
  '../../modules/v2pal-cookie-store': `
    export function isCookieStoreNativeAvailable() {
      return globalThis.__PSE_STORE__.available;
    }
    export async function getV2exAuthCookieSnapshotNative() {
      if (!globalThis.__PSE_STORE__.available) return null;
      return globalThis.__PSE_STORE__.snapshot;
    }
    export async function setV2exAuthCookieNative(a2Cookie, expiresAtMs) {
      globalThis.__PSE_STORE__.setCalls.push({ a2Cookie, expiresAtMs });
      if (!globalThis.__PSE_STORE__.available) return false;
      globalThis.__PSE_STORE__.snapshot = {
        hasA2: true,
        a2Cookie,
        domain: '.v2ex.com',
        isSessionOnly: false,
        cookieNames: ['A2'],
      };
      return globalThis.__PSE_STORE__.setResult;
    }
  `,
};

const hooks = registerHooks({
  resolve(name, context, next) {
    if (Object.hasOwn(stubs, name)) {
      return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(stubs[name]) };
    }
    if (name.startsWith('@/api/') || name.startsWith('@/utils/')) {
      return {
        shortCircuit: true,
        url: new URL('../src/' + name.slice(2) + '.ts', import.meta.url).href,
      };
    }
    return next(name, context);
  },
});

const { configureApiClient, isWebSessionExpired } = await import('../src/api/client.ts');
const { clearWebRuntimeCaches, verifyPassiveWebSession } = await import('../src/api/web/runtime.ts');
const { web } = await import('../src/api/web.ts');
const {
  buildSessionExpiredDismissKey,
  clearDismissedSessionExpiredBanner,
  dismissSessionExpiredBanner,
  isSessionExpiredBannerDismissed,
  resetSessionExpiredBannerForTests,
} = await import('../src/utils/sessionExpiredBannerState.ts');
hooks.deregister();

const originalFetch = globalThis.fetch;
const originalXhr = globalThis.XMLHttpRequest;
globalThis.__DEV__ = false;

const xhrRequests = [];
const xhrResponses = [];
let expiredCallbackCalls = 0;

class MockXMLHttpRequest {
  headers = {};
  status = 200;
  responseURL = '';
  responseText = '';
  response = null;
  responseType = '';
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

  async send(body) {
    xhrRequests.push(new URL(this._url).pathname + new URL(this._url).search);
    const next = xhrResponses.shift();
    assert(next, `Unexpected XHR request: ${this._url} (body=${String(body ?? '')})`);
    if (next instanceof Error) {
      this.onerror?.();
      return;
    }
    this.status = next.status;
    this.responseURL = next.url || this._url;
    this._resHeaders = next.headers;
    this.responseText = await next.text();
    this.onload?.();
  }
}

function publicFeedHtml(loggedIn = false) {
  const header = loggedIn
    ? '<a href="/member/alice" class="top">alice</a><a href="/signout?once=111">登出</a>'
    : '<a href="/signin">登录</a>';
  return `
    <html><body>
      ${header}
      <div class="cell item">
        <span class="item_title"><a href="/t/1001#reply0">Public Topic</a></span>
      </div>
    </body></html>
  `;
}

beforeEach(() => {
  platformState.OS = 'ios';
  cookieStoreState.available = false;
  cookieStoreState.snapshot = null;
  cookieStoreState.setCalls = [];
  cookieStoreState.setResult = true;
  xhrRequests.length = 0;
  xhrResponses.length = 0;
  expiredCallbackCalls = 0;
  clearWebRuntimeCaches();
  resetSessionExpiredBannerForTests();
  configureApiClient({
    token: null,
    webSession: { username: 'alice', loggedInAt: 1700000000000 },
    webSessionExpired: false,
    onWebSessionExpired: () => {
      expiredCallbackCalls += 1;
    },
  });
  globalThis.XMLHttpRequest = MockXMLHttpRequest;
});

after(() => {
  globalThis.fetch = originalFetch;
  globalThis.XMLHttpRequest = originalXhr;
  delete globalThis.__DEV__;
  delete globalThis.__PSE_PLATFORM__;
  delete globalThis.__PSE_STORE__;
});

test('public feed read with unauthenticated HTML keeps returning topics and expires session after confirmation GET /', async () => {
  xhrResponses.push(
    new Response(publicFeedHtml(false), { status: 200 }),
    new Response('<html><body><a href="/signin">登录</a></body></html>', { status: 200 }),
    new Response('<html><body><a href="/signin">登录</a></body></html>', { status: 200 }),
  );

  const feed = await web.topics.tab('all');
  assert.equal(feed.items.length, 1);
  assert.equal(feed.items[0].id, 1001);

  await flush();
  await flush();

  assert.equal(isWebSessionExpired(), true);
  assert.equal(expiredCallbackCalls, 1);
  assert.deepEqual(xhrRequests, ['/?tab=all', '/', '/']);
});

test('transient unauthenticated public feed recovers when confirmation GET / is signed in or native cookie restores', async () => {
  // 1. Transient public feed miss, GET / returns signed-in HTML
  xhrResponses.push(
    new Response(publicFeedHtml(false), { status: 200 }),
    new Response(publicFeedHtml(true), { status: 200 }),
  );

  const feed1 = await web.topics.recent(1);
  assert.equal(feed1.items.length, 1);
  await flush();
  await flush();

  assert.equal(isWebSessionExpired(), false);
  assert.equal(expiredCallbackCalls, 0);
  assert.deepEqual(xhrRequests, ['/recent?p=1', '/']);

  // 2. Native cookie store restores missing A2 during passive verification
  clearWebRuntimeCaches();
  xhrRequests.length = 0;
  cookieStoreState.available = true;
  cookieStoreState.snapshot = { hasA2: false, cookieNames: [] };
  configureApiClient({
    webSession: { username: 'alice', cookie: 'A2="restored"', loggedInAt: 1700000000001 },
    webSessionExpired: false,
  });

  xhrResponses.push(
    new Response(publicFeedHtml(false), { status: 200 }),
    new Response(publicFeedHtml(true), { status: 200 }),
  );
  await web.topics.byNode('qna', 1);
  await flush();
  await flush();

  assert.equal(cookieStoreState.setCalls.length, 1);
  assert.equal(isWebSessionExpired(), false);
});

test('Cloudflare challenge on passive confirmation GET / never marks session expired', async () => {
  xhrResponses.push(
    new Response(publicFeedHtml(false), { status: 200 }),
    new Response('<html><title>Just a moment...</title></html>', { status: 200 }),
  );

  const feed = await web.topics.tab('tech');
  assert.equal(feed.items.length, 1);
  await flush();
  await flush();

  assert.equal(isWebSessionExpired(), false);
  assert.equal(expiredCallbackCalls, 0);
});

test('verifyPassiveWebSession deduplicates concurrent triggers and enforces 60s cooldown', async () => {
  xhrResponses.push(
    new Response(publicFeedHtml(true), { status: 200 }),
  );

  await Promise.all([
    verifyPassiveWebSession({ reason: 'concurrent_a' }),
    verifyPassiveWebSession({ reason: 'concurrent_b' }),
  ]);

  assert.deepEqual(xhrRequests, ['/']);
  assert.equal(isWebSessionExpired(), false);

  // Subsequent trigger within 60s cooldown does not send any HTTP request
  await verifyPassiveWebSession({ reason: 'within_cooldown' });
  assert.deepEqual(xhrRequests, ['/']);

  // Explicit force bypasses cooldown
  xhrResponses.push(
    new Response('<html><body><form action="/2fa"></form></body></html>', { status: 200 }),
  );
  await verifyPassiveWebSession({ force: true, reason: 'forced' });
  assert.equal(isWebSessionExpired(), true);
  assert.deepEqual(xhrRequests, ['/', '/']);
});

test('sessionExpiredBannerState tracks per-session dismissal and clears when session recovers', () => {
  const keyA = buildSessionExpiredDismissKey({ username: 'Alice', loggedInAt: 100 });
  const keyB = buildSessionExpiredDismissKey({ username: 'Alice', loggedInAt: 200 });
  assert.equal(keyA, 'alice:100');
  assert.equal(keyB, 'alice:200');
  assert.equal(buildSessionExpiredDismissKey(null), null);

  assert.equal(isSessionExpiredBannerDismissed(keyA), false);
  dismissSessionExpiredBanner(keyA);
  assert.equal(isSessionExpiredBannerDismissed(keyA), true);
  // A newer login session is NOT dismissed by an older cycle's dismissal
  assert.equal(isSessionExpiredBannerDismissed(keyB), false);

  // Clearing on recovery allows future expirations of the same session to show again
  clearDismissedSessionExpiredBanner();
  assert.equal(isSessionExpiredBannerDismissed(keyA), false);
});
