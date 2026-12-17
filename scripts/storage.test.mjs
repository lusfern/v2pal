// Run with node --test scripts/storage.test.mjs (Node 24).
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { after, beforeEach, test } from 'node:test';

const platformState = { OS: 'ios' };
const asyncMap = new Map();
const secureMap = new Map();
const localMap = new Map();

const state = {
  throwAsyncGet: false,
  throwAsyncMultiGet: false,
  throwAsyncSet: false,
  throwAsyncRemove: false,
  throwAsyncClear: false,
  throwSecureGet: false,
  throwSecureSet: false,
  throwSecureDelete: false,
  throwSecureTokenSet: false,
  throwLocalGet: false,
  cloudWriteCalls: [],
  cloudResetCalls: 0,
  useCloudWrite: false,
};

globalThis.__ST_PLATFORM__ = platformState;
globalThis.__ST_ASYNC__ = asyncMap;
globalThis.__ST_SECURE__ = secureMap;
globalThis.__ST_STATE__ = state;

globalThis.localStorage = {
  getItem(k) {
    if (state.throwLocalGet) throw new Error('localStorage read failed');
    return localMap.get(k) ?? null;
  },
  setItem(k, v) {
    localMap.set(k, v);
  },
  removeItem(k) {
    localMap.delete(k);
  },
};

const hooks = registerHooks({
  resolve(name, context, next) {
    if (name === 'react-native') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent('export const Platform = globalThis.__ST_PLATFORM__;'),
      };
    }
    if (name === '@react-native-async-storage/async-storage') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent(`
            export default {
              async getItem(k) {
                if (globalThis.__ST_STATE__.throwAsyncGet) throw new Error('get fail');
                return globalThis.__ST_ASYNC__.get(k) ?? null;
              },
              async multiGet(keys) {
                if (globalThis.__ST_STATE__.throwAsyncMultiGet) throw new Error('multiGet fail');
                return keys.map((k) => [k, globalThis.__ST_ASYNC__.get(k) ?? null]);
              },
              async setItem(k, v) {
                if (globalThis.__ST_STATE__.throwAsyncSet) throw new Error('set fail');
                globalThis.__ST_ASYNC__.set(k, v);
              },
              async removeItem(k) {
                if (globalThis.__ST_STATE__.throwAsyncRemove) throw new Error('remove fail');
                globalThis.__ST_ASYNC__.delete(k);
              },
              async multiSet(pairs) {
                for (const [k, v] of pairs) globalThis.__ST_ASYNC__.set(k, v);
              },
              async clear() {
                if (globalThis.__ST_STATE__.throwAsyncClear) throw new Error('clear fail');
                globalThis.__ST_ASYNC__.clear();
              },
            };
          `),
      };
    }
    if (name === 'expo-secure-store') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent(`
            export async function getItemAsync(k) {
              if (globalThis.__ST_STATE__.throwSecureGet) throw new Error('secure get fail');
              return globalThis.__ST_SECURE__.get(k) ?? null;
            }
            export async function setItemAsync(k, v) {
              if (globalThis.__ST_STATE__.throwSecureSet) throw new Error('secure set fail');
              if (globalThis.__ST_STATE__.throwSecureTokenSet && k === 'v2ex_personal_access_token') {
                throw new Error('token set fail');
              }
              globalThis.__ST_SECURE__.set(k, v);
            }
            export async function deleteItemAsync(k) {
              if (globalThis.__ST_STATE__.throwSecureDelete) throw new Error('secure del fail');
              globalThis.__ST_SECURE__.delete(k);
            }
          `),
      };
    }
    if (name === './cloudEvents') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent(`
            export const cloudEvents = {
              async write(pairs, removedKeys) {
                if (!globalThis.__ST_STATE__.useCloudWrite) {
                  for (const [k, v] of pairs) globalThis.__ST_ASYNC__.set(k, v);
                  return;
                }
                globalThis.__ST_STATE__.cloudWriteCalls.push({ pairs, removedKeys });
                for (const [k, v] of pairs) globalThis.__ST_ASYNC__.set(k, v);
              },
              async reset() {
                globalThis.__ST_STATE__.cloudResetCalls += 1;
              },
            };
          `),
      };
    }
    return next(name, context);
  },
});

const storage = await import('../src/store/storage.ts');

const originalWarn = console.warn;
beforeEach(() => {
  console.warn = () => {};
  platformState.OS = 'ios';
  asyncMap.clear();
  secureMap.clear();
  localMap.clear();
  state.throwAsyncGet = false;
  state.throwAsyncMultiGet = false;
  state.throwAsyncSet = false;
  state.throwAsyncRemove = false;
  state.throwAsyncClear = false;
  state.throwSecureGet = false;
  state.throwSecureSet = false;
  state.throwSecureDelete = false;
  state.throwSecureTokenSet = false;
  state.throwLocalGet = false;
  state.cloudWriteCalls = [];
  state.cloudResetCalls = 0;
  state.useCloudWrite = false;
});

after(() => {
  console.warn = originalWarn;
  hooks.deregister();
});

