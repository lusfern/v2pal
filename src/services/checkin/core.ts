import * as BackgroundTask from 'expo-background-task';
import * as Linking from 'expo-linking';
import type * as Network from 'expo-network';
import * as TaskManager from 'expo-task-manager';
import { useCallback, useEffect, useState } from 'react';
import { Platform } from 'react-native';

import { members, V2exApiError, type DailyCheckinResult } from '@/api';
import { sendCheckinSuccessNotification } from '@/services/backgroundNotifications';
import { hydrateBackgroundSession } from '@/services/backgroundSession';
import {
  getPrefItem,
  getScopedPrefItem,
  setPrefItem,
  setScopedPrefItem,
  STORAGE_KEYS,
} from '@/store/storage';
import type { ReadOnlySyncRecord } from '@/utils/checkinThrottle';
import { getUtcDateKey } from '@/utils/date';
import { syncDailyCheckinWidget } from '@/widgets/syncDailyCheckinWidget';

export const V2EX_AUTO_CHECKIN_TASK = 'V2EX_BACKGROUND_AUTO_CHECKIN_TASK';

export const RETRY_COOLDOWN_MS = 60 * 1000;
export const CLOUDFLARE_COOLDOWN_MS = 15 * 60 * 1000;
export const FOREGROUND_RETRY_DELAYS_MS = [15_000, 60_000, 5 * 60_000] as const;
export const FOREGROUND_FALLBACK_RETRY_MS = 15 * 60 * 1000;
/**
 * UTC 00:00（北京时间 08:00）后的缓冲分钟数与安全秒数（UTC 00:02:05 / 北京时间 08:02:05）。
 * 防止设备时钟略快于 V2EX 服务器时，在 08:00 刚过拿到上一天的「已签到」结果并误判为新一天已完成。
 */
export const UTC_ROLLOVER_GRACE_MINUTES = 2;
export const UTC_ROLLOVER_SAFETY_SECOND = 5;

type EnabledListener = (enabled: boolean) => void;
export type CheckinErrorKind = 'unauthorized' | 'cloudflare' | 'transient';

export interface InFlightCheckin {
  accountKey: string;
  promise: Promise<DailyCheckinResult>;
  notified: boolean;
}

const enabledListeners = new Set<EnabledListener>();
let cachedEnabled: boolean | null = null;
let inFlightCheckin: InFlightCheckin | null = null;
let inFlightBackgroundCheckin: Promise<boolean> | null = null;

/** 记录每个账号已完成签到确认的 UTC 日期（YYYY-MM-DD） */
export const completedUtcDayByAccount = new Map<string, string>();
/** 记录每个账号的冷却截止时间戳（ms），避免短时间内重复重试 */
export const cooldownUntilByAccount = new Map<string, number>();
/** 记录每个账号当前连续临时失败的重试次数 */
export const retryCountByAccount = new Map<string, number>();
/** 记录每个账号最近一次弹出「网页登录已失效」提示的 UTC 日期（每天至多提醒 1 次） */
export const lastAuthPromptUtcDayByAccount = new Map<string, string>();
/** 记录关闭自动签到时最近一次只读同步 `/mission/daily` 的时间戳与 UTC 日期 */
export const lastReadOnlySyncAtByAccount = new Map<string, ReadOnlySyncRecord>();

export function getInFlightCheckin(): InFlightCheckin | null {
  return inFlightCheckin;
}

export function setInFlightCheckin(entry: InFlightCheckin | null): void {
  inFlightCheckin = entry;
}

export function getInFlightBackgroundCheckin(): Promise<boolean> | null {
  return inFlightBackgroundCheckin;
}

export function isInUtcRolloverGraceWindow(now = new Date()): boolean {
  return now.getUTCHours() === 0 && now.getUTCMinutes() < UTC_ROLLOVER_GRACE_MINUTES;
}

/**
 * 计算距离下一次 UTC 00:02:05（北京时间 08:02:05）检查窗口的毫秒数。
 */
export function getMsUntilNextUtcRolloverCheck(now = new Date()): number {
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  const day = now.getUTCDate();
  const todayTarget = Date.UTC(
    year,
    month,
    day,
    0,
    UTC_ROLLOVER_GRACE_MINUTES,
    UTC_ROLLOVER_SAFETY_SECOND,
  );
  const nowMs = now.getTime();
  if (nowMs < todayTarget) {
    return Math.max(1_000, todayTarget - nowMs);
  }
  const nextTarget = Date.UTC(
    year,
    month,
    day + 1,
    0,
    UTC_ROLLOVER_GRACE_MINUTES,
    UTC_ROLLOVER_SAFETY_SECOND,
  );
  return Math.max(1_000, nextTarget - nowMs);
}

