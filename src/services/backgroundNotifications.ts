import * as BackgroundTask from 'expo-background-task';
import {
  addNotificationResponseReceivedListener,
  AndroidImportance,
  clearLastNotificationResponse,
  getLastNotificationResponse,
  getPermissionsAsync,
  type NotificationResponse,
  requestPermissionsAsync,
  scheduleNotificationAsync,
  setBadgeCountAsync,
  setNotificationChannelAsync,
  setNotificationHandler,
} from 'expo-notifications';
import { router, useNavigationContainerRef } from 'expo-router';
import * as TaskManager from 'expo-task-manager';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AppState, Platform } from 'react-native';

import { configureApiClient } from '@/api/client';
import { DEFAULT_API_HOST } from '@/api/config';
import type { NotificationItem, NotificationKind, TopicSummary, WebSession } from '@/api/types';
import { v1 } from '@/api/v1';
import { v2 } from '@/api/v2';
import { web } from '@/api/web';
import {
  evaluateHotTopicNotification,
  formatHotTopicNotification,
  hasNewIds,
  isWithinCooldown,
  mergeSeenHotTopicIds,
  parseSeenHotTopicIds,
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
import { dispatchNotificationNavigation } from '@/services/notificationNavigation';
import { loadModerationSnapshot } from '@/store/ModerationProvider';
import {
  deletePrefItem,
  getPrefItem,
  getSecureItem,
  setPrefItem,
  STORAGE_KEYS,
} from '@/store/storage';
import { emitHomeTabSelect } from '@/utils/homeRefreshEvent';
import { syncHotTopicsFromBackground } from '@/widgets/syncHotTopicsWidget';

export const V2EX_NOTIFICATION_TASK = 'V2EX_BACKGROUND_NOTIFICATIONS_TASK';

export type NotificationPreferenceKey = 'checkin' | 'reply' | 'collect' | 'hotTopics';

export interface NotificationPreferences {
  checkin: boolean;
  reply: boolean;
  collect: boolean;
  hotTopics: boolean;
}

export interface CheckV2NotificationsOptions {
  skipHydrate?: boolean;
  suppressNotification?: boolean;
  trackTokenUnread?: boolean;
}

export interface CheckV2NotificationsResult {
  hasNewItems: boolean;
  notified: boolean;
}

const DEFAULT_PREFERENCES: NotificationPreferences = {
  checkin: false,
  reply: false,
  collect: false,
  hotTopics: false,
};

const ANDROID_CHANNELS: Record<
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
type TokenUnreadListener = (count: number) => void;

const preferenceListeners = new Set<PreferencesListener>();
let cachedPreferences: NotificationPreferences | null = null;

const quietHoursListeners = new Set<QuietHoursListener>();
let cachedQuietHours: QuietHoursSettings | null = null;

const LEGACY_QUIET_HOURS_ENABLED_KEY = 'v2ex_notify_hot_topics_quiet_hours_enabled';
const LEGACY_QUIET_HOURS_START_KEY = 'v2ex_notify_hot_topics_quiet_start_minutes';
const LEGACY_QUIET_HOURS_END_KEY = 'v2ex_notify_hot_topics_quiet_end_minutes';

const tokenUnreadListeners = new Set<TokenUnreadListener>();
const unseenTokenNotificationIds = new Set<number>();

let inFlightV2Check: Promise<CheckV2NotificationsResult> | null = null;
let inFlightHotTopicsCheck: Promise<CheckV2NotificationsResult> | null = null;
let preferenceMutationQueue: Promise<void> = Promise.resolve();

function enqueuePreferenceMutation<T>(task: () => Promise<T>): Promise<T> {
  const next = preferenceMutationQueue.then(task, task);
  preferenceMutationQueue = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

function notifyPreferenceListeners(prefs: NotificationPreferences): void {
  cachedPreferences = prefs;
  for (const listener of preferenceListeners) {
    listener(prefs);
  }
}

function notifyTokenUnreadListeners(): void {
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
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: true,
    }),
  });
}

