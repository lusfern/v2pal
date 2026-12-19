import {
  AndroidImportance,
  setBadgeCountAsync,
  setNotificationChannelAsync,
  setNotificationHandler,
} from 'expo-notifications';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { Platform } from 'react-native';

import {
  HOT_TOPIC_COOLDOWN_MINUTES,
  normalizeHotTopicCooldownMinutes,
  parseHotTopicCooldownMinutes,
} from '@/services/hotTopicNotifications';
import {
  DEFAULT_QUIET_END_MINUTES,
  DEFAULT_QUIET_HOURS_SETTINGS,
  DEFAULT_QUIET_START_MINUTES,
  isInQuietHours,
  normalizeMinutesOfDay,
  parseQuietMinutes,
  type QuietHoursSettings,
} from '@/services/quietHours';
import { getPrefItem, getPrefItems, setPrefItem, STORAGE_KEYS } from '@/store/storage';

export const V2EX_NOTIFICATION_TASK = 'V2EX_BACKGROUND_NOTIFICATIONS_TASK';

export type NotificationPreferenceKey = 'checkin' | 'reply' | 'collect' | 'hotTopics';

export interface NotificationPreferences {
  checkin: boolean;
  reply: boolean;
  collect: boolean;
  hotTopics: boolean;
}

export const DEFAULT_PREFERENCES: NotificationPreferences = {
  checkin: false,
  reply: false,
  collect: false,
  hotTopics: false,
};

export const ANDROID_CHANNELS: Record<
  'messages' | 'checkin' | 'reply' | 'collect' | 'hotTopics',
  { id: string; name: string; showBadge?: boolean }
> = {
  messages: { id: 'v2ex-messages', name: '消息提醒' },
  checkin: { id: 'v2ex-checkin', name: '签到成功通知' },
  reply: { id: 'v2ex-replies', name: '新回复通知' },
  collect: { id: 'v2ex-collects', name: '新收藏通知' },
  hotTopics: { id: 'v2ex-hot-topics', name: '新热帖通知', showBadge: false },
};

type PreferencesListener = (prefs: NotificationPreferences) => void;
type QuietHoursListener = (settings: QuietHoursSettings) => void;
type HotTopicCooldownListener = (minutes: number) => void;
type TokenUnreadListener = (count: number) => void;

const preferenceListeners = new Set<PreferencesListener>();
let cachedPreferences: NotificationPreferences | null = null;

const quietHoursListeners = new Set<QuietHoursListener>();
let cachedQuietHours: QuietHoursSettings | null = null;

const hotTopicCooldownListeners = new Set<HotTopicCooldownListener>();
let cachedHotTopicCooldownMinutes: number | null = null;

const LEGACY_QUIET_HOURS_ENABLED_KEY = 'v2ex_notify_hot_topics_quiet_hours_enabled';
const LEGACY_QUIET_HOURS_START_KEY = 'v2ex_notify_hot_topics_quiet_start_minutes';
const LEGACY_QUIET_HOURS_END_KEY = 'v2ex_notify_hot_topics_quiet_end_minutes';

const tokenUnreadListeners = new Set<TokenUnreadListener>();
export const unseenTokenNotificationIds = new Set<number>();

let preferenceMutationQueue: Promise<void> = Promise.resolve();
let inFlightPreferencesRead: Promise<NotificationPreferences> | null = null;
let preferencesWriteEpoch = 0;

export function getCachedNotificationPreferences(): NotificationPreferences | null {
  return cachedPreferences;
}

