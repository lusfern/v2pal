import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { after, beforeEach, test } from 'node:test';

import {
  decideEchAutoRefreshAction,
  ECH_AUTO_REFRESH_INTERVAL_MS,
  ECH_REFRESH_MIN_GAP_MS,
} from '../src/services/ech/autoRefreshLogic.ts';
import {
  echRequest,
  isEchHost,
  resolveEchRoutesUrl,
  validateEchRoutesUrl,
} from '../src/services/ech/request.ts';

const calls = [];
const native = {
  enabled: () => false,
  setEnabled: (value) => calls.push(['toggle', value]),
  request: async (...args) => {
    calls.push(args);
    const [, url] = args;
    return {
      url,
      status: 200,
      headers: { 'content-type': 'image/png' },
      data: args.at(-1) ? 'YWJj' : url.includes('/api/') ? '[]' : 'web',
    };
  },
  cancel: (id) => calls.push(['cancel', id]),
};

globalThis.__ech = native;
const hooks = registerHooks({
  resolve(name, context, next) {
    if (name === 'react-native' && context.parentURL?.endsWith('?ios')) {
      return {
        shortCircuit: true,
        url: 'data:text/javascript,export const Platform={OS:"ios",Version:"16.4"}',
      };
    }
    const stubs = {
      expo: 'export const requireOptionalNativeModule = name => name === "V2PalEch" ? globalThis.__ech : null',
      'react-native':
        'export const NativeModules={}, Platform={OS:"android",Version:31}, TurboModuleRegistry={};',
      '@/store/storage':
        'export const STORAGE_KEYS={ECH_FLOATING_WIDGET_ENABLED:"v2ex_ech_floating_widget_enabled_v1",ECH_FLOATING_WIDGET_ANCHOR:"v2ex_ech_floating_widget_anchor_v1",ECH_USE_CUSTOM_ROUTES:"v2ex_ech_use_custom_routes_v1",ECH_ROUTES_URL:"v2ex_ech_routes_url_v1"}; export async function getPrefItems(keys){return new Map(keys.map(k=>[k,null]));} export async function setPrefItem(){}',
    };
    if (Object.hasOwn(stubs, name)) {
      return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(stubs[name]) };
    }
    if (name === '@/api/ech') name += '.native';
    if (name.startsWith('@/') || name === './request' || name === './floatingState') {
      const path = name.startsWith('@/')
        ? '../src/' + name.slice(2)
        : '../src/services/ech/' + name.slice(2);
      return { shortCircuit: true, url: new URL(path + '.ts', import.meta.url).href };
    }
    return next(name, context);
  },
});
const ios = await import('../src/services/ech/transport.native.ts?ios');
const { setEchEnabled } = await import('../src/services/ech/transport.native.ts');
const { requestV1, requestWeb, requestWebImageDataUri } = await import('../src/api/client.ts');
hooks.deregister();
const originalFetch = globalThis.fetch;
after(() => {
  globalThis.fetch = originalFetch;
  delete globalThis.__ech;
});
beforeEach(() => {
  setEchEnabled(false);
  calls.length = 0;
});

test('ECH restricts HTTPS to the five exact hosts on port 443', () => {
  for (const host of ['www.v2ex.com', 'edge.v2ex.com', 'cdn.v2ex.com', 'i.v2ex.com', 'i.v2ex.co']) {
    assert.ok(isEchHost('https://' + host + ':443/t/1'));
  }
  for (const url of [
    'http://www.v2ex.com',
    'https://www.v2ex.com:8443',
    'https://www.v2ex.com.test',
    'https://user@www.v2ex.com',
    'https://routes.example.com',
    'https://v2ex.com',
    'invalid',
  ]) {
    assert.equal(isEchHost(url), false);
    assert.equal(echRequest(native, { url }), null);
  }
  assert.deepEqual(calls, []);
});

test('ECH is opt-in and restores normal fetch immediately after disabling', async () => {
  let normal = 0;
  globalThis.fetch = async () => {
    normal++;
    return new Response('[1]');
  };
  assert.deepEqual(await requestV1('/topics/latest.json'), [1]);
  assert.deepEqual(calls, []);
  setEchEnabled(true);
  assert.deepEqual(await requestV1('/topics/latest.json'), []);
  assert.equal(calls[1][1], 'https://www.v2ex.com/api/topics/latest.json');
  setEchEnabled(false);
  assert.deepEqual(await requestV1('/topics/latest.json'), [1]);
  assert.equal(normal, 2);
});