export function classifyCheckinError(err: unknown): CheckinErrorKind {
  if (err instanceof V2exApiError) {
    if (err.code === 'UNAUTHORIZED') {
      return 'unauthorized';
    }
    if (err.status === 403) {
      return 'cloudflare';
    }
  }
  return 'transient';
}

export function isNetworkOnline(state: Network.NetworkState): boolean {
  if (!state.isConnected) return false;
  // Android expo-network derives isInternetReachable from NET_CAPABILITY_VALIDATED
  // (Google generate_204 probe), which is false on mainland China networks without a proxy.
  if (Platform.OS === 'android') return true;
  return state.isInternetReachable !== false;
}

function notifyEnabledListeners(enabled: boolean): void {
  cachedEnabled = enabled;
  for (const listener of enabledListeners) {
    listener(enabled);
  }
}

/** 判断深链 URL 是否为小组件触发的「立即签到」动作（如 v2pal://?checkin=1） */
export function isWidgetCheckinUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  try {
    const parsed = Linking.parse(url);
    const flag = parsed.queryParams?.checkin;
    if (Array.isArray(flag)) {
      return flag.some((v) => v === '1' || v === 'true');
    }
    return flag === '1' || flag === 'true';
  } catch {
    return /[?&]checkin=(1|true)(?:&|$)/i.test(url);
  }
}

/** 读取自动签到开关（默认开启，仅显式保存为 '0' 时关闭） */
export async function getAutoCheckinEnabled(): Promise<boolean> {
  const saved = await getPrefItem(STORAGE_KEYS.AUTO_CHECKIN_ENABLED);
  const enabled = saved !== '0';
  cachedEnabled = enabled;
  return enabled;
}

/** 更新自动签到开关并持久化 */
export async function setAutoCheckinEnabled(enabled: boolean): Promise<void> {
  notifyEnabledListeners(enabled);
  await setPrefItem(STORAGE_KEYS.AUTO_CHECKIN_ENABLED, enabled ? '1' : '0');
}

/** 标记当前账号在当前 UTC 日期已完成签到（内存 + 持久化） */
export function markDailyCheckinCompleted(
  accountKey: string,
  options?: { alreadyCheckedIn?: boolean; now?: Date },
): void {
  if (!accountKey || accountKey === 'guest') return;
  const now = options?.now ?? new Date();
  // 在 UTC 00:00 ~ 00:02 边界窗口内如果只读到「已签到」，暂不锁死新一天，避免设备时钟偏快导致漏签
  if (options?.alreadyCheckedIn && isInUtcRolloverGraceWindow(now)) {
    cooldownUntilByAccount.set(accountKey, now.getTime() + RETRY_COOLDOWN_MS);
    return;
  }
  const utcDay = getUtcDateKey(now);
  completedUtcDayByAccount.set(accountKey, utcDay);
  cooldownUntilByAccount.delete(accountKey);
  retryCountByAccount.delete(accountKey);
  void setScopedPrefItem(STORAGE_KEYS.AUTO_CHECKIN_LAST_UTC_DATE, accountKey, utcDay);
}

/** 退出登录或切换账号时清理内存中的签到状态 */
export function resetAutoCheckinSessionState(accountKey?: string): void {
  if (accountKey) {
    completedUtcDayByAccount.delete(accountKey);
    cooldownUntilByAccount.delete(accountKey);
    retryCountByAccount.delete(accountKey);
    lastAuthPromptUtcDayByAccount.delete(accountKey);
    lastReadOnlySyncAtByAccount.delete(accountKey);
  } else {
    completedUtcDayByAccount.clear();
    cooldownUntilByAccount.clear();
    retryCountByAccount.clear();
    lastAuthPromptUtcDayByAccount.clear();
    lastReadOnlySyncAtByAccount.clear();
  }
}

/** 按自动签到开关与网页登录态同步注册或注销系统后台任务 */
export async function syncBackgroundAutoCheckinTask(shouldEnable: boolean): Promise<void> {
  if (Platform.OS === 'web') return;

  try {
    const isRegistered = await TaskManager.isTaskRegisteredAsync(V2EX_AUTO_CHECKIN_TASK);
    if (!shouldEnable) {
      if (isRegistered) {
        await BackgroundTask.unregisterTaskAsync(V2EX_AUTO_CHECKIN_TASK);
      }
      return;
    }

    const bgStatus = await BackgroundTask.getStatusAsync();
    if (bgStatus !== BackgroundTask.BackgroundTaskStatus.Available) {
      return;
    }

    if (!isRegistered) {
      await BackgroundTask.registerTaskAsync(V2EX_AUTO_CHECKIN_TASK, {
        minimumInterval: 15,
      });
    }
  } catch (err) {
    if (__DEV__) {
      console.warn('[AutoCheckin] sync background task failed:', err);
    }
  }
}

