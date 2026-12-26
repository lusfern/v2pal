import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { after, beforeEach, test } from 'node:test';

import {
  isProxyConfigReady,
  isProxyGlobalUrl,
  isProxyHost,
  parseProxyUrlInput,
  proxyRequest,
  validateProxyConfig,
} from '../src/services/proxy/request.ts';

const proxyCalls = [];
const echCalls = [];

let nativeProxyEnabled = false;
let nativeEchEnabled = false;
let nativeSupportsHttps = true;
let nativeProxyConfig = {
  scheme: 'http',
  host: '',
  port: 0,
  username: '',
  hasPassword: false,
};

const nativeProxy = {
  enabled: () => nativeProxyEnabled,
  supportsHttpsProxy: () => nativeSupportsHttps,
  getConfig: () => ({ ...nativeProxyConfig }),
  setEnabled: (value) => {
    proxyCalls.push(['toggle', value]);
    if (value && (!nativeProxyConfig.host || nativeProxyConfig.port <= 0)) {
      return;
    }
    nativeProxyEnabled = value;
  },
  setConfig: (scheme, host, port, username, password, passwordMode) => {
    proxyCalls.push(['setConfig', scheme, host, port, username, password, passwordMode]);
    const hasPassword =
      passwordMode === 'clear'
        ? false
        : passwordMode === 'set'
          ? Boolean(password)
          : nativeProxyConfig.hasPassword;
    nativeProxyConfig = { scheme, host, port, username, hasPassword };
    return { ...nativeProxyConfig };
  },
  request: async (...args) => {
    proxyCalls.push(['request', ...args]);
    const [, url] = args;
    return {
      url,
      status: 200,
      headers: { 'content-type': args.at(-1) ? 'image/png' : 'text/html' },
      data: args.at(-1) ? 'YWJj' : url.includes('/api/') ? '["proxied"]' : 'proxied-web',
    };
  },
  cancel: (id) => proxyCalls.push(['cancel', id]),
  testConnection: async (...args) => {
    proxyCalls.push(['testConnection', ...args]);
    return { ok: true, latencyMs: 42, status: 200, error: '' };
  },
};

const nativeEch = {
  enabled: () => nativeEchEnabled,
  setEnabled: (value) => {
    echCalls.push(['toggle', value]);
    nativeEchEnabled = value;
  },
  request: async (...args) => {
    echCalls.push(['request', ...args]);
    const [, url] = args;
    return {
      url,
      status: 200,
      headers: { 'content-type': 'application/json' },
      data: url.includes('/api/') ? '["ech"]' : 'ech-web',
    };
  },
  cancel: (id) => echCalls.push(['cancel', id]),
};

const asyncStore = new Map();
const secureStore = new Map();
globalThis.__asyncStore = asyncStore;
globalThis.__secureStore = secureStore;
globalThis.__proxy = nativeProxy;
globalThis.__ech = nativeEch;

