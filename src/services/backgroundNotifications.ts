import * as BackgroundTask from 'expo-background-task';
import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import * as TaskManager from 'expo-task-manager';
import { useEffect } from 'react';
import { Platform } from 'react-native';

import { configureApiClient, DEFAULT_API_HOST, v2, web, type WebSession } from '@/api';
import { loadModerationSnapshot } from '@/store/ModerationProvider';
import {
  deletePrefItem,
  getPrefItem,
  getSecureItem,
  setPrefItem,
  STORAGE_KEYS,
} from '@/store/storage';

export const V2EX_NOTIFICATION_TASK = 'V2EX_BACKGROUND_NOTIFICATIONS_TASK';
const ANDROID_CHANNEL_ID = 'v2ex-messages';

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

async function ensureAndroidChannel(): Promise<void> {
  if (Platform.OS !== 'android') return;
  try {
    await Notifications.setNotificationChannelAsync(ANDROID_CHANNEL_ID, {
      name: '消息提醒',
      importance: Notifications.AndroidImportance.DEFAULT,
      vibrationPattern: [0, 200, 150, 200],
    });
  } catch {
    // Ignore channel setup failures
  }
}

export async function syncAppBadgeCount(count: number): Promise<void> {
  if (Platform.OS === 'web') return;
  try {
    await Notifications.setBadgeCountAsync(Math.max(0, Math.floor(count)));
  } catch {
    // Ignore badge API errors on unsupported devices
  }
}

