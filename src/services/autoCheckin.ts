import { onlineManager, useQueryClient } from '@tanstack/react-query';
import * as BackgroundTask from 'expo-background-task';
import * as Linking from 'expo-linking';
import * as Network from 'expo-network';
import { router } from 'expo-router';
import * as TaskManager from 'expo-task-manager';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, type AppStateStatus, Platform } from 'react-native';

import {
  configureApiClient,
  DEFAULT_API_HOST,
  members,
  useMyBalance,
  v2exKeys,
  V2exApiError,
  type BalanceInfo,
  type DailyCheckinResult,
  type DailyCheckinStatus,
  type Member,
  type WebSession,
} from '@/api';
import { sendCheckinSuccessNotification } from '@/services/backgroundNotifications';
import { useAuth } from '@/store/AuthProvider';
import {
  getPrefItem,
  getScopedPrefItem,
  getSecureItem,
  setPrefItem,
  setScopedPrefItem,
  STORAGE_KEYS,
} from '@/store/storage';
import { useAppTheme } from '@/theme/ThemeProvider';
import {
  shouldThrottleReadOnlyCheckinSync,
  type ReadOnlySyncRecord,
} from '@/utils/checkinThrottle';
import { toastError, toastInfo, toastSuccess } from '@/utils/toast';
import { syncDailyCheckinWidget } from '@/widgets/syncDailyCheckinWidget';

export const V2EX_AUTO_CHECKIN_TASK = 'V2EX_BACKGROUND_AUTO_CHECKIN_TASK';

const RETRY_COOLDOWN_MS = 60 * 1000;
const CLOUDFLARE_COOLDOWN_MS = 15 * 60 * 1000;
const FOREGROUND_RETRY_DELAYS_MS = [15_000, 60_000, 5 * 60_000] as const;
const FOREGROUND_FALLBACK_RETRY_MS = 15 * 60 * 1000;
/**
 * UTC 00:00（北京时间 08:00）后的缓冲分钟数与安全秒数（UTC 00:02:05 / 北京时间 08:02:05）。
 * 防止设备时钟略快于 V2EX 服务器时，在 08:00 刚过拿到上一天的「已签到」结果并误判为新一天已完成。
 */
const UTC_ROLLOVER_GRACE_MINUTES = 2;
const UTC_ROLLOVER_SAFETY_SECOND = 5;

type EnabledListener = (enabled: boolean) => void;
type CheckinErrorKind = 'unauthorized' | 'cloudflare' | 'transient';

interface InFlightCheckin {
  accountKey: string;
  promise: Promise<DailyCheckinResult>;
  notified: boolean;
}

const enabledListeners = new Set<EnabledListener>();
let cachedEnabled: boolean | null = null;
let inFlightCheckin: InFlightCheckin | null = null;
let inFlightStatusSync: Promise<void> | null = null;
let inFlightBackgroundCheckin: Promise<boolean> | null = null;
let hasHandledInitialUrl = false;

/** 记录每个账号已完成签到确认的 UTC 日期（YYYY-MM-DD） */
const completedUtcDayByAccount = new Map<string, string>();
/** 记录每个账号的冷却截止时间戳（ms），避免短时间内重复重试 */
const cooldownUntilByAccount = new Map<string, number>();
/** 记录每个账号当前连续临时失败的重试次数 */
const retryCountByAccount = new Map<string, number>();
/** 记录每个账号最近一次弹出「网页登录已失效」提示的 UTC 日期（每天至多提醒 1 次） */
const lastAuthPromptUtcDayByAccount = new Map<string, string>();
/** 记录关闭自动签到时最近一次只读同步 `/mission/daily` 的时间戳与 UTC 日期 */
const lastReadOnlySyncAtByAccount = new Map<string, ReadOnlySyncRecord>();

/**
 * V2EX 官方的每日登录奖励严格按 UTC 时区计算（UTC 00:00，即北京时间每日 08:00 后刷新）。
 */