const hooks = registerHooks({
  resolve(name, context, next) {
    const stubs = {
      expo:
        'export const requireOptionalNativeModule = name => name === "V2PalProxy" ? globalThis.__proxy : name === "V2PalEch" ? globalThis.__ech : null',
      'react-native':
        'export const NativeModules={}, Platform={OS:"ios",Version:"18.0"}, TurboModuleRegistry={};',
      '@react-native-async-storage/async-storage':
        'export default { async getItem(k){ return globalThis.__asyncStore.get(k) ?? null; }, async setItem(k,v){ globalThis.__asyncStore.set(k,v); }, async removeItem(k){ globalThis.__asyncStore.delete(k); } };',
      '@/store/storage':
        'const validSecureKey = k => typeof k === "string" && /^[a-zA-Z0-9._-]+$/.test(k); export const STORAGE_KEYS={ECH_FLOATING_WIDGET_ENABLED:"v2ex_ech_floating_widget_enabled_v1",ECH_FLOATING_WIDGET_ANCHOR:"v2ex_ech_floating_widget_anchor_v1",ECH_FLOATING_WIDGET_SIZE:"v2ex_ech_floating_widget_size_v1",ECH_USE_CUSTOM_ROUTES:"v2ex_ech_use_custom_routes_v1",ECH_ROUTES_URL:"v2ex_ech_routes_url_v1"}; export async function getPrefItems(keys){return new Map(keys.map(k=>[k,null]));} export async function setPrefItem(){} export async function getSecureItem(k){ if(!validSecureKey(k)) return null; return globalThis.__secureStore.get(k) ?? null; } export async function setSecureItem(k,v){ if(!validSecureKey(k)) return; globalThis.__secureStore.set(k,v); } export async function deleteSecureItem(k){ if(!validSecureKey(k)) return; globalThis.__secureStore.delete(k); }',
    };
    if (Object.hasOwn(stubs, name)) {
      return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(stubs[name]) };
    }
    if (name === '@/api/ech') name += '.native';
    if (name === '@/api/proxy') name += '.native';
    if (name.startsWith('@/')) {
      const path = '../src/' + name.slice(2);
      return { shortCircuit: true, url: new URL(path + '.ts', import.meta.url).href };
    }
    if (name === './request' || name === './floatingState') {
      const base = context.parentURL?.includes('/ech/')
        ? '../src/services/ech/'
        : '../src/services/proxy/';
      return { shortCircuit: true, url: new URL(base + name.slice(2) + '.ts', import.meta.url).href };
    }
    return next(name, context);
  },
});

const proxyTransport = await import('../src/services/proxy/transport.native.ts');
const proxyProfiles = await import('../src/services/proxy/profiles.ts');
const echTransport = await import('../src/services/ech/transport.native.ts');
const { requestV1, requestWeb, requestWebImageDataUri } = await import('../src/api/client.ts');
hooks.deregister();

const originalFetch = globalThis.fetch;
after(() => {
  globalThis.fetch = originalFetch;
  delete globalThis.__proxy;
  delete globalThis.__ech;
  delete globalThis.__asyncStore;
  delete globalThis.__secureStore;
});

beforeEach(() => {
  nativeSupportsHttps = true;
  proxyTransport.setProxyEnabled(false);
  echTransport.setEchEnabled(false);
  nativeProxyConfig = { scheme: 'http', host: '', port: 0, username: '', hasPassword: false };
  proxyCalls.length = 0;
  echCalls.length = 0;
  asyncStore.clear();
  secureStore.clear();
});

test('proxy restricts HTTPS to the five exact V2EX hosts on port 443', () => {
  for (const host of ['www.v2ex.com', 'edge.v2ex.com', 'cdn.v2ex.com', 'i.v2ex.com', 'i.v2ex.co']) {
    assert.ok(isProxyHost(`https://${host}:443/t/1`));
  }
  for (const url of [
    'http://www.v2ex.com',
    'https://www.v2ex.com:8443',
    'https://www.v2ex.com.evil.test',
    'https://user@www.v2ex.com',
    'https://www.sov2ex.com/api/search',
    'https://api.imgur.com/3/image',
    'invalid',
  ]) {
    assert.equal(isProxyHost(url), false);
    assert.equal(proxyRequest(nativeProxy, { url, headers: {} }), null);
  }
  assert.deepEqual(proxyCalls, []);
});

test('validateProxyConfig accepts valid HTTP/HTTPS/SOCKS5 configs and rejects invalid inputs', () => {
  assert.equal(
    validateProxyConfig({ scheme: 'socks5', host: '127.0.0.1', port: '7890' }).valid,
    true,
  );
  assert.deepEqual(
    validateProxyConfig({ scheme: 'http', host: '::1', port: 1080 }).normalized,
    {
      scheme: 'http',
      host: '[::1]',
      port: 1080,
      username: '',
      password: null,
      passwordMode: 'keep',
    },
  );
  assert.equal(validateProxyConfig({ scheme: 'http', host: '', port: 7890 }).valid, false);
  assert.equal(
    validateProxyConfig({ scheme: 'http', host: 'http://127.0.0.1', port: 7890 }).valid,
    false,
  );
  assert.equal(validateProxyConfig({ scheme: 'http', host: '127.0.0.1', port: 0 }).valid, false);
  assert.equal(
    validateProxyConfig({ scheme: 'http', host: '127.0.0.1', port: 70000 }).valid,
    false,
  );
  assert.equal(isProxyConfigReady({ host: '127.0.0.1', port: 7890 }), true);
  assert.equal(isProxyConfigReady({ host: '', port: 7890 }), false);
});

