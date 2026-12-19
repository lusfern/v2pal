// Run with node --test scripts/hot-topic-push.test.mjs (Node 24).
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { after, beforeEach, test } from 'node:test';

globalThis.__DEV__ = false;

const platformState = { OS: 'ios' };
const appState = { currentState: 'active', listeners: new Set() };
const prefStore = new Map();
const deviceState = { isDevice: true };
const constantsState = {
  easProjectId: 'ed71ae28-e5aa-4cbb-8ecf-205c9150e776',
  extraProjectId: 'ed71ae28-e5aa-4cbb-8ecf-205c9150e776',
  version: '1.8.1',
};
const notifyState = {
  permissionStatus: 'granted',
  expoPushToken: 'ExponentPushToken[abc123]',
  tokenRequests: [],
  throwOnToken: false,
  tokenListeners: new Set(),
  channels: [],
};
const v2palState = {
  hasHost: true,
  upserts: [],
  deletes: [],
  upsertError: null,
  deleteError: null,
};
const prefsState = {
  prefs: { checkin: false, reply: false, collect: false, hotTopics: true },
  quietHours: { enabled: true, startMinutes: 1380, endMinutes: 480 },
};

const hooks = registerHooks({
  resolve(name, context, next) {
    if (name === 'react-native') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent(`
            export const Platform = globalThis.__HTP_PLATFORM__;
            export const AppState = {
              get currentState() { return globalThis.__HTP_APP_STATE__.currentState; },
              addEventListener(_event, fn) {
                globalThis.__HTP_APP_STATE__.listeners.add(fn);
                return { remove() { globalThis.__HTP_APP_STATE__.listeners.delete(fn); } };
              },
            };
          `),
      };
    }
    if (name === 'react') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent(`
            export function useEffect(fn) { const cleanup = fn?.(); return cleanup; }
            export function useRef(val) { return { current: val }; }
          `),
      };
    }
    if (name === 'expo-constants') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent(`
            export default {
              get easConfig() {
                return globalThis.__HTP_CONSTANTS__.easProjectId
                  ? { projectId: globalThis.__HTP_CONSTANTS__.easProjectId }
                  : null;
              },
              get expoConfig() {
                return {
                  version: globalThis.__HTP_CONSTANTS__.version,
                  extra: globalThis.__HTP_CONSTANTS__.extraProjectId
                    ? { eas: { projectId: globalThis.__HTP_CONSTANTS__.extraProjectId } }
                    : {},
                };
              },
            };
          `),
      };
    }
    if (name === 'expo-device') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent(`
            export let isDevice = true;
            globalThis.__HTP_SET_IS_DEVICE__ = (v) => { isDevice = v; };
          `),
      };
    }
    if (name === 'expo-notifications') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent(`
            export async function getPermissionsAsync() {
              return { status: globalThis.__HTP_NOTIFY__.permissionStatus };
            }
            export async function getExpoPushTokenAsync(opts) {
              globalThis.__HTP_NOTIFY__.tokenRequests.push(opts);
              if (globalThis.__HTP_NOTIFY__.throwOnToken) {
                throw new Error('FCM not configured');
              }
              return { type: 'expo', data: globalThis.__HTP_NOTIFY__.expoPushToken };
            }
            export function addPushTokenListener(fn) {
              globalThis.__HTP_NOTIFY__.tokenListeners.add(fn);
              return { remove() { globalThis.__HTP_NOTIFY__.tokenListeners.delete(fn); } };
            }
          `),
      };
    }
    if (name === '@/api/v2pal') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent(`
            export function hasV2palHost() { return globalThis.__HTP_V2PAL__.hasHost; }
            export const v2pal = {
              push: {
                async upsertSubscription(payload) {
                  if (globalThis.__HTP_V2PAL__.upsertError) throw globalThis.__HTP_V2PAL__.upsertError;
                  globalThis.__HTP_V2PAL__.upserts.push(payload);
                  return { ok: true, updatedAt: '2026-12-19T02:30:00.000Z' };
                },
                async deleteSubscription(payload) {
                  if (globalThis.__HTP_V2PAL__.deleteError) throw globalThis.__HTP_V2PAL__.deleteError;
                  globalThis.__HTP_V2PAL__.deletes.push(payload);
                  return { ok: true };
                },
              },
            };
          `),
      };
    }
    if (name === '@/services/notifications/preferences') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent(`
            export async function ensureAndroidChannels() {
              globalThis.__HTP_NOTIFY__.channels.push('ensured');
            }
            export async function getNotificationPreferences() {
              return globalThis.__HTP_PREFS__.prefs;
            }
            export async function getQuietHoursSettings() {
              return globalThis.__HTP_PREFS__.quietHours;
            }
          `),
      };
    }
    if (name === '@/store/storage') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent(`
            export const STORAGE_KEYS = {
              HOT_TOPICS_PUSH_TOKEN: 'v2ex_hot_topics_push_token_v1',
              HOT_TOPICS_PUSH_SYNCED_HASH: 'v2ex_hot_topics_push_synced_hash_v1',
            };
            export async function getPrefItems(keys) {
              const map = new Map();
              for (const key of keys) {
                map.set(key, globalThis.__HTP_STORE__.has(key) ? globalThis.__HTP_STORE__.get(key) : null);
              }
              return map;
            }
            export async function setPrefItem(key, value) {
              globalThis.__HTP_STORE__.set(key, value);
            }
            export async function deletePrefItem(key) {
              globalThis.__HTP_STORE__.delete(key);
            }
          `),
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