function getUtcDateKey(now = new Date()): string {
  const year = now.getUTCFullYear();
  const month = String(now.getUTCMonth() + 1).padStart(2, '0');
  const day = String(now.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function isInUtcRolloverGraceWindow(now = new Date()): boolean {
  return now.getUTCHours() === 0 && now.getUTCMinutes() < UTC_ROLLOVER_GRACE_MINUTES;
}

/**
 * 计算距离下一次 UTC 00:02:05（北京时间 08:02:05）检查窗口的毫秒数：
 * - 若当前处于 UTC 00:00:00 ~ 00:02:04，返回到当天 00:02:05 的延迟，用于边界窗口结束后自动复查；
 * - 否则返回到次日 00:02:05 的延迟，用于长期停留在前台时自动跨天补签。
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

function classifyCheckinError(err: unknown): CheckinErrorKind {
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

function isNetworkOnline(state: Network.NetworkState): boolean {
  return Boolean(state.isConnected) && state.isInternetReachable !== false;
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

/** 在后台任务无 React 上下文的环境下水合认证信息与网页 Cookie */
async function hydrateWebSessionForBackground(): Promise<{
  token: string | null;
  webSession: WebSession | null;
  accountKey: string;
}> {
  const [savedToken, savedAccountsRaw, savedWebJson] = await Promise.all([
    getSecureItem(STORAGE_KEYS.TOKEN),
    getSecureItem(STORAGE_KEYS.SAVED_TOKEN_ACCOUNTS),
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

  let activeTokenUsername: string | undefined;
  if (savedToken && savedAccountsRaw) {
    try {
      const parsedAccounts = JSON.parse(savedAccountsRaw) as unknown;
      if (Array.isArray(parsedAccounts)) {
        const matched = parsedAccounts.find((item): item is { token: string; username: string } =>
          Boolean(
            item &&
            typeof item === 'object' &&
            (item as { token?: unknown }).token === savedToken &&
            typeof (item as { username?: unknown }).username === 'string',
          ),
        );
        activeTokenUsername = matched?.username;
      }
    } catch {
      activeTokenUsername = undefined;
    }
  }

  const activeUsername = activeTokenUsername ?? webSession?.username;
  const accountKey = activeUsername ? `user:${activeUsername.toLowerCase()}` : 'guest';

  configureApiClient({
    token: savedToken,
    webSession,
    host: DEFAULT_API_HOST,
  });

  return { token: savedToken, webSession, accountKey };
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

    const { webSession, accountKey } = await hydrateWebSessionForBackground();
    if (!webSession?.username || accountKey === 'guest') {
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

function buildCheckinSuccessMessage(result: DailyCheckinResult): string {
  const parts: string[] = [];
  if (result.amount > 0) {
    parts.push(`已领取 ${result.amount} 铜币`);
  }
  if (result.streakDays) {
    parts.push(`已连续登录 ${result.streakDays} 天`);
  }
  return parts.length > 0 ? parts.join(' · ') : '今日登录奖励已领取';
}

function navigateToHomeForWidgetCheckin(): void {
  try {
    if (router.canDismiss()) {
      router.dismissAll();
    }
    router.navigate('/');
  } catch {
    // Expo Router 自身也会响应 v2pal://?checkin=1 跳转至首页
  }
}

/**
 * 全局自动签到与签到小组件同步 Hook：
 * - 严格按 V2EX 官方 UTC 日期（UTC 00:00 / 北京时间 08:00 刷新）判断当日是否需要签到；
 * - 开启自动签到时：在冷启动、刚登录、开启开关、UTC 跨天（前台定点 08:02:05 定时器）、后台系统唤醒、切回前台、网络恢复时自动签到；
 * - 当日已签时 0 轮询，仅预约下一次 UTC 00:02:05 检查；临时失败采用 15s -> 60s -> 5m 指数退避 + 15m 未签兜底；401/403 停止无效重试；
 * - 关闭自动签到时：只读同步当前签到状态到桌面小组件，不替用户签到；
 * - 监听小组件点击深链 `v2pal://?checkin=1`：跳转首页并无视开关立即执行签到操作；
 * - 所有签到结果实时同步到 React Query 缓存与桌面小组件（iOS 附带次日 08:00 自动翻转 timeline）。
 */
export function useAutoCheckin(): void {
  const { isHydrated, hasWebSession, webSession, accountKey } = useAuth();
  const { enabled, isLoaded } = useAutoCheckinPreference();
  const { data: myBalance } = useMyBalance();
  const { colors } = useAppTheme();
  const queryClient = useQueryClient();

  const latestRef = useRef({
    isHydrated,
    hasWebSession,
    username: webSession?.username,
    avatarUrl: webSession?.avatar,
    balance: myBalance ?? null,
    accountKey,
    enabled,
    isLoaded,
    successColor: colors.success,
  });

  useEffect(() => {
    latestRef.current = {
      isHydrated,
      hasWebSession,
      username: webSession?.username,
      avatarUrl: webSession?.avatar,
      balance: myBalance ?? null,
      accountKey,
      enabled,
      isLoaded,
      successColor: colors.success,
    };
  }, [
    accountKey,
    colors.success,
    enabled,
    hasWebSession,
    isHydrated,
    isLoaded,
    myBalance,
    webSession?.avatar,
    webSession?.username,
  ]);

  const getLatestAvatarUrl = useCallback(
    () => queryClient.getQueryData<Member>(v2exKeys.me())?.avatar ?? latestRef.current.avatarUrl,
    [queryClient],
  );

  const getLatestBalance = useCallback(
    () =>
      queryClient.getQueryData<BalanceInfo | null>(v2exKeys.balance()) ?? latestRef.current.balance,
    [queryClient],
  );

  const prevAppStateRef = useRef<string | null | undefined>(AppState.currentState);
  const wasOnlineRef = useRef<boolean>(onlineManager.isOnline());
  const pendingWidgetCheckinRef = useRef(false);
  const scheduledTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tryAutoCheckinRef = useRef<
    ((options?: { ignoreCooldown?: boolean }) => Promise<void>) | null
  >(null);

  const clearScheduledTimer = useCallback(() => {
    if (scheduledTimerRef.current !== null) {
      clearTimeout(scheduledTimerRef.current);
      scheduledTimerRef.current = null;
    }
  }, []);

  const scheduleForegroundCheck = useCallback(
    (delayMs: number, ignoreCooldown: boolean) => {
      clearScheduledTimer();
      const state = latestRef.current;
      if (
        AppState.currentState !== 'active' ||
        !state.isHydrated ||
        !state.isLoaded ||
        !state.enabled ||
        !state.hasWebSession
      ) {
        return;
      }

      const safeDelay = Math.max(1_000, Math.round(delayMs));
      scheduledTimerRef.current = setTimeout(() => {
        scheduledTimerRef.current = null;
        if (AppState.currentState === 'active') {
          void tryAutoCheckinRef.current?.({ ignoreCooldown });
        }
      }, safeDelay);
    },
    [clearScheduledTimer],
  );

  /** 启动或复用同一账号的在途签到请求，避免自动签到与小组件点击并发重复签到 */
  const runSharedCheckin = useCallback(
    (targetAccount: string): InFlightCheckin => {
      if (inFlightCheckin && inFlightCheckin.accountKey === targetAccount) {
        return inFlightCheckin;
      }

      const promise = members.checkin().then((result) => {
        const current = latestRef.current;
        if (current.hasWebSession && current.accountKey === targetAccount) {
          const finishedAt = new Date();
          markDailyCheckinCompleted(targetAccount, {
            alreadyCheckedIn: result.alreadyCheckedIn,
            now: finishedAt,
          });

          queryClient.setQueryData<DailyCheckinStatus | null>(v2exKeys.checkinStatus(), (prev) => ({
            checkedIn: result.checkedIn,
            streakDays: result.streakDays ?? prev?.streakDays,
          }));

          if (result.balance) {
            queryClient.setQueryData(v2exKeys.balance(), result.balance);
          } else if (!result.alreadyCheckedIn) {
            void queryClient.invalidateQueries({ queryKey: v2exKeys.balance() });
          }

          syncDailyCheckinWidget({
            status: result.checkedIn ? 'checked_in' : 'not_checked_in',
            streakDays: result.streakDays,
            amount: result.amount > 0 ? result.amount : undefined,
            balance: result.balance ?? getLatestBalance(),
            username: current.username,
            avatarUrl: getLatestAvatarUrl(),
          });
        }
        return result;
      });

      const entry: InFlightCheckin = {
        accountKey: targetAccount,
        promise,
        notified: false,
      };
      inFlightCheckin = entry;

      void promise
        .catch(() => {
          // 错误由调用方按需处理
        })
        .finally(() => {
          if (inFlightCheckin === entry) {
            inFlightCheckin = null;
          }
        });

      return entry;
    },
    [getLatestAvatarUrl, getLatestBalance, queryClient],
  );

  /** 当用户关闭自动签到时，只读同步当前状态到桌面小组件 */
  const syncReadOnlyStatusToWidget = useCallback(
    async (options?: { ignoreCooldown?: boolean }) => {
      const state = latestRef.current;
      if (!state.isHydrated || !state.isLoaded || state.enabled || !state.hasWebSession) {
        return;
      }
      if (!state.accountKey || state.accountKey === 'guest') {
        return;
      }

      const targetAccount = state.accountKey;
      const utcDay = getUtcDateKey();

      if (completedUtcDayByAccount.get(targetAccount) === utcDay) {
        const cached = queryClient.getQueryData<DailyCheckinStatus | null>(
          v2exKeys.checkinStatus(),
        );
        syncDailyCheckinWidget({
          status: 'checked_in',
          streakDays: cached?.streakDays,
          balance: getLatestBalance(),
          username: state.username,
          avatarUrl: getLatestAvatarUrl(),
        });
        return;
      }

      if (!options?.ignoreCooldown) {
        const cooldownUntil = cooldownUntilByAccount.get(targetAccount);
        if (cooldownUntil && Date.now() < cooldownUntil) {
          return;
        }
        const lastSync = lastReadOnlySyncAtByAccount.get(targetAccount);
        if (shouldThrottleReadOnlyCheckinSync(lastSync, Date.now(), utcDay)) {
          return;
        }
      }

      if (inFlightStatusSync || inFlightCheckin || inFlightBackgroundCheckin) {
        return;
      }

      const task = (async () => {
        try {
          const persistedUtcDay = await getScopedPrefItem(
            STORAGE_KEYS.AUTO_CHECKIN_LAST_UTC_DATE,
            targetAccount,
          );
          if (persistedUtcDay === utcDay) {
            completedUtcDayByAccount.set(targetAccount, utcDay);
            const cached = queryClient.getQueryData<DailyCheckinStatus | null>(
              v2exKeys.checkinStatus(),
            );
            syncDailyCheckinWidget({
              status: 'checked_in',
              streakDays: cached?.streakDays,
              balance: getLatestBalance(),
              username: latestRef.current.username,
              avatarUrl: getLatestAvatarUrl(),
            });
            return;
          }

          const status = await members.checkinStatus();
          const current = latestRef.current;
          if (!current.hasWebSession || current.accountKey !== targetAccount || !status) {
            return;
          }

          const nowAfterFetch = new Date();
          if (!isInUtcRolloverGraceWindow(nowAfterFetch)) {
            lastReadOnlySyncAtByAccount.set(targetAccount, {
              at: nowAfterFetch.getTime(),
              utcDay: getUtcDateKey(nowAfterFetch),
            });
          }
          queryClient.setQueryData<DailyCheckinStatus | null>(v2exKeys.checkinStatus(), status);

          if (status.checkedIn) {
            markDailyCheckinCompleted(targetAccount, { alreadyCheckedIn: true });
            syncDailyCheckinWidget({
              status: 'checked_in',
              streakDays: status.streakDays,
              balance: getLatestBalance(),
              username: current.username,
              avatarUrl: getLatestAvatarUrl(),
            });
          } else {
            syncDailyCheckinWidget({
              status: 'not_checked_in',
              streakDays: status.streakDays,
              balance: getLatestBalance(),
              username: current.username,
              avatarUrl: getLatestAvatarUrl(),
            });
          }
        } catch (err) {
          cooldownUntilByAccount.set(targetAccount, Date.now() + RETRY_COOLDOWN_MS);
          if (err instanceof V2exApiError && err.code === 'UNAUTHORIZED') {
            syncDailyCheckinWidget({ status: 'logged_out' });
          }
        }
      })();

      inFlightStatusSync = task;
      try {
        await task;
      } finally {
        if (inFlightStatusSync === task) {
          inFlightStatusSync = null;
        }
      }
    },
    [getLatestAvatarUrl, getLatestBalance, queryClient],
  );

  /** 自动签到流程（受设置开关、UTC 日期去重、失败退避冷却与跨天定时约束） */
  const tryAutoCheckin = useCallback(
    async (options?: { ignoreCooldown?: boolean }) => {
      if (AppState.currentState !== 'active') {
        return;
      }

      const state = latestRef.current;
      if (!state.isHydrated || !state.isLoaded || !state.hasWebSession) {
        clearScheduledTimer();
        return;
      }
      if (!state.enabled) {
        clearScheduledTimer();
        await syncReadOnlyStatusToWidget(options);
        return;
      }
      if (!state.accountKey || state.accountKey === 'guest') {
        clearScheduledTimer();
        return;
      }

      const targetAccount = state.accountKey;
      const utcDay = getUtcDateKey();

      if (completedUtcDayByAccount.get(targetAccount) === utcDay) {
        retryCountByAccount.delete(targetAccount);
        const cached = queryClient.getQueryData<DailyCheckinStatus | null>(
          v2exKeys.checkinStatus(),
        );
        syncDailyCheckinWidget({
          status: 'checked_in',
          streakDays: cached?.streakDays,
          balance: getLatestBalance(),
          username: state.username,
          avatarUrl: getLatestAvatarUrl(),
        });
        scheduleForegroundCheck(getMsUntilNextUtcRolloverCheck(), true);
        return;
      }

      const nowMs = Date.now();
      const cooldownUntil = cooldownUntilByAccount.get(targetAccount);
      if (!options?.ignoreCooldown && cooldownUntil && nowMs < cooldownUntil) {
        if (scheduledTimerRef.current === null) {
          scheduleForegroundCheck(cooldownUntil - nowMs, true);
        }
        return;
      }

      if (
        inFlightCheckin ||
        inFlightBackgroundCheckin ||
        queryClient.isMutating({ mutationKey: ['dailyCheckin'] }) > 0
      ) {
        return;
      }

      try {
        const persistedUtcDay = await getScopedPrefItem(
          STORAGE_KEYS.AUTO_CHECKIN_LAST_UTC_DATE,
          targetAccount,
        );
        if (persistedUtcDay === utcDay) {
          completedUtcDayByAccount.set(targetAccount, utcDay);
          retryCountByAccount.delete(targetAccount);
          const cached = queryClient.getQueryData<DailyCheckinStatus | null>(
            v2exKeys.checkinStatus(),
          );
          if (!cached?.checkedIn) {
            queryClient.setQueryData<DailyCheckinStatus | null>(
              v2exKeys.checkinStatus(),
              (prev) => ({
                checkedIn: true,
                streakDays: prev?.streakDays,
              }),
            );
          }
          syncDailyCheckinWidget({
            status: 'checked_in',
            streakDays: cached?.streakDays,
            balance: getLatestBalance(),
            username: latestRef.current.username,
            avatarUrl: getLatestAvatarUrl(),
          });
          scheduleForegroundCheck(getMsUntilNextUtcRolloverCheck(), true);
          return;
        }

        const beforeReq = latestRef.current;
        if (
          !beforeReq.enabled ||
          !beforeReq.hasWebSession ||
          beforeReq.accountKey !== targetAccount
        ) {
          return;
        }

        const flight = runSharedCheckin(targetAccount);
        const result = await flight.promise;

        const current = latestRef.current;
        if (!current.hasWebSession || current.accountKey !== targetAccount) {
          return;
        }

        const finishedAt = new Date();
        // 正常完成时预约次日 UTC 00:02:05；若在 08:00~08:02 边界窗口内命中昨日已签，则自动预约今日 08:02:05 复查
        scheduleForegroundCheck(getMsUntilNextUtcRolloverCheck(finishedAt), true);

        if (!result.alreadyCheckedIn && result.checkedIn && !flight.notified) {
          flight.notified = true;
          const sentSystemNotification = await sendCheckinSuccessNotification(result).catch(
            () => false,
          );
          if (!sentSystemNotification && AppState.currentState === 'active') {
            toastSuccess('自动签到成功', {
              message: buildCheckinSuccessMessage(result),
              iosIcon: 'checkmark.circle.fill',
              iosIconColor: current.successColor,
            });
          }
        }
      } catch (err) {
        const kind = classifyCheckinError(err);
        const nowAfterErr = Date.now();
        const current = latestRef.current;

        if (kind === 'unauthorized') {
          clearScheduledTimer();
          retryCountByAccount.delete(targetAccount);
          cooldownUntilByAccount.set(targetAccount, nowAfterErr + CLOUDFLARE_COOLDOWN_MS);
          syncDailyCheckinWidget({ status: 'logged_out' });

          const todayUtc = getUtcDateKey();
          if (
            AppState.currentState === 'active' &&
            current.hasWebSession &&
            current.accountKey === targetAccount &&
            lastAuthPromptUtcDayByAccount.get(targetAccount) !== todayUtc
          ) {
            lastAuthPromptUtcDayByAccount.set(targetAccount, todayUtc);
            toastInfo('网页登录已失效', '自动签到已暂停，请重新完成网页登录');
          }
          return;
        }

        if (kind === 'cloudflare') {
          clearScheduledTimer();
          cooldownUntilByAccount.set(targetAccount, nowAfterErr + CLOUDFLARE_COOLDOWN_MS);
          return;
        }

        const attempt = retryCountByAccount.get(targetAccount) ?? 0;
        retryCountByAccount.set(targetAccount, attempt + 1);
        const retryDelayMs =
          attempt < FOREGROUND_RETRY_DELAYS_MS.length
            ? FOREGROUND_RETRY_DELAYS_MS[attempt]
            : FOREGROUND_FALLBACK_RETRY_MS;
        cooldownUntilByAccount.set(targetAccount, nowAfterErr + retryDelayMs);
        scheduleForegroundCheck(retryDelayMs, true);
      }
    },
    [
      clearScheduledTimer,
      getLatestAvatarUrl,
      getLatestBalance,
      queryClient,
      runSharedCheckin,
      scheduleForegroundCheck,
      syncReadOnlyStatusToWidget,
    ],
  );

  useEffect(() => {
    tryAutoCheckinRef.current = tryAutoCheckin;
  }, [tryAutoCheckin]);

  /** 由桌面小组件点击「未签到」触发：进入首页后立即执行签到（无视自动签到开关与本地日期缓存） */
  const runExplicitWidgetCheckin = useCallback(async () => {
    const state = latestRef.current;
    if (!state.isHydrated) {
      return;
    }

    if (!state.hasWebSession || !state.accountKey || state.accountKey === 'guest') {
      syncDailyCheckinWidget({ status: 'logged_out' });
      toastInfo('需要网页登录', '每日签到依赖 V2EX 网页会话，请先完成网页登录');
      return;
    }

    const targetAccount = state.accountKey;
    try {
      const flight = runSharedCheckin(targetAccount);
      const result = await flight.promise;

      const current = latestRef.current;
      if (!current.hasWebSession || current.accountKey !== targetAccount) {
        return;
      }

      if (current.enabled) {
        scheduleForegroundCheck(getMsUntilNextUtcRolloverCheck(), true);
      }

      if (flight.notified) {
        return;
      }
      flight.notified = true;

      if (result.alreadyCheckedIn) {
        toastInfo(
          '今日已签到',
          result.streakDays ? `已连续登录 ${result.streakDays} 天` : '今日登录奖励已领取',
        );
        return;
      }

      toastSuccess('签到成功', {
        message: buildCheckinSuccessMessage(result),
        iosIcon: 'checkmark.circle.fill',
        iosIconColor: current.successColor,
      });
    } catch (err) {
      cooldownUntilByAccount.set(targetAccount, Date.now() + RETRY_COOLDOWN_MS);
      if (err instanceof V2exApiError && err.code === 'UNAUTHORIZED') {
        syncDailyCheckinWidget({ status: 'logged_out' });
      }
      toastError('签到失败', err instanceof Error ? err.message : '请稍后重试');
    }
  }, [runSharedCheckin, scheduleForegroundCheck]);

  // 监听桌面小组件深链（v2pal://?checkin=1）：冷启动 & 热启动均支持
  useEffect(() => {
    const handleIncomingUrl = (url: string | null | undefined) => {
      if (!isWidgetCheckinUrl(url)) return;
      navigateToHomeForWidgetCheckin();
      if (latestRef.current.isHydrated) {
        void runExplicitWidgetCheckin();
      } else {
        pendingWidgetCheckinRef.current = true;
      }
    };

    if (!hasHandledInitialUrl) {
      hasHandledInitialUrl = true;
      void Linking.getInitialURL()
        .then((initialUrl) => {
          handleIncomingUrl(initialUrl);
        })
        .catch(() => {
          // 忽略获取初始 URL 异常
        });
    }

    const sub = Linking.addEventListener('url', (event) => {
      handleIncomingUrl(event.url);
    });

    return () => {
      sub.remove();
    };
  }, [runExplicitWidgetCheckin]);

  // AuthProvider 完成水合后立即消费待执行的小组件签到动作
  useEffect(() => {
    if (!isHydrated || !pendingWidgetCheckinRef.current) {
      return;
    }
    pendingWidgetCheckinRef.current = false;
    void runExplicitWidgetCheckin();
  }, [isHydrated, runExplicitWidgetCheckin]);

  // 按自动签到开关与网页登录态同步后台系统任务注册状态
  useEffect(() => {
    if (!isHydrated || !isLoaded) {
      return;
    }
    void syncBackgroundAutoCheckinTask(enabled && hasWebSession);
  }, [isHydrated, isLoaded, enabled, hasWebSession]);

  // 冷启动、刚登录、开启/关闭开关时同步签到状态或执行自动签到
  useEffect(() => {
    if (!isHydrated || !isLoaded) {
      return;
    }
    if (!hasWebSession || !enabled) {
      clearScheduledTimer();
    }
    if (!hasWebSession) {
      return;
    }
    if (AppState.currentState === 'active') {
      void tryAutoCheckin({ ignoreCooldown: true });
    }
  }, [
    isHydrated,
    isLoaded,
    enabled,
    hasWebSession,
    accountKey,
    tryAutoCheckin,
    clearScheduledTimer,
  ]);

  // 余额更新后同步刷新小组件上的金/银/铜币显示（不触发额外签到请求）
  useEffect(() => {
    if (!isHydrated || !hasWebSession || !myBalance) {
      return;
    }
    const cachedStatus = queryClient.getQueryData<DailyCheckinStatus | null>(
      v2exKeys.checkinStatus(),
    );
    const isCompletedToday = completedUtcDayByAccount.get(accountKey) === getUtcDateKey();
    if (!cachedStatus && !isCompletedToday) {
      return;
    }
    const checkedIn = Boolean(cachedStatus?.checkedIn || isCompletedToday);
    syncDailyCheckinWidget({
      status: checkedIn ? 'checked_in' : 'not_checked_in',
      streakDays: cachedStatus?.streakDays,
      balance: myBalance,
      username: webSession?.username,
      avatarUrl: getLatestAvatarUrl(),
    });
  }, [
    accountKey,
    getLatestAvatarUrl,
    hasWebSession,
    isHydrated,
    myBalance,
    queryClient,
    webSession?.username,
  ]);

  // 未登录网页会话 / 退出登录时清理会话签到状态并同步小组件为「未登录」
  useEffect(() => {
    if (isHydrated && !hasWebSession) {
      clearScheduledTimer();
      resetAutoCheckinSessionState();
      syncDailyCheckinWidget({ status: 'logged_out' });
    }
  }, [clearScheduledTimer, isHydrated, hasWebSession]);

  // 切离前台暂停定时器；切回前台、或断网恢复时补签 / 刷新状态
  useEffect(() => {
    const appStateSub = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      const prevState = prevAppStateRef.current;
      prevAppStateRef.current = nextState;
      if (nextState !== 'active') {
        clearScheduledTimer();
        return;
      }
      if (prevState !== 'active') {
        void tryAutoCheckin();
      }
    });

    const networkSub = Network.addNetworkStateListener((netState) => {
      const wasOnline = wasOnlineRef.current;
      const nextOnline = isNetworkOnline(netState);
      wasOnlineRef.current = nextOnline;
      if (!wasOnline && nextOnline && AppState.currentState === 'active') {
        const currentAccount = latestRef.current.accountKey;
        if (currentAccount && currentAccount !== 'guest') {
          cooldownUntilByAccount.delete(currentAccount);
          retryCountByAccount.delete(currentAccount);
        }
        void tryAutoCheckin({ ignoreCooldown: true });
      }
    });

    return () => {
      clearScheduledTimer();
      appStateSub.remove();
      networkSub.remove();
    };
  }, [clearScheduledTimer, tryAutoCheckin]);
}