export async function getBackgroundNotificationsEnabled(): Promise<boolean> {
  const saved = await getPrefItem(STORAGE_KEYS.BG_NOTIFICATIONS_ENABLED);
  return saved === '1';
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

/**
 * 检查 V2EX 新消息并发送本地通知（后台任务与前台复用）
 */
export async function checkAndNotifyNewMessages(): Promise<boolean> {
  if (Platform.OS === 'web') return false;

  const enabled = await getBackgroundNotificationsEnabled();
  if (!enabled) return false;

  const { token, webSession } = await hydrateCredentialsForBackground();
  if (!token && !webSession) return false;

  await ensureAndroidChannel();

  // 1. 优先使用 API v2 检查最新提醒 ID（不会清除网页端未读标记）
  if (token) {
    const result = await v2.notifications.list(1);
    const items = result.items;
    if (items.length === 0) return false;

    const latest = items[0];
    const lastIdRaw = await getPrefItem(STORAGE_KEYS.LAST_NOTIFIED_ID);
    const lastId = lastIdRaw ? Number(lastIdRaw) : 0;

    // 首次仅记录基线 ID，避免把历史提醒全部推送出来
    if (!lastId) {
      await setPrefItem(STORAGE_KEYS.LAST_NOTIFIED_ID, String(latest.id));
      return false;
    }

    const newItems = items.filter((item) => item.id > lastId);
    if (newItems.length === 0) return false;

    await setPrefItem(STORAGE_KEYS.LAST_NOTIFIED_ID, String(latest.id));

    const moderation = await loadModerationSnapshot();
    const visibleNewItems = newItems.filter(
      (item) =>
        !moderation.blockedUsers.has(item.actorUsername.toLowerCase()) &&
        !(item.actorMemberId && moderation.blockedMemberIds.has(item.actorMemberId)) &&
        !(item.topicId && moderation.hiddenTopicIds.has(item.topicId)),
    );
    if (visibleNewItems.length === 0) return false;

    const first = visibleNewItems[0];
    const title =
      visibleNewItems.length === 1
        ? `${first.actorUsername}`
        : `收到 ${visibleNewItems.length} 条 V2EX 新消息`;
    const body =
      visibleNewItems.length === 1
        ? first.payload || first.summary
        : `${first.actorUsername}：${first.payload || first.summary}`;
    const route =
      visibleNewItems.length === 1 && first.topicId ? `/topic/${first.topicId}` : '/notifications';

    await Notifications.scheduleNotificationAsync({
      content: {
        title,
        body,
        sound: true,
        badge: visibleNewItems.length,
        data: { route },
      },
      trigger: null,
    });
    return true;
  }

  // 2. 仅网页登录态：通过 GET / 解析未读提醒数（不访问 /notifications，避免提前清零未读）
  if (webSession) {
    const balance = await web.members.balance();
    const unread = balance?.unreadNotifications ?? 0;
    await syncAppBadgeCount(unread);

    const prevRaw = await getPrefItem(STORAGE_KEYS.LAST_NOTIFIED_UNREAD_COUNT);
    const prevUnread = prevRaw ? Number(prevRaw) : 0;
    await setPrefItem(STORAGE_KEYS.LAST_NOTIFIED_UNREAD_COUNT, String(unread));

    if (unread > prevUnread) {
      await Notifications.scheduleNotificationAsync({
        content: {
          title: 'V2EX 新消息',
          body: `你有 ${unread} 条未读提醒`,
          sound: true,
          badge: unread,
          data: { route: '/notifications' },
        },
        trigger: null,
      });
      return true;
    }
  }

  return false;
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

export async function enableBackgroundNotifications(): Promise<{
  granted: boolean;
  backgroundAvailable: boolean;
}> {
  if (Platform.OS === 'web') {
    return { granted: false, backgroundAvailable: false };
  }

  const currentPerm = await Notifications.getPermissionsAsync();
  let status = currentPerm.status;
  if (status !== 'granted') {
    const requested = await Notifications.requestPermissionsAsync();
    status = requested.status;
  }

  if (status !== 'granted') {
    await setPrefItem(STORAGE_KEYS.BG_NOTIFICATIONS_ENABLED, '0');
    return { granted: false, backgroundAvailable: false };
  }

  await ensureAndroidChannel();
  await setPrefItem(STORAGE_KEYS.BG_NOTIFICATIONS_ENABLED, '1');

  // 初始化基线，避免首次开启把历史消息全部弹出来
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

  let backgroundAvailable = false;
  try {
    const bgStatus = await BackgroundTask.getStatusAsync();
    backgroundAvailable = bgStatus === BackgroundTask.BackgroundTaskStatus.Available;
    if (backgroundAvailable) {
      const isRegistered = await TaskManager.isTaskRegisteredAsync(V2EX_NOTIFICATION_TASK);
      if (!isRegistered) {
        await BackgroundTask.registerTaskAsync(V2EX_NOTIFICATION_TASK, {
          minimumInterval: 15,
        });
      }
    }
  } catch (err) {
    if (__DEV__) {
      console.warn('[BackgroundNotifications] register failed:', err);
    }
  }

  return { granted: true, backgroundAvailable };
}

export async function disableBackgroundNotifications(): Promise<void> {
  await setPrefItem(STORAGE_KEYS.BG_NOTIFICATIONS_ENABLED, '0');
  if (Platform.OS === 'web') return;

  try {
    const isRegistered = await TaskManager.isTaskRegisteredAsync(V2EX_NOTIFICATION_TASK);
    if (isRegistered) {
      await BackgroundTask.unregisterTaskAsync(V2EX_NOTIFICATION_TASK);
    }
  } catch {
    // Ignore unregister errors
  }

  await syncAppBadgeCount(0);
}

export async function clearNotificationTrackingState(): Promise<void> {
  await Promise.all([
    deletePrefItem(STORAGE_KEYS.LAST_NOTIFIED_ID),
    deletePrefItem(STORAGE_KEYS.LAST_NOTIFIED_UNREAD_COUNT),
  ]);
  await syncAppBadgeCount(0);
}

export async function sendTestLocalNotification(): Promise<void> {
  if (Platform.OS === 'web') return;
  await ensureAndroidChannel();
  await Notifications.scheduleNotificationAsync({
    content: {
      title: 'V2Pal 消息通知已开启',
      body: '当后台检测到 V2EX 新消息时，将会通过系统通知提醒你。',
      sound: true,
      data: { route: '/notifications' },
    },
    trigger: null,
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
        if (route === '/notifications') {
          router.navigate('/notifications');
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
