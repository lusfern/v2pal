import Constants from 'expo-constants';
import * as Device from 'expo-device';
import {
  addPushTokenListener,
  getExpoPushTokenAsync,
  getPermissionsAsync,
  type DevicePushToken,
} from 'expo-notifications';
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { AppState, type AppStateStatus, Platform } from 'react-native';

import {
  hasV2palHost,
  v2pal,
  type HotTopicPushSubscriptionPayload,
} from '@/api/v2pal';
import {
  HOT_TOPIC_COOLDOWN_MINUTES,
  normalizeHotTopicCooldownMinutes,
} from '@/services/hotTopicNotifications';
import {
  ensureAndroidChannels,
  getHotTopicCooldownMinutes,
  getNotificationPreferences,
  getQuietHoursSettings,
  type NotificationPreferences,
} from '@/services/notifications/preferences';
import type { QuietHoursSettings } from '@/services/quietHours';
import { deletePrefItem, getPrefItems, setPrefItem, STORAGE_KEYS } from '@/store/storage';

export type HotTopicPushSyncReason =
  | 'web'
  | 'disabled'
  | 'unsubscribed'
  | 'no_host'
  | 'simulator'
  | 'permission_denied'
  | 'no_project_id'
  | 'token_failed'
  | 'unchanged'
  | 'subscribed'
  | 'request_failed';

export interface HotTopicPushSyncResult {
  synced: boolean;
  remoteActive: boolean;
  reason: HotTopicPushSyncReason;
}

export interface HotTopicPushSyncState {
  pendingRetry: boolean;
  lastReason: HotTopicPushSyncReason | null;
}

export interface SyncHotTopicPushOptions {
  prefsOverride?: NotificationPreferences;
  quietHoursOverride?: QuietHoursSettings;
  cooldownMinutesOverride?: number;
  devicePushToken?: DevicePushToken;
  force?: boolean;
}

const FOREGROUND_RESYNC_MIN_GAP_MS = 60 * 1000;

let pushSyncQueue: Promise<void> = Promise.resolve();
let isFetchingExpoPushToken = false;
let lastObservedDeviceToken: string | null = null;
let hotTopicPushSyncState: HotTopicPushSyncState = {
  pendingRetry: false,
  lastReason: null,
};
const pushSyncStateListeners = new Set<() => void>();

export function isHotTopicPushSyncRetryableFailure(reason: HotTopicPushSyncReason): boolean {
  return reason === 'request_failed' || reason === 'token_failed';
}

function updateHotTopicPushSyncState(result: HotTopicPushSyncResult): HotTopicPushSyncResult {
  const pendingRetry = !result.synced && isHotTopicPushSyncRetryableFailure(result.reason);
  if (
    hotTopicPushSyncState.pendingRetry !== pendingRetry ||
    hotTopicPushSyncState.lastReason !== result.reason
  ) {
    hotTopicPushSyncState = {
      pendingRetry,
      lastReason: result.reason,
    };
    for (const listener of pushSyncStateListeners) {
      listener();
    }
  }
  return result;
}

function subscribeHotTopicPushSyncState(listener: () => void): () => void {
  pushSyncStateListeners.add(listener);
  return () => {
    pushSyncStateListeners.delete(listener);
  };
}

export function getHotTopicPushSyncState(): HotTopicPushSyncState {
  return hotTopicPushSyncState;
}

export function useHotTopicPushSyncState(): HotTopicPushSyncState {
  return useSyncExternalStore(
    subscribeHotTopicPushSyncState,
    getHotTopicPushSyncState,
    getHotTopicPushSyncState,
  );
}

function enqueuePushSync<T>(task: () => Promise<T>): Promise<T> {
  const next = pushSyncQueue.then(task, task);
  pushSyncQueue = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

export function resolveEasProjectId(
  constantsLike: {
    easConfig?: { projectId?: unknown } | null;
    expoConfig?: { extra?: { eas?: { projectId?: unknown } } } | null;
  } = Constants,
): string | null {
  const easProjectId = constantsLike?.easConfig?.projectId;
  if (typeof easProjectId === 'string' && easProjectId.trim()) {
    return easProjectId.trim();
  }
  const extraProjectId = constantsLike?.expoConfig?.extra?.eas?.projectId;
  if (typeof extraProjectId === 'string' && extraProjectId.trim()) {
    return extraProjectId.trim();
  }
  return null;
}

export function resolveAppVersion(
  constantsLike: { expoConfig?: { version?: unknown } | null } = Constants,
): string | undefined {
  const version = constantsLike?.expoConfig?.version;
  return typeof version === 'string' && version.trim() ? version.trim() : undefined;
}

export function resolveDeviceTimezone(): string {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (typeof tz === 'string' && tz.trim()) {
      return tz.trim();
    }
  } catch {
    // Fall back to UTC if Intl timezone lookup fails
  }
  return 'UTC';
}