test('parseProxyUrlInput parses common URI formats and credentials', () => {
  assert.deepEqual(parseProxyUrlInput('socks5://alice:p%40ss@127.0.0.1:1080'), {
    ok: true,
    parsed: {
      scheme: 'socks5',
      host: '127.0.0.1',
      port: 1080,
      username: 'alice',
      password: 'p@ss',
    },
  });
  assert.deepEqual(parseProxyUrlInput('192.168.1.2:7890'), {
    ok: true,
    parsed: {
      scheme: 'http',
      host: '192.168.1.2',
      port: 7890,
      username: '',
      password: undefined,
    },
  });
  assert.deepEqual(parseProxyUrlInput('https://proxy.example.com:8443'), {
    ok: true,
    parsed: {
      scheme: 'https',
      host: 'proxy.example.com',
      port: 8443,
      username: '',
      password: undefined,
    },
  });
  assert.equal(parseProxyUrlInput('ftp://127.0.0.1:21').ok, false);
  assert.equal(parseProxyUrlInput('   ').ok, false);
});

test('proxy is opt-in (zero regression when disabled) and restores normal fetch after disabling', async () => {
  let normalFetchCount = 0;
  globalThis.fetch = async () => {
    normalFetchCount++;
    return new Response('["direct"]');
  };

  assert.deepEqual(await requestV1('/topics/latest.json'), ['direct']);
  assert.deepEqual(proxyCalls, []);

  proxyTransport.saveProxyConfig({ scheme: 'http', host: '127.0.0.1', port: 7890 });
  const toggleRes = proxyTransport.setProxyEnabled(true);
  assert.equal(toggleRes.enabled, true);
  assert.equal(toggleRes.disabledEch, false);

  assert.deepEqual(await requestV1('/topics/latest.json'), ['proxied']);
  assert.equal(proxyCalls.filter((c) => c[0] === 'request').length, 1);

  proxyTransport.setProxyEnabled(false);
  assert.deepEqual(await requestV1('/topics/latest.json'), ['direct']);
  assert.equal(normalFetchCount, 2);
});

test('proxy preserves web POST form body, credentials flag, and captcha data URI', async () => {
  proxyTransport.saveProxyConfig({ scheme: 'socks5', host: '127.0.0.1', port: 1080 });
  proxyTransport.setProxyEnabled(true);

  assert.equal(
    await requestWeb('/signin', { method: 'POST', formBody: { u: 'a b' } }),
    'proxied-web',
  );
  const webCall = proxyCalls.find((c) => c[0] === 'request');
  assert.equal(webCall[3], 'POST');
  assert.deepEqual(webCall.slice(5), ['u=a%20b', true, false]);

  assert.equal(await requestWebImageDataUri('/captcha'), 'data:image/png;base64,YWJj');
  const imgCalls = proxyCalls.filter((c) => c[0] === 'request');
  assert.equal(imgCalls[1].at(-1), true);
});

test('proxy cancels in-flight work on AbortSignal and times out cleanly', async () => {
  const url = 'https://www.v2ex.com/signin';
  const controller = new AbortController();
  const hanging = { ...nativeProxy, request: () => new Promise(() => {}) };
  const pending = proxyRequest(hanging, { url, headers: {}, signal: controller.signal });
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(proxyCalls.some((c) => c[0] === 'cancel'), true);

  const timedOut = proxyRequest(hanging, { url, headers: {}, timeoutMs: 15 });
  await assert.rejects(timedOut, /代理请求超时/);
});

