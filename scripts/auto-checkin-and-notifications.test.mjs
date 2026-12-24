// Run with node --test scripts/auto-checkin-and-notifications.test.mjs (Node 24).
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { after, beforeEach, test } from 'node:test';

globalThis.__DEV__ = false;

const platformState = { OS: 'ios' };
const appState = { currentState: 'background' };
const prefStore = new Map();
const secureStore = new Map();
const moderated = {
  blockedUsers: new Set(),
  blockedMemberIds: new Set(),
  hiddenTopicIds: new Set(),
};

const apiState = {
  checkinResult: { checkedIn: true, alreadyCheckedIn: false, amount: 18, streakDays: 4 },
  checkinCalls: 0,
  checkinError: null,
  v2Notifications: [],
  v2NotificationsCalls: 0,
  v2NotificationsError: null,
  webBalance: { gold: 0, silver: 1, bronze: 0, unreadNotifications: 0 },
  webBalanceError: null,
  hotTopics: [],
  hotTopicsCalls: 0,
  hotTopicsError: null,
  v2palHasHost: false,
  v2palDailyHotTopics: [],
  v2palDailyHotCalls: 0,
  v2palDailyHotError: null,
  pushUpserts: [],
  pushDeletes: [],
  pushError: null,
};

const bgTaskState = {
  definedTasks: new Map(),
  registeredTasks: new Set(),
  available: true,
  getStatusError: null,
};

const notifyState = {
  permissionStatus: 'granted',
  requestPermissionStatus: null,
  scheduled: [],
  badgeCounts: [],
  channels: [],
  throwOnChannel: false,
  throwOnBadge: false,
  expoPushToken: 'ExponentPushToken[test-token]',
  throwOnExpoPushToken: false,
  isDevice: true,
  projectId: 'test-eas-project-id',
};

const dailyWidgetCalls = [];
const hotWidgetBgCalls = [];
const prefBatchCalls = { count: 0 };