test('getSecureItem, setSecureItem, deleteSecureItem, and writeSavedTokenAccounts cover native, web, and error paths', async () => {
  // Native
  await storage.setSecureItem('k1', 'v1');
  assert.equal(await storage.getSecureItem('k1'), 'v1');
  await storage.deleteSecureItem('k1');
  assert.equal(await storage.getSecureItem('k1'), null);

  await storage.writeSavedTokenAccounts('["a"]');
  assert.equal(secureMap.get(storage.STORAGE_KEYS.SAVED_TOKEN_ACCOUNTS), '["a"]');
  await storage.writeSavedTokenAccounts(null);
  assert.equal(secureMap.has(storage.STORAGE_KEYS.SAVED_TOKEN_ACCOUNTS), false);

  state.throwSecureGet = true;
  assert.equal(await storage.getSecureItem('k1'), null);
  state.throwSecureSet = true;
  await storage.setSecureItem('k1', 'v1'); // swallowed
  state.throwSecureDelete = true;
  await storage.deleteSecureItem('k1'); // swallowed

  // Web
  platformState.OS = 'web';
  await storage.setSecureItem('wk', 'wv');
  assert.equal(await storage.getSecureItem('wk'), 'wv');
  await storage.deleteSecureItem('wk');
  assert.equal(await storage.getSecureItem('wk'), null);

  state.throwLocalGet = true;
  assert.equal(await storage.getSecureItem('wk'), null);
});

test('persistTokenSession handles native/web writes, account-switch guards, and rollback', async () => {
  // Native success
  await storage.persistTokenSession('tok1', '["u1"]', () => true);
  assert.equal(secureMap.get(storage.STORAGE_KEYS.TOKEN), 'tok1');
  assert.equal(secureMap.get(storage.STORAGE_KEYS.SAVED_TOKEN_ACCOUNTS), '["u1"]');

  // Web success
  platformState.OS = 'web';
  await storage.persistTokenSession('tokW', '["uW"]', () => true);
  assert.equal(localMap.get(storage.STORAGE_KEYS.TOKEN), 'tokW');
  assert.equal(localMap.get(storage.STORAGE_KEYS.SAVED_TOKEN_ACCOUNTS), '["uW"]');

  // Aborts before accounts write when isCurrent is false
  platformState.OS = 'ios';
  await assert.rejects(() => storage.persistTokenSession('t', 'a', () => false), /账号已切换/);

  // Aborts after accounts write if switched before token write
  let checks = 0;
  await assert.rejects(
    () =>
      storage.persistTokenSession('t2', '["u2"]', () => {
        checks += 1;
        return checks === 1;
      }),
    /账号已切换/,
  );

  // Restores previous accounts list if token write fails while still current
  secureMap.set(storage.STORAGE_KEYS.SAVED_TOKEN_ACCOUNTS, '["prev"]');
  state.throwSecureTokenSet = true;
  await assert.rejects(
    () => storage.persistTokenSession('t3', '["new"]', () => true),
    /token set fail/,
  );
  assert.equal(secureMap.get(storage.STORAGE_KEYS.SAVED_TOKEN_ACCOUNTS), '["prev"]');
});

test('pref items, scoped keys, saveHomeTabs, and clearAllStorage cover all paths', async () => {
  await storage.setPrefItem('p1', 'val1');
  assert.equal(await storage.getPrefItem('p1'), 'val1');
  await storage.deletePrefItem('p1');
  assert.equal(await storage.getPrefItem('p1'), null);

  // Swallows AsyncStorage errors
  state.throwAsyncGet = true;
  assert.equal(await storage.getPrefItem('p1'), null);
  state.throwAsyncSet = true;
  await storage.setPrefItem('p1', 'val1');
  state.throwAsyncRemove = true;
  await storage.deletePrefItem('p1');
  state.throwAsyncGet = false;
  state.throwAsyncMultiGet = false;
  state.throwAsyncSet = false;
  state.throwAsyncRemove = false;

  // Scoped prefs: guest falls back to legacy unscoped key; non-guest stays isolated
  assert.equal(storage.scopedPrefKey('base', 'user:bob'), 'base::user:bob');
  await storage.setPrefItem('base', 'legacy');
  assert.equal(await storage.getScopedPrefItem('base', 'guest'), 'legacy');
  assert.equal(await storage.getScopedPrefItem('base', 'user:bob'), null);
  await storage.setScopedPrefItem('base', 'user:bob', 'bob-val');
  assert.equal(await storage.getScopedPrefItem('base', 'user:bob'), 'bob-val');

  // saveHomeTabs with cloudEvents.write
  state.useCloudWrite = true;
  await storage.saveHomeTabs('guest', '["hot"]', 'hot');
  assert.equal(state.cloudWriteCalls.length, 1);
  assert.equal(asyncMap.get('v2ex_home_tabs::guest'), '["hot"]');
  assert.equal(asyncMap.get('v2ex_home_default_tab::guest'), 'hot');

  // clearAllStorage resets cloudEvents, deletes tokens, clears AsyncStorage (and handles clear error)
  secureMap.set(storage.STORAGE_KEYS.TOKEN, 'tok');
  await storage.clearAllStorage();
  assert.equal(state.cloudResetCalls, 1);
  assert.equal(secureMap.has(storage.STORAGE_KEYS.TOKEN), false);
  assert.equal(asyncMap.size, 0);

  state.throwAsyncClear = true;
  await storage.clearAllStorage();
});

test('getPrefItems supports empty arrays, batch multiGet, and fallback to getPrefItem', async () => {
  assert.equal((await storage.getPrefItems([])).size, 0);

  asyncMap.set('kA', '1');
  asyncMap.set('kB', '2');

  const batch = await storage.getPrefItems(['kA', 'kB', 'kMissing']);
  assert.equal(batch.get('kA'), '1');
  assert.equal(batch.get('kB'), '2');
  assert.equal(batch.get('kMissing'), null);

  state.throwAsyncMultiGet = true;
  const fallback = await storage.getPrefItems(['kA', 'kMissing']);
  assert.equal(fallback.get('kA'), '1');
  assert.equal(fallback.get('kMissing'), null);
});
