// Run with node --test scripts/solana-auth.test.mjs (Node 24).
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { after, beforeEach, test } from 'node:test';

let clearCookiesCalls = 0;
const platformState = { OS: 'ios' };
const appStateListeners = new Set();
const appState = {
  currentState: 'active',
  addEventListener(_event, listener) {
    appStateListeners.add(listener);
    return {
      remove() {
        appStateListeners.delete(listener);
      },
    };
  },
};

function emitAppState(nextState) {
  appState.currentState = nextState;
  for (const listener of [...appStateListeners]) {
    listener(nextState);
  }
}

const stubs = {
  'react-native': `
    export const Platform = globalThis.__TEST_PLATFORM__;
    export const AppState = globalThis.__TEST_APP_STATE__;
    export const TurboModuleRegistry = { get: () => null };
    export const NativeModules = {
      Networking: {
        clearCookies(cb) {
          globalThis.__TEST_ON_CLEAR_COOKIES__();
          cb(true);
        },
      },
    };
  `,
  'expo-crypto': 'export const getRandomBytes = (n) => new Uint8Array(n);',
  'expo-linking':
    'export const addEventListener = () => ({ remove() {} }), parse = () => ({}), openURL = async () => {}, canOpenURL = async () => false;',
  '@/utils/format': 'export const normalizeAvatarUrl = x => x;',
  '@/widgets/syncHotTopicsWidget':
    'export const syncHotTopicsToWidget=()=>{}, syncLatestTopicsToWidget=()=>{};',
  '@/widgets/syncNodeTopicsWidget': 'export const syncNodeTopicsToWidget=()=>{};',
  '../../modules/v2pal-html-parser':
    'export const parseTopicPageNative = () => null, parseWebTopicsNative = () => null;',
  '../../modules/v2pal-cookie-store':
    'export const isCookieStoreNativeAvailable = () => false, getV2exAuthCookieSnapshotNative = async () => null, setV2exAuthCookieNative = async () => false;',
};

