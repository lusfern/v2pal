import * as BackgroundTask from 'expo-background-task';
import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import * as TaskManager from 'expo-task-manager';
import { useEffect, useState } from 'react';
import { Platform } from 'react-native';

import {
  configureApiClient,
  DEFAULT_API_HOST,
  v2,
  web,
  type NotificationItem,
  type NotificationKind,
  type WebSession,
} from '@/api';
import { loadModerationSnapshot } from '@/store/ModerationProvider';
import {
  deletePrefItem,
  getPrefItem,
  getSecureItem,
  setPrefItem,
  STORAGE_KEYS,
} from '@/store/storage';

export const V2EX_NOTIFICATION_TASK = 'V2EX_BACKGROUND_NOTIFICATIONS_TASK';

export type NotificationPreferenceKey = 'checkin' | 'reply' | 'collect';

export interface NotificationPreferences {
  checkin: boolean;
  reply: boolean;
  collect: boolean;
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
};

const ANDROID_CHANNELS = {
  messages: { id: 'v2ex-messages', name: '消息提醒' },
  checkin: { id: 'v2ex-checkin', name: '签到成功通知' },
  reply: { id: 'v2ex-replies', name: '新回复通知' },
  collect: { id: 'v2ex-collects', name: '新收藏通知' },
} as const;

type PreferencesListener = (prefs: NotificationPreferences) => void;
type TokenUnreadListener = (count: number) => void;

const preferenceListeners = new Set<PreferencesListener>();
let cachedPreferences: NotificationPreferences | null = null;

const tokenUnreadListeners = new Set<TokenUnreadListener>();
const unseenTokenNotificationIds = new Set<number>();

let inFlightV2Check: Promise<CheckV2NotificationsResult> | null = null;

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

export function useTokenUnreadCount(): number {
  const [count, setCount] = useState<number>(() => unseenTokenNotificationIds.size);

  useEffect(() => {
    const listener: TokenUnreadListener = (next) => {
      setCount(next);
    };
    tokenUnreadListeners.add(listener);
    setCount(unseenTokenNotificationIds.size);
    return () => {
      tokenUnreadListeners.delete(listener);
    };
  }, []);

  return count;
}

export function hasAnyNotificationEnabled(prefs: NotificationPreferences): boolean {
  return prefs.checkin || prefs.reply || prefs.collect;
}

export function hasMessageNotificationsEnabled(prefs: NotificationPreferences): boolean {
  return prefs.reply || prefs.collect;
}

