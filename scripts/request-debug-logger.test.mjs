// Run with node --test scripts/request-debug-logger.test.mjs (Node 24).
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { after, beforeEach, test } from 'node:test';

const stubs = {
  'react-native': 'export const NativeModules={}, Platform={OS:"ios"}, TurboModuleRegistry={};',
  '@/utils/format': 'export const normalizeAvatarUrl = x => x;',
  '@/widgets/syncHotTopicsWidget':
    'export const syncHotTopicsToWidget=()=>{}, syncLatestTopicsToWidget=()=>{};',
  '@/widgets/syncNodeTopicsWidget': 'export const syncNodeTopicsToWidget=()=>{};',
  '../../modules/v2pal-html-parser':
    'export const parseTopicPageNative = () => null, parseWebTopicsNative = () => null;',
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
  formatByteSize,
  formatRateLimit,
  formatRequestOffset,
  formatRequestTimestamp,
  isRequestDebugLoggingEnabled,
  sanitizeUrlForLog,
  startRequestDebugLog,
  withRequestDebugSource,
} = await import('../src/api/requestDebugLogger.ts');
const { configureApiClient, requestV2, requestWebWithMeta } = await import('../src/api/client.ts');
hooks.deregister();

const originalDevDescriptor = Object.getOwnPropertyDescriptor(globalThis, '__DEV__');
const originalToggleDescriptor = Object.getOwnPropertyDescriptor(
  globalThis,
  '__V2PAL_REQUEST_LOG__',
);
const originalLog = console.log;
const originalWarn = console.warn;
const originalFetch = globalThis.fetch;
const originalXhr = globalThis.XMLHttpRequest;

const logs = [];
const warns = [];

function restoreGlobals() {
  if (originalDevDescriptor) {
    Object.defineProperty(globalThis, '__DEV__', originalDevDescriptor);
  } else {
    delete globalThis.__DEV__;
  }
  if (originalToggleDescriptor) {
    Object.defineProperty(globalThis, '__V2PAL_REQUEST_LOG__', originalToggleDescriptor);
  } else {
    delete globalThis.__V2PAL_REQUEST_LOG__;
  }
  console.log = originalLog;
  console.warn = originalWarn;
  globalThis.fetch = originalFetch;
  globalThis.XMLHttpRequest = originalXhr;
}

beforeEach(() => {
  logs.length = 0;
  warns.length = 0;
  console.log = (...args) => logs.push(args);
  console.warn = (...args) => warns.push(args);
  delete globalThis.__V2PAL_REQUEST_LOG__;
  globalThis.__DEV__ = true;
});

after(() => {
  restoreGlobals();
});

test('isRequestDebugLoggingEnabled respects __DEV__ and runtime toggle', () => {
  delete globalThis.__DEV__;
  assert.equal(isRequestDebugLoggingEnabled(), false);
  assert.equal(startRequestDebugLog('V2', 'GET', 'https://www.v2ex.com/api/v2/topics/1'), null);

  globalThis.__DEV__ = false;
  assert.equal(isRequestDebugLoggingEnabled(), false);
  assert.equal(startRequestDebugLog('WEB', 'GET', 'https://www.v2ex.com/t/1'), null);

  globalThis.__DEV__ = true;
  assert.equal(isRequestDebugLoggingEnabled(), true);

  globalThis.__V2PAL_REQUEST_LOG__ = false;
  assert.equal(isRequestDebugLoggingEnabled(), false);
  assert.equal(startRequestDebugLog('WEB', 'GET', 'https://www.v2ex.com/t/1'), null);
  assert.equal(logs.length, 0);
  assert.equal(warns.length, 0);
});