/**
 * 供后台任务执行的自动签到入口：
 * - 当日已完成时立即返回 false（0 网络请求）；
 * - 否则尝试执行签到并同步结果到本地标记与桌面小组件。
 */
export async function runBackgroundAutoCheckin(): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  if (inFlightBackgroundCheckin) {
    return inFlightBackgroundCheckin;
  }

  const task = (async () => {
    const enabled = await getAutoCheckinEnabled();
    if (!enabled) {
      void syncBackgroundAutoCheckinTask(false);
      return false;
    }

    const { webSession, accountKey, webSessionReadFailed } = await hydrateBackgroundSession();
    if (!webSession?.username || accountKey === 'guest') {
      if (webSessionReadFailed) {
        return false;
      }
      syncDailyCheckinWidget({ status: 'logged_out' });
      void syncBackgroundAutoCheckinTask(false);
      return false;
    }

    const utcDay = getUtcDateKey();
    if (completedUtcDayByAccount.get(accountKey) === utcDay) {
      return false;
    }

    const persistedUtcDay = await getScopedPrefItem(
      STORAGE_KEYS.AUTO_CHECKIN_LAST_UTC_DATE,
      accountKey,
    );
    if (persistedUtcDay === utcDay) {
      completedUtcDayByAccount.set(accountKey, utcDay);
      return false;
    }

    if (inFlightCheckin) {
      return false;
    }

    const result = await members.checkin();
    const finishedAt = new Date();
    markDailyCheckinCompleted(accountKey, {
      alreadyCheckedIn: result.alreadyCheckedIn,
      now: finishedAt,
    });

    syncDailyCheckinWidget({
      status: result.checkedIn ? 'checked_in' : 'not_checked_in',
      streakDays: result.streakDays,
      amount: result.amount > 0 ? result.amount : undefined,
      balance: result.balance,
      username: webSession.username,
      avatarUrl: webSession.avatar,
    });

    const newlyCheckedIn = !result.alreadyCheckedIn && result.checkedIn;
    if (newlyCheckedIn) {
      await sendCheckinSuccessNotification(result).catch(() => {
        // Best-effort local notification
      });
    }

    return newlyCheckedIn;
  })();

  inFlightBackgroundCheckin = task;
  try {
    return await task;
  } finally {
    if (inFlightBackgroundCheckin === task) {
      inFlightBackgroundCheckin = null;
    }
  }
}

if (Platform.OS !== 'web' && !TaskManager.isTaskDefined(V2EX_AUTO_CHECKIN_TASK)) {
  TaskManager.defineTask(V2EX_AUTO_CHECKIN_TASK, async () => {
    try {
      await runBackgroundAutoCheckin();
      return BackgroundTask.BackgroundTaskResult.Success;
    } catch (err) {
      const kind = classifyCheckinError(err);
      if (kind === 'unauthorized') {
        syncDailyCheckinWidget({ status: 'logged_out' });
        return BackgroundTask.BackgroundTaskResult.Success;
      }
      if (kind === 'cloudflare') {
        return BackgroundTask.BackgroundTaskResult.Success;
      }
      if (__DEV__) {
        console.warn('[AutoCheckin] background task failed:', err);
      }
      return BackgroundTask.BackgroundTaskResult.Failed;
    }
  });
}

/** 在设置页或全局 Hook 中响应式读写「自动签到」偏好 */
export function useAutoCheckinPreference(): {
  enabled: boolean;
  isLoaded: boolean;
  setEnabled: (nextValue: boolean) => Promise<void>;
} {
  const [enabled, setEnabledState] = useState<boolean>(() => cachedEnabled ?? true);
  const [isLoaded, setIsLoaded] = useState<boolean>(() => cachedEnabled !== null);

  useEffect(() => {
    let active = true;
    const listener: EnabledListener = (next) => {
      setEnabledState(next);
      setIsLoaded(true);
    };
    enabledListeners.add(listener);

    void getAutoCheckinEnabled().then((val) => {
      if (!active) return;
      setEnabledState(val);
      setIsLoaded(true);
    });

    return () => {
      active = false;
      enabledListeners.delete(listener);
    };
  }, []);

  const setEnabled = useCallback(async (nextValue: boolean) => {
    await setAutoCheckinEnabled(nextValue);
  }, []);

  return { enabled, isLoaded, setEnabled };
}

export function buildCheckinSuccessMessage(result: DailyCheckinResult): string {
  const parts: string[] = [];
  if (result.amount > 0) {
    parts.push(`已领取 ${result.amount} 铜币`);
  }
  if (result.streakDays) {
    parts.push(`已连续登录 ${result.streakDays} 天`);
  }
  return parts.length > 0 ? parts.join(' · ') : '今日登录奖励已领取';
}