test('proxy and ECH are mutually exclusive in both directions', async () => {
  proxyTransport.saveProxyConfig({ scheme: 'http', host: '127.0.0.1', port: 7890 });

  echTransport.setEchEnabled(true);
  assert.equal(echTransport.echEnabled(), true);
  assert.equal(proxyTransport.proxyEnabled(), false);
  assert.deepEqual(await requestV1('/topics/latest.json'), ['ech']);

  const enableProxyRes = proxyTransport.setProxyEnabled(true);
  assert.equal(enableProxyRes.enabled, true);
  assert.equal(enableProxyRes.disabledEch, true);
  assert.equal(echTransport.echEnabled(), false);
  assert.equal(proxyTransport.proxyEnabled(), true);
  assert.deepEqual(await requestV1('/topics/latest.json'), ['proxied']);

  const disabledProxy = echTransport.setEchEnabled(true);
  assert.equal(disabledProxy, true);
  assert.equal(echTransport.echEnabled(), true);
  assert.equal(proxyTransport.proxyEnabled(), false);
  assert.deepEqual(await requestV1('/topics/latest.json'), ['ech']);
});

test('multi-proxy profiles support add, edit, isolated secrets, delete fallback, and legacy migration', async () => {
  // 1. Legacy single native config migrates seamlessly on first load
  const migratedState = await proxyProfiles.readProxyProfilesState({
    scheme: 'socks5',
    host: '127.0.0.1',
    port: 1080,
    username: 'legacyUser',
    hasPassword: true,
  });
  assert.equal(migratedState.profiles.length, 1);
  assert.equal(migratedState.selectedId, migratedState.profiles[0].id);
  assert.equal(migratedState.profiles[0].usesLegacyNativeSecret, true);

  // 2. Add a second profile with its own password stored in secure storage only
  const added = await proxyProfiles.upsertProxyProfile(migratedState, {
    name: '香港节点',
    scheme: 'https',
    host: 'hk.example.com',
    port: 8443,
    username: 'alice',
    password: 'secret-value',
    passwordMode: 'set',
  });
  assert.equal(added.state.profiles.length, 2);
  assert.equal(added.saved.name, '香港节点');
  assert.equal(added.saved.hasPassword, true);
  // Password must never appear in AsyncStorage JSON
  const rawJson = asyncStore.get(proxyProfiles.PROXY_PROFILES_STORAGE_KEY) ?? '';
  assert.equal(rawJson.includes('secret-value'), false);
  assert.equal(
    secureStore.get(proxyProfiles.getProxyProfileSecretKey(added.saved.id)),
    'secret-value',
  );

  // 3. Resolving profile for native sync retrieves its own secret
  const nativeDraft = await proxyProfiles.resolveProfileDraftForNative(added.saved);
  assert.equal(nativeDraft.password, 'secret-value');
  assert.equal(nativeDraft.passwordMode, 'set');

  // 4. Editing while keeping password preserves stored secret
  const edited = await proxyProfiles.upsertProxyProfile(added.state, {
    id: added.saved.id,
    name: '香港专线',
    scheme: 'https',
    host: 'hk2.example.com',
    port: 8443,
    username: 'alice',
    passwordMode: 'keep',
  });
  assert.equal(edited.saved.name, '香港专线');
  assert.equal(edited.saved.hasPassword, true);
  assert.equal(edited.effectivePassword, 'secret-value');

  // 5. Removing selected profile falls back to remaining profile and deletes its secret
  const removed = await proxyProfiles.removeProxyProfile(
    { ...edited.state, selectedId: added.saved.id },
    added.saved.id,
  );
  assert.equal(removed.removedSelected, true);
  assert.equal(removed.state.profiles.length, 1);
  assert.equal(removed.state.selectedId, migratedState.profiles[0].id);
  assert.equal(secureStore.has(proxyProfiles.getProxyProfileSecretKey(added.saved.id)), false);
});