globalThis.__HTP_PLATFORM__ = platformState;
globalThis.__HTP_APP_STATE__ = appState;
globalThis.__HTP_STORE__ = prefStore;
globalThis.__HTP_DEVICE__ = deviceState;
globalThis.__HTP_CONSTANTS__ = constantsState;
globalThis.__HTP_NOTIFY__ = notifyState;
globalThis.__HTP_V2PAL__ = v2palState;
globalThis.__HTP_PREFS__ = prefsState;

const {
  buildHotTopicPushSubscriptionPayload,
  computeHotTopicPushSyncHash,
  isHotTopicRemotePushActive,
  resolveEasProjectId,
  syncHotTopicPushSubscription,
} = await import('../src/services/notifications/hotTopicPush.ts');

beforeEach(() => {
  platformState.OS = 'ios';
  appState.currentState = 'active';
  appState.listeners.clear();
  prefStore.clear();
  deviceState.isDevice = true;
  globalThis.__HTP_SET_IS_DEVICE__?.(true);
  constantsState.easProjectId = 'ed71ae28-e5aa-4cbb-8ecf-205c9150e776';
  constantsState.extraProjectId = 'ed71ae28-e5aa-4cbb-8ecf-205c9150e776';
  constantsState.version = '1.8.1';
  notifyState.permissionStatus = 'granted';
  notifyState.expoPushToken = 'ExponentPushToken[abc123]';
  notifyState.tokenRequests.length = 0;
  notifyState.throwOnToken = false;
  notifyState.tokenListeners.clear();
  notifyState.channels.length = 0;
  v2palState.hasHost = true;
  v2palState.upserts.length = 0;
  v2palState.deletes.length = 0;
  v2palState.upsertError = null;
  v2palState.deleteError = null;
  prefsState.prefs = { checkin: false, reply: false, collect: false, hotTopics: true };
  prefsState.quietHours = { enabled: true, startMinutes: 1380, endMinutes: 480 };
});

after(() => {
  hooks.deregister();
});

test('pure helpers resolve EAS projectId and produce deterministic payload hashes', () => {
  assert.equal(resolveEasProjectId({ easConfig: { projectId: '  proj-1  ' } }), 'proj-1');
  assert.equal(
    resolveEasProjectId({ easConfig: null, expoConfig: { extra: { eas: { projectId: 'proj-2' } } } }),
    'proj-2',
  );
  assert.equal(resolveEasProjectId({ easConfig: null, expoConfig: null }), null);

  const p1 = buildHotTopicPushSubscriptionPayload({
    token: ' ExponentPushToken[xyz] ',
    platform: 'ios',
    quietHours: { enabled: true, startMinutes: 1380, endMinutes: 480 },
    timezone: 'Asia/Shanghai',
    appVersion: '1.8.1',
  });
  const p2 = buildHotTopicPushSubscriptionPayload({
    token: 'ExponentPushToken[xyz]',
    platform: 'ios',
    quietHours: { enabled: true, startMinutes: 1380, endMinutes: 480 },
    timezone: 'Asia/Shanghai',
    appVersion: '1.8.1',
  });
  const p3 = buildHotTopicPushSubscriptionPayload({
    token: 'ExponentPushToken[xyz]',
    platform: 'ios',
    quietHours: { enabled: false, startMinutes: 1380, endMinutes: 480 },
    timezone: 'Asia/Shanghai',
    appVersion: '1.8.1',
  });

  assert.equal(p1.token, 'ExponentPushToken[xyz]');
  assert.equal(computeHotTopicPushSyncHash(p1), computeHotTopicPushSyncHash(p2));
  assert.notEqual(computeHotTopicPushSyncHash(p1), computeHotTopicPushSyncHash(p3));
});