async function ensureAndroidChannels(): Promise<void> {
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

async function persistNotificationPreferences(prefs: NotificationPreferences): Promise<void> {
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
  const [checkinRaw, replyRaw, collectRaw, hotTopicsRaw, legacyRaw] = await Promise.all([
    getPrefItem(STORAGE_KEYS.NOTIFY_CHECKIN_ENABLED),
    getPrefItem(STORAGE_KEYS.NOTIFY_REPLY_ENABLED),
    getPrefItem(STORAGE_KEYS.NOTIFY_COLLECT_ENABLED),
    getPrefItem(STORAGE_KEYS.NOTIFY_HOT_TOPICS_ENABLED),
    getPrefItem(STORAGE_KEYS.BG_NOTIFICATIONS_ENABLED),
  ]);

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

  cachedPreferences = prefs;
  return prefs;
}

function notifyQuietHoursListeners(settings: QuietHoursSettings): void {
  cachedQuietHours = settings;
  for (const listener of quietHoursListeners) {
    listener(settings);
  }
}

export async function getQuietHoursSettings(): Promise<QuietHoursSettings> {
  const [quietRaw, startRaw, endRaw, legacyQuietRaw, legacyStartRaw, legacyEndRaw] =
    await Promise.all([
      getPrefItem(STORAGE_KEYS.NOTIFY_QUIET_HOURS_ENABLED),
      getPrefItem(STORAGE_KEYS.NOTIFY_QUIET_HOURS_START_MINUTES),
      getPrefItem(STORAGE_KEYS.NOTIFY_QUIET_HOURS_END_MINUTES),
      getPrefItem(LEGACY_QUIET_HOURS_ENABLED_KEY),
      getPrefItem(LEGACY_QUIET_HOURS_START_KEY),
      getPrefItem(LEGACY_QUIET_HOURS_END_KEY),
    ]);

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

async function isCurrentlyInQuietHours(now = new Date()): Promise<boolean> {
  const settings = await getQuietHoursSettings();
  return isInQuietHours(now, settings);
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

async function hydrateCredentialsForBackground(): Promise<{
  token: string | null;
  webSession: WebSession | null;
}> {
  const [savedToken, savedWebJson] = await Promise.all([
    getSecureItem(STORAGE_KEYS.TOKEN),
    getSecureItem(STORAGE_KEYS.WEB_SESSION),
  ]);

  let webSession: WebSession | null = null;
  if (savedWebJson) {
    try {
      const parsed = JSON.parse(savedWebJson) as Partial<WebSession>;
      if (parsed.username) {
        webSession = {
          username: parsed.username,
          avatar: typeof parsed.avatar === 'string' ? parsed.avatar : undefined,
          once: typeof parsed.once === 'string' ? parsed.once : undefined,
          cookie: typeof parsed.cookie === 'string' ? parsed.cookie : undefined,
          loggedInAt: typeof parsed.loggedInAt === 'number' ? parsed.loggedInAt : Date.now(),
        };
      }
    } catch {
      webSession = null;
    }
  }

  configureApiClient({
    token: savedToken,
    webSession,
    host: DEFAULT_API_HOST,
  });

  return { token: savedToken, webSession };
}

function isReplyKind(kind: NotificationKind): boolean {
  return kind === 'reply' || kind === 'mention';
}

function matchesNotificationPreferences(
  kind: NotificationKind,
  prefs: NotificationPreferences,
): boolean {
  if (isReplyKind(kind)) return prefs.reply;
  if (kind === 'collect') return prefs.collect;
  return false;
}

function formatMessageNotification(items: NotificationItem[]): {
  title: string;
  body: string;
  route: string;
  channelId: string;
} {
  const first = items[0];
  if (items.length === 1) {
    const route = first.topicId ? `/topic/${first.topicId}` : '/notifications';
    if (first.kind === 'collect') {
      return {
        title: `${first.actorUsername} 收藏了你的主题`,
        body: first.topicTitle || first.summary,
        route,
        channelId: ANDROID_CHANNELS.collect.id,
      };
    }
    return {
      title:
        first.kind === 'mention'
          ? `${first.actorUsername} 提到了你`
          : `${first.actorUsername} 回复了你`,
      body: first.payload || first.topicTitle || first.summary,
      route,
      channelId: ANDROID_CHANNELS.reply.id,
    };
  }

  const allReply = items.every((item) => isReplyKind(item.kind));
  const allCollect = items.every((item) => item.kind === 'collect');
  const title = allReply
    ? `收到 ${items.length} 条新回复`
    : allCollect
      ? `收到 ${items.length} 条新收藏`
      : `收到 ${items.length} 条 V2EX 新消息`;
  const channelId = allReply
    ? ANDROID_CHANNELS.reply.id
    : allCollect
      ? ANDROID_CHANNELS.collect.id
      : ANDROID_CHANNELS.messages.id;

  return {
    title,
    body: `${first.actorUsername}：${first.payload || first.topicTitle || first.summary}`,
    route: '/notifications',
    channelId,
  };
}

/**
 * 处理仅网页登录态下的未读提醒数变化（供前台 useMyBalance 与后台任务复用，避免重复请求 GET /）
 */
export async function handleWebUnreadCount(
  unread: number,
  options?: { suppressNotification?: boolean },
): Promise<boolean> {
  if (Platform.OS === 'web') return false;

  const prefs = await getNotificationPreferences();
  if (!hasMessageNotificationsEnabled(prefs)) return false;

  const safeUnread = Math.max(0, Math.floor(unread));
  await syncAppBadgeCount(safeUnread);

  const prevRaw = await getPrefItem(STORAGE_KEYS.LAST_NOTIFIED_UNREAD_COUNT);
  await setPrefItem(STORAGE_KEYS.LAST_NOTIFIED_UNREAD_COUNT, String(safeUnread));

  // 首次仅记录基线，避免冷启动误弹历史未读提醒
  if (prevRaw === null) {
    return false;
  }

  const prevUnread = Number(prevRaw);
  if (!Number.isFinite(prevUnread) || safeUnread <= prevUnread) {
    return false;
  }

  if (options?.suppressNotification) {
    return false;
  }

  if (await isCurrentlyInQuietHours()) {
    return false;
  }

  const perm = await getPermissionsAsync();
  if (perm.status !== 'granted') return false;

  await ensureAndroidChannels();

  const channelId =
    prefs.reply && !prefs.collect
      ? ANDROID_CHANNELS.reply.id
      : prefs.collect && !prefs.reply
        ? ANDROID_CHANNELS.collect.id
        : ANDROID_CHANNELS.messages.id;

  await scheduleNotificationAsync({
    content: {
      title: 'V2EX 新消息',
      body: `你有 ${safeUnread} 条未读提醒`,
      sound: true,
      badge: safeUnread,
      data: { route: '/notifications' },
    },
    trigger: { channelId },
  });
  return true;
}

/**
 * 通过 API v2 检查新提醒（支持前台定时 / 切回前台检查与后台任务复用，内置在途去重）
 */
export async function checkV2Notifications(
  options: CheckV2NotificationsOptions = {},
): Promise<CheckV2NotificationsResult> {
  if (Platform.OS === 'web') {
    return { hasNewItems: false, notified: false };
  }

  if (inFlightV2Check) {
    return inFlightV2Check;
  }

  const task = (async (): Promise<CheckV2NotificationsResult> => {
    const prefs = await getNotificationPreferences();
    const shouldCheckForNotifications = hasMessageNotificationsEnabled(prefs);
    if (!shouldCheckForNotifications && !options.trackTokenUnread) {
      return { hasNewItems: false, notified: false };
    }

    if (!options.skipHydrate) {
      const { token } = await hydrateCredentialsForBackground();
      if (!token) {
        return { hasNewItems: false, notified: false };
      }
    }

    const result = await v2.notifications.list(1);
    const items = result.items;
    if (items.length === 0) {
      return { hasNewItems: false, notified: false };
    }

    const latest = items[0];
    const lastIdRaw = await getPrefItem(STORAGE_KEYS.LAST_NOTIFIED_ID);
    const lastId = lastIdRaw ? Number(lastIdRaw) : 0;

    // 首次仅记录基线 ID，避免把历史提醒全部推送出来
    if (!lastId) {
      await setPrefItem(STORAGE_KEYS.LAST_NOTIFIED_ID, String(latest.id));
      return { hasNewItems: false, notified: false };
    }

    const newItems = items.filter((item) => item.id > lastId);
    if (newItems.length === 0) {
      return { hasNewItems: false, notified: false };
    }

    await setPrefItem(STORAGE_KEYS.LAST_NOTIFIED_ID, String(latest.id));

    const moderation = await loadModerationSnapshot();
    const visibleNewItems = newItems.filter(
      (item) =>
        !moderation.blockedUsers.has(item.actorUsername.toLowerCase()) &&
        !(item.actorMemberId && moderation.blockedMemberIds.has(item.actorMemberId)) &&
        !(item.topicId && moderation.hiddenTopicIds.has(item.topicId)),
    );
    if (visibleNewItems.length === 0) {
      return { hasNewItems: false, notified: false };
    }

    if (options.trackTokenUnread) {
      for (const item of visibleNewItems) {
        unseenTokenNotificationIds.add(item.id);
      }
      notifyTokenUnreadListeners();
    }

    if (options.suppressNotification || !shouldCheckForNotifications) {
      return { hasNewItems: true, notified: false };
    }

    const matchedItems = visibleNewItems.filter((item) =>
      matchesNotificationPreferences(item.kind, prefs),
    );
    if (matchedItems.length === 0) {
      return { hasNewItems: true, notified: false };
    }

    const badgeCount = options.trackTokenUnread
      ? unseenTokenNotificationIds.size
      : matchedItems.length;

    if (await isCurrentlyInQuietHours()) {
      await syncAppBadgeCount(badgeCount);
      return { hasNewItems: true, notified: false };
    }

    const perm = await getPermissionsAsync();
    if (perm.status !== 'granted') {
      return { hasNewItems: true, notified: false };
    }

    await ensureAndroidChannels();

    const { title, body, route, channelId } = formatMessageNotification(matchedItems);

    await scheduleNotificationAsync({
      content: {
        title,
        body,
        sound: true,
        badge: badgeCount,
        data: { route },
      },
      trigger: { channelId },
    });

    return { hasNewItems: true, notified: true };
  })();

  inFlightV2Check = task;
  try {
    return await task;
  } finally {
    if (inFlightV2Check === task) {
      inFlightV2Check = null;
    }
  }
}

/**
 * 检查 V2EX 新回复 / 新收藏并发送本地通知（后台任务入口）
 */
export async function checkAndNotifyNewMessages(): Promise<boolean> {
  if (Platform.OS === 'web') return false;

  const prefs = await getNotificationPreferences();
  if (!hasMessageNotificationsEnabled(prefs)) return false;

  const { token, webSession } = await hydrateCredentialsForBackground();
  if (!token && !webSession) return false;

  // 1. 优先使用 API v2 检查最新提醒 ID（不会清除网页端未读标记，且可精确区分回复与收藏）
  if (token) {
    const outcome = await checkV2Notifications({ skipHydrate: true });
    return outcome.notified;
  }

  // 2. 仅网页登录态：通过 GET / 解析未读提醒数（不访问 /notifications，避免提前清零未读）
  if (webSession) {
    const balance = await web.members.balance();
    const unread = balance?.unreadNotifications ?? 0;
    return handleWebUnreadCount(unread);
  }

  return false;
}

/**
 * 每日签到成功后发送本地系统通知（受「签到成功通知」开关与系统通知权限控制）
 */
export async function sendCheckinSuccessNotification(result: {
  amount?: number;
  streakDays?: number;
}): Promise<boolean> {
  if (Platform.OS === 'web') return false;

  const prefs = await getNotificationPreferences();
  if (!prefs.checkin) return false;

  if (await isCurrentlyInQuietHours()) {
    return false;
  }

  const perm = await getPermissionsAsync();
  if (perm.status !== 'granted') return false;

  await ensureAndroidChannels();

  const parts: string[] = [];
  if (result.amount && result.amount > 0) {
    parts.push(`已领取 ${result.amount} 铜币`);
  }
  if (result.streakDays) {
    parts.push(`已连续登录 ${result.streakDays} 天`);
  }
  const body = parts.length > 0 ? parts.join(' · ') : '今日登录奖励已领取';

  await scheduleNotificationAsync({
    content: {
      title: '每日签到成功',
      body,
      sound: true,
      data: { route: '/' },
    },
    trigger: { channelId: ANDROID_CHANNELS.checkin.id },
  });

  return true;
}

/**
 * 前台刷新热帖时静默记录已见热帖 ID，避免切后台后重复推送已浏览的热帖。
 */
export async function recordSeenHotTopics(items: TopicSummary[]): Promise<void> {
  if (Platform.OS === 'web' || items.length === 0) return;

  const prefs = cachedPreferences ?? (await getNotificationPreferences());
  if (!prefs.hotTopics) return;

  const incomingIds = items
    .map((item) => item.id)
    .filter((id) => typeof id === 'number' && Number.isSafeInteger(id) && id > 0);
  if (incomingIds.length === 0) return;

  const seenRaw = await getPrefItem(STORAGE_KEYS.HOT_TOPICS_SEEN_IDS);
  const existing = parseSeenHotTopicIds(seenRaw);
  if (!hasNewIds(existing, incomingIds)) return;

  const merged = mergeSeenHotTopicIds(existing, incomingIds);
  await setPrefItem(STORAGE_KEYS.HOT_TOPICS_SEEN_IDS, JSON.stringify(merged));
}

/**
 * 检查今日新热帖并在后台发送本地通知（免登录可用，内置冷却期、夜间免打扰与小组件同步，仅推送最热单条并直达帖子详情）
 */
export async function checkAndNotifyNewHotTopics(options?: {
  force?: boolean;
  ignoreAppState?: boolean;
  ignoreRateLimits?: boolean;
}): Promise<CheckV2NotificationsResult> {
  if (Platform.OS === 'web') {
    return { hasNewItems: false, notified: false };
  }

  if (inFlightHotTopicsCheck) {
    return inFlightHotTopicsCheck;
  }

  const task = (async (): Promise<CheckV2NotificationsResult> => {
    const prefs = await getNotificationPreferences();
    if (!prefs.hotTopics) {
      return { hasNewItems: false, notified: false };
    }

    const isForeground = AppState.currentState === 'active';
    if (isForeground && !options?.ignoreAppState) {
      return { hasNewItems: false, notified: false };
    }

    const [seenRaw, lastNotifiedRaw, quietHours] = await Promise.all([
      getPrefItem(STORAGE_KEYS.HOT_TOPICS_SEEN_IDS),
      getPrefItem(STORAGE_KEYS.HOT_TOPICS_LAST_NOTIFIED_AT),
      getQuietHoursSettings(),
    ]);

    const seenIds = parseSeenHotTopicIds(seenRaw);
    const parsedLastAt = lastNotifiedRaw ? Number(lastNotifiedRaw) : null;
    const lastNotifiedAt =
      parsedLastAt !== null && Number.isFinite(parsedLastAt) && parsedLastAt > 0
        ? parsedLastAt
        : null;

    const now = new Date();
    const inQuietHoursNow = isInQuietHours(now, quietHours);
    if (
      seenIds !== null &&
      !options?.force &&
      !options?.ignoreRateLimits &&
      (inQuietHoursNow || isWithinCooldown(now.getTime(), lastNotifiedAt))
    ) {
      return { hasNewItems: false, notified: false };
    }

    const [items, moderation] = await Promise.all([
      v1.topics.hot({ force: Boolean(options?.force) }),
      loadModerationSnapshot(),
    ]);

    if (items.length > 0) {
      void syncHotTopicsFromBackground(items).catch(() => {});
    }

    const evaluateNow = new Date();
    const decision = evaluateHotTopicNotification({
      topics: items,
      seenIds,
      moderation,
      now: evaluateNow,
      lastNotifiedAt,
      inQuietHours: isInQuietHours(evaluateNow, quietHours),
      isForeground,
      ignoreRateLimits: options?.ignoreRateLimits,
    });

    if (decision.action === 'seed_baseline') {
      await setPrefItem(STORAGE_KEYS.HOT_TOPICS_SEEN_IDS, JSON.stringify(decision.nextSeenIds));
      return { hasNewItems: false, notified: false };
    }

    if (decision.action === 'absorb_foreground' || decision.action === 'no_new_topics') {
      if (decision.changed) {
        await setPrefItem(STORAGE_KEYS.HOT_TOPICS_SEEN_IDS, JSON.stringify(decision.nextSeenIds));
      }
      return { hasNewItems: false, notified: false };
    }

    if (decision.action !== 'notify') {
      return { hasNewItems: false, notified: false };
    }

    const perm = await getPermissionsAsync();
    if (perm.status !== 'granted') {
      return { hasNewItems: true, notified: false };
    }

    await ensureAndroidChannels();

    const { title, body, route } = decision.notification;
    await scheduleNotificationAsync({
      content: {
        title,
        body,
        sound: true,
        data: { route },
      },
      trigger: { channelId: ANDROID_CHANNELS.hotTopics.id },
    });

    await Promise.all([
      setPrefItem(STORAGE_KEYS.HOT_TOPICS_SEEN_IDS, JSON.stringify(decision.nextSeenIds)),
      setPrefItem(STORAGE_KEYS.HOT_TOPICS_LAST_NOTIFIED_AT, String(Date.now())),
    ]);

    return { hasNewItems: true, notified: true };
  })();

  inFlightHotTopicsCheck = task;
  try {
    return await task;
  } finally {
    if (inFlightHotTopicsCheck === task) {
      inFlightHotTopicsCheck = null;
    }
  }
}

if (Platform.OS !== 'web' && !TaskManager.isTaskDefined(V2EX_NOTIFICATION_TASK)) {
  TaskManager.defineTask(V2EX_NOTIFICATION_TASK, async () => {
    const results = await Promise.allSettled([
      checkAndNotifyNewMessages(),
      checkAndNotifyNewHotTopics(),
    ]);

    const allRejected = results.every((result) => result.status === 'rejected');
    if (allRejected) {
      if (__DEV__) {
        console.warn('[BackgroundNotifications] task failed:', results);
      }
      return BackgroundTask.BackgroundTaskResult.Failed;
    }

    return BackgroundTask.BackgroundTaskResult.Success;
  });
}

async function seedMessageNotificationBaseline(): Promise<void> {
  try {
    const { token, webSession } = await hydrateCredentialsForBackground();
    if (token) {
      const res = await v2.notifications.list(1);
      if (res.items[0]?.id) {
        await setPrefItem(STORAGE_KEYS.LAST_NOTIFIED_ID, String(res.items[0].id));
      }
    } else if (webSession) {
      const balance = await web.members.balance();
      const unread = balance?.unreadNotifications ?? 0;
      await setPrefItem(STORAGE_KEYS.LAST_NOTIFIED_UNREAD_COUNT, String(unread));
      await syncAppBadgeCount(unread);
    }
  } catch {
    // Best-effort baseline seeding
  }
}

export async function seedHotTopicsNotificationBaseline(): Promise<void> {
  try {
    const [items, seenRaw] = await Promise.all([
      v1.topics.hot(),
      getPrefItem(STORAGE_KEYS.HOT_TOPICS_SEEN_IDS),
    ]);
    const incomingIds = items
      .map((item) => item.id)
      .filter((id) => typeof id === 'number' && Number.isSafeInteger(id) && id > 0);
    if (incomingIds.length === 0) return;

    const existing = parseSeenHotTopicIds(seenRaw);
    const merged = mergeSeenHotTopicIds(existing, incomingIds);
    await setPrefItem(STORAGE_KEYS.HOT_TOPICS_SEEN_IDS, JSON.stringify(merged));
  } catch {
    // Best-effort hot-topic baseline seeding
  }
}

export async function syncBackgroundNotificationTasks(
  prefsOverride?: NotificationPreferences,
): Promise<boolean> {
  if (Platform.OS === 'web') return false;

  try {
    const prefs = prefsOverride ?? (await getNotificationPreferences());
    const shouldPoll = hasBackgroundPollingEnabled(prefs);
    const isRegistered = await TaskManager.isTaskRegisteredAsync(V2EX_NOTIFICATION_TASK);

    if (!hasMessageNotificationsEnabled(prefs)) {
      await syncAppBadgeCount(0);
    }

    if (!shouldPoll) {
      if (isRegistered) {
        await BackgroundTask.unregisterTaskAsync(V2EX_NOTIFICATION_TASK);
      }
      return false;
    }

    const bgStatus = await BackgroundTask.getStatusAsync();
    const backgroundAvailable = bgStatus === BackgroundTask.BackgroundTaskStatus.Available;
    if (backgroundAvailable && !isRegistered) {
      await BackgroundTask.registerTaskAsync(V2EX_NOTIFICATION_TASK, {
        minimumInterval: 15,
      });
    }
    return backgroundAvailable;
  } catch (err) {
    if (__DEV__) {
      console.warn('[BackgroundNotifications] sync task failed:', err);
    }
    return false;
  }
}

export async function setNotificationPreference(
  key: NotificationPreferenceKey,
  enabled: boolean,
): Promise<{
  granted: boolean;
  backgroundAvailable: boolean;
  preferences: NotificationPreferences;
}> {
  if (Platform.OS === 'web') {
    return {
      granted: false,
      backgroundAvailable: false,
      preferences: DEFAULT_PREFERENCES,
    };
  }

  const prevPrefs = cachedPreferences ?? (await getNotificationPreferences());
  const nextPrefs: NotificationPreferences = {
    ...prevPrefs,
    [key]: enabled,
  };

  // Update listeners immediately so the toggled Switch does not snap back or wait on storage/network.
  notifyPreferenceListeners(nextPrefs);

  return enqueuePreferenceMutation(async () => {
    if (enabled) {
      const currentPerm = await getPermissionsAsync();
      let status = currentPerm.status;
      if (status !== 'granted') {
        const requested = await requestPermissionsAsync();
        status = requested.status;
      }

      if (status !== 'granted') {
        const basePrefs = cachedPreferences ?? nextPrefs;
        const deniedPrefs: NotificationPreferences = { ...basePrefs, [key]: false };
        notifyPreferenceListeners(deniedPrefs);
        await persistNotificationPreferences(deniedPrefs);
        return {
          granted: false,
          backgroundAvailable: false,
          preferences: deniedPrefs,
        };
      }

      await ensureAndroidChannels();
    }

    const latestPrefs = cachedPreferences ?? nextPrefs;
    await persistNotificationPreferences(latestPrefs);

    const wasMessageEnabled = hasMessageNotificationsEnabled(prevPrefs);
    const isMessageEnabled = hasMessageNotificationsEnabled(latestPrefs);

    if (isMessageEnabled && !wasMessageEnabled) {
      // 首次开启消息类通知时后台异步初始化基线，避免把历史消息全部弹出来或阻塞 UI
      void seedMessageNotificationBaseline();
    }

    if (key === 'hotTopics' && enabled && !prevPrefs.hotTopics) {
      // 首次开启热帖通知时后台异步记录当前榜单基线，避免历史热帖立即刷屏或阻塞 UI
      void seedHotTopicsNotificationBaseline();
    }

    const pollingBgAvailable = await syncBackgroundNotificationTasks(latestPrefs);

    let backgroundAvailable = pollingBgAvailable;
    if (key === 'checkin' && enabled) {
      try {
        const bgStatus = await BackgroundTask.getStatusAsync();
        backgroundAvailable = bgStatus === BackgroundTask.BackgroundTaskStatus.Available;
      } catch {
        backgroundAvailable = false;
      }
    }

    return {
      granted: true,
      backgroundAvailable,
      preferences: latestPrefs,
    };
  });
}

export async function setAllNotificationPreferences(enabled: boolean): Promise<{
  granted: boolean;
  backgroundAvailable: boolean;
  preferences: NotificationPreferences;
}> {
  if (Platform.OS === 'web') {
    return {
      granted: false,
      backgroundAvailable: false,
      preferences: DEFAULT_PREFERENCES,
    };
  }

  if (!enabled) {
    notifyPreferenceListeners(DEFAULT_PREFERENCES);
    return enqueuePreferenceMutation(async () => {
      await disableBackgroundNotifications();
      return {
        granted: true,
        backgroundAvailable: false,
        preferences: DEFAULT_PREFERENCES,
      };
    });
  }

  return enqueuePreferenceMutation(async () => {
    const prevPrefs = cachedPreferences ?? (await getNotificationPreferences());
    const currentPerm = await getPermissionsAsync();
    let status = currentPerm.status;
    if (status !== 'granted') {
      const requested = await requestPermissionsAsync();
      status = requested.status;
    }

    if (status !== 'granted') {
      notifyPreferenceListeners(DEFAULT_PREFERENCES);
      await persistNotificationPreferences(DEFAULT_PREFERENCES);
      return {
        granted: false,
        backgroundAvailable: false,
        preferences: DEFAULT_PREFERENCES,
      };
    }

    await ensureAndroidChannels();

    const nextPrefs: NotificationPreferences = {
      checkin: true,
      reply: true,
      collect: true,
      hotTopics: true,
    };
    notifyPreferenceListeners(nextPrefs);
    await persistNotificationPreferences(nextPrefs);

    if (!hasMessageNotificationsEnabled(prevPrefs)) {
      void seedMessageNotificationBaseline();
    }
    if (!prevPrefs.hotTopics) {
      void seedHotTopicsNotificationBaseline();
    }

    const backgroundAvailable = await syncBackgroundNotificationTasks(nextPrefs);
    return {
      granted: true,
      backgroundAvailable,
      preferences: nextPrefs,
    };
  });
}

export async function disableBackgroundNotifications(): Promise<void> {
  await persistNotificationPreferences(DEFAULT_PREFERENCES);
  notifyPreferenceListeners(DEFAULT_PREFERENCES);
  clearTokenUnreadCount();
  if (Platform.OS === 'web') return;

  await syncBackgroundNotificationTasks(DEFAULT_PREFERENCES);
}

export async function clearNotificationTrackingState(): Promise<void> {
  clearTokenUnreadCount();
  await Promise.all([
    deletePrefItem(STORAGE_KEYS.LAST_NOTIFIED_ID),
    deletePrefItem(STORAGE_KEYS.LAST_NOTIFIED_UNREAD_COUNT),
  ]);
  await syncAppBadgeCount(0);
}

export async function sendTestLocalNotification(): Promise<void> {
  if (Platform.OS === 'web') return;
  await ensureAndroidChannels();
  const prefs = await getNotificationPreferences();
  const enabledNames: string[] = [];
  if (prefs.checkin) enabledNames.push('签到成功');
  if (prefs.reply) enabledNames.push('新回复');
  if (prefs.collect) enabledNames.push('新收藏');
  if (prefs.hotTopics) enabledNames.push('新热帖');

  const body =
    enabledNames.length > 0
      ? `当前已开启：${enabledNames.join('、')}通知。`
      : '当后台检测到 V2EX 新消息时，将会通过系统通知提醒你。';

  await scheduleNotificationAsync({
    content: {
      title: 'V2Pal 消息通知测试',
      body,
      sound: true,
      data: { route: '/notifications' },
    },
    trigger: { channelId: ANDROID_CHANNELS.messages.id },
  });
}

export async function sendTestHotTopicNotification(): Promise<void> {
  if (Platform.OS === 'web') return;
  await ensureAndroidChannels();

  let previewTopic: TopicSummary = {
    id: 1,
    title: 'V2EX 创意工作者们的社区',
    replies: 42,
    created: Math.floor(Date.now() / 1000),
    node: { name: 'v2ex', title: 'V2EX' },
  };

  try {
    const items = await v1.topics.hot();
    if (items[0]) {
      previewTopic = items[0];
    }
  } catch {
    // Use fallback sample topic when offline
  }

  const { title, body, route } = formatHotTopicNotification([previewTopic]);
  await scheduleNotificationAsync({
    content: {
      title,
      body,
      sound: true,
      data: { route },
    },
    trigger: { channelId: ANDROID_CHANNELS.hotTopics.id },
  });
}

/**
 * 监听系统通知点击事件，跳转到对应主题、消息页或首页热议标签（含冷启动）
 */
export function useNotificationResponseHandler(rootReady = true): void {
  const handledIdsRef = useRef(new Set<string>());
  const pendingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const navigationRef = useNavigationContainerRef();

  useEffect(() => {
    if (Platform.OS === 'web') return;

    const clearPendingTimer = () => {
      if (pendingTimerRef.current !== null) {
        clearTimeout(pendingTimerRef.current);
        pendingTimerRef.current = null;
      }
    };

    const handleResponse = (response: NotificationResponse | null) => {
      if (!response) return;
      const identifier = response.notification.request.identifier;
      if (identifier) {
        if (handledIdsRef.current.has(identifier)) return;
        handledIdsRef.current.add(identifier);
      }

      const data = response.notification.request.content.data as
        | { route?: string; homeTab?: string }
        | undefined;
      if (typeof data?.route === 'string' && data.route.startsWith('/')) {
        clearPendingTimer();
      }

      let rootState;
      try {
        rootState = navigationRef.isReady() ? navigationRef.getRootState() : undefined;
      } catch {
        rootState = undefined;
      }

      dispatchNotificationNavigation(data, {
        rootState,
        dismissDelayMs: Platform.OS === 'ios' ? 400 : 140,
        navigator: {
          dismissAll: () => router.dismissAll(),
          navigate: (route) => router.navigate(route),
          push: (route) => router.push(route as `/topic/${string}`),
          selectHomeTab: emitHomeTabSelect,
        },
        schedule: (fn, delayMs) => {
          clearPendingTimer();
          pendingTimerRef.current = setTimeout(() => {
            pendingTimerRef.current = null;
            fn();
          }, delayMs);
        },
      });
    };

    const subscription = addNotificationResponseReceivedListener(handleResponse);

    if (rootReady) {
      const lastResponse = getLastNotificationResponse();
      if (lastResponse) {
        handleResponse(lastResponse);
        clearLastNotificationResponse();
      }
    }

    return () => {
      clearPendingTimer();
      subscription.remove();
    };
  }, [navigationRef, rootReady]);
}
