// Run with node --test scripts/auth-cookie-persistence.test.mjs (Node 24).
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { after, beforeEach, test } from 'node:test';

const platformState = { OS: 'ios' };
const cookieStoreState = {
  available: true,
  snapshot: null,
  setCalls: [],
  setResult: true,
  getCalls: 0,
};

globalThis.__ACP_PLATFORM__ = platformState;
globalThis.__ACP_STORE__ = cookieStoreState;

const stubs = {
  'react-native': `
    export const Platform = globalThis.__ACP_PLATFORM__;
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
      return globalThis.__ACP_STORE__.available;
    }
    export async function getV2exAuthCookieSnapshotNative() {
      globalThis.__ACP_STORE__.getCalls += 1;
      if (!globalThis.__ACP_STORE__.available) return null;
      return globalThis.__ACP_STORE__.snapshot;
    }
    export async function setV2exAuthCookieNative(a2Cookie, expiresAtMs) {
      globalThis.__ACP_STORE__.setCalls.push({ a2Cookie, expiresAtMs });
      if (!globalThis.__ACP_STORE__.available) return false;
      if (globalThis.__ACP_STORE__.setResult) {
        globalThis.__ACP_STORE__.snapshot = {
          hasA2: true,
          a2Cookie,
          domain: '.v2ex.com',
          path: '/',
          isSessionOnly: false,
          isSecure: true,
          isHttpOnly: true,
          expiresAtMs: expiresAtMs ?? Date.now() + 30 * 24 * 60 * 60 * 1000,
          cookieNames: ['A2'],
        };
      }
      return globalThis.__ACP_STORE__.setResult;
    }
  `,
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

const { extractA2CookieFromSetCookie, extractA2CookiePair, isValidA2Cookie } =
  await import('../src/api/cookieParser.ts');
const { captureAuthCookieAfterLogin, ensureNativeAuthCookieSynced } =
  await import('../src/api/authCookie.ts');
const { configureApiClient, isWebSessionExpired, requestWebWithMeta } =
  await import('../src/api/client.ts');
const { requestSignedInWeb, clearWebRuntimeCaches } = await import('../src/api/web/runtime.ts');
const { web } = await import('../src/api/web.ts');
hooks.deregister();

const originalFetch = globalThis.fetch;
const originalXhr = globalThis.XMLHttpRequest;
globalThis.__DEV__ = false;

const xhrRequests = [];
const xhrResponses = [];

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
    xhrRequests.push({
      pathname: new URL(this._url).pathname,
      method: this._method,
      headers: { ...this.headers },
      withCredentials: this.withCredentials,
      body,
    });
    const next = xhrResponses.shift();
    assert(next, `Unexpected XHR request: ${this._url}`);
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

beforeEach(() => {
  platformState.OS = 'ios';
  cookieStoreState.available = true;
  cookieStoreState.snapshot = null;
  cookieStoreState.setCalls = [];
  cookieStoreState.setResult = true;
  cookieStoreState.getCalls = 0;
  xhrRequests.length = 0;
  xhrResponses.length = 0;
  clearWebRuntimeCaches();
  configureApiClient({
    token: null,
    webSession: null,
    webSessionExpired: false,
    onWebSessionCookieUpdated: undefined,
  });
  globalThis.XMLHttpRequest = MockXMLHttpRequest;
});

after(() => {
  globalThis.fetch = originalFetch;
  globalThis.XMLHttpRequest = originalXhr;
  delete globalThis.__DEV__;
  delete globalThis.__ACP_PLATFORM__;
  delete globalThis.__ACP_STORE__;
});

test('extractA2CookieFromSetCookie handles Tornado quotes, Expires commas, Max-Age precedence, session-only, and invalid values', () => {
  const nowMs = Date.UTC(2026, 11, 18, 0, 0, 0);

  // Quoted Tornado A2 cookie paired with another cookie containing an Expires comma
  const multiHeader =
    'PB3_SESSION="2|1:0|10:1700|foo"; Expires=Fri, 17 Jan 2027 02:19:16 GMT; Path=/, A2="2|1:0|10:1766|2:A2|48:abc=="; Domain=.v2ex.com; Expires=Fri, 17 Jan 2027 02:19:16 GMT; HttpOnly; Path=/; Secure';
  const parsed = extractA2CookieFromSetCookie(multiHeader, nowMs);
  assert.ok(parsed);
  assert.equal(parsed.cookie, 'A2="2|1:0|10:1766|2:A2|48:abc=="');
  assert.equal(parsed.domain, '.v2ex.com');
  assert.equal(parsed.path, '/');
  assert.equal(parsed.isSessionOnly, false);
  assert.equal(parsed.isHttpOnly, true);
  assert.equal(parsed.isSecure, true);
  assert.equal(parsed.expiresAtMs, Date.parse('Fri, 17 Jan 2027 02:19:16 GMT'));

  // Max-Age takes precedence over Expires
  const maxAgeHeader =
    'A2="tok_max_age"; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Max-Age=3600; Path=/';
  const withMaxAge = extractA2CookieFromSetCookie(maxAgeHeader, nowMs);
  assert.ok(withMaxAge);
  assert.equal(withMaxAge.expiresAtMs, nowMs + 3600_000);
  assert.equal(withMaxAge.isSessionOnly, false);

  // Session-only cookie (no Expires / Max-Age)
  const sessionOnlyHeader = 'A2="tok_session"; Domain=edge.v2ex.com; Path=/; HttpOnly';
  const sessionOnly = extractA2CookieFromSetCookie(sessionOnlyHeader, nowMs);
  assert.ok(sessionOnly);
  assert.equal(sessionOnly.isSessionOnly, true);
  assert.equal(sessionOnly.expiresAtMs, undefined);
  assert.equal(sessionOnly.domain, 'edge.v2ex.com');

  // Invalid / deleted / expired cookies are rejected
  assert.equal(extractA2CookieFromSetCookie('A2=""; Max-Age=3600', nowMs), null);
  assert.equal(extractA2CookieFromSetCookie('A2=deleted; Path=/', nowMs), null);
  assert.equal(extractA2CookieFromSetCookie('A2="tok"; Max-Age=0; Path=/', nowMs), null);
  assert.equal(
    extractA2CookieFromSetCookie('A2="tok"; Expires=Thu, 01 Jan 2020 00:00:00 GMT', nowMs),
    null,
  );

  // extractA2CookiePair / isValidA2Cookie helpers
  assert.equal(extractA2CookiePair('foo=1; A2="tok123"; bar=2'), 'A2="tok123"');
  assert.equal(isValidA2Cookie('A2=deleted'), false);
  assert.equal(isValidA2Cookie('A2="tok123"'), true);
});

test('captureAuthCookieAfterLogin promotes session-only and edge-scoped native A2 to persistent .v2ex.com', async () => {
  // 1. Session-only native cookie gets promoted
  cookieStoreState.snapshot = {
    hasA2: true,
    a2Cookie: 'A2="session-tok"',
    domain: '.v2ex.com',
    isSessionOnly: true,
    cookieNames: ['A2', 'PB3_SESSION'],
  };
  const cookie1 = await captureAuthCookieAfterLogin();
  assert.equal(cookie1, 'A2="session-tok"');
  assert.equal(cookieStoreState.setCalls.length, 1);
  assert.equal(cookieStoreState.setCalls[0].a2Cookie, 'A2="session-tok"');
  assert.equal(cookieStoreState.snapshot.isSessionOnly, false);

  // 2. Host-only edge.v2ex.com cookie gets promoted to .v2ex.com
  cookieStoreState.setCalls = [];
  const futureExpiry = Date.now() + 86_400_000;
  cookieStoreState.snapshot = {
    hasA2: true,
    a2Cookie: 'A2="edge-tok"',
    domain: 'edge.v2ex.com',
    isSessionOnly: false,
    expiresAtMs: futureExpiry,
    cookieNames: ['A2'],
  };
  const cookie2 = await captureAuthCookieAfterLogin();
  assert.equal(cookie2, 'A2="edge-tok"');
  assert.equal(cookieStoreState.setCalls.length, 1);
  assert.equal(cookieStoreState.setCalls[0].expiresAtMs, futureExpiry);
  assert.equal(cookieStoreState.snapshot.domain, '.v2ex.com');

  // 3. Unrebuilt native binary falls back to Set-Cookie capture cleanly
  cookieStoreState.available = false;
  cookieStoreState.snapshot = null;
  const parsed = extractA2CookieFromSetCookie('A2="solana-tok"; Domain=edge.v2ex.com; Path=/');
  const cookie3 = await captureAuthCookieAfterLogin(parsed);
  assert.equal(cookie3, 'A2="solana-tok"');
});

test('ensureNativeAuthCookieSynced restores missing native A2, backfills existing native A2, and deduplicates', async () => {
  // 1. Native store lost A2 after app termination -> restores from Keychain
  const sessionWithBackup = {
    username: 'alice',
    cookie: 'A2="keychain-tok"',
    loggedInAt: 1700000000000,
  };
  cookieStoreState.snapshot = {
    hasA2: false,
    cookieNames: ['PB3_SESSION'],
  };

  // Concurrent calls for the same session ref deduplicate
  const [resA, resB] = await Promise.all([
    ensureNativeAuthCookieSynced(sessionWithBackup, { reason: 'cold_start' }),
    ensureNativeAuthCookieSynced(sessionWithBackup, { reason: 'cold_start' }),
  ]);
  assert.equal(resA.synced, true);
  assert.equal(resA.restored, true);
  assert.equal(resB, resA);
  assert.equal(cookieStoreState.getCalls, 1);
  assert.equal(cookieStoreState.setCalls.length, 1);
  assert.equal(cookieStoreState.setCalls[0].a2Cookie, 'A2="keychain-tok"');

  // 2. Existing user upgrading with native A2 but no Keychain backup -> backfills Keychain
  cookieStoreState.getCalls = 0;
  cookieStoreState.setCalls = [];
  cookieStoreState.snapshot = {
    hasA2: true,
    a2Cookie: 'A2="native-tok"',
    domain: '.v2ex.com',
    isSessionOnly: false,
    cookieNames: ['A2'],
  };
  const backfilledValues = [];
  const legacySession = {
    username: 'alice',
    loggedInAt: 1700000000000,
  };
  const resBackfill = await ensureNativeAuthCookieSynced(legacySession, {
    reason: 'cold_start',
    onBackfillCookie: (cookie) => {
      backfilledValues.push(cookie);
    },
  });
  assert.equal(resBackfill.synced, true);
  assert.equal(resBackfill.restored, false);
  assert.equal(resBackfill.backfilled, true);
  assert.equal(resBackfill.cookie, 'A2="native-tok"');
  assert.deepEqual(backfilledValues, ['A2="native-tok"']);
  assert.equal(cookieStoreState.setCalls.length, 0);
});

test('requestWebWithMeta omits Cookie header with withCredentials on native and requestSignedInWeb recovers via native restore or stored-cookie fallback', async () => {
  const loggedOutHtml = '<html><body><a href="/signin">登录</a></body></html>';
  const signedInHtml =
    '<html><body><a href="/member/alice">alice</a><a href="/signout?once=321">登出</a></body></html>';

  // 1. Native request omits headers.Cookie when withCredentials = true
  const session = {
    username: 'alice',
    cookie: 'A2="backup-tok"',
    loggedInAt: 1700000000000,
  };
  configureApiClient({ webSession: session, webSessionExpired: false });

  xhrResponses.push(new Response(signedInHtml, { status: 200 }));
  await requestWebWithMeta('/my/nodes');
  assert.equal(xhrRequests.length, 1);
  assert.equal(xhrRequests[0].withCredentials, true);
  assert.equal(xhrRequests[0].headers.Cookie, undefined);

  // 2. Native module available: transient logged-out HTML triggers native A2 restore and clean retry
  xhrRequests.length = 0;
  cookieStoreState.snapshot = { hasA2: false, cookieNames: [] };
  xhrResponses.push(
    new Response(loggedOutHtml, { status: 200 }),
    new Response(signedInHtml, { status: 200 }),
  );
  const restoredHtml = await requestSignedInWeb('/my/nodes');
  assert.equal(restoredHtml, signedInHtml);
  assert.equal(cookieStoreState.setCalls.length, 1);
  assert.equal(xhrRequests.length, 2);
  assert.equal(xhrRequests[1].withCredentials, true);
  assert.equal(xhrRequests[1].headers.Cookie, undefined);
  assert.equal(isWebSessionExpired(), false);

  // 3. Unrebuilt native binary: falls back to withCredentials=false + headers.Cookie without comma corruption
  xhrRequests.length = 0;
  cookieStoreState.available = false;
  xhrResponses.push(
    new Response(loggedOutHtml, { status: 200 }),
    new Response(signedInHtml, { status: 200 }),
    new Response(signedInHtml, { status: 200 }),
  );
  const fallbackHtml = await requestSignedInWeb('/notifications');
  assert.equal(fallbackHtml, signedInHtml);
  assert.equal(xhrRequests.length, 2);
  assert.equal(xhrRequests[0].withCredentials, true);
  assert.equal(xhrRequests[0].headers.Cookie, undefined);
  assert.equal(xhrRequests[1].withCredentials, false);
  assert.equal(xhrRequests[1].headers.Cookie, 'A2="backup-tok"');

  // Subsequent requests reuse session stored-cookie-only fallback
  await requestWebWithMeta('/my/topics');
  assert.equal(xhrRequests.length, 3);
  assert.equal(xhrRequests[2].withCredentials, false);
  assert.equal(xhrRequests[2].headers.Cookie, 'A2="backup-tok"');
});

test('web.auth.solanaSignin captures A2 from Set-Cookie header even before native module rebuild', async () => {
  cookieStoreState.available = false;
  xhrResponses.push(
    new Response(JSON.stringify({ success: true }), {
      status: 200,
      headers: {
        'set-cookie': 'A2="solana-set-cookie"; Domain=edge.v2ex.com; Path=/; HttpOnly',
      },
    }),
    new Response(
      '<html><body><a href="/member/alice" class="top">alice</a><a href="/signout?once=777">登出</a></body></html>',
      { status: 200 },
    ),
  );

  const result = await web.auth.solanaSignin({
    publicKey: 'pk',
    message: 'msg',
    signatureHex: 'deadbeef',
    signinHost: 'https://edge.v2ex.com',
  });

  assert.equal(result.requires2fa, false);
  assert.equal(result.session.username, 'alice');
  assert.equal(result.session.once, '777');
  assert.equal(result.session.cookie, 'A2="solana-set-cookie"');
});