test('sanitizeUrlForLog redacts sensitive query keys and keeps safe ones', () => {
  const sanitized = sanitizeUrlForLog(
    'https://www.v2ex.com/thank/topic/123?once=98765&token=abc&Key=xyz&p=2&tab=tech&q=expo',
  );
  const parsed = new URL(sanitized);
  assert.equal(parsed.searchParams.get('once'), '***');
  assert.equal(parsed.searchParams.get('token'), '***');
  assert.equal(parsed.searchParams.get('Key'), '***');
  assert.equal(parsed.searchParams.get('p'), '2');
  assert.equal(parsed.searchParams.get('tab'), 'tech');
  assert.equal(parsed.searchParams.get('q'), 'expo');

  const fallback = sanitizeUrlForLog(
    '/signin?secret=s1&code=123456&password=pw&client_id=cid&next=/',
  );
  assert.match(fallback, /secret=\*\*\*/);
  assert.match(fallback, /code=\*\*\*/);
  assert.match(fallback, /password=\*\*\*/);
  assert.match(fallback, /client_id=\*\*\*/);
  assert.match(fallback, /next=\//);
});

test('formatByteSize and formatRateLimit format values cleanly', () => {
  assert.equal(formatByteSize(undefined), null);
  assert.equal(formatByteSize(-1), null);
  assert.equal(formatByteSize(512), '512B');
  assert.equal(formatByteSize(2048), '2.0KB');
  assert.equal(formatByteSize(1.5 * 1024 * 1024), '1.5MB');

  const headers = new Headers({
    'X-Rate-Limit-Remaining': '580',
    'X-Rate-Limit-Limit': '600',
  });
  assert.equal(formatRateLimit(headers), 'rl:580/600');
  assert.equal(formatRateLimit(new Headers()), null);
});

test('formatRequestOffset and formatRequestTimestamp produce human-readable output', () => {
  assert.equal(formatRequestOffset(-10), '+0ms');
  assert.equal(formatRequestOffset(0), '+0ms');
  assert.equal(formatRequestOffset(999), '+999ms');
  assert.equal(formatRequestOffset(1000), '+1s');
  assert.equal(formatRequestOffset(2500), '+2s');
  assert.equal(formatRequestOffset(59_999), '+59s');
  assert.equal(formatRequestOffset(60_000), '+1m');
  assert.equal(formatRequestOffset(70_000), '+1m10s');
  assert.equal(formatRequestOffset(529_613), '+8m49s');
  assert.equal(formatRequestOffset(3_600_000), '+1h');
  assert.equal(formatRequestOffset(3_660_000), '+1h1m');
  assert.equal(formatRequestOffset(3_665_000), '+1h1m5s');
  assert.equal(formatRequestOffset(3_605_000), '+1h0m5s');

  const sample = new Date(2026, 11, 19, 8, 5, 9).getTime();
  assert.equal(formatRequestTimestamp(sample), '08:05:09');
});

test('handle logs 2xx, redirects, warnings, aborts, errors, and is idempotent', () => {
  const okHandle = startRequestDebugLog('WEB', 'get', 'https://www.v2ex.com/t/1?once=1234', {
    transport: 'xhr',
  });
  okHandle.finish({
    status: 200,
    bytes: 4096,
    finalUrl: 'https://www.v2ex.com/t/1?p=2&token=secret',
    rateLimit: 'rl:99/100',
  });
  // Idempotent second call must be ignored
  okHandle.finish({ status: 500 });
  okHandle.fail(new Error('ignored'));

  assert.equal(logs.length, 1);
  assert.equal(warns.length, 0);
  assert.match(
    logs[0][0],
    /^\[REQ #\d+\]\[\d{2}:\d{2}:\d{2}\]\[\+(?:\d+ms|\d+s|\d+m(?:\d+s)?|\d+h(?:\d+m(?:\d+s)?)?)\]\[WEB\] GET https:\/\/www\.v2ex\.com\/t\/1\?once=\*\*\* -> 200 \(\d+ms, 4\.0KB, xhr, rl:99\/100\) => https:\/\/www\.v2ex\.com\/t\/1\?p=2&token=\*\*\*$/,
  );

  const warnHandle = startRequestDebugLog('WEB', 'POST', 'https://www.v2ex.com/signin');
  warnHandle.finish({
    status: 403,
    bytes: 300,
    note: 'CF_CHALLENGE',
    bodySnippet: '<title>Just a moment...</title>',
  });
  assert.equal(warns.length, 1);
  assert.match(
    warns[0][0],
    /^\[REQ #\d+\]\[\d{2}:\d{2}:\d{2}\]\[\+(?:\d+ms|\d+s|\d+m(?:\d+s)?|\d+h(?:\d+m(?:\d+s)?)?)\]\[WEB\] POST https:\/\/www\.v2ex\.com\/signin -> 403 \(\d+ms, 300B, CF_CHALLENGE\)$/,
  );
  assert.deepEqual(warns[0][1], { bodySnippet: '<title>Just a moment...</title>' });

  const abortHandle = startRequestDebugLog('V2', 'GET', 'https://www.v2ex.com/api/v2/topics/1');
  const abortErr = new Error('Aborted');
  abortErr.name = 'AbortError';
  abortHandle.fail(abortErr);
  assert.equal(logs.length, 2);
  assert.match(
    logs[1][0],
    /^\[REQ #\d+\]\[\d{2}:\d{2}:\d{2}\]\[\+(?:\d+ms|\d+s|\d+m(?:\d+s)?|\d+h(?:\d+m(?:\d+s)?)?)\]\[V2\] .* -> ABORTED \(\d+ms\)$/,
  );

  const errHandle = startRequestDebugLog('WEB', 'GET', 'https://www.v2ex.com/mission/daily', {
    transport: 'xhr',
  });
  const netErr = Object.assign(new Error('网页请求失败，请检查网络连接'), {
    nativeDetail: 'The Internet connection appears to be offline.',
  });
  errHandle.fail(netErr);
  assert.equal(warns.length, 2);
  assert.match(
    warns[1][0],
    /^\[REQ #\d+\]\[\d{2}:\d{2}:\d{2}\]\[\+(?:\d+ms|\d+s|\d+m(?:\d+s)?|\d+h(?:\d+m(?:\d+s)?)?)\]\[WEB\] .* -> ERROR \(\d+ms, xhr\): 网页请求失败，请检查网络连接 \(The Internet connection appears to be offline\.\)$/,
  );
});

test('withRequestDebugSource and options.source tag requests and restore outer scopes cleanly', () => {
  const outer = withRequestDebugSource('HomeSnapshotSync', () => {
    const h1 = startRequestDebugLog('V1', 'GET', 'https://www.v2ex.com/api/topics/hot.json');
    h1?.finish({ status: 200 });

    withRequestDebugSource(
      'FallbackTag',
      () => {
        const h2 = startRequestDebugLog('WEB', 'GET', 'https://www.v2ex.com/?tab=hot');
        h2?.finish({ status: 200 });
      },
      { onlyIfUnset: true },
    );

    const h3 = startRequestDebugLog('WEB', 'GET', 'https://www.v2ex.com/?tab=tech', {
      source: 'ExplicitSource',
    });
    h3?.finish({ status: 200 });
    return 'done';
  });

  assert.equal(outer, 'done');

  const h4 = startRequestDebugLog('V1', 'GET', 'https://www.v2ex.com/api/nodes/all.json');
  h4?.finish({ status: 200 });

  assert.equal(logs.length, 4);
  assert.match(logs[0][0], /^\[REQ #\d+\]\[\d{2}:\d{2}:\d{2}\]\[\+[^\]]+\]\[HomeSnapshotSync\]\[V1\] GET /);
  assert.match(logs[1][0], /^\[REQ #\d+\]\[\d{2}:\d{2}:\d{2}\]\[\+[^\]]+\]\[HomeSnapshotSync\]\[WEB\] GET /);
  assert.match(logs[2][0], /^\[REQ #\d+\]\[\d{2}:\d{2}:\d{2}\]\[\+[^\]]+\]\[ExplicitSource\]\[WEB\] GET /);
  assert.match(logs[3][0], /^\[REQ #\d+\]\[\d{2}:\d{2}:\d{2}\]\[\+[^\]]+\]\[V1\] GET /);

  globalThis.__DEV__ = false;
  const skipped = withRequestDebugSource('Hidden', () =>
    startRequestDebugLog('V1', 'GET', 'https://www.v2ex.com/api/topics/hot.json'),
  );
  assert.equal(skipped, null);
  assert.equal(logs.length, 4);
});

test('requestV2 and requestWebWithMeta emit __DEV__ request logs without altering return values', async () => {
  configureApiClient({
    host: 'https://www.v2ex.com',
    token: 'test-token-123',
    webSession: null,
  });

  globalThis.fetch = async () =>
    new Response(JSON.stringify({ success: true, result: { id: 42, title: 'Hello' } }), {
      status: 200,
      headers: {
        'content-type': 'application/json',
        'X-Rate-Limit-Remaining': '599',
        'X-Rate-Limit-Limit': '600',
      },
    });

  const topic = await requestV2('/topics/42');
  assert.deepEqual(topic, { id: 42, title: 'Hello' });

  class MockXMLHttpRequest {
    headers = {};
    status = 200;
    responseURL = 'https://www.v2ex.com/t/42?p=1';
    responseText = '<html><title>V2EX</title></html>';
    response = null;
    responseType = '';
    timeout = 0;
    withCredentials = false;
    onload = null;
    onerror = null;
    ontimeout = null;
    onabort = null;
    open() {}
    setRequestHeader(k, v) {
      this.headers[k] = v;
    }
    getResponseHeader() {
      return null;
    }
    send() {
      queueMicrotask(() => this.onload?.());
    }
  }

  globalThis.XMLHttpRequest = MockXMLHttpRequest;
  const webRes = await requestWebWithMeta('/t/42?once=secret123');
  assert.equal(webRes.html, '<html><title>V2EX</title></html>');
  assert.equal(webRes.finalUrl, 'https://www.v2ex.com/t/42?p=1');

  assert.equal(logs.length, 2);
  assert.match(
    logs[0][0],
    /^\[REQ #\d+\]\[\d{2}:\d{2}:\d{2}\]\[\+[^\]]+\]\[V2\] GET https:\/\/www\.v2ex\.com\/api\/v2\/topics\/42 -> 200 .*rl:599\/600/,
  );
  assert.match(
    logs[1][0],
    /^\[REQ #\d+\]\[\d{2}:\d{2}:\d{2}\]\[\+[^\]]+\]\[WEB\] GET https:\/\/www\.v2ex\.com\/t\/42\?once=\*\*\* -> 200 .*xhr\) => https:\/\/www\.v2ex\.com\/t\/42\?p=1$/,
  );
});