const hooks = registerHooks({
  resolve(name, context, next) {
    if (name === 'react-native') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent(`
            export const Platform = globalThis.__AN_PLATFORM__;
            export const AppState = globalThis.__AN_APP_STATE__;
          `),
      };
    }
    if (name === 'react') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent(`
            export function useCallback(fn) { return fn; }
            export function useEffect(fn) { const cleanup = fn?.(); if (typeof cleanup === 'function') cleanup(); }
            export function useRef(val) { return { current: val }; }
            export function useState(init) { return [typeof init === 'function' ? init() : init, () => {}]; }
            export function useSyncExternalStore(sub, get) { const unsub = sub?.(() => {}); const v = get(); if (typeof unsub === 'function') unsub(); return v; }
          `),
      };
    }
    if (name === '@tanstack/react-query') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent(`
            export const onlineManager = { isOnline: () => true };
            export function useQueryClient() { return {}; }
          `),
      };
    }
    if (name === 'expo-background-task') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent(`
            export const BackgroundTaskStatus = { Available: 2, Restricted: 1 };
            export const BackgroundTaskResult = { Success: 1, Failed: 2 };
            export async function getStatusAsync() {
              if (globalThis.__AN_BG__.getStatusError) throw globalThis.__AN_BG__.getStatusError;
              return globalThis.__AN_BG__.available ? 2 : 1;
            }
            export async function registerTaskAsync(name) {
              globalThis.__AN_BG__.registeredTasks.add(name);
            }
            export async function unregisterTaskAsync(name) {
              globalThis.__AN_BG__.registeredTasks.delete(name);
            }
          `),
      };
    }
    if (name === 'expo-task-manager') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent(`
            export function isTaskDefined(name) {
              return globalThis.__AN_BG__.definedTasks.has(name);
            }
            export function defineTask(name, fn) {
              globalThis.__AN_BG__.definedTasks.set(name, fn);
            }
            export async function isTaskRegisteredAsync(name) {
              return globalThis.__AN_BG__.registeredTasks.has(name);
            }
          `),
      };
    }
    if (name === 'expo-linking') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent(`
            export function parse(url) {
              const u = new URL(url);
              const queryParams = {};
              for (const [k, v] of u.searchParams.entries()) {
                queryParams[k] = v;
              }
              return { queryParams };
            }
          `),
      };
    }
    if (name === 'expo-network') {
      return {
        shortCircuit: true,
        url: 'data:text/javascript,' + encodeURIComponent('export {};'),
      };
    }
    if (name === 'expo-router') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent(`
            export const router = { canDismiss: () => false, dismissAll() {}, navigate() {}, push() {} };
            export function useNavigationContainerRef() { return { isReady: () => false, getRootState: () => undefined }; }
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
              get easConfig() { return { projectId: globalThis.__AN_NOTIFY__.projectId }; },
              get expoConfig() { return { version: '1.8.1', extra: { eas: { projectId: globalThis.__AN_NOTIFY__.projectId } } }; },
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
            export const isDevice = true;
          `),
      };
    }
    if (name === 'expo-notifications') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent(`
            export const AndroidImportance = { DEFAULT: 3 };
            let _handler = null;
            export function setNotificationHandler(h) { _handler = h; globalThis.__AN_NOTIFY__.handler = h; }
            export function addNotificationResponseReceivedListener() { return { remove() {} }; }
            export function addPushTokenListener() { return { remove() {} }; }
            export function getLastNotificationResponse() { return null; }
            export function clearLastNotificationResponse() {}
            export async function getPermissionsAsync() { return { status: globalThis.__AN_NOTIFY__.permissionStatus }; }
            export async function requestPermissionsAsync() {
              return { status: globalThis.__AN_NOTIFY__.requestPermissionStatus ?? globalThis.__AN_NOTIFY__.permissionStatus };
            }
            export async function getExpoPushTokenAsync() {
              if (globalThis.__AN_NOTIFY__.throwOnExpoPushToken) throw new Error('token error');
              return { type: 'expo', data: globalThis.__AN_NOTIFY__.expoPushToken };
            }
            export async function scheduleNotificationAsync(req) { globalThis.__AN_NOTIFY__.scheduled.push(req); }
            export async function setBadgeCountAsync(count) {
              if (globalThis.__AN_NOTIFY__.throwOnBadge) throw new Error('badge error');
              globalThis.__AN_NOTIFY__.badgeCounts.push(count);
            }
            export async function setNotificationChannelAsync(id, cfg) {
              if (globalThis.__AN_NOTIFY__.throwOnChannel) throw new Error('channel error');
              globalThis.__AN_NOTIFY__.channels.push({ id, cfg });
            }
          `),
      };
    }
    if (
      name === '@/api' ||
      name === '@/api/client' ||
      name === '@/api/config' ||
      name === '@/api/authCookie' ||
      name === '@/api/v1' ||
      name === '@/api/v2' ||
      name === '@/api/v2pal' ||
      name === '@/api/web'
    ) {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent(`
            export const DEFAULT_API_HOST = 'https://www.v2ex.com';
            export class V2exApiError extends Error {
              constructor(message, status, code) {
                super(message);
                this.status = status;
                this.code = code;
              }
            }
            export const v2exKeys = { me: () => ['me'], balance: () => ['balance'], checkinStatus: () => ['checkin'] };
            export function configureApiClient() {}
            export function getApiToken() { return null; }
            export function getWebSession() { return null; }
            export async function ensureNativeAuthCookieSynced() { return { synced: false, restored: false, backfilled: false }; }
            export function useMyBalance() { return { data: null }; }
            export function hasV2palHost() { return Boolean(globalThis.__AN_API__.v2palHasHost); }
            export const v2pal = {
              hot: {
                async daily() {
                  globalThis.__AN_API__.v2palDailyHotCalls += 1;
                  if (globalThis.__AN_API__.v2palDailyHotError) throw globalThis.__AN_API__.v2palDailyHotError;
                  return globalThis.__AN_API__.v2palDailyHotTopics;
                },
              },
              push: {
                async upsertSubscription(payload) {
                  if (globalThis.__AN_API__.pushError) throw globalThis.__AN_API__.pushError;
                  globalThis.__AN_API__.pushUpserts.push(payload);
                  return { ok: true };
                },
                async deleteSubscription(payload) {
                  if (globalThis.__AN_API__.pushError) throw globalThis.__AN_API__.pushError;
                  globalThis.__AN_API__.pushDeletes.push(payload);
                  return { ok: true };
                },
              },
            };
            export const members = {
              async checkin() {
                globalThis.__AN_API__.checkinCalls += 1;
                if (globalThis.__AN_API__.checkinError) throw globalThis.__AN_API__.checkinError;
                return globalThis.__AN_API__.checkinResult;
              },
            };
            export const v1 = {
              topics: {
                async hot() {
                  globalThis.__AN_API__.hotTopicsCalls += 1;
                  if (globalThis.__AN_API__.hotTopicsError) throw globalThis.__AN_API__.hotTopicsError;
                  return globalThis.__AN_API__.hotTopics;
                },
              },
            };
            export const v2 = {
              notifications: {
                async list() {
                  globalThis.__AN_API__.v2NotificationsCalls += 1;
                  if (globalThis.__AN_API__.v2NotificationsError) throw globalThis.__AN_API__.v2NotificationsError;
                  return { items: globalThis.__AN_API__.v2Notifications };
                },
              },
            };
            export const web = {
              members: {
                async balance() {
                  if (globalThis.__AN_API__.webBalanceError) throw globalThis.__AN_API__.webBalanceError;
                  return globalThis.__AN_API__.webBalance;
                },
              },
            };
          `),
      };
    }
    if (name === '@/store/AuthProvider') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent(
            'export function useAuth() { return { isHydrated: true, hasWebSession: false, webSession: null, accountKey: "guest" }; }',
          ),
      };
    }
    if (name === '@/store/ModerationProvider' || name === '@/store/moderationSnapshot') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent(
            'export async function loadModerationSnapshot() { return globalThis.__AN_MOD__; }',
          ),
      };
    }
    if (name === '@/store/storage') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent(`
            export const STORAGE_KEYS = {
              TOKEN: 'v2ex_personal_access_token',
              SAVED_TOKEN_ACCOUNTS: 'v2ex_saved_token_accounts',
              WEB_SESSION: 'v2ex_web_session',
              BG_NOTIFICATIONS_ENABLED: 'v2ex_bg_notifications_enabled',
              NOTIFY_CHECKIN_ENABLED: 'v2ex_notify_checkin_enabled',
              NOTIFY_REPLY_ENABLED: 'v2ex_notify_reply_enabled',
              NOTIFY_COLLECT_ENABLED: 'v2ex_notify_collect_enabled',
              NOTIFY_HOT_TOPICS_ENABLED: 'v2ex_notify_hot_topics_enabled',
              NOTIFY_QUIET_HOURS_ENABLED: 'v2ex_notify_quiet_hours_enabled',
              NOTIFY_QUIET_HOURS_START_MINUTES: 'v2ex_notify_quiet_hours_start_minutes',
              NOTIFY_QUIET_HOURS_END_MINUTES: 'v2ex_notify_quiet_hours_end_minutes',
              AUTO_CHECKIN_ENABLED: 'v2ex_auto_checkin_enabled',
              AUTO_CHECKIN_LAST_UTC_DATE: 'v2ex_auto_checkin_last_utc_date',
              LAST_NOTIFIED_ID: 'v2ex_last_notified_id',
              LAST_NOTIFIED_UNREAD_COUNT: 'v2ex_last_notified_unread_count',
              HOT_TOPICS_SEEN_IDS: 'v2ex_hot_topics_seen_ids_v1',
              HOT_TOPICS_LAST_NOTIFIED_AT: 'v2ex_hot_topics_last_notified_at',
            };
            export async function getPrefItem(k) { return globalThis.__AN_PREF__.get(k) ?? null; }
            export async function getPrefItems(keys) {
              globalThis.__AN_PREF_BATCH_CALLS__.count += 1;
              const map = new Map();
              for (const k of keys) {
                map.set(k, globalThis.__AN_PREF__.get(k) ?? null);
              }
              return map;
            }
            export async function setPrefItem(k, v) { globalThis.__AN_PREF__.set(k, v); }
            export async function deletePrefItem(k) { globalThis.__AN_PREF__.delete(k); }
            export async function getSecureItem(k) { return globalThis.__AN_SECURE__.get(k) ?? null; }
            export async function readSecureItemResult(k) { return { ok: true, value: globalThis.__AN_SECURE__.get(k) ?? null }; }
            export async function getScopedPrefItem(base, acct) {
              return globalThis.__AN_PREF__.get(base + '::' + acct) ?? null;
            }
            export async function setScopedPrefItem(base, acct, v) {
              globalThis.__AN_PREF__.set(base + '::' + acct, v);
            }
          `),
      };
    }
    if (name === '@/theme/ThemeProvider') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent(
            "export function useAppTheme() { return { colors: { success: '#0a0' } }; }",
          ),
      };
    }
    if (name === '@/utils/toast') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent(
            'export function toastError() {} export function toastInfo() {} export function toastSuccess() {}',
          ),
      };
    }
    if (name === '@/utils/homeRefreshEvent') {
      return {
        shortCircuit: true,
        url: 'data:text/javascript,' + encodeURIComponent('export function emitHomeTabSelect() {}'),
      };
    }
    if (name === '@/widgets/syncDailyCheckinWidget') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent(
            'export function syncDailyCheckinWidget(p) { globalThis.__AN_DAILY_WIDGET__.push(p); }',
          ),
      };
    }
    if (name === '@/widgets/syncHotTopicsWidget') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent(
            'export async function syncHotTopicsFromBackground(items) { globalThis.__AN_HOT_WIDGET__.push(items); }',
          ),
      };
    }
    if (name === '@/services/backgroundNotifications') {
      return {
        shortCircuit: true,
        url: new URL('../src/services/notifications/polling.ts', import.meta.url).href,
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

globalThis.__AN_PLATFORM__ = platformState;
globalThis.__AN_APP_STATE__ = appState;
globalThis.__AN_PREF__ = prefStore;
globalThis.__AN_SECURE__ = secureStore;
globalThis.__AN_MOD__ = moderated;
globalThis.__AN_API__ = apiState;
globalThis.__AN_BG__ = bgTaskState;
globalThis.__AN_NOTIFY__ = notifyState;
globalThis.__AN_DAILY_WIDGET__ = dailyWidgetCalls;
globalThis.__AN_HOT_WIDGET__ = hotWidgetBgCalls;
globalThis.__AN_PREF_BATCH_CALLS__ = prefBatchCalls;

const {
  V2EX_AUTO_CHECKIN_TASK,
  buildCheckinSuccessMessage,
  classifyCheckinError,
  getAutoCheckinEnabled,
  getInFlightBackgroundCheckin,
  getInFlightCheckin,
  getMsUntilNextUtcRolloverCheck,
  isNetworkOnline,
  isWidgetCheckinUrl,
  markDailyCheckinCompleted,
  resetAutoCheckinSessionState,
  runBackgroundAutoCheckin,
  setAutoCheckinEnabled,
  setInFlightCheckin,
  syncBackgroundAutoCheckinTask,
  useAutoCheckinPreference,
} = await import('../src/services/checkin/core.ts');

const {
  checkAndNotifyNewHotTopics,
  checkAndNotifyNewMessages,
  checkV2Notifications,
  clearNotificationTrackingState,
  disableBackgroundNotifications,
  handleWebUnreadCount,
  recordSeenHotTopics,
  seedHotTopicsNotificationBaseline,
  sendCheckinSuccessNotification,
  sendTestHotTopicNotification,
  sendTestLocalNotification,
  setAllNotificationPreferences,
  setNotificationPreference,
  syncBackgroundNotificationTasks,
} = await import('../src/services/notifications/polling.ts');

const { V2exApiError } = await import('@/api');

const {
  V2EX_NOTIFICATION_TASK,
  clearTokenUnreadCount,
  getBackgroundNotificationsEnabled,
  getNotificationPreferences,
  getQuietHoursSettings,
  getTokenUnreadCount,
  hasAnyNotificationEnabled,
  hasBackgroundPollingEnabled,
  persistNotificationPreferences,
  setQuietHoursSettings,
  syncAppBadgeCount,
  useNotificationPreferences,
  useQuietHoursSettings,
  useTokenUnreadCount,
} = await import('../src/services/notifications/preferences.ts');

function utcDayStr(now = new Date()) {
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  const d = String(now.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

beforeEach(async (t) => {
  // Use local noon so quiet-hours tests are independent of the runner's clock and time zone.
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 17, 12, 15).getTime() });
  platformState.OS = 'ios';
  appState.currentState = 'background';
  prefStore.clear();
  await setQuietHoursSettings({ enabled: false, startMinutes: 1380, endMinutes: 420 });
  secureStore.clear();
  moderated.blockedUsers.clear();
  moderated.blockedMemberIds.clear();
  moderated.hiddenTopicIds.clear();
  apiState.checkinResult = { checkedIn: true, alreadyCheckedIn: false, amount: 18, streakDays: 4 };
  apiState.checkinCalls = 0;
  apiState.checkinError = null;
  apiState.v2Notifications = [];
  apiState.v2NotificationsCalls = 0;
  apiState.v2NotificationsError = null;
  apiState.webBalance = { gold: 0, silver: 1, bronze: 0, unreadNotifications: 0 };
  apiState.webBalanceError = null;
  apiState.hotTopics = [];
  apiState.hotTopicsCalls = 0;
  apiState.hotTopicsError = null;
  apiState.v2palHasHost = false;
  apiState.v2palDailyHotTopics = [];
  apiState.v2palDailyHotCalls = 0;
  apiState.v2palDailyHotError = null;
  apiState.pushUpserts.length = 0;
  apiState.pushDeletes.length = 0;
  apiState.pushError = null;
  bgTaskState.registeredTasks.clear();
  bgTaskState.available = true;
  bgTaskState.getStatusError = null;
  notifyState.permissionStatus = 'granted';
  notifyState.requestPermissionStatus = null;
  notifyState.scheduled.length = 0;
  notifyState.badgeCounts.length = 0;
  notifyState.channels.length = 0;
  notifyState.throwOnChannel = false;
  notifyState.throwOnBadge = false;
  notifyState.expoPushToken = 'ExponentPushToken[test-token]';
  notifyState.throwOnExpoPushToken = false;
  notifyState.isDevice = true;
  notifyState.projectId = 'test-eas-project-id';
  dailyWidgetCalls.length = 0;
  hotWidgetBgCalls.length = 0;
  prefBatchCalls.count = 0;
  resetAutoCheckinSessionState();
  setInFlightCheckin(null);
  clearTokenUnreadCount();
  await setAutoCheckinEnabled(true);
});

after(() => {
  hooks.deregister();
});

test('autoCheckin registers task and computes UTC rollover window, widget URL, and grace completion guard', () => {
  assert.equal(bgTaskState.definedTasks.has(V2EX_AUTO_CHECKIN_TASK), true);

  // Inside grace window (00:01:00 UTC) -> targets 00:02:05 UTC same day (65s)
  assert.equal(getMsUntilNextUtcRolloverCheck(new Date('2026-12-17T00:01:00.000Z')), 65_000);
  // After 00:02:05 UTC (00:02:05 UTC exact) -> targets 00:02:05 UTC next day (86400s)
  assert.equal(getMsUntilNextUtcRolloverCheck(new Date('2026-12-17T00:02:05.000Z')), 86_400_000);

  assert.equal(isWidgetCheckinUrl('v2pal://?checkin=1'), true);
  assert.equal(isWidgetCheckinUrl('v2pal://?foo=bar&checkin=true'), true);
  assert.equal(isWidgetCheckinUrl('v2pal://?checkin=0'), false);
  assert.equal(isWidgetCheckinUrl('v2pal://'), false);
  assert.equal(isWidgetCheckinUrl(null), false);

  // Guest is ignored
  markDailyCheckinCompleted('guest', { now: new Date('2026-12-17T05:00:00.000Z') });
  assert.equal(prefStore.has('v2ex_auto_checkin_last_utc_date::guest'), false);

  // Inside grace window + alreadyCheckedIn does NOT lock the new UTC day
  markDailyCheckinCompleted('user:alice', {
    alreadyCheckedIn: true,
    now: new Date('2026-12-17T00:01:00.000Z'),
  });
  assert.equal(prefStore.has('v2ex_auto_checkin_last_utc_date::user:alice'), false);

  // Normal completion persists UTC day
  markDailyCheckinCompleted('user:alice', {
    alreadyCheckedIn: false,
    now: new Date('2026-12-17T05:00:00.000Z'),
  });
  assert.equal(prefStore.get('v2ex_auto_checkin_last_utc_date::user:alice'), '2026-12-17');
});

test('runBackgroundAutoCheckin handles disabled, logged_out, persisted UTC dedupe, checkin+notify, and in-flight lock', async () => {
  // Disabled -> returns false and unregisters if present
  bgTaskState.registeredTasks.add(V2EX_AUTO_CHECKIN_TASK);
  await setAutoCheckinEnabled(false);
  assert.equal(await runBackgroundAutoCheckin(), false);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(bgTaskState.registeredTasks.has(V2EX_AUTO_CHECKIN_TASK), false);

  // Re-enable, but guest/no web session -> marks widget logged_out
  await setAutoCheckinEnabled(true);
  assert.equal(await runBackgroundAutoCheckin(), false);
  assert.equal(dailyWidgetCalls[dailyWidgetCalls.length - 1]?.status, 'logged_out');

  // Logged-in web session, already completed in persisted storage today -> 0 network calls
  secureStore.set(
    'v2ex_web_session',
    JSON.stringify({ username: 'Alice', avatar: 'https://a.png' }),
  );
  prefStore.set('v2ex_auto_checkin_last_utc_date::user:alice', utcDayStr());
  assert.equal(await runBackgroundAutoCheckin(), false);
  assert.equal(apiState.checkinCalls, 0);

  // Clear persisted completion & in-memory state, enable checkin notification -> checks in once even if called concurrently
  resetAutoCheckinSessionState('user:alice');
  prefStore.delete('v2ex_auto_checkin_last_utc_date::user:alice');
  prefStore.set('v2ex_notify_checkin_enabled', '1');
  prefStore.set('v2ex_notify_quiet_hours_enabled', '0');

  const p1 = runBackgroundAutoCheckin();
  const p2 = runBackgroundAutoCheckin();
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(r1, true);
  assert.equal(r2, true);
  assert.equal(apiState.checkinCalls, 1);
  assert.equal(dailyWidgetCalls[dailyWidgetCalls.length - 1]?.status, 'checked_in');
  assert.equal(notifyState.scheduled.length, 1);
  assert.equal(notifyState.scheduled[0].content.title, '每日签到成功');
  assert.match(notifyState.scheduled[0].content.body, /18 铜币/);

  // Subsequent run same UTC day -> skips via in-memory completedUtcDayByAccount
  assert.equal(await runBackgroundAutoCheckin(), false);
  assert.equal(apiState.checkinCalls, 1);
});

test('notification preferences and quiet hours support legacy fallback and normalization', async () => {
  // Legacy enabled without granular keys -> enables checkin, reply, collect but not hotTopics
  prefStore.set('v2ex_bg_notifications_enabled', '1');
  assert.deepEqual(await getNotificationPreferences(), {
    checkin: true,
    reply: true,
    collect: true,
    hotTopics: false,
  });

  // Granular keys override legacy flag
  prefStore.set('v2ex_notify_checkin_enabled', '0');
  prefStore.set('v2ex_notify_reply_enabled', '1');
  prefStore.set('v2ex_notify_collect_enabled', '0');
  prefStore.set('v2ex_notify_hot_topics_enabled', '1');
  assert.deepEqual(await getNotificationPreferences(), {
    checkin: false,
    reply: true,
    collect: false,
    hotTopics: true,
  });

  // Quiet hours legacy fallback + normalization wrap-around
  prefStore.delete('v2ex_notify_quiet_hours_enabled');
  prefStore.delete('v2ex_notify_quiet_hours_start_minutes');
  prefStore.delete('v2ex_notify_quiet_hours_end_minutes');
  prefStore.set('v2ex_notify_hot_topics_quiet_hours_enabled', '1');
  prefStore.set('v2ex_notify_hot_topics_quiet_start_minutes', '1380');
  prefStore.set('v2ex_notify_hot_topics_quiet_end_minutes', '420');
  assert.deepEqual(await getQuietHoursSettings(), {
    enabled: true,
    startMinutes: 1380,
    endMinutes: 420,
  });

  // Out-of-range values preserve previous valid settings; valid decimals truncate
  const outOfRange = await setQuietHoursSettings({ startMinutes: 1500, endMinutes: -30 });
  assert.deepEqual(outOfRange, { enabled: true, startMinutes: 1380, endMinutes: 420 });

  const truncated = await setQuietHoursSettings({ startMinutes: 90.9, endMinutes: 500.2 });
  assert.deepEqual(truncated, { enabled: true, startMinutes: 90, endMinutes: 500 });
});

test('handleWebUnreadCount and sendCheckinSuccessNotification respect baseline, suppression, quiet hours, and permission', async () => {
  prefStore.set('v2ex_notify_reply_enabled', '1');
  prefStore.set('v2ex_notify_quiet_hours_enabled', '0');

  // First call sets baseline -> does not notify
  assert.equal(await handleWebUnreadCount(3), false);
  assert.equal(prefStore.get('v2ex_last_notified_unread_count'), '3');
  assert.deepEqual(notifyState.badgeCounts, [3]);
  assert.equal(notifyState.scheduled.length, 0);

  // Decreased/same count -> does not notify
  assert.equal(await handleWebUnreadCount(2), false);
  assert.equal(notifyState.scheduled.length, 0);

  // Suppressed -> updates baseline & badge, does not schedule
  assert.equal(await handleWebUnreadCount(4, { suppressNotification: true }), false);
  assert.equal(notifyState.scheduled.length, 0);

  // Increase with permission granted -> schedules notification
  assert.equal(await handleWebUnreadCount(6), true);
  assert.equal(notifyState.scheduled.length, 1);
  assert.match(notifyState.scheduled[0].content.body, /6 条未读提醒/);

  // Quiet hours blocks sendCheckinSuccessNotification
  prefStore.set('v2ex_notify_checkin_enabled', '1');
  await setQuietHoursSettings({ enabled: true, startMinutes: 0, endMinutes: 1439 });
  assert.equal(await sendCheckinSuccessNotification({ amount: 10, streakDays: 2 }), false);

  await setQuietHoursSettings({ enabled: false });
  notifyState.permissionStatus = 'denied';
  assert.equal(await sendCheckinSuccessNotification({ amount: 10, streakDays: 2 }), false);

  notifyState.permissionStatus = 'granted';
  appState.currentState = 'active';
  assert.equal(await sendCheckinSuccessNotification({ amount: 10, streakDays: 2 }), false);
  appState.currentState = 'background';
  assert.equal(await sendCheckinSuccessNotification({ amount: 10, streakDays: 2 }), true);
  assert.equal(notifyState.scheduled.length, 2);
});

test('checkV2Notifications seeds baseline, filters moderation, tracks token unread, and formats routes', async () => {
  secureStore.set('v2ex_personal_access_token', 'tok_123');
  prefStore.set('v2ex_notify_reply_enabled', '1');
  prefStore.set('v2ex_notify_collect_enabled', '1');
  prefStore.set('v2ex_notify_quiet_hours_enabled', '0');

  apiState.v2Notifications = [
    {
      id: 100,
      kind: 'reply',
      actorUsername: 'alice',
      topicId: 10,
      topicTitle: 'T1',
      payload: 'hi',
    },
  ];

  // First call records baseline ID 100 without pushing
  assert.deepEqual(await checkV2Notifications({ trackTokenUnread: true }), {
    hasNewItems: false,
    notified: false,
  });
  assert.equal(prefStore.get('v2ex_last_notified_id'), '100');
  assert.equal(getTokenUnreadCount(), 0);

  // Second call: one moderated item (ignored) + two visible items (one reply, one collect)
  moderated.blockedUsers.add('troll');
  apiState.v2Notifications = [
    { id: 103, kind: 'collect', actorUsername: 'bob', topicId: 20, topicTitle: 'Collected' },
    { id: 102, kind: 'reply', actorUsername: 'carol', topicId: 21, payload: 'nice post' },
    { id: 101, kind: 'reply', actorUsername: 'troll', topicId: 22, payload: 'spam' },
    { id: 100, kind: 'reply', actorUsername: 'alice', topicId: 10, payload: 'old' },
  ];

  const multiRes = await checkV2Notifications({ trackTokenUnread: true });
  assert.deepEqual(multiRes, { hasNewItems: true, notified: true });
  assert.equal(getTokenUnreadCount(), 2);
  assert.equal(notifyState.scheduled.length, 1);
  assert.equal(notifyState.scheduled[0].content.data.route, '/notifications');
  assert.equal(notifyState.scheduled[0].content.badge, 2);

  // Third call during quiet hours: single reply tracks unread + syncs badge without scheduling banner
  await setQuietHoursSettings({ enabled: true, startMinutes: 0, endMinutes: 1439 });
  apiState.v2Notifications = [
    { id: 104, kind: 'mention', actorUsername: 'dave', topicId: 55, payload: '@you check this' },
  ];
  const quietRes = await checkV2Notifications({ trackTokenUnread: true });
  assert.deepEqual(quietRes, { hasNewItems: true, notified: false });
  assert.equal(getTokenUnreadCount(), 3);
  assert.equal(notifyState.badgeCounts[notifyState.badgeCounts.length - 1], 3);
  assert.equal(notifyState.scheduled.length, 1);

  await clearNotificationTrackingState();
  assert.equal(getTokenUnreadCount(), 0);
  assert.equal(prefStore.has('v2ex_last_notified_id'), false);
});

test('checkAndNotifyNewMessages covers web, disabled, missing creds, token, and web-session paths', async () => {
  platformState.OS = 'web';
  assert.equal(await checkAndNotifyNewMessages(), false);

  platformState.OS = 'ios';
  assert.equal(await checkAndNotifyNewMessages(), false);

  prefStore.set('v2ex_notify_reply_enabled', '1');
  assert.equal(await checkAndNotifyNewMessages(), false);

  // Token path delegates to checkV2Notifications
  secureStore.set('v2ex_personal_access_token', 'tok_1');
  prefStore.set('v2ex_last_notified_id', '50');
  apiState.v2Notifications = [
    { id: 51, kind: 'reply', actorUsername: 'alice', topicId: 9, topicTitle: 'Hi', payload: 'ok' },
  ];
  assert.equal(await checkAndNotifyNewMessages(), true);
  assert.equal(notifyState.scheduled.length, 1);
  assert.equal(notifyState.scheduled[0].content.title, 'alice 回复了你');
  assert.equal(
    notifyState.scheduled[0].content.data.route,
    '/topic/9?replyAuthor=alice&replySnippet=ok',
  );

  // Web-session-only path uses web.members.balance + handleWebUnreadCount
  secureStore.clear();
  secureStore.set('v2ex_web_session', JSON.stringify({ username: 'alice' }));
  prefStore.set('v2ex_last_notified_unread_count', '1');
  apiState.webBalance = { gold: 0, silver: 0, bronze: 10, unreadNotifications: 4 };
  assert.equal(await checkAndNotifyNewMessages(), true);
  assert.equal(notifyState.scheduled.length, 2);
  assert.match(notifyState.scheduled[1].content.body, /4 条未读提醒/);
});

test('recordSeenHotTopics and checkAndNotifyNewHotTopics cover guards, baseline, absorb, notify, and dedupe', async () => {
  const hot1 = {
    id: 201,
    title: 'Hot One',
    replies: 30,
    member: { username: 'bob' },
    node: { name: 'qna', title: '问与答' },
  };
  const hot2 = {
    id: 202,
    title: 'Hot Two',
    replies: 50,
    member: { username: 'carol' },
    node: { name: 'share', title: '分享' },
  };

  // recordSeenHotTopics guards
  platformState.OS = 'web';
  await recordSeenHotTopics([hot1]);
  platformState.OS = 'ios';
  await recordSeenHotTopics([]);
  await recordSeenHotTopics([hot1]); // hotTopics pref disabled
  assert.equal(prefStore.has('v2ex_hot_topics_seen_ids_v1'), false);

  prefStore.set('v2ex_notify_hot_topics_enabled', '1');
  await getNotificationPreferences();
  await recordSeenHotTopics([{ id: -1 }, { id: 0 }]); // invalid IDs
  assert.equal(prefStore.has('v2ex_hot_topics_seen_ids_v1'), false);

  await recordSeenHotTopics([hot1]);
  assert.deepEqual(JSON.parse(prefStore.get('v2ex_hot_topics_seen_ids_v1')), [201]);
  // Calling again with same IDs does not rewrite
  prefStore.set('v2ex_hot_topics_seen_ids_v1', '[201]');
  await recordSeenHotTopics([hot1]);

  // checkAndNotifyNewHotTopics web & disabled & foreground skip
  platformState.OS = 'web';
  assert.deepEqual(await checkAndNotifyNewHotTopics(), { hasNewItems: false, notified: false });
  platformState.OS = 'ios';
  prefStore.set('v2ex_notify_hot_topics_enabled', '0');
  assert.deepEqual(await checkAndNotifyNewHotTopics(), { hasNewItems: false, notified: false });

  prefStore.set('v2ex_notify_hot_topics_enabled', '1');
  appState.currentState = 'active';
  assert.deepEqual(await checkAndNotifyNewHotTopics(), { hasNewItems: false, notified: false });

  // Quiet hours / cooldown early exit when seenIds already exists
  appState.currentState = 'background';
  prefStore.set('v2ex_hot_topics_last_notified_at', String(Date.now()));
  assert.deepEqual(await checkAndNotifyNewHotTopics(), { hasNewItems: false, notified: false });
  assert.equal(apiState.hotTopicsCalls, 0);

  // First run seed_baseline
  prefStore.delete('v2ex_hot_topics_seen_ids_v1');
  prefStore.delete('v2ex_hot_topics_last_notified_at');
  apiState.hotTopics = [hot1];
  assert.deepEqual(await checkAndNotifyNewHotTopics(), { hasNewItems: false, notified: false });
  assert.deepEqual(JSON.parse(prefStore.get('v2ex_hot_topics_seen_ids_v1')), [201]);
  assert.equal(hotWidgetBgCalls.length, 1);

  // Foreground absorb (ignoreAppState: true while active without ignoreRateLimits)
  appState.currentState = 'active';
  apiState.hotTopics = [hot1, hot2];
  assert.deepEqual(await checkAndNotifyNewHotTopics({ ignoreAppState: true }), {
    hasNewItems: false,
    notified: false,
  });
  assert.deepEqual(JSON.parse(prefStore.get('v2ex_hot_topics_seen_ids_v1')), [201, 202]);

  // no_new_topics
  appState.currentState = 'background';
  assert.deepEqual(await checkAndNotifyNewHotTopics({ ignoreRateLimits: true }), {
    hasNewItems: false,
    notified: false,
  });

  // notify when permission denied vs granted (on Android to also exercise ensureAndroidChannels)
  const hot3 = {
    id: 203,
    title: 'Hot Three',
    replies: 99,
    member: { username: 'dave' },
    node: { name: 'tech', title: '科技' },
  };
  apiState.hotTopics = [hot3];
  notifyState.permissionStatus = 'denied';
  assert.deepEqual(await checkAndNotifyNewHotTopics({ ignoreRateLimits: true }), {
    hasNewItems: true,
    notified: false,
  });

  platformState.OS = 'android';
  notifyState.permissionStatus = 'granted';
  const callsBefore = apiState.hotTopicsCalls;
  const p1 = checkAndNotifyNewHotTopics({ force: true, ignoreRateLimits: true });
  const p2 = checkAndNotifyNewHotTopics({ force: true, ignoreRateLimits: true });
  const [res1, res2] = await Promise.all([p1, p2]);
  assert.equal(apiState.hotTopicsCalls, callsBefore + 1);
  assert.deepEqual(res1, { hasNewItems: true, notified: true });
  assert.deepEqual(res2, { hasNewItems: true, notified: true });
  assert.equal(notifyState.channels.length, 5);
  assert.equal(notifyState.scheduled[0].content.data.route, '/topic/203');
  assert.equal(notifyState.scheduled[0].trigger.channelId, 'v2ex-hot-topics');
});

test('seedHotTopicsNotificationBaseline, syncBackgroundNotificationTasks, preference setters, test notifications, and background task', async () => {
  // seedHotTopicsNotificationBaseline merges & swallows errors
  apiState.hotTopics = [{ id: 301 }, { id: 0 }];
  await seedHotTopicsNotificationBaseline();
  assert.deepEqual(JSON.parse(prefStore.get('v2ex_hot_topics_seen_ids_v1')), [301]);
  apiState.hotTopicsError = new Error('network down');
  await seedHotTopicsNotificationBaseline();
  apiState.hotTopicsError = null;

  // syncBackgroundNotificationTasks
  platformState.OS = 'web';
  assert.equal(await syncBackgroundNotificationTasks(), false);

  platformState.OS = 'ios';
  bgTaskState.registeredTasks.add(V2EX_NOTIFICATION_TASK);
  assert.equal(
    await syncBackgroundNotificationTasks({
      checkin: false,
      reply: false,
      collect: false,
      hotTopics: false,
    }),
    false,
  );
  assert.equal(bgTaskState.registeredTasks.has(V2EX_NOTIFICATION_TASK), false);
  assert.equal(notifyState.badgeCounts[notifyState.badgeCounts.length - 1], 0);

  bgTaskState.available = false;
  assert.equal(
    await syncBackgroundNotificationTasks({
      checkin: false,
      reply: true,
      collect: false,
      hotTopics: false,
    }),
    false,
  );
  assert.equal(bgTaskState.registeredTasks.has(V2EX_NOTIFICATION_TASK), false);

  bgTaskState.available = true;
  assert.equal(
    await syncBackgroundNotificationTasks({
      checkin: false,
      reply: true,
      collect: false,
      hotTopics: false,
    }),
    true,
  );
  assert.equal(bgTaskState.registeredTasks.has(V2EX_NOTIFICATION_TASK), true);

  bgTaskState.getStatusError = new Error('bg fail');
  assert.equal(
    await syncBackgroundNotificationTasks({
      checkin: false,
      reply: true,
      collect: false,
      hotTopics: false,
    }),
    false,
  );
  bgTaskState.getStatusError = null;

  // setNotificationPreference web, denied, granted, checkin branch
  platformState.OS = 'web';
  assert.equal((await setNotificationPreference('reply', true)).granted, false);
  platformState.OS = 'ios';
  notifyState.permissionStatus = 'denied';
  notifyState.requestPermissionStatus = 'denied';
  const deniedPrefRes = await setNotificationPreference('reply', true);
  assert.equal(deniedPrefRes.granted, false);
  assert.equal(deniedPrefRes.preferences.reply, false);

  notifyState.permissionStatus = 'granted';
  notifyState.requestPermissionStatus = null;
  const checkinRes = await setNotificationPreference('checkin', true);
  assert.equal(checkinRes.granted, true);
  assert.equal(checkinRes.backgroundAvailable, true);
  const hotPrefRes = await setNotificationPreference('hotTopics', true);
  assert.equal(hotPrefRes.granted, true);
  assert.equal(hotPrefRes.preferences.hotTopics, true);
  await setNotificationPreference('hotTopics', false);

  // setAllNotificationPreferences web, false, denied, granted
  platformState.OS = 'web';
  assert.equal((await setAllNotificationPreferences(true)).granted, false);
  platformState.OS = 'ios';
  const offAll = await setAllNotificationPreferences(false);
  assert.equal(offAll.granted, true);
  assert.equal(offAll.preferences.checkin, false);

  notifyState.permissionStatus = 'denied';
  notifyState.requestPermissionStatus = 'denied';
  assert.equal((await setAllNotificationPreferences(true)).granted, false);

  notifyState.permissionStatus = 'granted';
  notifyState.requestPermissionStatus = null;
  const onAll = await setAllNotificationPreferences(true);
  assert.equal(onAll.granted, true);
  assert.deepEqual(onAll.preferences, {
    checkin: true,
    reply: true,
    collect: true,
    hotTopics: true,
  });

  // sendTestLocalNotification & sendTestHotTopicNotification
  platformState.OS = 'web';
  await sendTestLocalNotification();
  await sendTestHotTopicNotification();
  assert.equal(notifyState.scheduled.length, 0);

  platformState.OS = 'ios';
  await sendTestLocalNotification();
  assert.match(notifyState.scheduled[0].content.body, /签到成功、新回复、新收藏、新热帖/);

  await disableBackgroundNotifications();
  await sendTestLocalNotification();
  assert.match(notifyState.scheduled[1].content.body, /当后台检测到 V2EX 新消息时/);

  apiState.hotTopics = [
    {
      id: 401,
      title: 'Sample Hot',
      replies: 10,
      created: 1700000000,
      node: { name: 'v2ex', title: 'V2EX' },
    },
  ];
  await sendTestHotTopicNotification();
  assert.equal(notifyState.scheduled[2].content.data.route, '/topic/401');

  apiState.hotTopicsError = new Error('offline');
  await sendTestHotTopicNotification();
  assert.equal(notifyState.scheduled[3].content.data.route, '/topic/1');
  apiState.hotTopicsError = null;

  // V2EX_NOTIFICATION_TASK handler
  const notifTask = bgTaskState.definedTasks.get(V2EX_NOTIFICATION_TASK);
  assert.equal(typeof notifTask, 'function');
  assert.equal(await notifTask(), 1); // Success
  await setAllNotificationPreferences(true);
  secureStore.set('v2ex_personal_access_token', 'tok_fail');
  apiState.v2NotificationsError = new Error('v2 down');
  apiState.hotTopicsError = new Error('hot down');
  appState.currentState = 'background';
  prefStore.delete('v2ex_hot_topics_seen_ids_v1');
  assert.equal(await notifTask(), 2); // Failed when both reject
});

test('preferences helpers, hooks, and checkin core background task & utilities work', async () => {
  assert.equal(
    hasAnyNotificationEnabled({ checkin: false, reply: false, collect: false, hotTopics: false }),
    false,
  );
  assert.equal(
    hasAnyNotificationEnabled({ checkin: true, reply: false, collect: false, hotTopics: false }),
    true,
  );
  assert.equal(
    hasBackgroundPollingEnabled({ checkin: true, reply: false, collect: false, hotTopics: false }),
    false,
  );
  assert.equal(
    hasBackgroundPollingEnabled({ checkin: false, reply: false, collect: true, hotTopics: false }),
    true,
  );
  assert.equal(await getBackgroundNotificationsEnabled(), false);
  prefStore.set('v2ex_notify_collect_enabled', '1');
  assert.equal(await getBackgroundNotificationsEnabled(), true);

  if (notifyState.handler?.handleNotification) {
    const behavior = await notifyState.handler.handleNotification();
    assert.equal(behavior.shouldShowBanner, true);
  }

  notifyState.throwOnBadge = true;
  await syncAppBadgeCount(5); // swallows error
  notifyState.throwOnBadge = false;
  platformState.OS = 'android';
  notifyState.throwOnChannel = true;
  await sendTestLocalNotification(); // ensureAndroidChannels swallows channel errors

  // Hook readers
  assert.equal(useTokenUnreadCount(), 0);
  assert.equal(typeof useNotificationPreferences().isLoaded, 'boolean');
  assert.equal(typeof useQuietHoursSettings().isLoaded, 'boolean');
  assert.equal(typeof useAutoCheckinPreference().enabled, 'boolean');
  await useAutoCheckinPreference().setEnabled(true);

  // Checkin core helpers & task handler
  assert.equal(await getAutoCheckinEnabled(), true);
  prefStore.set('v2ex_auto_checkin_enabled', '0');
  assert.equal(await getAutoCheckinEnabled(), false);

  assert.equal(
    classifyCheckinError(new V2exApiError('unauth', 401, 'UNAUTHORIZED')),
    'unauthorized',
  );
  assert.equal(classifyCheckinError(new V2exApiError('cf', 403, 'API_ERROR')), 'cloudflare');
  assert.equal(classifyCheckinError(new Error('net')), 'transient');
  platformState.OS = 'ios';
  assert.equal(isNetworkOnline({ isConnected: true, isInternetReachable: true }), true);
  assert.equal(isNetworkOnline({ isConnected: true, isInternetReachable: false }), false);
  platformState.OS = 'android';
  assert.equal(isNetworkOnline({ isConnected: true, isInternetReachable: false }), true);
  assert.equal(isNetworkOnline({ isConnected: false, isInternetReachable: false }), false);
  platformState.OS = 'ios';
  assert.equal(
    buildCheckinSuccessMessage({ checkedIn: true, alreadyCheckedIn: false, amount: 0 }),
    '今日登录奖励已领取',
  );
  assert.equal(
    buildCheckinSuccessMessage({
      checkedIn: true,
      alreadyCheckedIn: false,
      amount: 20,
      streakDays: 5,
    }),
    '已领取 20 铜币 · 已连续登录 5 天',
  );
  assert.equal(getInFlightCheckin(), null);
  assert.equal(getInFlightBackgroundCheckin(), null);

  platformState.OS = 'web';
  await syncBackgroundAutoCheckinTask(true);
  platformState.OS = 'ios';
  bgTaskState.available = false;
  await syncBackgroundAutoCheckinTask(true);
  assert.equal(bgTaskState.registeredTasks.has(V2EX_AUTO_CHECKIN_TASK), false);
  bgTaskState.available = true;
  await syncBackgroundAutoCheckinTask(true);
  assert.equal(bgTaskState.registeredTasks.has(V2EX_AUTO_CHECKIN_TASK), true);
  bgTaskState.getStatusError = new Error('boom');
  await syncBackgroundAutoCheckinTask(true);
  bgTaskState.getStatusError = null;

  const checkinTask = bgTaskState.definedTasks.get(V2EX_AUTO_CHECKIN_TASK);
  assert.equal(typeof checkinTask, 'function');
  assert.equal(await checkinTask(), 1); // Success when disabled

  await setAutoCheckinEnabled(true);
  secureStore.set('v2ex_web_session', JSON.stringify({ username: 'alice' }));
  apiState.checkinError = new V2exApiError('unauth', 401, 'UNAUTHORIZED');
  assert.equal(await checkinTask(), 1);
  assert.equal(dailyWidgetCalls[dailyWidgetCalls.length - 1]?.status, 'logged_out');

  apiState.checkinError = new V2exApiError('cf', 403, 'API_ERROR');
  assert.equal(await checkinTask(), 1);

  apiState.checkinError = new Error('network error');
  assert.equal(await checkinTask(), 2); // Failed on transient error
});

test('getNotificationPreferences deduplicates concurrent in-flight reads and respects subsequent writes', async () => {
  prefStore.set('v2ex_notify_reply_enabled', '1');
  prefBatchCalls.count = 0;

  const [p1, p2, p3] = await Promise.all([
    getNotificationPreferences(),
    getNotificationPreferences(),
    getNotificationPreferences(),
  ]);

  assert.equal(prefBatchCalls.count, 1);
  assert.deepEqual(p1, { checkin: false, reply: true, collect: false, hotTopics: false });
  assert.deepEqual(p2, p1);
  assert.deepEqual(p3, p1);

  await persistNotificationPreferences({
    checkin: true,
    reply: true,
    collect: false,
    hotTopics: true,
  });
  const afterWrite = await getNotificationPreferences();
  assert.equal(prefBatchCalls.count, 2);
  assert.deepEqual(afterWrite, { checkin: true, reply: true, collect: false, hotTopics: true });
});

test('remote hot-topic push skips redundant local background polling and silences foreground hot_topic banners', async () => {
  await disableBackgroundNotifications();
  apiState.v2palHasHost = true;

  // Enable only hotTopics -> subscribes to remote push and does NOT register local background task
  const enabledRes = await setNotificationPreference('hotTopics', true);
  assert.equal(enabledRes.granted, true);
  assert.equal(enabledRes.backgroundAvailable, true);
  assert.equal(apiState.pushUpserts.length, 1);
  assert.equal(bgTaskState.registeredTasks.has(V2EX_NOTIFICATION_TASK), false);

  // Local hot-topic check is skipped while remote push is active
  apiState.v2palDailyHotCalls = 0;
  apiState.hotTopicsCalls = 0;
  apiState.v2palDailyHotTopics = [
    { id: 9001, title: '热帖标题', replies: 88, node: { name: 'v2ex', title: 'V2EX' } },
  ];
  prefStore.set('v2ex_hot_topics_seen_ids_v1', JSON.stringify([8000]));
  const skipped = await checkAndNotifyNewHotTopics();
  assert.deepEqual(skipped, { hasNewItems: false, notified: false });
  assert.equal(apiState.v2palDailyHotCalls, 0);
  assert.equal(apiState.hotTopicsCalls, 0);

  // Foreground handler suppresses remote hot_topic banner, but shows test hot_topic and regular notifications
  const remoteBehavior = await notifyState.handler.handleNotification({
    request: { content: { data: { type: 'hot_topic', topicId: 9001, route: '/topic/9001' } } },
  });
  assert.equal(remoteBehavior.shouldShowBanner, false);
  assert.equal(remoteBehavior.shouldPlaySound, false);

  const testBehavior = await notifyState.handler.handleNotification({
    request: { content: { data: { type: 'hot_topic', topicId: 9001, route: '/topic/9001', isTest: true } } },
  });
  assert.equal(testBehavior.shouldShowBanner, true);

  // Disabling hotTopics unsubscribes remote push
  await setNotificationPreference('hotTopics', false);
  assert.equal(apiState.pushDeletes.length, 1);

  // When remote push endpoint fails, local polling registers as fallback and prefers v2pal.hot.daily()
  apiState.pushError = new Error('503');
  const fallbackRes = await setNotificationPreference('hotTopics', true);
  assert.equal(fallbackRes.granted, true);
  assert.equal(bgTaskState.registeredTasks.has(V2EX_NOTIFICATION_TASK), true);

  apiState.v2palDailyHotCalls = 0;
  apiState.hotTopicsCalls = 0;
  const fallbackNotified = await checkAndNotifyNewHotTopics();
  assert.deepEqual(fallbackNotified, { hasNewItems: true, notified: true });
  assert.equal(apiState.v2palDailyHotCalls, 1);
  assert.equal(apiState.hotTopicsCalls, 0);
});