globalThis.__TEST_PLATFORM__ = platformState;
globalThis.__TEST_APP_STATE__ = appState;
globalThis.__TEST_ON_CLEAR_COOKIES__ = () => {
  clearCookiesCalls += 1;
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
const { waitForAppActiveAfterCallback } = await import('../src/services/solana/phantom.ts');
hooks.deregister();

const originalFetch = globalThis.fetch;
const originalXhr = globalThis.XMLHttpRequest;
const originalFileReader = globalThis.FileReader;
globalThis.__DEV__ = false;

const requests = [];
const responses = [];
let abortedXhrCount = 0;

function createMockXhrClass() {
  return class MockXMLHttpRequest {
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
    _aborted = false;
    _response = '';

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

    abort() {
      this._aborted = true;
      abortedXhrCount += 1;
      this.onabort?.();
    }

    async send(body) {
      requests.push([
        new URL(this._url).pathname,
        { method: this._method, headers: this.headers, body },
      ]);
      const entry = responses.shift();
      assert(entry, `Unexpected XHR request: ${this._url}`);
      const resolved = typeof entry === 'function' ? await entry(this) : entry;
      if (this._aborted) return;
      if (resolved instanceof Error) {
        this._response = resolved.message;
        this.onerror?.();
        return;
      }
      this.status = resolved.status;
      this.responseURL = resolved.url || this._url;
      this._resHeaders = resolved.headers;
      if (this.responseType === 'blob') {
        this.response = await resolved.blob();
      } else {
        this.responseText = await resolved.text();
      }
      this.onload?.();
    }
  };
}

class MockFileReader {
  result = null;
  onloadend = null;
  onerror = null;

  readAsDataURL(blob) {
    Promise.resolve(blob.text())
      .then((text) => {
        this.result = `data:image/png;base64,${Buffer.from(text).toString('base64')}`;
        this.onloadend?.();
      })
      .catch((err) => {
        this.onerror?.(err);
      });
  }
}

const VALID_NONCE_PAYLOAD = {
  domain: 'www.v2ex.com',
  uri: 'https://www.v2ex.com',
  statement: 'Sign in to V2EX with Solana',
  version: '1',
  chainId: 'mainnet',
  nonce: 'abc12345',
  issuedAt: '2026-12-17T00:00:00Z',
  expirationTime: '2026-12-17T00:05:00Z',
};

beforeEach(() => {
  platformState.OS = 'ios';
  appState.currentState = 'active';
  appStateListeners.clear();
  clearCookiesCalls = 0;
  abortedXhrCount = 0;
  requests.length = 0;
  responses.length = 0;

  configureApiClient({
    token: null,
    webSession: null,
    webSessionExpired: false,
  });

  globalThis.fetch = async (url, init) => {
    requests.push([new URL(url).pathname, init]);
    const entry = responses.shift();
    assert(entry, `Unexpected fetch request: ${url}`);
    const resolved = typeof entry === 'function' ? await entry(init) : entry;
    if (resolved instanceof Error) throw resolved;
    return resolved;
  };
  globalThis.XMLHttpRequest = createMockXhrClass();
  globalThis.FileReader = MockFileReader;
});

after(() => {
  globalThis.fetch = originalFetch;
  globalThis.XMLHttpRequest = originalXhr;
  globalThis.FileReader = originalFileReader;
  delete globalThis.__DEV__;
  delete globalThis.__TEST_PLATFORM__;
  delete globalThis.__TEST_APP_STATE__;
  delete globalThis.__TEST_ON_CLEAR_COOKIES__;
});

test('web.auth.solanaNonce retries transient NETWORK_ERROR and refreshes GET /signin before retrying POST', async () => {
  responses.push(
    new Error('The network connection was lost.'),
    new Response('<html><body><form action="/signin"></form></body></html>', { status: 200 }),
    new Response(JSON.stringify(VALID_NONCE_PAYLOAD), { status: 200 }),
  );

  const result = await web.auth.solanaNonce({ signinHost: 'https://www.v2ex.com' });
  assert.equal(result.nonce, 'abc12345');
  assert.equal(result.signinHost, 'https://www.v2ex.com');
  assert.deepEqual(
    requests.map(([path, opts]) => `${opts.method} ${path}`),
    ['POST /auth/solana/nonce', 'GET /signin', 'POST /auth/solana/nonce'],
  );
  assert.equal(clearCookiesCalls, 0);
});

test('web.auth.solanaNonce does not retry non-network errors such as Cloudflare 403 or HTTP 400', async () => {
  responses.push(
    new Response('<title>Just a moment...</title>cf-browser-verification', { status: 403 }),
  );

  await assert.rejects(
    web.auth.solanaNonce({ signinHost: 'https://www.v2ex.com' }),
    (err) => err.status === 403 && err.code === 'API_ERROR',
  );
  assert.equal(requests.length, 1);
});

test('web.auth.solanaSignin retries POST /auth/solana without GET /signin, retries GET /, and does not retry HTTP 400', async () => {
  const signedInHomeHtml = `
    <html><body>
      <a href="/member/soluser" class="top">soluser</a>
      <a href="/signout?once=112233">登出</a>
    </body></html>
  `;

  // 1. Transient NETWORK_ERROR on POST /auth/solana and GET / both recover
  responses.push(
    new Error('Software caused connection abort'),
    new Response(JSON.stringify({ success: true, member_id: 1, auth_mode: 'siws' }), {
      status: 200,
    }),
    new Error('The network connection was lost.'),
    new Response(signedInHomeHtml, { status: 200 }),
  );

  const res = await web.auth.solanaSignin({
    publicKey: 'FakePubKey',
    message: 'siws message',
    signatureHex: 'deadbeef',
    signinHost: 'https://www.v2ex.com',
  });

  assert.equal(res.requires2fa, false);
  assert.equal(res.session.username, 'soluser');
  assert.equal(res.session.once, '112233');
  assert.deepEqual(
    requests.map(([path, opts]) => `${opts.method} ${path}`),
    ['POST /auth/solana', 'POST /auth/solana', 'GET /', 'GET /'],
  );

  // 2. HTTP 400 JSON business error surfaces immediately without retry
  requests.length = 0;
  responses.push(
    new Response(JSON.stringify({ success: false, message: '签名已过期' }), { status: 400 }),
  );

  await assert.rejects(
    web.auth.solanaSignin({
      publicKey: 'FakePubKey',
      message: 'siws message',
      signatureHex: 'deadbeef',
      signinHost: 'https://www.v2ex.com',
    }),
    (err) => err.status === 400 && err.code === 'API_ERROR' && err.message === '签名已过期',
  );
  assert.equal(requests.length, 1);
});

test('web.auth.signout aborts dangling in-flight requests before clearing native cookies on timeout', async () => {
  // Hang GET / until aborted (simulates slow network exceeding REMOTE_SIGNOUT_TIMEOUT_MS)
  responses.push(
    () =>
      new Promise(() => {
        // never resolves; aborted by signout timeout / finally
      }),
  );

  await web.auth.signout('998877');
  assert.equal(abortedXhrCount, 1);
  assert.equal(clearCookiesCalls, 1);
  assert.equal(requests.length, 1);
  assert.equal(requests[0][0], '/');
});

test('web.auth.signinInfo respects AbortSignal and stops before clearNativeCookies or follow-up requests', async () => {
  // 1. Pre-aborted signal skips clearNativeCookies and network requests entirely
  const preAborted = new AbortController();
  preAborted.abort();
  await assert.rejects(
    web.auth.signinInfo({ forceClearSession: true, signal: preAborted.signal }),
    (err) => err.name === 'AbortError',
  );
  assert.equal(clearCookiesCalls, 0);
  assert.equal(requests.length, 0);

  // 2. Aborting mid-flight aborts XHR and never hits /_captcha
  const midController = new AbortController();
  responses.push(
    () =>
      new Promise(() => {
        setTimeout(() => midController.abort(), 10);
      }),
  );
  await assert.rejects(
    web.auth.signinInfo({ signal: midController.signal }),
    (err) => err.name === 'AbortError',
  );
  assert.equal(abortedXhrCount, 1);
  assert.equal(requests.length, 1);
  assert.equal(requests[0][0], '/signin');
});

test('waitForAppActiveAfterCallback waits for AppState active plus settleMs and falls back to maxWaitMs', async () => {
  // 1. Transitions from background -> active before maxWaitMs
  appState.currentState = 'background';
  let resolved = false;
  const waitPromise = waitForAppActiveAfterCallback({ settleMs: 25, maxWaitMs: 500 }).then(() => {
    resolved = true;
  });

  await new Promise((r) => setTimeout(r, 20));
  assert.equal(resolved, false);

  emitAppState('active');
  await new Promise((r) => setTimeout(r, 5));
  // Should still wait settleMs after becoming active
  assert.equal(resolved, false);

  await waitPromise;
  assert.equal(resolved, true);
  assert.equal(appStateListeners.size, 0);

  // 2. Falls back to maxWaitMs if active never fires
  appState.currentState = 'inactive';
  const start = Date.now();
  await waitForAppActiveAfterCallback({ settleMs: 10, maxWaitMs: 40 });
  assert.ok(Date.now() - start >= 35);
  assert.equal(appStateListeners.size, 0);
});
