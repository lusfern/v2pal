// Run with node --test scripts/background-session.test.mjs (Node 24).
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { after, beforeEach, test } from 'node:test';

const secureMap = new Map();
const state = {
  throwKeys: new Set(),
  configuredCalls: [],
  syncCalls: [],
  token: null,
  webSession: null,
};

globalThis.__BG_SECURE__ = secureMap;
globalThis.__BG_STATE__ = state;

const hooks = registerHooks({
  resolve(name, context, next) {
    if (name === 'react-native') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent('export const Platform = { OS: "ios" };'),
      };
    }
    if (name === 'expo-secure-store') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent(`
            export async function getItemAsync(key) {
              if (globalThis.__BG_STATE__.throwKeys.has(key)) {
                throw new Error('errSecInteractionNotAllowed');
              }
              return globalThis.__BG_SECURE__.get(key) ?? null;
            }
            export async function setItemAsync(key, value) {
              globalThis.__BG_SECURE__.set(key, value);
            }
            export async function deleteItemAsync(key) {
              globalThis.__BG_SECURE__.delete(key);
            }
          `),
      };
    }
    if (name === '@react-native-async-storage/async-storage') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent(`
            export default {
              async getItem() { return null; },
              async setItem() {},
              async removeItem() {},
              async clear() {},
              async multiGet(keys) { return keys.map((k) => [k, null]); },
            };
          `),
      };
    }
    if (name === './cloudEvents') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent('export const cloudEvents = { notifyWrite() {}, notifyReset() {} };'),
      };
    }
    if (name === '@/api/authCookie') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent(`
            export async function ensureNativeAuthCookieSynced(session, options) {
              globalThis.__BG_STATE__.syncCalls.push({ session, options });
              return { restored: false };
            }
          `),
      };
    }
    if (name === '@/api/client') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent(`
            export function configureApiClient(next) {
              globalThis.__BG_STATE__.configuredCalls.push(next);
              if ('token' in next) globalThis.__BG_STATE__.token = next.token ?? null;
              if ('webSession' in next) globalThis.__BG_STATE__.webSession = next.webSession ?? null;
            }
            export function getApiToken() {
              return globalThis.__BG_STATE__.token;
            }
            export function getWebSession() {
              return globalThis.__BG_STATE__.webSession;
            }
          `),
      };
    }
    if (name === '@/api/config') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent('export const DEFAULT_API_HOST = "www.v2ex.com";'),
      };
    }
    if (name === '@/store/sessionStorage') {
      return next(new URL('../src/store/sessionStorage.ts', import.meta.url).href, context);
    }
    if (name === '@/store/storage') {
      return next(new URL('../src/store/storage.ts', import.meta.url).href, context);
    }
    return next(name, context);
  },
});

const { hydrateBackgroundCredentials, hydrateBackgroundSession } = await import(
  '../src/services/backgroundSession.ts'
);
const { readSecureItemResult, STORAGE_KEYS } = await import('../src/store/storage.ts');

const ACTIVE_SESSION = {
  username: 'demo_user',
  avatar: undefined,
  once: undefined,
  cookie: 'A2="valid_a2"; A2O="valid_a2o"',
  loggedInAt: 1700000000000,
};

beforeEach(() => {
  secureMap.clear();
  state.throwKeys.clear();
  state.configuredCalls = [];
  state.syncCalls = [];
  state.token = null;
  state.webSession = null;
});

after(() => {
  hooks.deregister();
});

test('readSecureItemResult distinguishes missing key from Keychain read failure', async () => {
  const missing = await readSecureItemResult(STORAGE_KEYS.WEB_SESSION);
  assert.deepEqual(missing, { ok: true, value: null });

  state.throwKeys.add(STORAGE_KEYS.WEB_SESSION);
  const failed = await readSecureItemResult(STORAGE_KEYS.WEB_SESSION);
  assert.deepEqual(failed, { ok: false });
});

test('hydrateBackgroundCredentials preserves in-memory session when Keychain throws', async () => {
  state.token = 'pat_123';
  state.webSession = ACTIVE_SESSION;
  state.throwKeys.add(STORAGE_KEYS.TOKEN);
  state.throwKeys.add(STORAGE_KEYS.WEB_SESSION);

  const result = await hydrateBackgroundCredentials();
  assert.equal(result.token, 'pat_123');
  assert.deepEqual(result.webSession, ACTIVE_SESSION);
  assert.equal(result.tokenReadFailed, true);
  assert.equal(result.webSessionReadFailed, true);
  assert.equal(state.token, 'pat_123');
  assert.deepEqual(state.webSession, ACTIVE_SESSION);
  assert.equal(state.configuredCalls.length, 1);
  assert.equal('webSession' in state.configuredCalls[0], false);
  assert.equal('token' in state.configuredCalls[0], false);
  assert.equal(state.syncCalls.length, 0);
});

test('hydrateBackgroundSession preserves in-memory session when Keychain throws', async () => {
  state.token = 'pat_123';
  state.webSession = ACTIVE_SESSION;
  state.throwKeys.add(STORAGE_KEYS.WEB_SESSION);

  const result = await hydrateBackgroundSession();
  assert.deepEqual(result.webSession, ACTIVE_SESSION);
  assert.equal(result.accountKey, 'user:demo_user');
  assert.equal(result.webSessionReadFailed, true);
  assert.deepEqual(state.webSession, ACTIVE_SESSION);
  assert.equal(state.configuredCalls.length, 1);
  assert.equal('webSession' in state.configuredCalls[0], false);
  assert.equal(state.syncCalls.length, 0);
});

test('hydrateBackgroundCredentials and hydrateBackgroundSession clear runtime state when keys truly do not exist', async () => {
  state.token = 'pat_old';
  state.webSession = ACTIVE_SESSION;

  const credResult = await hydrateBackgroundCredentials();
  assert.equal(credResult.token, null);
  assert.equal(credResult.webSession, null);
  assert.equal(credResult.tokenReadFailed, false);
  assert.equal(credResult.webSessionReadFailed, false);
  assert.equal(state.token, null);
  assert.equal(state.webSession, null);

  state.token = 'pat_old';
  state.webSession = ACTIVE_SESSION;
  const sessionResult = await hydrateBackgroundSession();
  assert.equal(sessionResult.token, null);
  assert.equal(sessionResult.webSession, null);
  assert.equal(sessionResult.accountKey, 'guest');
  assert.equal(sessionResult.webSessionReadFailed, false);
  assert.equal(state.token, null);
  assert.equal(state.webSession, null);
});

test('hydrateBackgroundSession hydrates valid session and syncs native cookie', async () => {
  secureMap.set(STORAGE_KEYS.WEB_SESSION, JSON.stringify(ACTIVE_SESSION));

  const result = await hydrateBackgroundSession();
  assert.deepEqual(result.webSession, ACTIVE_SESSION);
  assert.equal(result.accountKey, 'user:demo_user');
  assert.equal(result.webSessionReadFailed, false);
  assert.deepEqual(state.webSession, ACTIVE_SESSION);
  assert.equal(state.syncCalls.length, 1);
  assert.equal(state.syncCalls[0].options.reason, 'background_task');
});
