// Run with node --test scripts/web-auth.test.mjs (Node 24).
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { after, beforeEach, test } from 'node:test';

let clearCookiesCalls = 0;
const platformState = { OS: 'ios' };
const appState = { currentState: 'active', addEventListener: () => ({ remove() {} }) };

const stubs = {
  'react-native': `
    export const Platform = globalThis.__WA_PLATFORM__;
    export const AppState = globalThis.__WA_APP_STATE__;
    export const TurboModuleRegistry = { get: () => null };
    export const NativeModules = {
      Networking: {
        clearCookies(cb) {
          globalThis.__WA_CLEAR_COOKIES__();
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
};

globalThis.__WA_PLATFORM__ = platformState;
globalThis.__WA_APP_STATE__ = appState;
globalThis.__WA_CLEAR_COOKIES__ = () => {
  clearCookiesCalls += 1;
};
globalThis.__DEV__ = false;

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

const { configureApiClient, getWebSession } = await import('../src/api/client.ts');
const { web, buildSolanaSiwsMessage } = await import('../src/api/web.ts');
hooks.deregister();

const originalFetch = globalThis.fetch;
const originalXhr = globalThis.XMLHttpRequest;
const requests = [];
const responses = [];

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
      this.onabort?.();
    }
    async send(body) {
      requests.push([new URL(this._url).pathname, { method: this._method, headers: this.headers, body }]);
      const entry = responses.shift();
      assert(entry, `Unexpected XHR request: ${this._url}`);
      const resolved = typeof entry === 'function' ? await entry(this) : entry;
      if (this._aborted) return;
      if (resolved instanceof Error) {
        this.onerror?.();
        return;
      }
      this.status = resolved.status;
      this.responseURL = resolved.url || this._url;
      this._resHeaders = resolved.headers;
      this.responseText = await resolved.text();
      this.onload?.();
    }
  };
}

beforeEach(() => {
  platformState.OS = 'ios';
  clearCookiesCalls = 0;
  requests.length = 0;
  responses.length = 0;
  configureApiClient({ token: null, webSession: null, webSessionExpired: false });
  globalThis.fetch = async (url, init) => {
    requests.push([new URL(url).pathname, init]);
    const entry = responses.shift();
    assert(entry, `Unexpected fetch request: ${url}`);
    const resolved = typeof entry === 'function' ? await entry(init) : entry;
    if (resolved instanceof Error) throw resolved;
    return resolved;
  };
  globalThis.XMLHttpRequest = createMockXhrClass();
});

after(() => {
  globalThis.fetch = originalFetch;
  globalThis.XMLHttpRequest = originalXhr;
});

const SIGNED_IN_HTML =
  '<html><body><a href="/member/alice" class="top">alice</a><img src="https://cdn.example/a.png" class="avatar"><a href="/signout?once=77777">登出</a></body></html>';
const SIGNED_IN_NO_USERNAME_HTML =
  '<html><body><a href="/signout?once=88888">登出</a></body></html>';
const TWO_FA_HTML =
  '<html><body><form action="/2fa"><input id="otp_code" name="code"><input type="hidden" name="once" value="22222"></form></body></html>';
const TWO_FA_NO_ONCE_HTML =
  '<html><body><form action="/2fa"><input id="otp_code" name="code"></form></body></html>';

test('buildSolanaSiwsMessage formats SIWS payload and sessionStatus parses home user', async () => {
  const msg = buildSolanaSiwsMessage(
    {
      domain: 'www.v2ex.com',
      uri: 'https://www.v2ex.com',
      statement: 'Sign in',
      version: '1',
      chainId: 'mainnet',
      nonce: 'n1',
      issuedAt: '2026-12-17T00:00:00Z',
      expirationTime: '2026-12-17T00:05:00Z',
    },
    'PK123',
  );
  assert.match(msg, /www\.v2ex\.com wants you to sign in/);
  assert.match(msg, /Nonce: n1/);

  responses.push(new Response(SIGNED_IN_HTML, { status: 200 }));
  const status = await web.auth.sessionStatus();
  assert.deepEqual(status, {
    username: 'alice',
    avatar: 'https://cdn.example/a.png',
    once: '77777',
  });
});

test('web.auth.signin handles direct success, username fallbacks, cookie-lag redirect, 2FA, and errors', async () => {
  const baseParams = {
    username: 'alice',
    password: 'pw',
    code: '1234',
    once: '11111',
    usernameField: 'u',
    passwordField: 'p',
    codeField: 'c',
    next: '/',
    signinHost: 'https://www.v2ex.com',
  };

  // Direct success
  responses.push(new Response(SIGNED_IN_HTML, { status: 200 }));
  const ok1 = await web.auth.signin(baseParams);
  assert.equal(ok1.requires2fa, false);
  assert.equal(ok1.session.username, 'alice');

  // Signed-in without username falls back to GET / and non-email username
  responses.push(
    new Response(SIGNED_IN_NO_USERNAME_HTML, { status: 200 }),
    new Response('<html><body>no user</body></html>', { status: 200 }),
  );
  const ok2 = await web.auth.signin(baseParams);
  assert.equal(ok2.requires2fa, false);
  assert.equal(ok2.session.username, 'alice');

  // Email username fails if HTML has no username
  responses.push(
    new Response(SIGNED_IN_NO_USERNAME_HTML, { status: 200 }),
    new Response('<html><body>no user</body></html>', { status: 200 }),
  );
  await assert.rejects(
    () => web.auth.signin({ ...baseParams, username: 'alice@example.com' }),
    /未能识别用户名/,
  );

  // Cookie-lag unsigned response triggers follow-up GET /
  responses.push(
    new Response('<html><body>loading...</body></html>', { status: 200 }),
    new Response(SIGNED_IN_HTML, { status: 200 }),
  );
  const okLag = await web.auth.signin(baseParams);
  assert.equal(okLag.session.username, 'alice');

  // 2FA triggers fresh GET /2fa
  responses.push(
    new Response(TWO_FA_HTML, { status: 200 }),
    new Response(
      '<html><body><form action="/2fa"><input id="otp_code" name="code"><input type="hidden" name="once" value="33333"></form></body></html>',
      { status: 200 },
    ),
  );
  const res2fa = await web.auth.signin(baseParams);
  assert.deepEqual(res2fa, {
    requires2fa: true,
    once: '33333',
    signinHost: 'https://www.v2ex.com',
  });

  // 2FA missing once throws
  responses.push(
    new Response(TWO_FA_NO_ONCE_HTML, { status: 200 }),
    new Response(TWO_FA_NO_ONCE_HTML, { status: 200 }),
  );
  await assert.rejects(() => web.auth.signin(baseParams), /未能解析凭证/);

  // Problem error
  responses.push(
    new Response('<html><body><div class="problem"><ul><li>密码错误</li></ul></div></body></html>', {
      status: 200,
    }),
  );
  await assert.rejects(() => web.auth.signin(baseParams), /密码错误/);

  // Page message error
  responses.push(
    new Response('<html><body><form action="/signin"></form><div class="message">请先验证</div></body></html>', { status: 200 }),
  );
  await assert.rejects(() => web.auth.signin(baseParams), /请先验证/);

  // Captcha form failure fallback
  responses.push(
    new Response('<html><body><img id="captcha-image" src="/_captcha"></body></html>', {
      status: 200,
    }),
  );
  await assert.rejects(() => web.auth.signin(baseParams), /请检查账号、密码和验证码/);

  // Generic notice fallback (cookie-lag GET / also returns notice)
  responses.push(
    new Response('<html><body><div id="Main"><div class="box">登录被拒绝</div></div></body></html>', {
      status: 200,
    }),
    new Response('<html><body><div id="Main"><div class="box">登录被拒绝</div></div></body></html>', {
      status: 200,
    }),
  );
  await assert.rejects(() => web.auth.signin(baseParams), /登录被拒绝/);
});

test('web.auth.twoStepSignin handles direct success, settle GET /, stale once retry, and failures', async () => {
  // Direct success
  responses.push(new Response(SIGNED_IN_HTML, { status: 200 }));
  const r1 = await web.auth.twoStepSignin({ code: '123456', once: '111' });
  assert.equal(r1.ok, true);
  assert.equal(r1.session.username, 'alice');

  // Settle GET / resolves signed in
  responses.push(
    new Response(TWO_FA_HTML, { status: 200 }),
    new Response(SIGNED_IN_HTML, { status: 200 }),
  );
  const r2 = await web.auth.twoStepSignin({ code: '123456', once: '111' });
  assert.equal(r2.ok, true);

  // Stale once auto-retry with refreshed once
  responses.push(
    new Response(TWO_FA_HTML, { status: 200 }),
    new Response(
      '<html><body><form action="/2fa"><input id="otp_code"><input type="hidden" name="once" value="44444"></form></body></html>',
      { status: 200 },
    ),
    new Response(SIGNED_IN_HTML, { status: 200 }),
  );
  const r3 = await web.auth.twoStepSignin({ code: '123456', once: '111' });
  assert.equal(r3.ok, true);

  // Problem error
  responses.push(
    new Response(
      '<html><body><div class="problem"><ul><li>验证码无效</li></ul></div><input type="hidden" name="once" value="555"></body></html>',
      { status: 200 },
    ),
  );
  const rProb = await web.auth.twoStepSignin({ code: '000000', once: '111' });
  assert.equal(rProb.ok, false);
  assert.match(rProb.message, /验证码无效/);
  assert.equal(rProb.nextOnce, '555');

  // Still on /2fa with same once -> invalid/expired TOTP
  responses.push(
    new Response(TWO_FA_HTML, { status: 200 }),
    new Response(TWO_FA_HTML, { status: 200 }),
  );
  const rStill2fa = await web.auth.twoStepSignin({ code: '000000', once: '22222' });
  assert.equal(rStill2fa.ok, false);
  assert.match(rStill2fa.message, /两步验证码不正确或已过期/);

  // Signed-in without username even after fallback GET /
  responses.push(
    new Response(SIGNED_IN_NO_USERNAME_HTML, { status: 200 }),
    new Response(SIGNED_IN_NO_USERNAME_HTML, { status: 200 }),
  );
  const rNoUser = await web.auth.twoStepSignin({ code: '123456', once: '111' });
  assert.equal(rNoUser.ok, false);
  assert.match(rNoUser.message, /未能识别用户名/);
});

test('web.auth.signout calls remote /signout with parsed or fallback once and clears cookies', async () => {
  responses.push(
    new Response(SIGNED_IN_HTML, { status: 200 }),
    new Response('<html>logged out</html>', { status: 200 }),
  );
  await web.auth.signout();
  assert.equal(requests[1][0], '/signout');
  assert.equal(clearCookiesCalls, 1);

  // Fallback to session once when GET / fails
  requests.length = 0;
  configureApiClient({
    webSession: { username: 'alice', once: '99999' },
  });
  responses.push(new Error('network error'), new Response('ok', { status: 200 }));
  await web.auth.signout();
  assert.equal(getWebSession()?.username, 'alice');
  assert.equal(requests[1][0], '/signout');
  assert.equal(clearCookiesCalls, 2);

  // No once available -> still clears native cookies
  requests.length = 0;
  configureApiClient({ webSession: null });
  responses.push(new Error('network error'));
  await web.auth.signout();
  assert.equal(requests.length, 1);
  assert.equal(clearCookiesCalls, 3);
});