test('syncHotTopicPushSubscription subscribes, deduplicates unchanged calls, updates quiet hours, and rotates tokens', async () => {
  const first = await syncHotTopicPushSubscription();
  assert.deepEqual(first, { synced: true, remoteActive: true, reason: 'subscribed' });
  assert.equal(v2palState.upserts.length, 1);
  assert.equal(v2palState.upserts[0].token, 'ExponentPushToken[abc123]');
  assert.equal(v2palState.upserts[0].platform, 'ios');
  assert.equal(v2palState.upserts[0].channel, 'hot_topics');
  assert.equal(v2palState.upserts[0].appVersion, '1.8.1');
  assert.deepEqual(v2palState.upserts[0].quietHours, {
    enabled: true,
    startMinutes: 1380,
    endMinutes: 480,
  });
  assert.equal(await isHotTopicRemotePushActive(), true);

  // Second call with identical state should make 0 network requests
  const second = await syncHotTopicPushSubscription();
  assert.deepEqual(second, { synced: true, remoteActive: true, reason: 'unchanged' });
  assert.equal(v2palState.upserts.length, 1);

  // Quiet hours change triggers upsert
  const third = await syncHotTopicPushSubscription({
    quietHoursOverride: { enabled: false, startMinutes: 1380, endMinutes: 480 },
  });
  assert.deepEqual(third, { synced: true, remoteActive: true, reason: 'subscribed' });
  assert.equal(v2palState.upserts.length, 2);
  assert.equal(v2palState.upserts[1].quietHours.enabled, false);

  // Token rotation upserts new token and deletes old token
  notifyState.expoPushToken = 'ExponentPushToken[rotated999]';
  const rotated = await syncHotTopicPushSubscription({ force: true });
  assert.deepEqual(rotated, { synced: true, remoteActive: true, reason: 'subscribed' });
  assert.equal(v2palState.upserts.length, 3);
  assert.equal(v2palState.upserts[2].token, 'ExponentPushToken[rotated999]');
  assert.deepEqual(v2palState.deletes, [
    { token: 'ExponentPushToken[abc123]', channel: 'hot_topics' },
  ]);
});

test('syncHotTopicPushSubscription unsubscribes when disabled and retains token for retry on failure', async () => {
  await syncHotTopicPushSubscription();
  assert.equal(await isHotTopicRemotePushActive(), true);

  // Simulate delete failure: remoteActive becomes false, token kept for retry
  v2palState.deleteError = new Error('server 503');
  const failedOff = await syncHotTopicPushSubscription({
    prefsOverride: { checkin: false, reply: false, collect: false, hotTopics: false },
  });
  assert.deepEqual(failedOff, { synced: false, remoteActive: false, reason: 'request_failed' });
  assert.equal(await isHotTopicRemotePushActive(), false);
  assert.equal(prefStore.get('v2ex_hot_topics_push_token_v1'), 'ExponentPushToken[abc123]');

  // Retry succeeds and clears stored token
  v2palState.deleteError = null;
  const succeededOff = await syncHotTopicPushSubscription({
    prefsOverride: { checkin: false, reply: false, collect: false, hotTopics: false },
  });
  assert.deepEqual(succeededOff, { synced: true, remoteActive: false, reason: 'unsubscribed' });
  assert.equal(prefStore.has('v2ex_hot_topics_push_token_v1'), false);
  assert.deepEqual(v2palState.deletes, [
    { token: 'ExponentPushToken[abc123]', channel: 'hot_topics' },
  ]);
});

test('syncHotTopicPushSubscription degrades safely on missing host, permission denied, Android FCM failure, and server errors', async () => {
  v2palState.hasHost = false;
  assert.deepEqual(await syncHotTopicPushSubscription(), {
    synced: false,
    remoteActive: false,
    reason: 'no_host',
  });

  v2palState.hasHost = true;
  notifyState.permissionStatus = 'denied';
  assert.deepEqual(await syncHotTopicPushSubscription(), {
    synced: false,
    remoteActive: false,
    reason: 'permission_denied',
  });

  notifyState.permissionStatus = 'granted';
  platformState.OS = 'android';
  notifyState.throwOnToken = true;
  assert.deepEqual(await syncHotTopicPushSubscription(), {
    synced: false,
    remoteActive: false,
    reason: 'token_failed',
  });
  assert.equal(await isHotTopicRemotePushActive(), false);

  notifyState.throwOnToken = false;
  v2palState.upsertError = new Error('404 Not Found');
  assert.deepEqual(await syncHotTopicPushSubscription(), {
    synced: false,
    remoteActive: false,
    reason: 'request_failed',
  });
  assert.equal(await isHotTopicRemotePushActive(), false);
});

test('syncHotTopicPushSubscription allows Android emulator while still skipping iOS simulator', async () => {
  globalThis.__HTP_SET_IS_DEVICE__(false);

  platformState.OS = 'ios';
  assert.deepEqual(await syncHotTopicPushSubscription(), {
    synced: false,
    remoteActive: false,
    reason: 'simulator',
  });
  assert.equal(v2palState.upserts.length, 0);

  platformState.OS = 'android';
  assert.deepEqual(await syncHotTopicPushSubscription(), {
    synced: true,
    remoteActive: true,
    reason: 'subscribed',
  });
  assert.equal(v2palState.upserts.length, 1);
  assert.equal(v2palState.upserts[0].platform, 'android');
});