test('ECH preserves web POST body, cookie mode and captcha data URI', async () => {
  setEchEnabled(true);
  assert.equal(await requestWeb('/signin', { method: 'POST', formBody: { a: 'a b' } }), 'web');
  assert.equal(calls[1][2], 'POST');
  assert.deepEqual(calls[1].slice(4), ['a=a%20b', true, false]);
  assert.equal(await requestWebImageDataUri('/captcha'), 'data:image/png;base64,YWJj');
  assert.equal(calls[2].at(-1), true);
});

test('ECH cancels in-flight work, times out and never replays failed POSTs', async () => {
  const url = 'https://www.v2ex.com/signin';
  const controller = new AbortController();
  const pending = { ...native, request: () => new Promise(() => {}) };
  const result = echRequest(pending, { url, headers: {}, signal: controller.signal });
  controller.abort();
  await assert.rejects(result, { name: 'AbortError' });
  await assert.rejects(echRequest(pending, { url, headers: {}, timeoutMs: 5 }), /超时/);
  assert.deepEqual(
    calls.map((c) => c[0]),
    ['cancel', 'cancel'],
  );
  let count = 0;
  const failure = {
    ...native,
    request: async () => {
      count++;
      throw new Error('offline');
    },
  };
  await assert.rejects(echRequest(failure, { url, method: 'POST', headers: {} }), /offline/);
  assert.equal(count, 1);
});

test('unsupported platforms have no ECH adapter', async () => {
  const fallback = await import('../src/api/ech.ts');
  assert.equal(fallback.echAvailable, false);
  assert.equal(fallback.activeEch(), null);
});

test('ECH keeps explicit cookie mode, and an aborted request cannot submit a body', async () => {
  const url = 'https://edge.v2ex.com/signin';
  const headers = { Cookie: 'A2=test' };
  await echRequest(native, { url, headers, withCredentials: false });
  assert.deepEqual(calls[0].slice(2), ['GET', headers, null, false, false]);
  const signal = AbortSignal.abort();
  await assert.rejects(echRequest(native, { url, method: 'POST', headers, signal }), {
    name: 'AbortError',
  });
  assert.equal(calls.filter((call) => call[1] === url).length, 1);
});