if (Platform.OS !== 'web') {
  Notifications.setNotificationHandler({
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
        await Notifications.setNotificationChannelAsync(channel.id, {
          name: channel.name,
          importance: Notifications.AndroidImportance.DEFAULT,
          vibrationPattern: [0, 200, 150, 200],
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
    await Notifications.setBadgeCountAsync(Math.max(0, Math.floor(count)));
  } catch {
    // Ignore badge API errors on unsupported devices
  }
}

async function persistNotificationPreferences(prefs: NotificationPreferences): Promise<void> {
  await Promise.all([
    setPrefItem(STORAGE_KEYS.NOTIFY_CHECKIN_ENABLED, prefs.checkin ? '1' : '0'),
    setPrefItem(STORAGE_KEYS.NOTIFY_REPLY_ENABLED, prefs.reply ? '1' : '0'),
    setPrefItem(STORAGE_KEYS.NOTIFY_COLLECT_ENABLED, prefs.collect ? '1' : '0'),
    setPrefItem(
      STORAGE_KEYS.BG_NOTIFICATIONS_ENABLED,
      hasAnyNotificationEnabled(prefs) ? '1' : '0',
    ),
  ]);
}

export async function getNotificationPreferences(): Promise<NotificationPreferences> {
  const [checkinRaw, replyRaw, collectRaw, legacyRaw] = await Promise.all([
    getPrefItem(STORAGE_KEYS.NOTIFY_CHECKIN_ENABLED),
    getPrefItem(STORAGE_KEYS.NOTIFY_REPLY_ENABLED),
    getPrefItem(STORAGE_KEYS.NOTIFY_COLLECT_ENABLED),
    getPrefItem(STORAGE_KEYS.BG_NOTIFICATIONS_ENABLED),
  ]);

  const hasGranularConfig = checkinRaw !== null || replyRaw !== null || collectRaw !== null;
  const legacyEnabled = legacyRaw === '1';

  const prefs: NotificationPreferences = hasGranularConfig
    ? {
        checkin: checkinRaw === '1',
        reply: replyRaw === '1',
        collect: collectRaw === '1',
      }
    : {
        checkin: legacyEnabled,
        reply: legacyEnabled,
        collect: legacyEnabled,
      };

  cachedPreferences = prefs;
  return prefs;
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

  const perm = await Notifications.getPermissionsAsync();
  if (perm.status !== 'granted') return false;

  await ensureAndroidChannels();

  const channelId =
    prefs.reply && !prefs.collect
      ? ANDROID_CHANNELS.reply.id
      : prefs.collect && !prefs.reply
        ? ANDROID_CHANNELS.collect.id
        : ANDROID_CHANNELS.messages.id;

  await Notifications.scheduleNotificationAsync({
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

    const perm = await Notifications.getPermissionsAsync();
    if (perm.status !== 'granted') {
      return { hasNewItems: true, notified: false };
    }

    await ensureAndroidChannels();

    const { title, body, route, channelId } = formatMessageNotification(matchedItems);
    const badgeCount = options.trackTokenUnread
      ? unseenTokenNotificationIds.size
      : matchedItems.length;

    await Notifications.scheduleNotificationAsync({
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

  const perm = await Notifications.getPermissionsAsync();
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

  await Notifications.scheduleNotificationAsync({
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

if (Platform.OS !== 'web' && !TaskManager.isTaskDefined(V2EX_NOTIFICATION_TASK)) {
  TaskManager.defineTask(V2EX_NOTIFICATION_TASK, async () => {
    try {
      await checkAndNotifyNewMessages();
      return BackgroundTask.BackgroundTaskResult.Success;
    } catch (err) {
      if (__DEV__) {
        console.warn('[BackgroundNotifications] task failed:', err);
      }
      return BackgroundTask.BackgroundTaskResult.Failed;
    }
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

async function syncMessageBackgroundTask(shouldEnable: boolean): Promise<boolean> {
  if (Platform.OS === 'web') return false;

  try {
    const isRegistered = await TaskManager.isTaskRegisteredAsync(V2EX_NOTIFICATION_TASK);
    if (!shouldEnable) {
      if (isRegistered) {
        await BackgroundTask.unregisterTaskAsync(V2EX_NOTIFICATION_TASK);
      }
      await syncAppBadgeCount(0);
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

  const prevPrefs = await getNotificationPreferences();

  if (enabled) {
    const currentPerm = await Notifications.getPermissionsAsync();
    let status = currentPerm.status;
    if (status !== 'granted') {
      const requested = await Notifications.requestPermissionsAsync();
      status = requested.status;
    }

    if (status !== 'granted') {
      const deniedPrefs: NotificationPreferences = { ...prevPrefs, [key]: false };
      await persistNotificationPreferences(deniedPrefs);
      notifyPreferenceListeners(deniedPrefs);
      return {
        granted: false,
        backgroundAvailable: false,
        preferences: deniedPrefs,
      };
    }

    await ensureAndroidChannels();
  }

  const nextPrefs: NotificationPreferences = {
    ...prevPrefs,
    [key]: enabled,
  };

  await persistNotificationPreferences(nextPrefs);
  notifyPreferenceListeners(nextPrefs);

  const wasMessageEnabled = hasMessageNotificationsEnabled(prevPrefs);
  const isMessageEnabled = hasMessageNotificationsEnabled(nextPrefs);

  if (isMessageEnabled && !wasMessageEnabled) {
    // 首次开启消息类通知时初始化基线，避免把历史消息全部弹出来
    await seedMessageNotificationBaseline();
  }

  const messageBgAvailable = await syncMessageBackgroundTask(isMessageEnabled);

  let backgroundAvailable = messageBgAvailable;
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
    preferences: nextPrefs,
  };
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
    await disableBackgroundNotifications();
    return {
      granted: true,
      backgroundAvailable: false,
      preferences: DEFAULT_PREFERENCES,
    };
  }

  const prevPrefs = await getNotificationPreferences();
  const currentPerm = await Notifications.getPermissionsAsync();
  let status = currentPerm.status;
  if (status !== 'granted') {
    const requested = await Notifications.requestPermissionsAsync();
    status = requested.status;
  }

  if (status !== 'granted') {
    await persistNotificationPreferences(DEFAULT_PREFERENCES);
    notifyPreferenceListeners(DEFAULT_PREFERENCES);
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
  };
  await persistNotificationPreferences(nextPrefs);
  notifyPreferenceListeners(nextPrefs);

  if (!hasMessageNotificationsEnabled(prevPrefs)) {
    await seedMessageNotificationBaseline();
  }

  const backgroundAvailable = await syncMessageBackgroundTask(true);
  return {
    granted: true,
    backgroundAvailable,
    preferences: nextPrefs,
  };
}

export async function disableBackgroundNotifications(): Promise<void> {
  await persistNotificationPreferences(DEFAULT_PREFERENCES);
  notifyPreferenceListeners(DEFAULT_PREFERENCES);
  clearTokenUnreadCount();
  if (Platform.OS === 'web') return;

  await syncMessageBackgroundTask(false);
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

  const body =
    enabledNames.length > 0
      ? `当前已开启：${enabledNames.join('、')}通知。`
      : '当后台检测到 V2EX 新消息时，将会通过系统通知提醒你。';

  await Notifications.scheduleNotificationAsync({
    content: {
      title: 'V2Pal 消息通知测试',
      body,
      sound: true,
      data: { route: '/notifications' },
    },
    trigger: { channelId: ANDROID_CHANNELS.messages.id },
  });
}

/**
 * 监听系统通知点击事件，跳转到对应主题或消息页
 */
export function useNotificationResponseHandler(): void {
  useEffect(() => {
    if (Platform.OS === 'web') return;

    const handleResponse = (response: Notifications.NotificationResponse | null) => {
      const data = response?.notification.request.content.data as { route?: string } | undefined;
      const route = data?.route;
      if (typeof route === 'string' && route.startsWith('/')) {
        if (route === '/notifications' || route === '/') {
          router.navigate(route);
        } else {
          router.push(route as `/topic/${string}`);
        }
      }
    };

    const subscription = Notifications.addNotificationResponseReceivedListener(handleResponse);
    return () => {
      subscription.remove();
    };
  }, []);
}
