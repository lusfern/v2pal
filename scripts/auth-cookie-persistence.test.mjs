// Run with node --test scripts/auth-cookie-persistence.test.mjs (Node 24).
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { after, beforeEach, test } from 'node:test';

const platformState = { OS: 'ios' };
const cookieStoreState = {
  available: true,
  multiSupported: true,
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
    export function isMultiAuthCookieNativeSupported() {
      return globalThis.__ACP_STORE__.available && globalThis.__ACP_STORE__.multiSupported;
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
    export async function setV2exAuthCookiesNative(cookieHeader, options) {
      const a2Match = cookieHeader.match(/(?:^|;\\s*)(A2=[^;\\r\\n]+)/);
      const a2oMatch = cookieHeader.match(/(?:^|;\\s*)(A2O=[^;\\r\\n]+)/);
      globalThis.__ACP_STORE__.setCalls.push({
        a2Cookie: a2Match?.[1],
        a2oCookie: a2oMatch?.[1],
        cookieHeader,
        expiresAtMs: options?.a2ExpiresAtMs,
        a2oExpiresAtMs: options?.a2oExpiresAtMs,
      });
      if (!globalThis.__ACP_STORE__.available) return false;
      if (globalThis.__ACP_STORE__.setResult) {
        globalThis.__ACP_STORE__.snapshot = {
          hasA2: Boolean(a2Match?.[1]),
          a2Count: a2Match?.[1] ? 1 : 0,
          a2Cookie: a2Match?.[1],
          domain: '.v2ex.com',
          path: '/',
          isSessionOnly: false,
          isSecure: true,
          isHttpOnly: true,
          expiresAtMs: options?.a2ExpiresAtMs ?? Date.now() + 30 * 24 * 60 * 60 * 1000,
          hasA2O: Boolean(a2oMatch?.[1]),
          a2oCount: a2oMatch?.[1] ? 1 : 0,
          a2oCookie: a2oMatch?.[1],
          a2oDomain: a2oMatch?.[1] ? '.v2ex.com' : undefined,
          a2oIsSessionOnly: a2oMatch?.[1] ? false : undefined,
          a2oExpiresAtMs: a2oMatch?.[1]
            ? (options?.a2oExpiresAtMs ?? Date.now() + 30 * 24 * 60 * 60 * 1000)
            : undefined,
          cookieNames: a2oMatch?.[1] ? ['A2', 'A2O'] : ['A2'],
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

const {
  extractA2CookieFromSetCookie,
  extractAuthCookiesFromSetCookie,
  extractA2CookiePair,
  extractA2OCookiePair,
  extractAuthCookieHeader,
  isValidA2Cookie,
} = await import('../src/api/cookieParser.ts');
const { captureAuthCookieAfterLogin, ensureNativeAuthCookieSynced } =
  await import('../src/api/authCookie.ts');
const { configureApiClient, getWebSession, isWebSessionExpired, requestWebWithMeta } =
  await import('../src/api/client.ts');
const {
  requestSignedInWeb,
  clearWebRuntimeCaches,
  recordSessionOnce,
  resolveSessionOnce,
  getCachedWebOnce,
  SESSION_ONCE_TTL_MS,
} = await import('../src/api/web/runtime.ts');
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
    const rawNext = xhrResponses.shift();
    assert(rawNext, `Unexpected XHR request: ${this._url}`);
    const next = await rawNext;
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
  cookieStoreState.multiSupported = true;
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

test('captureAuthCookieAfterLogin promotes duplicate A2, rotated A2, and metadata-less Android snapshots', async () => {
  // 1. Duplicate A2 across subdomains (a2Count > 1) triggers cleanup promotion
  cookieStoreState.snapshot = {
    hasA2: true,
    a2Count: 2,
    a2Cookie: 'A2="dup-tok"',
    domain: '.v2ex.com',
    isSessionOnly: false,
    cookieNames: ['A2'],
  };
  assert.equal(await captureAuthCookieAfterLogin(), 'A2="dup-tok"');
  assert.equal(cookieStoreState.setCalls.length, 1);

  // 2. Newer Set-Cookie A2 overwrites stale persistent .v2ex.com native A2
  cookieStoreState.setCalls = [];
  cookieStoreState.snapshot = {
    hasA2: true,
    a2Count: 1,
    a2Cookie: 'A2="old-tok"',
    domain: '.v2ex.com',
    isSessionOnly: false,
    cookieNames: ['A2'],
  };
  const rotated = extractA2CookieFromSetCookie(
    'A2="new-solana-tok"; Domain=.v2ex.com; Max-Age=2592000; Path=/; HttpOnly',
  );
  assert.equal(await captureAuthCookieAfterLogin(rotated), 'A2="new-solana-tok"');
  assert.equal(cookieStoreState.setCalls.length, 1);
  assert.equal(cookieStoreState.setCalls[0].a2Cookie, 'A2="new-solana-tok"');

  // 3. Android snapshot without domain/isSessionOnly metadata still promotes on login
  cookieStoreState.setCalls = [];
  cookieStoreState.snapshot = {
    hasA2: true,
    a2Cookie: 'A2="android-tok"',
    cookieNames: ['A2'],
  };
  assert.equal(await captureAuthCookieAfterLogin(), 'A2="android-tok"');
  assert.equal(cookieStoreState.setCalls.length, 1);
});

test('ensureNativeAuthCookieSynced forceRestoreStored overwrites stale native A2 and requestSignedInWeb falls back to storedA2 even when native module is available', async () => {
  const loggedOutHtml = '<html><body><a href="/signin">登录</a></body></html>';
  const missionHtml =
    '<html><body><a href="/member/alice">alice</a><a href="/signout?once=444">登出</a><input type="button" onclick="location.href = \'/mission/daily/redeem?once=444\'" /></body></html>';
  const redeemedHtml =
    '<html><body><a href="/member/alice">alice</a><a href="/signout?once=445">登出</a><li class="fa fa-ok-sign"></li>已连续登录 3 天</body></html>';
  const balanceHtml =
    '<html><body><a href="/member/alice">alice</a><a href="/signout?once=445">登出</a><div class="balance_area">10 </div></body></html>';

  const session = {
    username: 'alice',
    cookie: 'A2="phantom-keychain-tok"',
    loggedInAt: 1700000000000,
  };
  configureApiClient({ webSession: session, webSessionExpired: false });

  // Stale native A2 present; forceRestoreStored overwrites it with Keychain backup and never backfills stale value
  cookieStoreState.snapshot = {
    hasA2: true,
    a2Count: 1,
    a2Cookie: 'A2="stale-native-tok"',
    domain: '.v2ex.com',
    isSessionOnly: false,
    cookieNames: ['A2'],
  };
  const backfilled = [];
  const forced = await ensureNativeAuthCookieSynced(session, {
    reason: 'request_signed_in_retry',
    forceRestoreStored: true,
    onBackfillCookie: (c) => backfilled.push(c),
  });
  assert.equal(forced.synced, true);
  assert.equal(forced.restored, true);
  assert.equal(forced.backfilled, false);
  assert.deepEqual(backfilled, []);
  assert.equal(cookieStoreState.setCalls.at(-1)?.a2Cookie, 'A2="phantom-keychain-tok"');

  // Native module IS available, yet both initial and restored withCredentials=true requests return /signin ->
  // requestSignedInWeb falls back to useStoredCookieOnly=true and web.members.checkin() succeeds
  xhrRequests.length = 0;
  cookieStoreState.setCalls = [];
  xhrResponses.push(
    new Response(loggedOutHtml, { status: 200 }),
    new Response(loggedOutHtml, { status: 200 }),
    new Response(missionHtml, { status: 200 }),
    new Response(redeemedHtml, { status: 200 }),
    new Response(balanceHtml, { status: 200 }),
  );

  const checkinRes = await web.members.checkin();
  assert.equal(checkinRes.checkedIn, true);
  assert.equal(checkinRes.alreadyCheckedIn, false);
  assert.equal(isWebSessionExpired(), false);
  assert.equal(cookieStoreState.setCalls.length, 1);
  assert.equal(xhrRequests[2].withCredentials, false);
  assert.equal(xhrRequests[2].headers.Cookie, 'A2="phantom-keychain-tok"');
  // Redeem request reuses active stored-cookie-only fallback
  assert.equal(xhrRequests[3].withCredentials, false);
  assert.equal(xhrRequests[3].headers.Cookie, 'A2="phantom-keychain-tok"');
});

test('web.topics.reply fast-path recovers when native cookie is lost after long backgrounding', async () => {
  const loggedOutHtml = '<html><body><a href="/signin">登录</a></body></html>';
  const topicSignedInHtml = `
    <html><body>
      <a href="/member/alice" class="top">alice</a>
      <a href="/signout?once=888">登出</a>
      <div class="header"><h1>Topic Title</h1></div>
      <form method="post" action="/t/12345">
        <input type="hidden" name="once" value="888" />
        <textarea name="content"></textarea>
      </form>
    </body></html>
  `;
  const replyResultHtml = `
    <html><body>
      <a href="/member/alice" class="top">alice</a>
      <a href="/signout?once=889">登出</a>
      <div id="r_999" class="cell">
        <span class="no">1</span>
        <strong><a href="/member/alice" class="dark">alice</a></strong>
        <div class="reply_content">hello after background</div>
      </div>
    </body></html>
  `;

  const session = {
    username: 'alice',
    cookie: 'A2="phantom-reply-tok"',
    loggedInAt: 1700000000000,
  };
  configureApiClient({ webSession: session, webSessionExpired: false });

  // Prime cachedSessionOnce before backgrounding
  xhrResponses.push(new Response(topicSignedInHtml, { status: 200 }));
  await web.topics.get(12345);
  xhrRequests.length = 0;

  // Simulate returning from long background where native A2 was dropped:
  // 1) Fast-path POST /t/12345 returns /signin
  // 2) fetchFreshReplyMeta -> GET /t/12345 returns /signin -> restores native A2 -> retries GET /t/12345 -> signed in
  // 3) Retried POST /t/12345 succeeds
  cookieStoreState.snapshot = { hasA2: false, cookieNames: [] };
  cookieStoreState.setCalls = [];
  xhrResponses.push(
    new Response(loggedOutHtml, { status: 200 }),
    new Response(loggedOutHtml, { status: 200 }),
    new Response(topicSignedInHtml, { status: 200 }),
    new Response(replyResultHtml, { status: 200 }),
  );

  const reply = await web.topics.reply(12345, 'hello after background');
  assert.equal(reply.content, 'hello after background');
  assert.equal(isWebSessionExpired(), false);
  assert.equal(cookieStoreState.setCalls.length, 1);
  assert.equal(cookieStoreState.setCalls[0].a2Cookie, 'A2="phantom-reply-tok"');
});

test('web.auth.solanaSignin captures refreshed A2 if GET / rotates A2 after POST /auth/solana', async () => {
  cookieStoreState.available = true;
  cookieStoreState.snapshot = null;
  cookieStoreState.setCalls = [];
  xhrResponses.push(
    new Response(JSON.stringify({ success: true }), {
      status: 200,
      headers: {
        'set-cookie': 'A2="solana-initial"; Path=/; HttpOnly',
      },
    }),
    new Response(
      '<html><body><a href="/member/alice" class="top">alice</a><a href="/signout?once=777">登出</a></body></html>',
      {
        status: 200,
        headers: {
          'set-cookie': 'A2="solana-rotated"; Domain=.v2ex.com; Max-Age=2592000; Path=/; HttpOnly',
        },
      },
    ),
  );

  const result = await web.auth.solanaSignin({
    publicKey: 'pk',
    message: 'msg',
    signatureHex: 'deadbeef',
    signinHost: 'https://www.v2ex.com',
  });

  assert.equal(result.requires2fa, false);
  assert.equal(result.session.cookie, 'A2="solana-rotated"');
  assert.equal(cookieStoreState.setCalls.at(-1)?.a2Cookie, 'A2="solana-rotated"');
});

test('web.auth.solanaSignin does not promote pre-2FA A2 before 2FA completes', async () => {
  cookieStoreState.available = true;
  cookieStoreState.snapshot = null;
  cookieStoreState.setCalls = [];

  const twoFaHtml =
    '<html><body><form action="/2fa" method="post"><input id="otp_code" name="code" /><input type="hidden" name="once" value="222333" /></form></body></html>';
  const signedInHtml =
    '<html><body><a href="/member/alice" class="top">alice</a><a href="/signout?once=444555">登出</a></body></html>';

  // 1. POST /auth/solana sets pre-2FA A2, GET / redirects to /2fa, GET /2fa refreshes once
  xhrResponses.push(
    new Response(JSON.stringify({ success: true }), {
      status: 200,
      headers: {
        'set-cookie': 'A2="pre-2fa-a2"; Path=/; HttpOnly',
      },
    }),
    new Response(twoFaHtml, { status: 200 }),
    new Response(twoFaHtml, { status: 200 }),
  );

  const solanaRes = await web.auth.solanaSignin({
    publicKey: 'pk',
    message: 'msg',
    signatureHex: 'deadbeef',
    signinHost: 'https://www.v2ex.com',
  });
  assert.equal(solanaRes.requires2fa, true);
  assert.equal(solanaRes.once, '222333');
  // Pre-2FA A2 must NOT have been promoted to persistent .v2ex.com yet
  assert.equal(cookieStoreState.setCalls.length, 0);

  // 2. POST /2fa -> 302 -> GET / (final 200 has no Set-Cookie, native store now holds post-2FA A2)
  cookieStoreState.snapshot = {
    hasA2: true,
    a2Count: 1,
    a2Cookie: 'A2="post-2fa-a2"',
    domain: 'www.v2ex.com',
    isSessionOnly: false,
    cookieNames: ['A2', 'PB3_SESSION'],
  };
  xhrResponses.push(new Response(signedInHtml, { status: 200 }));

  const twoStepRes = await web.auth.twoStepSignin({
    code: '123456',
    once: solanaRes.once,
    signinHost: solanaRes.signinHost,
  });
  assert.equal(twoStepRes.ok, true);
  assert.equal(twoStepRes.session.cookie, 'A2="post-2fa-a2"');
  assert.equal(cookieStoreState.setCalls.length, 1);
  assert.equal(cookieStoreState.setCalls[0].a2Cookie, 'A2="post-2fa-a2"');
});

test('Phantom login captures both A2 and A2O and recovers when V2EX returns /2fa after A2O is lost', async () => {
  const setCookieHeader =
    'A2="phantom-a2"; Domain=.v2ex.com; Max-Age=7776000; Path=/; HttpOnly, A2O="phantom-a2o"; Path=/; HttpOnly';
  const extracted = extractAuthCookiesFromSetCookie(setCookieHeader);
  assert.equal(extracted.a2?.cookie, 'A2="phantom-a2"');
  assert.equal(extracted.a2o?.cookie, 'A2O="phantom-a2o"');
  assert.equal(extracted.a2o?.isSessionOnly, true);

  // 1. Phantom login persists both A2 and A2O into session.cookie and promotes both to native store
  cookieStoreState.available = true;
  cookieStoreState.snapshot = null;
  cookieStoreState.setCalls = [];
  xhrResponses.push(
    new Response(JSON.stringify({ success: true }), {
      status: 200,
      headers: { 'set-cookie': setCookieHeader },
    }),
    new Response(
      '<html><body><a href="/member/alice" class="top">alice</a><a href="/signout?once=777">登出</a></body></html>',
      { status: 200 },
    ),
  );

  const solanaRes = await web.auth.solanaSignin({
    publicKey: 'pk',
    message: 'msg',
    signatureHex: 'deadbeef',
    signinHost: 'https://www.v2ex.com',
  });
  assert.equal(solanaRes.requires2fa, false);
  assert.equal(solanaRes.session.cookie, 'A2="phantom-a2"; A2O="phantom-a2o"');
  assert.equal(extractA2OCookiePair(solanaRes.session.cookie), 'A2O="phantom-a2o"');
  assert.equal(extractAuthCookieHeader(solanaRes.session.cookie), 'A2="phantom-a2"; A2O="phantom-a2o"');
  assert.equal(cookieStoreState.setCalls.length, 1);
  assert.equal(cookieStoreState.setCalls[0].a2oCookie, 'A2O="phantom-a2o"');

  // 2. After clearing native cookies (A2O lost), V2EX returns /2fa -> requestSignedInWeb restores A2+A2O
  //    and falls back to sending Cookie: A2=...; A2O=... if native retry still hits /2fa
  const twoFaHtml =
    '<html><body><form action="/2fa" method="post"><input id="otp_code" name="code" /></form></body></html>';
  const signedInMissionHtml =
    '<html><body><a href="/member/alice">alice</a><a href="/signout?once=555">登出</a><li class="fa fa-ok-sign"></li>已连续登录 5 天</body></html>';

  configureApiClient({
    webSession: {
      username: 'alice',
      cookie: solanaRes.session.cookie,
      loggedInAt: Date.now(),
    },
    webSessionExpired: false,
  });

  xhrRequests.length = 0;
  cookieStoreState.snapshot = { hasA2: false, hasA2O: false, cookieNames: [] };
  cookieStoreState.setCalls = [];
  xhrResponses.push(
    new Response(twoFaHtml, { status: 200 }),
    new Response(twoFaHtml, { status: 200 }),
    new Response(signedInMissionHtml, { status: 200 }),
  );

  const status = await web.members.checkinStatus();
  assert.equal(status.checkedIn, true);
  assert.equal(isWebSessionExpired(), false);
  assert.equal(cookieStoreState.setCalls.length, 1);
  assert.equal(cookieStoreState.setCalls[0].cookieHeader, 'A2="phantom-a2"; A2O="phantom-a2o"');
  assert.equal(xhrRequests[2].withCredentials, false);
  assert.equal(xhrRequests[2].headers.Cookie, 'A2="phantom-a2"; A2O="phantom-a2o"');

  // 3. In storedCookieOnly fallback mode, PB3_SESSION from GET response is preserved on follow-up POST (prevents CSRF failure)
  xhrRequests.length = 0;
  const topicHtml = `
    <html><body>
      <a href="/member/alice" class="top">alice</a>
      <a href="/signout?once=901">登出</a>
      <form method="post" action="/t/54321">
        <input type="hidden" name="once" value="901" />
        <textarea name="content"></textarea>
      </form>
    </body></html>
  `;
  const replyHtml = `
    <html><body>
      <a href="/member/alice" class="top">alice</a>
      <a href="/signout?once=902">登出</a>
      <div id="r_1001" class="cell">
        <span class="no">1</span>
        <strong><a href="/member/alice" class="dark">alice</a></strong>
        <div class="reply_content">csrf ok</div>
      </div>
    </body></html>
  `;
  xhrResponses.push(
    new Response(topicHtml, {
      status: 200,
      headers: { 'set-cookie': 'PB3_SESSION="2|1:0|pb3-csrf-tok"; Path=/; HttpOnly' },
    }),
    new Response(replyHtml, { status: 200 }),
  );

  // Clear cached once so reply fetches GET /t/54321 first
  clearWebRuntimeCaches();
  const reply = await web.topics.reply(54321, 'csrf ok');
  assert.equal(reply.content, 'csrf ok');
  assert.equal(xhrRequests.length, 2);
  assert.equal(xhrRequests[1].method, 'POST');
  assert.equal(xhrRequests[1].withCredentials, false);
  assert.equal(
    xhrRequests[1].headers.Cookie,
    'A2="phantom-a2"; A2O="phantom-a2o"; PB3_SESSION="2|1:0|pb3-csrf-tok"',
  );
});

test('cached session once expires after SESSION_ONCE_TTL_MS so stale pre-background once is not reused', () => {
  const realDateNow = Date.now;
  let now = 1_700_000_000_000;
  Date.now = () => now;
  try {
    configureApiClient({
      webSession: { username: 'alice', cookie: 'A2="tok"', loggedInAt: now },
      webSessionExpired: false,
    });
    recordSessionOnce('12345');
    assert.equal(resolveSessionOnce(), '12345');
    assert.equal(getCachedWebOnce(), '12345');

    now += SESSION_ONCE_TTL_MS + 1;
    assert.equal(resolveSessionOnce(), undefined);
    assert.equal(getCachedWebOnce(), undefined);
    assert.equal(resolveSessionOnce('67890'), '67890');
  } finally {
    Date.now = realDateNow;
  }
});

test('legacy v1.9.0 native binary (without setV2exAuthCookies) avoids redundant A2 rewrites and skips doomed native retry when A2O is lost', async () => {
  cookieStoreState.available = true;
  cookieStoreState.multiSupported = false;

  const session = {
    username: 'alice',
    cookie: 'A2="phantom-a2"; A2O="phantom-a2o"',
    loggedInAt: 1700000000000,
  };
  configureApiClient({ webSession: session, webSessionExpired: false });

  // 1. Native snapshot lacks hasA2O/a2oCookie fields (legacy binary), but cookieNames includes A2O:
  //    ensureNativeAuthCookieSynced must NOT rewrite A2 redundantly.
  cookieStoreState.snapshot = {
    hasA2: true,
    a2Cookie: 'A2="phantom-a2"',
    domain: '.v2ex.com',
    isSessionOnly: false,
    expiresAtMs: Date.now() + 86_400_000,
    cookieNames: ['A2', 'A2O', 'PB3_SESSION'],
  };
  cookieStoreState.setCalls = [];
  const syncRes = await ensureNativeAuthCookieSynced(session, { reason: 'foreground_resume' });
  assert.equal(syncRes.synced, true);
  assert.equal(syncRes.restored, false);
  assert.equal(cookieStoreState.setCalls.length, 0);

  // 2. When A2O is lost on legacy binary and V2EX returns /2fa, requestSignedInWeb skips doomed
  //    withCredentials=true retry and falls back directly to useStoredCookieOnly=true (2 XHRs total).
  const twoFaHtml =
    '<html><body><form action="/2fa" method="post"><input id="otp_code" name="code" /></form></body></html>';
  const signedInHtml =
    '<html><body><a href="/member/alice">alice</a><a href="/signout?once=777">登出</a></body></html>';
  cookieStoreState.snapshot = {
    hasA2: true,
    a2Cookie: 'A2="phantom-a2"',
    domain: '.v2ex.com',
    isSessionOnly: false,
    cookieNames: ['A2', 'PB3_SESSION'],
  };
  cookieStoreState.setCalls = [];
  xhrRequests.length = 0;
  xhrResponses.push(
    new Response(twoFaHtml, { status: 200 }),
    new Response(signedInHtml, { status: 200 }),
  );

  const html = await requestSignedInWeb('/mission/daily');
  assert.equal(html, signedInHtml);
  assert.equal(xhrRequests.length, 2);
  assert.equal(xhrRequests[0].withCredentials, true);
  assert.equal(xhrRequests[1].withCredentials, false);
  assert.equal(xhrRequests[1].headers.Cookie, 'A2="phantom-a2"; A2O="phantom-a2o"');
});

test('storedCookieOnly fallback and PB3_SESSION survive rotated Set-Cookie and same-session webSession object clones', async () => {
  cookieStoreState.available = false;
  const loggedInAt = 1700000001234;
  const initialSession = {
    username: 'alice',
    cookie: 'A2="a2-v1"; A2O="a2o-v1"',
    loggedInAt,
  };
  const updatedCookies = [];
  configureApiClient({
    webSession: initialSession,
    webSessionExpired: false,
    onWebSessionCookieUpdated: (cookie) => updatedCookies.push(cookie),
  });

  const loggedOutHtml = '<html><body><a href="/signin">登录</a></body></html>';
  const signedInHtml =
    '<html><body><a href="/member/alice">alice</a><a href="/signout?once=321">登出</a></body></html>';

  // 1. Activate storedCookieOnly fallback and simultaneously receive PB3_SESSION + rotated A2
  xhrResponses.push(
    new Response(loggedOutHtml, { status: 200 }),
    new Response(signedInHtml, {
      status: 200,
      headers: {
        'set-cookie':
          'PB3_SESSION="2|1:0|pb3-v1"; Path=/; HttpOnly, A2="a2-v2"; Domain=.v2ex.com; Max-Age=2592000; Path=/; HttpOnly',
      },
    }),
  );
  await requestSignedInWeb('/mission/daily');
  assert.deepEqual(updatedCookies, ['A2="a2-v2"; A2O="a2o-v1"']);

  // 2. Simulate AuthProvider cloning webSession (e.g. avatar refresh / cookie persistence)
  configureApiClient({
    webSession: {
      username: 'alice',
      avatar: 'https://cdn.v2ex.com/avatar/new.png',
      cookie: 'A2="a2-v2"; A2O="a2o-v1"',
      loggedInAt,
    },
  });

  // Follow-up request must still use storedCookieOnly fallback + preserved PB3_SESSION + rotated A2
  xhrRequests.length = 0;
  xhrResponses.push(new Response(signedInHtml, { status: 200 }));
  await requestWebWithMeta('/t/12345', { method: 'POST', formBody: { content: 'hi', once: '321' } });
  assert.equal(xhrRequests.length, 1);
  assert.equal(xhrRequests[0].withCredentials, false);
  assert.equal(
    xhrRequests[0].headers.Cookie,
    'A2="a2-v2"; A2O="a2o-v1"; PB3_SESSION="2|1:0|pb3-v1"',
  );

  // 3. Switching to a different session clears storedCookieOnly fallback and PB3_SESSION
  configureApiClient({
    webSession: {
      username: 'bob',
      cookie: 'A2="bob-a2"',
      loggedInAt: loggedInAt + 1000,
    },
  });
  xhrRequests.length = 0;
  xhrResponses.push(new Response(signedInHtml, { status: 200 }));
  await requestWebWithMeta('/my/nodes');
  assert.equal(xhrRequests.length, 1);
  assert.equal(xhrRequests[0].withCredentials, true);
  assert.equal(xhrRequests[0].headers.Cookie, undefined);
});

test('in-flight request from previous account never pollutes new account cookies, PB3_SESSION, or fallback after account switch', async () => {
  const signedInHtml =
    '<html><body><a href="/member/alice">alice</a><a href="/signout?once=111">登出</a></body></html>';
  const loggedOutHtml = '<html><body><a href="/signin">登录</a></body></html>';

  const aliceSession = {
    username: 'alice',
    cookie: 'A2="alice-a2"; A2O="alice-a2o"',
    loggedInAt: 1700000000001,
  };
  const bobSession = {
    username: 'bob',
    cookie: 'A2="bob-a2"',
    loggedInAt: 1700000000002,
  };

  const cookieUpdates = [];
  configureApiClient({
    webSession: aliceSession,
    webSessionExpired: false,
    onWebSessionCookieUpdated: (cookie, key) => cookieUpdates.push({ cookie, key }),
  });

  // 1. Alice starts an in-flight request that resolves AFTER user switches to Bob
  let resolveAliceResponse;
  xhrResponses.push(
    new Promise((resolve) => {
      resolveAliceResponse = resolve;
    }),
  );
  const aliceRequestPromise = requestWebWithMeta('/my/nodes');

  // User switches to Bob while Alice's request is still in flight
  configureApiClient({ webSession: bobSession, webSessionExpired: false });

  // Alice's stale response arrives with rotated A2, A2O, and PB3_SESSION
  resolveAliceResponse(
    new Response(signedInHtml, {
      status: 200,
      headers: {
        'set-cookie':
          'A2="alice-rotated"; Domain=.v2ex.com; Max-Age=2592000; Path=/; HttpOnly, A2O="alice-a2o-new"; Path=/; HttpOnly, PB3_SESSION="2|1:0|alice-pb3"; Path=/; HttpOnly',
      },
    }),
  );
  await aliceRequestPromise;

  // Bob's session must NOT be polluted by Alice's Set-Cookie
  assert.equal(getWebSession()?.username, 'bob');
  assert.equal(getWebSession()?.cookie, 'A2="bob-a2"');
  assert.deepEqual(cookieUpdates, []);

  // Even when Bob uses explicit useStoredCookieOnly, Alice's PB3_SESSION must NOT leak
  xhrRequests.length = 0;
  xhrResponses.push(new Response(signedInHtml, { status: 200 }));
  await requestWebWithMeta('/my/topics', { useStoredCookieOnly: true });
  assert.equal(xhrRequests[0].headers.Cookie, 'A2="bob-a2"');

  // 2. Alice starts requestSignedInWeb, user switches to Bob before response arrives,
  //    Alice's response returns /signin -> must NOT restore Bob's cookies or retry for Bob
  configureApiClient({ webSession: aliceSession, webSessionExpired: false });
  cookieStoreState.setCalls = [];
  xhrRequests.length = 0;
  let resolveAliceGate;
  xhrResponses.push(
    new Promise((resolve) => {
      resolveAliceGate = resolve;
    }),
  );
  const aliceSignedInPromise = requestSignedInWeb('/mission/daily');
  configureApiClient({ webSession: bobSession, webSessionExpired: false });
  resolveAliceGate(new Response(loggedOutHtml, { status: 200 }));
  await aliceSignedInPromise;

  assert.equal(cookieStoreState.setCalls.length, 0);
  assert.equal(xhrRequests.length, 1);
});

test('server-deleted or rejected A2O is cleared from session and never restored back to native store', async () => {
  // 1. Parser distinguishes explicit Set-Cookie deletions from absent cookies
  const deletedByEmpty = extractAuthCookiesFromSetCookie(
    'A2O=""; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Path=/',
  );
  assert.equal(deletedByEmpty.a2o, null);
  assert.equal(deletedByEmpty.a2oDeleted, true);
  assert.equal(deletedByEmpty.a2Deleted, false);

  const deletedByMaxAge = extractAuthCookiesFromSetCookie('A2O="old"; Max-Age=0; Path=/');
  assert.equal(deletedByMaxAge.a2o, null);
  assert.equal(deletedByMaxAge.a2oDeleted, true);

  const absentA2O = extractAuthCookiesFromSetCookie('PB3_SESSION="2|1:0|tok"; Path=/');
  assert.equal(absentA2O.a2o, null);
  assert.equal(absentA2O.a2oDeleted, false);

  // 2. Server deletes A2O via Set-Cookie -> session cookie strips A2O and foreground sync does not restore it
  const session = {
    username: 'alice',
    cookie: 'A2="alice-a2"; A2O="alice-a2o"',
    loggedInAt: 1700000005000,
  };
  const cookieUpdates = [];
  configureApiClient({
    webSession: session,
    webSessionExpired: false,
    onWebSessionCookieUpdated: (cookie) => cookieUpdates.push(cookie),
  });

  xhrResponses.push(
    new Response('<html><body>ok</body></html>', {
      status: 200,
      headers: { 'set-cookie': 'A2O=deleted; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Path=/' },
    }),
  );
  await requestWebWithMeta('/settings');
  assert.equal(getWebSession()?.cookie, 'A2="alice-a2"');
  assert.deepEqual(cookieUpdates, ['A2="alice-a2"']);

  cookieStoreState.snapshot = {
    hasA2: true,
    a2Count: 1,
    a2Cookie: 'A2="alice-a2"',
    domain: '.v2ex.com',
    isSessionOnly: false,
    hasA2O: false,
    cookieNames: ['A2'],
  };
  cookieStoreState.setCalls = [];
  await ensureNativeAuthCookieSynced(getWebSession(), { reason: 'foreground_resume' });
  assert.equal(cookieStoreState.setCalls.length, 0);

  // 3. Even without Set-Cookie deletion header, if storedCookieOnly retry with A2+A2O still hits /2fa,
  //    the revoked A2O is stripped from session so subsequent requests stop retrying
  const twoFaHtml =
    '<html><body><form action="/2fa" method="post"><input id="otp_code" name="code" /></form></body></html>';
  cookieUpdates.length = 0;
  configureApiClient({
    webSession: {
      username: 'alice',
      cookie: 'A2="alice-a2"; A2O="revoked-a2o"',
      loggedInAt: 1700000006000,
    },
    webSessionExpired: false,
    onWebSessionCookieUpdated: (cookie) => cookieUpdates.push(cookie),
  });

  cookieStoreState.available = false;
  xhrRequests.length = 0;
  xhrResponses.push(
    new Response(twoFaHtml, { status: 200 }),
    new Response(twoFaHtml, { status: 200 }),
  );
  await requestSignedInWeb('/mission/daily');
  assert.equal(xhrRequests.length, 2);
  assert.equal(getWebSession()?.cookie, 'A2="alice-a2"');
  assert.deepEqual(cookieUpdates, ['A2="alice-a2"']);

  // Next request hitting /2fa no longer retries because revoked A2O has been cleared
  xhrRequests.length = 0;
  xhrResponses.push(new Response(twoFaHtml, { status: 200 }));
  await requestSignedInWeb('/mission/daily');
  assert.equal(xhrRequests.length, 1);
});
