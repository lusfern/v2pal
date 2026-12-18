// Run with node --test scripts/onboarding-and-storage-cache.test.mjs (Node 24).
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { after, beforeEach, test } from 'node:test';

const platformState = { OS: 'ios' };
const asyncKeysState = {
  keys: [],
  throwOnGetAllKeys: false,
  getAllKeysCalls: 0,
};
const prefStore = new Map();
const imageCalls = {
  configure: [],
  clearDisk: 0,
  clearMemory: 0,
};
const fsState = {
  entries: new Map(), // uri -> { size: number }
};

globalThis.__TEST_PLATFORM__ = platformState;
globalThis.__TEST_ASYNC_KEYS__ = asyncKeysState;
globalThis.__TEST_PREF_STORE__ = prefStore;
globalThis.__TEST_IMAGE_CALLS__ = imageCalls;
globalThis.__TEST_FS_STATE__ = fsState;

const preStubs = {
  'react-native': `
    export const Platform = globalThis.__TEST_PLATFORM__;
  `,
  '@react-native-async-storage/async-storage': `
    export default {
      async getAllKeys() {
        globalThis.__TEST_ASYNC_KEYS__.getAllKeysCalls += 1;
        if (globalThis.__TEST_ASYNC_KEYS__.throwOnGetAllKeys) {
          throw new Error('storage error');
        }
        return [...globalThis.__TEST_ASYNC_KEYS__.keys];
      },
    };
  `,
  'expo-secure-store': 'export {};',
  './cloudEvents': 'export const cloudEvents = {};',
};

const keyHooks = registerHooks({
  resolve(name, context, next) {
    if (Object.hasOwn(preStubs, name)) {
      return {
        shortCircuit: true,
        url: 'data:text/javascript,' + encodeURIComponent(preStubs[name]),
      };
    }
    return next(name, context);
  },
});
const { STORAGE_KEYS } = await import('../src/store/storage.ts');
keyHooks.deregister();
globalThis.__TEST_STORAGE_KEYS__ = STORAGE_KEYS;

const stubs = {
  'react-native': `
    export const Platform = globalThis.__TEST_PLATFORM__;
  `,
  '@react-native-async-storage/async-storage': `
    export default {
      async getAllKeys() {
        globalThis.__TEST_ASYNC_KEYS__.getAllKeysCalls += 1;
        if (globalThis.__TEST_ASYNC_KEYS__.throwOnGetAllKeys) {
          throw new Error('storage error');
        }
        return [...globalThis.__TEST_ASYNC_KEYS__.keys];
      },
    };
  `,
  '@/store/storage': `
    export const STORAGE_KEYS = globalThis.__TEST_STORAGE_KEYS__;
    export async function getPrefItem(key) {
      return globalThis.__TEST_PREF_STORE__.get(key) ?? null;
    }
    export async function setPrefItem(key, value) {
      globalThis.__TEST_PREF_STORE__.set(key, value);
    }
  `,
  'expo-image': `
    export const Image = {
      configureCache(cfg) {
        globalThis.__TEST_IMAGE_CALLS__.configure.push(cfg);
      },
      async clearDiskCache() {
        globalThis.__TEST_IMAGE_CALLS__.clearDisk += 1;
      },
      async clearMemoryCache() {
        globalThis.__TEST_IMAGE_CALLS__.clearMemory += 1;
      },
    };
  `,
  'expo-file-system/legacy': `
    export const cacheDirectory = 'file:///cache';
    export async function readDirectoryAsync(baseUri) {
      const prefix = baseUri.endsWith('/') ? baseUri : baseUri + '/';
      const names = [];
      for (const uri of globalThis.__TEST_FS_STATE__.entries.keys()) {
        if (uri.startsWith(prefix)) {
          names.push(decodeURIComponent(uri.slice(prefix.length)));
        }
      }
      return names;
    }
    export async function getInfoAsync(uri) {
      const entry = globalThis.__TEST_FS_STATE__.entries.get(uri);
      return entry ? { exists: true, size: entry.size } : { exists: false, size: 0 };
    }
    export async function deleteAsync(uri) {
      globalThis.__TEST_FS_STATE__.entries.delete(uri);
    }
  `,
  'expo-file-system': `
    export const Paths = {
      cache: { uri: 'file:///cache' },
    };
    export class File {
      constructor(...parts) {
        this.uri = parts
          .map((p) => (typeof p === 'string' ? p : p?.uri || ''))
          .map((s) => s.replace(/\\/+\$/, ''))
          .filter(Boolean)
          .join('/');
      }
      get exists() {
        return globalThis.__TEST_FS_STATE__.entries.has(this.uri);
      }
      async text() {
        const entry = globalThis.__TEST_FS_STATE__.entries.get(this.uri);
        if (!entry) throw new Error('ENOENT');
        return entry.content ?? '';
      }
      async write(content) {
        globalThis.__TEST_FS_STATE__.entries.set(this.uri, {
          size: String(content).length,
          content: String(content),
        });
      }
      delete() {
        if (!globalThis.__TEST_FS_STATE__.entries.has(this.uri)) {
          throw new Error('ENOENT');
        }
        globalThis.__TEST_FS_STATE__.entries.delete(this.uri);
      }
    }
  `,
};