test('proxy profile secret keys satisfy expo-secure-store character rules and survive save + re-test', async () => {
  const key = proxyProfiles.getProxyProfileSecretKey('proxy_abc123_xyz');
  assert.match(key, /^[a-zA-Z0-9._-]+$/);
  assert.match(proxyProfiles.getProxyProfileSecretKey('legacy:bad:id'), /^[a-zA-Z0-9._-]+$/);

  const parsed = parseProxyUrlInput('https://proxyuser:my-pass-123@proxy.example.com:8443');
  assert.equal(parsed.ok, true);

  const { state, saved } = await proxyProfiles.upsertProxyProfile(
    { profiles: [], selectedId: null },
    {
      scheme: parsed.parsed.scheme,
      host: parsed.parsed.host,
      port: parsed.parsed.port,
      username: parsed.parsed.username,
      password: parsed.parsed.password,
      passwordMode: 'set',
    },
  );
  assert.equal(saved.hasPassword, true);

  const reloaded = await proxyProfiles.readProxyProfilesState();
  assert.equal(reloaded.profiles.length, 1);
  assert.equal(reloaded.selectedId, state.selectedId);

  const draftForRetest = await proxyProfiles.resolveProfileDraftForNative(reloaded.profiles[0]);
  assert.equal(draftForRetest.username, 'proxyuser');
  assert.equal(draftForRetest.password, 'my-pass-123');
  assert.equal(draftForRetest.passwordMode, 'set');
});

test('global proxy URLs allow external media/preview hosts while guarding against SSRF/loopback', async () => {
  assert.equal(isProxyGlobalUrl('https://www.youtube.com/oembed?url=https%3A%2F%2Fyoutu.be%2Fabc'), true);
  assert.equal(isProxyGlobalUrl('http://i.ytimg.com/vi/abc/hqdefault.jpg'), true);
  for (const blocked of [
    'http://127.0.0.1:18888/',
    'https://localhost/api',
    'http://[::1]:8080/',
    'http://0.0.0.0/',
    'https://user:pass@www.youtube.com/',
    'file:///etc/passwd',
    'javascript:alert(1)',
  ]) {
    assert.equal(isProxyGlobalUrl(blocked), false);
    assert.equal(proxyRequest(nativeProxy, { url: blocked, headers: {}, allowAnyHost: true }), null);
  }

  const ytReq = proxyRequest(nativeProxy, {
    url: 'https://www.youtube.com/oembed?format=json',
    headers: { Accept: 'application/json' },
    allowAnyHost: true,
  });
  assert.ok(ytReq);
  const res = await ytReq;
  assert.equal(res.status, 200);

  // Without allowAnyHost, non-V2EX hosts are still rejected
  assert.equal(
    proxyRequest(nativeProxy, {
      url: 'https://www.youtube.com/oembed?format=json',
      headers: {},
    }),
    null,
  );
});

test('native proxy and html parser hardening invariants stay intact', async () => {
  const { readFileSync } = await import('node:fs');
  const read = (rel) => readFileSync(new URL('../' + rel, import.meta.url), 'utf8');

  const iosSession = read('modules/v2pal-proxy/ios/ProxySession.swift');
  assert.match(iosSession, /delegateQueue\.maxConcurrentOperationCount\s*=\s*1\b/);
  assert.match(iosSession, /maxProxyResponseBytes\s*=\s*16\s*\*\s*1024\s*\*\s*1024/);

  const iosStore = read('modules/v2pal-proxy/ios/ProxyConfigStore.swift');
  assert.match(iosStore, /private var cachedConfig:\s*ProxyConfig\?/);

  const iosHtmlHelper = read('modules/v2pal-html-parser/ios/HtmlDomHelper.swift');
  assert.doesNotMatch(iosHtmlHelper, /static let sharedIsoFormatterWithColon/);

  const androidSession = read('modules/v2pal-proxy/android/src/main/java/com/v2pal/proxy/ProxySession.kt');
  assert.match(androidSession, /client\.dispatcher\.executorService\.shutdown\(\)/);

  const androidSockets = read('modules/v2pal-proxy/android/src/main/java/com/v2pal/proxy/ProxySocketFactories.kt');
  assert.match(androidSockets, /runCatching\s*\{\s*ssl\?\.close\(\)\s*\}/);
  assert.match(androidSockets, /runCatching\s*\{\s*raw\.close\(\)\s*\}/);
});