test(
  'iOS follows login redirects with new cookies and blocks unsafe POST redirects',
  { skip: process.platform !== 'darwin' },
  async (t) => {
    const { execFileSync } = await import('node:child_process');
    const { mkdtempSync, rmSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const dir = mkdtempSync(join(tmpdir(), 'ech-cookie-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const binary = join(dir, 'cookies');
    execFileSync('xcrun', [
      'swiftc',
      '-parse-as-library',
      'modules/v2pal-ech/ios/EchHTTP.swift',
      'scripts/ech-ios-cookie.swift',
      '-o',
      binary,
    ]);
    execFileSync(binary);
  },
);

test('iOS can opt in independently of Android SDK level, and disables immediately', async () => {
  const options = { url: 'https://www.v2ex.com/t/1', headers: {} };
  assert.equal(ios.echAvailable, true);
  assert.equal(ios.echEnabled(), false);
  assert.equal(ios.request(options), null);
  assert.deepEqual(calls, []);
  ios.setEchEnabled(true);
  assert.equal((await ios.request(options)).data, 'web');
  ios.setEchEnabled(false);
  assert.equal(ios.request(options), null);
  assert.equal(calls.length, 3);
});

test('ECH trace validates its origin and reports only selected metadata', async () => {
  const { parseTrace } = await import('../src/services/ech/request.ts');
  const host = 'www.v2ex.com';
  const response = {
    status: 200,
    url: 'https://www.v2ex.com/cdn-cgi/trace',
    data: 'h=www.v2ex.com\r\nip=10.1.2.3\r\nsni=encrypted\r\nhttp=http/2\r\ntls=TLSv1.3\r\ncolo=HKG\r\n',
  };
  assert.deepEqual(parseTrace(host, response), {
    host,
    state: 'encrypted',
    details: 'TLSv1.3 · HTTP/2 · HKG',
  });
  assert.equal(
    parseTrace(host, { ...response, data: response.data.replace('encrypted', 'plaintext') }).state,
    'plaintext',
  );
  assert.equal(parseTrace(host, { ...response, status: 403 }).state, 'failed');
  assert.equal(
    parseTrace(host, { ...response, url: 'https://edge.v2ex.com/cdn-cgi/trace' }).state,
    'failed',
  );
  assert.equal(parseTrace(host, { ...response, data: 'sni=encrypted' }).state, 'unknown');
  assert.equal(
    parseTrace(host, { ...response, data: 'h=www.v2ex.com\nsni=unknown' }).state,
    'unknown',
  );
});

test('manual ECH check uses credential-free native requests, reports partial failures and can stop', async () => {
  const { checkEch, echHosts } = await import('../src/services/ech/request.ts');
  const seen = [];
  const batches = [];
  const send = async (opts) => {
    seen.push(opts);
    if (seen.length === 2) throw Error('offline');
    return {
      status: 200,
      url: opts.url,
      data: 'h=' + new URL(opts.url).hostname + '\nsni=encrypted',
    };
  };
  await checkEch(send, new AbortController().signal, (b) => batches.push(b));
  assert.deepEqual(
    seen.map((o) => o.url),
    echHosts.map((h) => 'https://' + h + '/cdn-cgi/trace'),
  );
  assert.ok(
    seen.every((o) => o.withCredentials === false && !o.headers.Cookie && !o.headers.Authorization),
  );
  assert.deepEqual(
    batches.map((b) => b.length),
    [1, 2, 3, 4, 5],
  );
  assert.deepEqual(
    batches.at(-1).map((r) => r.state),
    ['encrypted', 'failed', 'encrypted', 'encrypted', 'encrypted'],
  );
  const controller = new AbortController();
  await checkEch(send, controller.signal, () => controller.abort());
  assert.equal(seen.length, 6);
});

test('ECH cache distinguishes pending refresh, confirmed fallback and hard expiry', async () => {
  const { cacheState } = await import('../src/services/ech/request.ts');
  const cache = {
    fetched: 1000,
    expires: 2000,
    until: 3000,
    failed: false,
    saved: true,
    local: true,
  };
  assert.match(cacheState(cache, false, 999), /失效/);
  assert.equal(cacheState(cache, true, 1999), '有效');
  assert.match(cacheState(cache, true, 2000), /等待更新/);
  cache.failed = true;
  assert.match(cacheState(cache, false, 2100), /等待更新/);
  assert.match(cacheState(cache, true, 2999), /握手验证通过/);
  assert.match(cacheState(cache, true, 3000), /失效/);
  assert.match(cacheState({ ...cache, source: 'retry' }, true, 1500), /自愈/);
  assert.match(cacheState({ ...cache, source: 'doh' }, true, 1500), /DoH/);
  assert.match(cacheState({ ...cache, source: 'doh' }, true, 3500), /备用配置运行中/);
});

test('validateEchRoutesUrl and resolveEchRoutesUrl enforce HTTPS and support custom override', () => {
  assert.deepEqual(validateEchRoutesUrl(''), { valid: true, normalized: '' });
  assert.deepEqual(validateEchRoutesUrl('  https://custom.example.com/v1/routes  '), {
    valid: true,
    normalized: 'https://custom.example.com/v1/routes',
  });
  for (const bad of [
    'http://custom.example.com/v1/routes',
    'https://user:pass@custom.example.com/v1/routes',
    'https://localhost/v1/routes',
    'https://127.0.0.1/v1/routes',
    'not-a-url',
  ]) {
    assert.equal(validateEchRoutesUrl(bad).valid, false, `expected ${bad} to be invalid`);
  }
  assert.equal(
    resolveEchRoutesUrl(
      'https://custom.example.com/v1/routes',
      'https://default.example.com/v1/routes',
      true,
    ),
    'https://custom.example.com/v1/routes',
  );
  assert.equal(
    resolveEchRoutesUrl(
      'https://custom.example.com/v1/routes',
      'https://default.example.com/v1/routes',
      false,
    ),
    'https://default.example.com/v1/routes',
  );
  assert.equal(
    resolveEchRoutesUrl('', 'https://default.example.com/v1/routes', false),
    'https://default.example.com/v1/routes',
  );
});

test('ECH clear is opt-in and safe with older native builds', async () => {
  assert.equal(ios.canClearCache, false);
  ios.setEchEnabled(true);
  assert.throws(() => ios.clearCache(), /不可用/);
  native.clearCache = async () => ({});
  try {
    assert.deepEqual(await ios.clearCache(), {});
    ios.setEchEnabled(false);
    assert.throws(() => ios.clearCache(), /不可用/);
  } finally {
    delete native.clearCache;
  }
});

test('transport.native lazily hydrates enabled state before request/status calls', async () => {
  const prevEnabled = native.enabled;
  const prevStatus = native.status;
  native.enabled = () => true;
  native.status = async () => ({ ip: '172.64.229.173', latency: 25 });
  const freshHooks = registerHooks({
    resolve(name, context, next) {
      if (name === 'expo') {
        return {
          shortCircuit: true,
          url:
            'data:text/javascript,' +
            encodeURIComponent(
              'export const requireOptionalNativeModule = name => name === "V2PalEch" ? globalThis.__ech : null',
            ),
        };
      }
      if (name === 'react-native') {
        return {
          shortCircuit: true,
          url: 'data:text/javascript,export const Platform={OS:"ios",Version:"16.4"}',
        };
      }
      if (name === '@/store/storage') {
        return {
          shortCircuit: true,
          url:
            'data:text/javascript,' +
            encodeURIComponent(
              'export const STORAGE_KEYS={ECH_FLOATING_WIDGET_ENABLED:"v2ex_ech_floating_widget_enabled_v1",ECH_FLOATING_WIDGET_ANCHOR:"v2ex_ech_floating_widget_anchor_v1",ECH_USE_CUSTOM_ROUTES:"v2ex_ech_use_custom_routes_v1",ECH_ROUTES_URL:"v2ex_ech_routes_url_v1"}; export async function getPrefItems(keys){return new Map(keys.map(k=>[k,null]));} export async function setPrefItem(){}',
            ),
        };
      }
      if (name.startsWith('@/')) {
        return {
          shortCircuit: true,
          url: new URL('../src/' + name.slice(2) + '.ts', import.meta.url).href,
        };
      }
      if (name === './request' || name === './floatingState') {
        return {
          shortCircuit: true,
          url: new URL('../src/services/ech/' + name.slice(2) + '.ts', import.meta.url).href,
        };
      }
      return next(name, context);
    },
  });
  try {
    const fresh = await import('../src/services/ech/transport.native.ts?coldstart');
    const res = await fresh.request({ url: 'https://www.v2ex.com/t/1', headers: {} });
    assert.equal(res?.data, 'web');
    const status = await fresh.echStatus('read');
    assert.equal(status.ip, '172.64.229.173');
  } finally {
    freshHooks.deregister();
    native.enabled = prevEnabled;
    native.status = prevStatus;
  }
});

test('iOS ECH native module registers SDImageLoader for V2EX CDN avatars and unregisters when disabled', () => {
  const podspec = readFileSync(
    new URL('../modules/v2pal-ech/ios/V2PalEch.podspec', import.meta.url),
    'utf8',
  );
  const moduleSwift = readFileSync(
    new URL('../modules/v2pal-ech/ios/V2PalEchModule.swift', import.meta.url),
    'utf8',
  );
  const httpSwift = readFileSync(
    new URL('../modules/v2pal-ech/ios/EchHTTP.swift', import.meta.url),
    'utf8',
  );
  const loaderSwift = readFileSync(
    new URL('../modules/v2pal-ech/ios/EchImageLoader.swift', import.meta.url),
    'utf8',
  );

  assert.match(podspec, /s\.dependency\s+'ExpoImage'/);
  assert.match(httpSwift, /"cdn\.v2ex\.com"/);
  assert.match(httpSwift, /static func isAllowedURL\(_ url: URL\) -> Bool/);
  assert.match(loaderSwift, /final class EchImageLoader:\s*NSObject,\s*SDImageLoader/);
  assert.match(loaderSwift, /SDImageLoaderDecodeImageData\(/);
  assert.match(loaderSwift, /EchHTTP\.isAllowedURL\(url\)/);
  assert.match(loaderSwift, /private var inFlight:\s*\[String:\s*InFlightImageDownload\]/);
  assert.match(moduleSwift, /SDImageLoadersManager\.shared\.addLoader/);
  assert.match(moduleSwift, /SDImageLoadersManager\.shared\.removeLoader/);
  assert.match(moduleSwift, /imageQueue\.maxConcurrentOperationCount/);
});

test('Android ECH native module uses Rust JNI core and registers Glide loaders without API 37 gate', () => {
  const gradle = readFileSync(
    new URL('../modules/v2pal-ech/android/build.gradle', import.meta.url),
    'utf8',
  );
  const manifest = readFileSync(
    new URL('../modules/v2pal-ech/android/src/main/AndroidManifest.xml', import.meta.url),
    'utf8',
  );
  const buildCore = readFileSync(
    new URL('../modules/v2pal-ech/android/build-core.sh', import.meta.url),
    'utf8',
  );
  const nativeKt = readFileSync(
    new URL('../modules/v2pal-ech/android/src/main/java/com/v2pal/ech/EchNative.kt', import.meta.url),
    'utf8',
  );
  const moduleKt = readFileSync(
    new URL('../modules/v2pal-ech/android/src/main/java/com/v2pal/ech/V2PalEchModule.kt', import.meta.url),
    'utf8',
  );
  const sessionKt = readFileSync(
    new URL('../modules/v2pal-ech/android/src/main/java/com/v2pal/ech/EchSession.kt', import.meta.url),
    'utf8',
  );
  const loaderKt = readFileSync(
    new URL('../modules/v2pal-ech/android/src/main/java/com/v2pal/ech/EchImageLoader.kt', import.meta.url),
    'utf8',
  );
  const rustLib = readFileSync(
    new URL('../modules/v2pal-ech/rust/src/lib.rs', import.meta.url),
    'utf8',
  );

  assert.match(gradle, /compileOnly\s+'com\.github\.bumptech\.glide:glide:/);
  assert.match(gradle, /buildRustEchCore/);
  assert.doesNotMatch(gradle, /compileSdk\s+37/);
  assert.doesNotMatch(manifest, /v2pal_ech_policy|networkSecurityConfig/);
  assert.match(buildCore, /max-page-size=16384/);
  assert.match(buildCore, /--crate-type=cdylib/);
  assert.match(buildCore, /x86_64-unknown-linux-gnu/);
  assert.match(nativeKt, /System\.loadLibrary\("v2pal_ech_core"\)/);
  assert.match(sessionKt, /fun submitImage\(/);
  assert.match(sessionKt, /internal fun isAllowedEchUrl\(/);
  assert.match(sessionKt, /Accept.*image\/\*,\*\/\*;q=0\.8/);
  assert.match(sessionKt, /tasks\.values\.forEach \{ it\.cancel\(\) \}/);
  assert.match(loaderKt, /expo\.modules\.image\.okhttp\.GlideUrlWrapper/);
  assert.match(loaderKt, /registry\.prepend\(/);
  assert.match(loaderKt, /fun detach\(owner: Any\)/);
  assert.doesNotMatch(loaderKt, /SDK_INT|TargetApi\(37\)/);
  assert.doesNotMatch(moduleKt, /SDK_INT/);
  assert.match(moduleKt, /EchGlideImageRegistry\.ensureRegistered\(/);
  assert.match(moduleKt, /EchGlideImageRegistry\.detach\(this\)/);
  assert.match(rustLib, /Java_com_v2pal_ech_EchNative_nativeRun/);
  assert.match(rustLib, /webpki_root_certs/);

  const networkRecoveryTs = readFileSync(
    new URL('../src/hooks/useNetworkRecovery.ts', import.meta.url),
    'utf8',
  );
  assert.match(networkRecoveryTs, /Platform\.OS === 'android'/);
});

test('decideEchAutoRefreshAction handles fresh, stale ranking, expired feed, cold start, and min-gap debounce', () => {
  const now = 1_750_000_000_000;
  const freshNode = {
    ip: '172.64.0.1',
    latency: 45,
    cache: {
      fetched: now - 10 * 60 * 1000,
      expires: now + 50 * 60 * 1000,
      until: now + 24 * 60 * 60 * 1000,
      local: true,
      saved: true,
      failed: false,
      rankedAt: now - 10 * 60 * 1000,
    },
  };

  assert.equal(decideEchAutoRefreshAction(freshNode, now, 0), 'none');
  assert.equal(decideEchAutoRefreshAction(null, now, 0), 'refresh');
  assert.equal(decideEchAutoRefreshAction({ ...freshNode, ip: undefined }, now, 0), 'refresh');

  // Feed past TTL -> full refresh
  const expiredFeedNode = {
    ...freshNode,
    cache: { ...freshNode.cache, expires: now - 1_000 },
  };
  assert.equal(decideEchAutoRefreshAction(expiredFeedNode, now, 0), 'refresh');

  // Feed still fresh, but ranking older than 30m -> reselect
  const staleRankNode = {
    ...freshNode,
    cache: { ...freshNode.cache, rankedAt: now - ECH_AUTO_REFRESH_INTERVAL_MS },
  };
  assert.equal(decideEchAutoRefreshAction(staleRankNode, now, 0), 'reselect');

  // Fallback to cache.fetched when rankedAt is omitted
  const noRankedAtStaleNode = {
    ...freshNode,
    cache: {
      ...freshNode.cache,
      rankedAt: undefined,
      fetched: now - ECH_AUTO_REFRESH_INTERVAL_MS - 1_000,
    },
  };
  assert.equal(decideEchAutoRefreshAction(noRankedAtStaleNode, now, 0), 'reselect');

  // Debounced within ECH_REFRESH_MIN_GAP_MS
  assert.equal(
    decideEchAutoRefreshAction(expiredFeedNode, now, now - ECH_REFRESH_MIN_GAP_MS + 1_000),
    'none',
  );
  assert.equal(
    decideEchAutoRefreshAction(expiredFeedNode, now, now - ECH_REFRESH_MIN_GAP_MS),
    'refresh',
  );
});