export function enqueuePreferenceMutation<T>(task: () => Promise<T>): Promise<T> {
  const next = preferenceMutationQueue.then(task, task);
  preferenceMutationQueue = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

export function notifyPreferenceListeners(prefs: NotificationPreferences): void {
  preferencesWriteEpoch += 1;
  inFlightPreferencesRead = null;
  cachedPreferences = prefs;
  for (const listener of preferenceListeners) {
    listener(prefs);
  }
}

export function notifyTokenUnreadListeners(): void {
  const count = unseenTokenNotificationIds.size;
  for (const listener of tokenUnreadListeners) {
    listener(count);
  }
}

export function clearTokenUnreadCount(): void {
  if (unseenTokenNotificationIds.size === 0) return;
  unseenTokenNotificationIds.clear();
  notifyTokenUnreadListeners();
}

function subscribeTokenUnreadCount(onStoreChange: () => void): () => void {
  const listener: TokenUnreadListener = () => {
    onStoreChange();
  };
  tokenUnreadListeners.add(listener);
  return () => {
    tokenUnreadListeners.delete(listener);
  };
}

function getTokenUnreadCountSnapshot(): number {
  return unseenTokenNotificationIds.size;
}

export function getTokenUnreadCount(): number {
  return unseenTokenNotificationIds.size;
}

export function useTokenUnreadCount(): number {
  return useSyncExternalStore(
    subscribeTokenUnreadCount,
    getTokenUnreadCountSnapshot,
    getTokenUnreadCountSnapshot,
  );
}

export function hasAnyNotificationEnabled(prefs: NotificationPreferences): boolean {
  return prefs.checkin || prefs.reply || prefs.collect || prefs.hotTopics;
}

export function hasMessageNotificationsEnabled(prefs: NotificationPreferences): boolean {
  return prefs.reply || prefs.collect;
}

export function hasBackgroundPollingEnabled(prefs: NotificationPreferences): boolean {
  return prefs.reply || prefs.collect || prefs.hotTopics;
}

if (Platform.OS !== 'web') {
  setNotificationHandler({
    handleNotification: async (notification) => {
      const data = notification?.request?.content?.data as
        | { type?: unknown; isTest?: unknown }
        | undefined;
      if (data?.type === 'hot_topic' && data?.isTest !== true) {
        return {
          shouldShowBanner: false,
          shouldShowList: false,
          shouldPlaySound: false,
          shouldSetBadge: false,
        };
      }
      return {
        shouldShowBanner: true,
        shouldShowList: true,
        shouldPlaySound: true,
        shouldSetBadge: true,
      };
    },
  });
}

export async function ensureAndroidChannels(): Promise<void> {
  if (Platform.OS !== 'android') return;
  await Promise.all(
    Object.values(ANDROID_CHANNELS).map(async (channel) => {
      try {
        await setNotificationChannelAsync(channel.id, {
          name: channel.name,
          importance: AndroidImportance.DEFAULT,
          vibrationPattern: [0, 200, 150, 200],
          ...(channel.showBadge !== undefined ? { showBadge: channel.showBadge } : {}),
        });
      } catch {
        // Ignore channel setup failures
      }
    }),
  );
}

export async function syncAppBadgeCount(count: number): Promise<void> {
  if (Platform.OS === 'web') return;
  try {
    await setBadgeCountAsync(Math.max(0, Math.floor(count)));
  } catch {
    // Ignore badge API errors on unsupported devices
  }
}

export async function persistNotificationPreferences(
  prefs: NotificationPreferences,
): Promise<void> {
  preferencesWriteEpoch += 1;
  inFlightPreferencesRead = null;
  await Promise.all([
    setPrefItem(STORAGE_KEYS.NOTIFY_CHECKIN_ENABLED, prefs.checkin ? '1' : '0'),
    setPrefItem(STORAGE_KEYS.NOTIFY_REPLY_ENABLED, prefs.reply ? '1' : '0'),
    setPrefItem(STORAGE_KEYS.NOTIFY_COLLECT_ENABLED, prefs.collect ? '1' : '0'),
    setPrefItem(STORAGE_KEYS.NOTIFY_HOT_TOPICS_ENABLED, prefs.hotTopics ? '1' : '0'),
    setPrefItem(
      STORAGE_KEYS.BG_NOTIFICATIONS_ENABLED,
      hasAnyNotificationEnabled(prefs) ? '1' : '0',
    ),
  ]);
}

export async function getNotificationPreferences(): Promise<NotificationPreferences> {
  if (inFlightPreferencesRead) {
    return inFlightPreferencesRead;
  }

  const readEpoch = preferencesWriteEpoch;
  let task!: Promise<NotificationPreferences>;
  task = (async () => {
    try {
      const values = await getPrefItems([
        STORAGE_KEYS.NOTIFY_CHECKIN_ENABLED,
        STORAGE_KEYS.NOTIFY_REPLY_ENABLED,
        STORAGE_KEYS.NOTIFY_COLLECT_ENABLED,
        STORAGE_KEYS.NOTIFY_HOT_TOPICS_ENABLED,
        STORAGE_KEYS.BG_NOTIFICATIONS_ENABLED,
      ]);
      const checkinRaw = values.get(STORAGE_KEYS.NOTIFY_CHECKIN_ENABLED) ?? null;
      const replyRaw = values.get(STORAGE_KEYS.NOTIFY_REPLY_ENABLED) ?? null;
      const collectRaw = values.get(STORAGE_KEYS.NOTIFY_COLLECT_ENABLED) ?? null;
      const hotTopicsRaw = values.get(STORAGE_KEYS.NOTIFY_HOT_TOPICS_ENABLED) ?? null;
      const legacyRaw = values.get(STORAGE_KEYS.BG_NOTIFICATIONS_ENABLED) ?? null;

      const hasGranularConfig =
        checkinRaw !== null || replyRaw !== null || collectRaw !== null || hotTopicsRaw !== null;
      const legacyEnabled = legacyRaw === '1';

      const prefs: NotificationPreferences = hasGranularConfig
        ? {
            checkin: checkinRaw === '1',
            reply: replyRaw === '1',
            collect: collectRaw === '1',
            hotTopics: hotTopicsRaw === '1',
          }
        : {
            checkin: legacyEnabled,
            reply: legacyEnabled,
            collect: legacyEnabled,
            hotTopics: false,
          };

      if (preferencesWriteEpoch === readEpoch) {
        cachedPreferences = prefs;
      }
      return prefs;
    } finally {
      if (inFlightPreferencesRead === task) {
        inFlightPreferencesRead = null;
      }
    }
  })();

  inFlightPreferencesRead = task;
  return task;
}

function notifyQuietHoursListeners(settings: QuietHoursSettings): void {
  cachedQuietHours = settings;
  for (const listener of quietHoursListeners) {
    listener(settings);
  }
}

export async function getQuietHoursSettings(): Promise<QuietHoursSettings> {
  const values = await getPrefItems([
    STORAGE_KEYS.NOTIFY_QUIET_HOURS_ENABLED,
    STORAGE_KEYS.NOTIFY_QUIET_HOURS_START_MINUTES,
    STORAGE_KEYS.NOTIFY_QUIET_HOURS_END_MINUTES,
    LEGACY_QUIET_HOURS_ENABLED_KEY,
    LEGACY_QUIET_HOURS_START_KEY,
    LEGACY_QUIET_HOURS_END_KEY,
  ]);
  const quietRaw = values.get(STORAGE_KEYS.NOTIFY_QUIET_HOURS_ENABLED) ?? null;
  const startRaw = values.get(STORAGE_KEYS.NOTIFY_QUIET_HOURS_START_MINUTES) ?? null;
  const endRaw = values.get(STORAGE_KEYS.NOTIFY_QUIET_HOURS_END_MINUTES) ?? null;
  const legacyQuietRaw = values.get(LEGACY_QUIET_HOURS_ENABLED_KEY) ?? null;
  const legacyStartRaw = values.get(LEGACY_QUIET_HOURS_START_KEY) ?? null;
  const legacyEndRaw = values.get(LEGACY_QUIET_HOURS_END_KEY) ?? null;

  const effectiveQuietRaw = quietRaw ?? legacyQuietRaw;
  const effectiveStartRaw = startRaw ?? legacyStartRaw;
  const effectiveEndRaw = endRaw ?? legacyEndRaw;

  const settings: QuietHoursSettings = {
    enabled:
      effectiveQuietRaw === null ? DEFAULT_QUIET_HOURS_SETTINGS.enabled : effectiveQuietRaw !== '0',
    startMinutes: parseQuietMinutes(effectiveStartRaw, DEFAULT_QUIET_START_MINUTES),
    endMinutes: parseQuietMinutes(effectiveEndRaw, DEFAULT_QUIET_END_MINUTES),
  };

  cachedQuietHours = settings;
  return settings;
}

export async function setQuietHoursSettings(
  partial: Partial<QuietHoursSettings>,
): Promise<QuietHoursSettings> {
  const prev = cachedQuietHours ?? (await getQuietHoursSettings());
  const next: QuietHoursSettings = {
    enabled: partial.enabled ?? prev.enabled,
    startMinutes:
      partial.startMinutes !== undefined
        ? normalizeMinutesOfDay(partial.startMinutes, prev.startMinutes)
        : prev.startMinutes,
    endMinutes:
      partial.endMinutes !== undefined
        ? normalizeMinutesOfDay(partial.endMinutes, prev.endMinutes)
        : prev.endMinutes,
  };

  notifyQuietHoursListeners(next);

  await Promise.all([
    setPrefItem(STORAGE_KEYS.NOTIFY_QUIET_HOURS_ENABLED, next.enabled ? '1' : '0'),
    setPrefItem(STORAGE_KEYS.NOTIFY_QUIET_HOURS_START_MINUTES, String(next.startMinutes)),
    setPrefItem(STORAGE_KEYS.NOTIFY_QUIET_HOURS_END_MINUTES, String(next.endMinutes)),
  ]);

  return next;
}

export function useQuietHoursSettings(): {
  settings: QuietHoursSettings;
  isLoaded: boolean;
} {
  const [settings, setSettings] = useState<QuietHoursSettings>(
    () => cachedQuietHours ?? DEFAULT_QUIET_HOURS_SETTINGS,
  );
  const [isLoaded, setIsLoaded] = useState<boolean>(() => cachedQuietHours !== null);

  useEffect(() => {
    let active = true;
    const listener: QuietHoursListener = (next) => {
      setSettings(next);
      setIsLoaded(true);
    };
    quietHoursListeners.add(listener);

    void getQuietHoursSettings().then((loaded) => {
      if (!active) return;
      setSettings(loaded);
      setIsLoaded(true);
    });

    return () => {
      active = false;
      quietHoursListeners.delete(listener);
    };
  }, []);

  return { settings, isLoaded };
}

export async function isCurrentlyInQuietHours(now = new Date()): Promise<boolean> {
  const settings = await getQuietHoursSettings();
  return isInQuietHours(now, settings);
}

function notifyHotTopicCooldownListeners(minutes: number): void {
  cachedHotTopicCooldownMinutes = minutes;
  for (const listener of hotTopicCooldownListeners) {
    listener(minutes);
  }
}

export async function getHotTopicCooldownMinutes(): Promise<number> {
  const raw = await getPrefItem(STORAGE_KEYS.NOTIFY_HOT_TOPICS_COOLDOWN_MINUTES);
  const minutes = parseHotTopicCooldownMinutes(raw, HOT_TOPIC_COOLDOWN_MINUTES);
  cachedHotTopicCooldownMinutes = minutes;
  return minutes;
}

export async function setHotTopicCooldownMinutes(minutes: number): Promise<number> {
  const prev = cachedHotTopicCooldownMinutes ?? (await getHotTopicCooldownMinutes());
  const next = normalizeHotTopicCooldownMinutes(minutes, prev);
  notifyHotTopicCooldownListeners(next);
  await setPrefItem(STORAGE_KEYS.NOTIFY_HOT_TOPICS_COOLDOWN_MINUTES, String(next));
  return next;
}

export function useHotTopicCooldownMinutes(): {
  cooldownMinutes: number;
  isLoaded: boolean;
} {
  const [cooldownMinutes, setCooldownMinutes] = useState<number>(
    () => cachedHotTopicCooldownMinutes ?? HOT_TOPIC_COOLDOWN_MINUTES,
  );
  const [isLoaded, setIsLoaded] = useState<boolean>(() => cachedHotTopicCooldownMinutes !== null);

  useEffect(() => {
    let active = true;
    const listener: HotTopicCooldownListener = (next) => {
      setCooldownMinutes(next);
      setIsLoaded(true);
    };
    hotTopicCooldownListeners.add(listener);

    void getHotTopicCooldownMinutes().then((loaded) => {
      if (!active) return;
      setCooldownMinutes(loaded);
      setIsLoaded(true);
    });

    return () => {
      active = false;
      hotTopicCooldownListeners.delete(listener);
    };
  }, []);

  return { cooldownMinutes, isLoaded };
}

export function useNotificationPreferences(): {
  preferences: NotificationPreferences;
  isLoaded: boolean;
} {
  const [preferences, setPreferences] = useState<NotificationPreferences>(
    () => cachedPreferences ?? DEFAULT_PREFERENCES,
  );
  const [isLoaded, setIsLoaded] = useState<boolean>(() => cachedPreferences !== null);

  useEffect(() => {
    let active = true;
    const listener: PreferencesListener = (next) => {
      setPreferences(next);
      setIsLoaded(true);
    };
    preferenceListeners.add(listener);

    void getNotificationPreferences().then((prefs) => {
      if (!active) return;
      setPreferences(prefs);
      setIsLoaded(true);
    });

    return () => {
      active = false;
      preferenceListeners.delete(listener);
    };
  }, []);

  return { preferences, isLoaded };
}

export async function getBackgroundNotificationsEnabled(): Promise<boolean> {
  const prefs = await getNotificationPreferences();
  return hasAnyNotificationEnabled(prefs);
}
