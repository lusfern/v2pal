// Run with node --test scripts/web-session-health.test.mjs (Node 24).
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { after, beforeEach, test } from 'node:test';

let clearCookiesCalls = 0;
const platformState = { OS: 'web' };

const stubs = {
  'react-native': `
    export const Platform = globalThis.__TEST_PLATFORM__;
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

const { configureApiClient, isWebSessionExpired, notifyWebSessionExpired, requestWebWithMeta } =
  await import('../src/api/client.ts');
const { clearWebRuntimeCaches, web } = await import('../src/api/web.ts');
hooks.deregister();

const originalFetch = globalThis.fetch;
const originalXhr = globalThis.XMLHttpRequest;
const originalFileReader = globalThis.FileReader;
globalThis.__DEV__ = false;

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
      requests.push([
        new URL(this._url).pathname,
        { method: this._method, headers: this.headers, body },
      ]);
      const response = responses.shift();
      assert(response, `Unexpected XHR request: ${this._url}`);
      if (response instanceof Error) {
        this.onerror?.();
        return;
      }
      this.status = response.status;
      this.responseURL = response.url || this._url;
      this._resHeaders = response.headers;
      if (this.responseType === 'blob') {
        this.response = await response.blob();
      } else {
        this.responseText = await response.text();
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

beforeEach(() => {
  platformState.OS = 'web';
  clearCookiesCalls = 0;
  requests.length = 0;
  responses.length = 0;

  configureApiClient({
    token: null,
    webSession: {
      username: 'tester',
      loggedInAt: 1700000000000,
    },
    webSessionExpired: false,
  });

  globalThis.fetch = async (url, init) => {
    requests.push([new URL(url).pathname, init]);
    const response = responses.shift();
    assert(response, `Unexpected fetch request: ${url}`);
    if (response instanceof Error) throw response;
    return response;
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
  delete globalThis.__TEST_ON_CLEAR_COOKIES__;
});

test('configureApiClient preserves webSessionExpired for same session hydration and resets on new session or logout', () => {
  notifyWebSessionExpired();
  assert.equal(isWebSessionExpired(), true);

  // Background task re-hydrating the exact same session must NOT clear expired state
  configureApiClient({
    token: null,
    webSession: {
      username: 'Tester',
      loggedInAt: 1700000000000,
    },
  });
  assert.equal(isWebSessionExpired(), true);

  // Logging in again (different loggedInAt) resets expired state
  configureApiClient({
    webSession: {
      username: 'tester',
      loggedInAt: 1700000001234,
    },
  });
  assert.equal(isWebSessionExpired(), false);

  notifyWebSessionExpired();
  assert.equal(isWebSessionExpired(), true);

  // Logging out (null) resets expired state
  configureApiClient({ webSession: null });
  assert.equal(isWebSessionExpired(), false);
});

test('topics with 2FA or 两步验证 in title do not trigger 2FA session expiry while real /2fa form does', async () => {
  const topicHtmlWith2faTitle = `
    <html>
      <head><title>关于开启 2FA 两步验证的经验分享 - V2EX</title></head>
      <body>
        <a href="/signout?once=12345">登出</a>
        <div class="header">
          <a href="/member/author">author</a>
          <h1>关于开启 2FA 两步验证的经验分享</h1>
        </div>
        <div class="topic_content">正文内容</div>
        <form method="post" action="/t/9001">
          <textarea name="content"></textarea>
          <input type="hidden" name="once" value="12345" />
        </form>
      </body>
    </html>
  `;

  const topicAfterReplyHtml = `
    <html>
      <head><title>关于开启 2FA 两步验证的经验分享 - V2EX</title></head>
      <body>
        <a href="/signout?once=12346">登出</a>
        <div id="r_888" class="cell">
          <table><tr><td>
            <strong><a href="/member/tester" class="dark">tester</a></strong>
            <div class="reply_content">已开启</div>
          </td></tr></table>
        </div>
      </body>
    </html>
  `;

  responses.push(
    new Response(topicHtmlWith2faTitle, { status: 200 }),
    new Response(topicHtmlWith2faTitle, { status: 200 }),
    new Response(topicAfterReplyHtml, { status: 200 }),
  );

  const detail = await web.topics.get(9001);
  assert.equal(detail.id, 9001);
  assert.equal(isWebSessionExpired(), false);

  const replies = await web.topics.replies(9001, 1, { bypassCache: true });
  assert.equal(replies.items.length, 0);
  assert.equal(isWebSessionExpired(), false);

  const posted = await web.topics.reply(9001, '已开启');
  assert.equal(posted.content, '已开启');
  assert.equal(isWebSessionExpired(), false);

  // Real 2FA challenge form should mark session expired and throw UNAUTHORIZED
  const real2faHtml = `
    <html>
      <head><title>V2EX › 两步验证</title></head>
      <body>
        <a href="/signout?once=999">登出</a>
        <form method="post" action="/2fa">
          <input id="otp_code" name="code" />
          <input type="hidden" name="once" value="999" />
        </form>
      </body>
    </html>
  `;
  responses.push(new Response(real2faHtml, { status: 200 }));

  await assert.rejects(
    web.topics.get(9002),
    (err) => err.status === 401 && err.code === 'UNAUTHORIZED',
  );
  assert.equal(isWebSessionExpired(), true);
});

test('requestWebWithMeta sends no-store headers to bypass stale HTTP caches', async () => {
  responses.push(new Response('<html><body>ok</body></html>', { status: 200 }));
  await requestWebWithMeta('/mission/daily');

  assert.equal(requests.length, 1);
  assert.equal(requests[0][0], '/mission/daily');
  assert.equal(requests[0][1].headers['Cache-Control'], 'no-cache, no-store, max-age=0');
  assert.equal(requests[0][1].headers.Pragma, 'no-cache');
});

test('transient unauthenticated GET retries once and recovers without expiring session, while persistent unauthenticated GET expires', async () => {
  const loggedOutHtml = `
    <html><body>
      <a href="/signin">登录</a>
      <form action="/signin" method="post"></form>
    </body></html>
  `;
  const signedInMissionHtml = `
    <html><body>
      <a href="/signout?once=333">登出</a>
      <input type="button" onclick="location.href = '/mission/daily/redeem?once=333';" />
    </body></html>
  `;
  const topicSignedInHtml = `
    <html><body>
      <a href="/signout?once=444">登出</a>
      <form method="post" action="/t/500">
        <textarea name="content"></textarea>
        <input type="hidden" name="once" value="444" />
      </form>
    </body></html>
  `;
  const topicReplyPostedHtml = `
    <html><body>
      <a href="/signout?once=445">登出</a>
      <div id="r_701" class="cell">
        <strong><a href="/member/tester" class="dark">tester</a></strong>
        <div class="reply_content">hello</div>
      </div>
    </body></html>
  `;

  // 1. Transient logged-out response on checkinStatus recovers on single retry
  responses.push(
    new Response(loggedOutHtml, { status: 200 }),
    new Response(signedInMissionHtml, { status: 200 }),
  );
  const status = await web.members.checkinStatus();
  assert.equal(status.checkedIn, false);
  assert.equal(status.redeemPath, '/mission/daily/redeem?once=333');
  assert.equal(requests.length, 2);
  assert.equal(isWebSessionExpired(), false);

  // 2. Transient logged-out response on reply's initial GET /t/:id recovers on single retry
  clearWebRuntimeCaches();
  requests.length = 0;
  responses.push(
    new Response(loggedOutHtml, { status: 200 }),
    new Response(topicSignedInHtml, { status: 200 }),
    new Response(topicReplyPostedHtml, { status: 200 }),
  );
  const reply = await web.topics.reply(500, 'hello');
  assert.equal(reply.content, 'hello');
  assert.equal(requests.length, 3);
  assert.equal(isWebSessionExpired(), false);

  // 3. Persistent logged-out response expires session after 1 retry
  requests.length = 0;
  responses.push(
    new Response(loggedOutHtml, { status: 200 }),
    new Response(loggedOutHtml, { status: 200 }),
  );
  await assert.rejects(
    web.members.checkinStatus(),
    (err) => err.status === 401 && err.code === 'UNAUTHORIZED',
  );
  assert.equal(requests.length, 2);
  assert.equal(isWebSessionExpired(), true);
});

test('web.auth.signinInfo preserves active native cookies unless forceClearSession is requested', async () => {
  platformState.OS = 'ios';

  const alreadyLoggedInHtml = `
    <html><body>
      <a href="/member/tester" class="top">tester</a>
      <a href="/signout?once=555">登出</a>
    </body></html>
  `;
  const signinFormHtml = `
    <html><body>
      <form method="post" action="/signin">
        <input type="text" name="user_field" />
        <input type="password" name="pass_field" />
        <img id="captcha-image" src="/_captcha?once=777" />
        <input type="text" name="code_field" />
        <input type="hidden" name="once" value="777" />
      </form>
    </body></html>
  `;

  // Active web session: signinInfo() must NOT clear native cookies and returns alreadyLoggedIn
  responses.push(new Response(alreadyLoggedInHtml, { status: 200 }));
  const activeInfo = await web.auth.signinInfo();
  assert.equal(clearCookiesCalls, 0);
  assert.equal(requests.length, 1);
  assert.equal(activeInfo.alreadyLoggedIn, true);
  assert.equal(activeInfo.alreadyLoggedInUsername, 'tester');

  // Explicit forceClearSession: clears native cookies and loads fresh signin form + captcha
  requests.length = 0;
  responses.push(
    new Response(signinFormHtml, { status: 200 }),
    new Response('fake-png-bytes', { status: 200, headers: { 'content-type': 'image/png' } }),
  );
  const resetInfo = await web.auth.signinInfo({ forceClearSession: true });
  assert.equal(clearCookiesCalls, 1);
  assert.equal(requests.length, 2);
  assert.equal(requests[0][0], '/signin');
  assert.equal(requests[1][0], '/_captcha');
  assert.equal(resetInfo.alreadyLoggedIn, undefined);
  assert.equal(resetInfo.once, '777');
  assert.ok(resetInfo.captchaDataUri?.startsWith('data:image/png;base64,'));
});