export function buildHotTopicPushSubscriptionPayload(input: {
  token: string;
  platform: 'ios' | 'android';
  quietHours: QuietHoursSettings;
  cooldownMinutes?: number;
  timezone?: string;
  appVersion?: string;
}): HotTopicPushSubscriptionPayload {
  const cooldownMinutes = normalizeHotTopicCooldownMinutes(
    input.cooldownMinutes,
    HOT_TOPIC_COOLDOWN_MINUTES,
  );
  return {
    token: input.token.trim(),
    platform: input.platform,
    channel: 'hot_topics',
    enabled: true,
    timezone: input.timezone ?? resolveDeviceTimezone(),
    quietHours: {
      enabled: Boolean(input.quietHours.enabled),
      startMinutes: input.quietHours.startMinutes,
      endMinutes: input.quietHours.endMinutes,
    },
    cooldownMinutes,
    ...(input.appVersion ? { appVersion: input.appVersion } : {}),
  };
}

export function computeHotTopicPushSyncHash(payload: HotTopicPushSubscriptionPayload): string {
  return JSON.stringify([
    payload.token,
    payload.platform,
    payload.channel,
    payload.enabled ? 1 : 0,
    payload.timezone,
    payload.quietHours.enabled ? 1 : 0,
    payload.quietHours.startMinutes,
    payload.quietHours.endMinutes,
    payload.cooldownMinutes ?? HOT_TOPIC_COOLDOWN_MINUTES,
    payload.appVersion ?? '',
  ]);
}

export async function isHotTopicRemotePushActive(): Promise<boolean> {
  if (Platform.OS === 'web' || !hasV2palHost()) {
    return false;
  }
  const stored = await getPrefItems([
    STORAGE_KEYS.HOT_TOPICS_PUSH_TOKEN,
    STORAGE_KEYS.HOT_TOPICS_PUSH_SYNCED_HASH,
  ]);
  const token = stored.get(STORAGE_KEYS.HOT_TOPICS_PUSH_TOKEN);
  const hash = stored.get(STORAGE_KEYS.HOT_TOPICS_PUSH_SYNCED_HASH);
  return Boolean(token && hash);
}

async function unsubscribeSavedToken(savedToken: string | null): Promise<HotTopicPushSyncResult> {
  if (!savedToken) {
    await deletePrefItem(STORAGE_KEYS.HOT_TOPICS_PUSH_SYNCED_HASH);
    return { synced: true, remoteActive: false, reason: 'disabled' };
  }

  if (!hasV2palHost()) {
    await Promise.all([
      deletePrefItem(STORAGE_KEYS.HOT_TOPICS_PUSH_TOKEN),
      deletePrefItem(STORAGE_KEYS.HOT_TOPICS_PUSH_SYNCED_HASH),
    ]);
    return { synced: true, remoteActive: false, reason: 'disabled' };
  }

  try {
    await v2pal.push.deleteSubscription({ token: savedToken, channel: 'hot_topics' });
    await Promise.all([
      deletePrefItem(STORAGE_KEYS.HOT_TOPICS_PUSH_TOKEN),
      deletePrefItem(STORAGE_KEYS.HOT_TOPICS_PUSH_SYNCED_HASH),
    ]);
    return { synced: true, remoteActive: false, reason: 'unsubscribed' };
  } catch (err) {
    // Mark remote subscription inactive locally, but keep token so a later retry can unsubscribe.
    await deletePrefItem(STORAGE_KEYS.HOT_TOPICS_PUSH_SYNCED_HASH);
    if (__DEV__) {
      console.warn('[HotTopicPush] unsubscribe failed:', err);
    }
    return { synced: false, remoteActive: false, reason: 'request_failed' };
  }
}

/**
 * 同步当前设备的热帖服务端 Push 订阅状态（支持开启、更新免打扰/时区与关闭退订）。
 * 若服务端接口暂不可用或处于模拟器/无 FCM 环境，不会抛出异常，允许本地后台轮询平滑兜底。
 */
export function syncHotTopicPushSubscription(
  options: SyncHotTopicPushOptions = {},
): Promise<HotTopicPushSyncResult> {
  if (Platform.OS === 'web') {
    return Promise.resolve(
      updateHotTopicPushSyncState({ synced: false, remoteActive: false, reason: 'web' }),
    );
  }

  return enqueuePushSync(async () => {
    const result = await syncHotTopicPushSubscriptionInner(options);
    return updateHotTopicPushSyncState(result);
  });
}