const hooks = registerHooks({
  resolve(name, context, next) {
    if (Object.hasOwn(stubs, name)) {
      return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(stubs[name]) };
    }
    if (name === '@/components/rich-content/types') {
      return {
        shortCircuit: true,
        url: new URL('../src/components/rich-content/types.ts', import.meta.url).href,
      };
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

const onboarding = await import('../src/services/onboarding.ts');
const storageCache = await import('../src/utils/storageCache.ts');
const richTypes = await import('../src/components/rich-content/types.ts');

beforeEach(() => {
  platformState.OS = 'ios';
  asyncKeysState.keys = [];
  asyncKeysState.throwOnGetAllKeys = false;
  asyncKeysState.getAllKeysCalls = 0;
  prefStore.clear();
  imageCalls.configure = [];
  imageCalls.clearDisk = 0;
  imageCalls.clearMemory = 0;
  fsState.entries.clear();
});

after(() => {
  hooks.deregister();
});

test('onboarding ignores internal v2pal_meta_ keys and skips when authenticated', async () => {
  // Fresh install with only internal metadata key -> still shows onboarding
  asyncKeysState.keys = ['v2pal_meta_migrated_v1', STORAGE_KEYS.ONBOARDING_COMPLETED];
  assert.equal(
    await onboarding.shouldShowStartupOnboarding({
      isAuthenticated: false,
      hasSavedAccounts: false,
    }),
    true,
  );
  assert.equal(asyncKeysState.getAllKeysCalls, 1);

  // Authenticated user without AsyncStorage v2ex_ keys -> marks completed and skips onboarding
  assert.equal(
    await onboarding.shouldShowStartupOnboarding({
      isAuthenticated: true,
      hasSavedAccounts: false,
    }),
    false,
  );
  assert.equal(prefStore.get(STORAGE_KEYS.ONBOARDING_COMPLETED), '1');
});

test('onboarding ready waiter resolves immediately when mounted, wakes on notify, and times out when idle', async () => {
  onboarding.resetOnboardingReadyState();

  let woken = false;
  const waitPromise = onboarding.waitForOnboardingReady(200).then(() => {
    woken = true;
  });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(woken, false);

  onboarding.notifyOnboardingReady();
  await waitPromise;
  assert.equal(woken, true);

  // Immediate resolution when already mounted
  await onboarding.waitForOnboardingReady(5);

  // Timeout when reset & unmounted
  onboarding.resetOnboardingReadyState();
  await onboarding.waitForOnboardingReady(15);
});

test('storageCache formatBytes covers zero, non-finite, bytes, and scaled units', () => {
  assert.equal(storageCache.formatBytes(0), '0 B');
  assert.equal(storageCache.formatBytes(-50), '0 B');
  assert.equal(storageCache.formatBytes(Number.NaN), '0 B');
  assert.equal(storageCache.formatBytes(512), '512 B');
  assert.equal(storageCache.formatBytes(1024), '1.00 KB');
  assert.equal(storageCache.formatBytes(15 * 1024), '15.0 KB');
  assert.equal(storageCache.formatBytes(200 * 1024 * 1024), '200 MB');
});

test('storageCache inspects disk + query cache and clears non-protected caches cleanly', async () => {
  fsState.entries.set('file:///cache/com.hackemist.SDImageCache', { size: 4000 });
  fsState.entries.set('file:///cache/expo-image-disk', { size: 1000 });
  fsState.entries.set('file:///cache/http-temp.dat', { size: 2500 });
  fsState.entries.set('file:///cache/exponentasset-font.bin', { size: 9999 });
  fsState.entries.set('file:///cache/custom-font.ttf', { size: 8888 });

  // Circular payload inside QueryClient must be traversed safely
  const circular = { text: 'hello' };
  circular.self = circular;
  let queryClearCalls = 0;
  const mockQueryClient = {
    getQueryCache: () => ({
      getAll: () => [{ state: { data: circular } }, { state: { data: undefined } }],
    }),
    clear: () => {
      queryClearCalls += 1;
    },
  };

  const breakdown = await storageCache.inspectAppStorageAsync(mockQueryClient);
  assert.equal(breakdown.imageCacheBytes, 5000);
  assert.equal(breakdown.otherCacheBytes, 2500);
  assert.equal(breakdown.queryCacheCount, 2);
  assert.ok(breakdown.queryCacheBytes > 0);
  assert.equal(
    breakdown.clearableBytes,
    breakdown.imageCacheBytes + breakdown.otherCacheBytes + breakdown.queryCacheBytes,
  );
  assert.deepEqual(storageCache.getLastStorageBreakdown(), breakdown);

  // Seed rich-content cache entry and verify clearImageCache removes it & image files while keeping protected entries
  richTypes.markImageLoaded('https://example.com/cached.png');
  await storageCache.clearImageCache();
  assert.equal(richTypes.isImageKnownLoaded('https://example.com/cached.png'), false);
  assert.equal(imageCalls.clearDisk, 1);
  assert.equal(imageCalls.clearMemory, 1);
  assert.equal(fsState.entries.has('file:///cache/com.hackemist.SDImageCache'), false);
  assert.equal(fsState.entries.has('file:///cache/http-temp.dat'), true);
  assert.equal(fsState.entries.has('file:///cache/exponentasset-font.bin'), true);
  assert.equal(storageCache.getLastStorageBreakdown()?.imageCacheBytes, 0);

  fsState.entries.set('file:///cache/weekly-hot-cache-v1.json', { size: 64, content: '{}' });
  await storageCache.clearOtherCache();
  assert.equal(fsState.entries.has('file:///cache/http-temp.dat'), false);
  assert.equal(fsState.entries.has('file:///cache/weekly-hot-cache-v1.json'), false);
  assert.equal(fsState.entries.has('file:///cache/custom-font.ttf'), true);

  fsState.entries.set('file:///cache/all-nodes-cache-v1.json', {
    size: 64,
    content: JSON.stringify({
      version: 1,
      savedAt: Date.now(),
      items: [{ name: 'python', title: 'Python', topics: 100 }],
    }),
  });
  fsState.entries.set('file:///cache/weekly-hot-cache-v1.json', {
    size: 64,
    content: JSON.stringify({
      version: 1,
      limit: 20,
      savedAt: Date.now(),
      pages: [],
    }),
  });
  storageCache.clearQueryCache(mockQueryClient);
  assert.equal(queryClearCalls, 1);
  assert.equal(fsState.entries.has('file:///cache/all-nodes-cache-v1.json'), false);
  assert.equal(fsState.entries.has('file:///cache/weekly-hot-cache-v1.json'), false);
  assert.equal(storageCache.getLastStorageBreakdown()?.queryCacheCount, 0);

  fsState.entries.set('file:///cache/all-nodes-cache-v1.json', { size: 64, content: '{}' });
  fsState.entries.set('file:///cache/weekly-hot-cache-v1.json', { size: 64, content: '{}' });
  await storageCache.clearAllCaches(mockQueryClient);
  assert.equal(fsState.entries.has('file:///cache/all-nodes-cache-v1.json'), false);
  assert.equal(fsState.entries.has('file:///cache/weekly-hot-cache-v1.json'), false);
  assert.deepEqual(storageCache.getLastStorageBreakdown(), storageCache.EMPTY_STORAGE_BREAKDOWN);
});

test('configureImageCache runs once on iOS and skips Android', () => {
  platformState.OS = 'android';
  storageCache.configureImageCache();
  assert.equal(imageCalls.configure.length, 0);

  platformState.OS = 'ios';
  storageCache.configureImageCache();
  storageCache.configureImageCache();
  assert.equal(imageCalls.configure.length, 1);
  assert.equal(imageCalls.configure[0].maxDiskSize, storageCache.IMAGE_CACHE_MAX_DISK_SIZE);
});