async function syncHotTopicPushSubscriptionInner(
  options: SyncHotTopicPushOptions,
): Promise<HotTopicPushSyncResult> {
    const [prefs, quietHours, cooldownMinutes, stored] = await Promise.all([
      options.prefsOverride ? Promise.resolve(options.prefsOverride) : getNotificationPreferences(),
      options.quietHoursOverride
        ? Promise.resolve(options.quietHoursOverride)
        : getQuietHoursSettings(),
      options.cooldownMinutesOverride !== undefined
        ? Promise.resolve(options.cooldownMinutesOverride)
        : getHotTopicCooldownMinutes(),
      getPrefItems([
        STORAGE_KEYS.HOT_TOPICS_PUSH_TOKEN,
        STORAGE_KEYS.HOT_TOPICS_PUSH_SYNCED_HASH,
      ]),
    ]);

    const savedToken = stored.get(STORAGE_KEYS.HOT_TOPICS_PUSH_TOKEN) ?? null;
    const savedHash = stored.get(STORAGE_KEYS.HOT_TOPICS_PUSH_SYNCED_HASH) ?? null;

    if (!prefs.hotTopics) {
      return unsubscribeSavedToken(savedToken);
    }

    if (!hasV2palHost()) {
      return { synced: false, remoteActive: false, reason: 'no_host' };
    }

    if (Platform.OS === 'ios' && !Device.isDevice) {
      return { synced: false, remoteActive: false, reason: 'simulator' };
    }

    const perm = await getPermissionsAsync();
    if (perm.status !== 'granted') {
      if (savedToken) {
        await unsubscribeSavedToken(savedToken);
      }
      return { synced: false, remoteActive: false, reason: 'permission_denied' };
    }

    const projectId = resolveEasProjectId();
    if (!projectId) {
      return { synced: false, remoteActive: false, reason: 'no_project_id' };
    }

    await ensureAndroidChannels();

    let token: string;
    isFetchingExpoPushToken = true;
    try {
      const tokenRes = await getExpoPushTokenAsync({
        projectId,
        ...(options.devicePushToken ? { devicePushToken: options.devicePushToken } : {}),
        ...(Platform.OS === 'ios' && __DEV__ ? { development: true } : {}),
      });
      token = tokenRes?.data?.trim() ?? '';
    } catch (err) {
      if (__DEV__) {
        console.warn('[HotTopicPush] getExpoPushTokenAsync failed:', err);
      }
      return {
        synced: false,
        remoteActive: Boolean(savedToken && savedHash),
        reason: 'token_failed',
      };
    } finally {
      isFetchingExpoPushToken = false;
    }

    if (!token) {
      return {
        synced: false,
        remoteActive: Boolean(savedToken && savedHash),
        reason: 'token_failed',
      };
    }

    const platform = Platform.OS === 'android' ? 'android' : 'ios';
    const payload = buildHotTopicPushSubscriptionPayload({
      token,
      platform,
      quietHours,
      cooldownMinutes,
      appVersion: resolveAppVersion(),
    });
    const nextHash = computeHotTopicPushSyncHash(payload);

    if (!options.force && savedToken === token && savedHash === nextHash) {
      return { synced: true, remoteActive: true, reason: 'unchanged' };
    }

    try {
      await v2pal.push.upsertSubscription(payload);
      await Promise.all([
        setPrefItem(STORAGE_KEYS.HOT_TOPICS_PUSH_TOKEN, token),
        setPrefItem(STORAGE_KEYS.HOT_TOPICS_PUSH_SYNCED_HASH, nextHash),
      ]);

      if (savedToken && savedToken !== token) {
        void v2pal.push
          .deleteSubscription({ token: savedToken, channel: 'hot_topics' })
          .catch(() => {});
      }

      return { synced: true, remoteActive: true, reason: 'subscribed' };
    } catch (err) {
      if (__DEV__) {
        console.warn('[HotTopicPush] upsertSubscription failed:', err);
      }
      return {
        synced: false,
        remoteActive: Boolean(savedToken && savedHash),
        reason: 'request_failed',
      };
    }
}

/**
 * 监听系统推送 Token 轮换与切回前台事件，确保服务端热帖推送订阅保持最新。
 */
export function useHotTopicPushSync(): void {
  const prevAppStateRef = useRef<string | null | undefined>(AppState.currentState);
  const lastForegroundSyncAtRef = useRef<number>(0);

  useEffect(() => {
    if (Platform.OS === 'web') return;

    const tokenSubscription = addPushTokenListener((devicePushToken) => {
      const rawDeviceToken =
        typeof devicePushToken?.data === 'string' ? devicePushToken.data.trim() : '';

      // getExpoPushTokenAsync() internally fetches the native device push token, which emits
      // onDevicePushToken on iOS/Android. Ignore self-triggered or duplicate native token events
      // so we never enter a sync -> token event -> sync request loop.
      if (isFetchingExpoPushToken) {
        if (rawDeviceToken) {
          lastObservedDeviceToken = rawDeviceToken;
        }
        return;
      }

      if (rawDeviceToken && rawDeviceToken === lastObservedDeviceToken) {
        return;
      }
      if (rawDeviceToken) {
        lastObservedDeviceToken = rawDeviceToken;
      }

      void syncHotTopicPushSubscription({ devicePushToken });
    });

    const appStateSubscription = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      const prevState = prevAppStateRef.current;
      prevAppStateRef.current = nextState;

      if (prevState === 'active' || nextState !== 'active') return;

      const now = Date.now();
      if (
        !hotTopicPushSyncState.pendingRetry &&
        now - lastForegroundSyncAtRef.current < FOREGROUND_RESYNC_MIN_GAP_MS
      ) {
        return;
      }
      lastForegroundSyncAtRef.current = now;
      void syncHotTopicPushSubscription();
    });

    return () => {
      tokenSubscription.remove();
      appStateSubscription.remove();
    };
  }, []);
}
