import { onlineManager, useQueryClient } from '@tanstack/react-query';
import * as Linking from 'expo-linking';
import * as Network from 'expo-network';
import { router } from 'expo-router';
import { useCallback, useEffect, useRef } from 'react';
import { AppState, type AppStateStatus } from 'react-native';

import {
  members,
  useMyBalance,
  v2exKeys,
  V2exApiError,
  type BalanceInfo,
  type DailyCheckinStatus,
  type Member,
} from '@/api';
import { sendCheckinSuccessNotification } from '@/services/backgroundNotifications';
import {
  buildCheckinSuccessMessage,
  classifyCheckinError,
  CLOUDFLARE_COOLDOWN_MS,
  completedUtcDayByAccount,
  cooldownUntilByAccount,
  FOREGROUND_FALLBACK_RETRY_MS,
  FOREGROUND_RETRY_DELAYS_MS,
  getInFlightBackgroundCheckin,
  getInFlightCheckin,
  getMsUntilNextUtcRolloverCheck,
  isInUtcRolloverGraceWindow,
  isNetworkOnline,
  isWidgetCheckinUrl,
  lastAuthPromptUtcDayByAccount,
  lastReadOnlySyncAtByAccount,
  markDailyCheckinCompleted,
  resetAutoCheckinSessionState,
  RETRY_COOLDOWN_MS,
  retryCountByAccount,
  setInFlightCheckin,
  syncBackgroundAutoCheckinTask,
  useAutoCheckinPreference,
  type InFlightCheckin,
} from '@/services/checkin/core';
import { useAuth } from '@/store/AuthProvider';
import { getScopedPrefItem, STORAGE_KEYS } from '@/store/storage';
import { useAppTheme } from '@/theme/ThemeProvider';
import { shouldThrottleReadOnlyCheckinSync } from '@/utils/checkinThrottle';
import { getUtcDateKey } from '@/utils/date';
import { toastError, toastInfo, toastSuccess } from '@/utils/toast';
import { isWidgetInstalledAsync, useInstalledWidgets } from '@/widgets/installedWidgets';
import { syncDailyCheckinWidget } from '@/widgets/syncDailyCheckinWidget';
import { DAILY_CHECKIN_WIDGET_NAME } from '@/widgets/types';

const COLD_START_AUTO_CHECKIN_DEFER_MS = 2_500;
let inFlightStatusSync: Promise<void> | null = null;
let hasHandledInitialUrl = false;
let hasCompletedColdStartCheckinDefer = false;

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
  const { dailyCheckin: isDailyCheckinWidgetInstalled } = useInstalledWidgets();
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
      const existing = getInFlightCheckin();
      if (existing && existing.accountKey === targetAccount) {
        return existing;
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
      setInFlightCheckin(entry);

      void promise
        .catch(() => {
          // 错误由调用方按需处理
        })
        .finally(() => {
          if (getInFlightCheckin() === entry) {
            setInFlightCheckin(null);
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
      if (!(await isWidgetInstalledAsync(DAILY_CHECKIN_WIDGET_NAME))) {
        return;
      }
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

      if (inFlightStatusSync || getInFlightCheckin() || getInFlightBackgroundCheckin()) {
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
      if (!(await isWidgetInstalledAsync(DAILY_CHECKIN_WIDGET_NAME))) {
        return;
      }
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
        getInFlightCheckin() ||
        getInFlightBackgroundCheckin() ||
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
      if (!hasCompletedColdStartCheckinDefer) {
        const timer = setTimeout(() => {
          hasCompletedColdStartCheckinDefer = true;
          if (AppState.currentState === 'active') {
            void tryAutoCheckin({ ignoreCooldown: true });
          }
        }, COLD_START_AUTO_CHECKIN_DEFER_MS);
        return () => clearTimeout(timer);
      }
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
    if (!isHydrated || !hasWebSession || !myBalance || !isDailyCheckinWidgetInstalled) {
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
    isDailyCheckinWidgetInstalled,
    isHydrated,
    myBalance,
    queryClient,
    webSession?.username,
  ]);

  const prevDailyCheckinWidgetInstalledRef = useRef(isDailyCheckinWidgetInstalled);
  useEffect(() => {
    const wasInstalled = prevDailyCheckinWidgetInstalledRef.current;
    prevDailyCheckinWidgetInstalledRef.current = isDailyCheckinWidgetInstalled;
    if (
      !wasInstalled &&
      isDailyCheckinWidgetInstalled &&
      isHydrated &&
      isLoaded &&
      hasWebSession &&
      !enabled &&
      AppState.currentState === 'active'
    ) {
      void syncReadOnlyStatusToWidget();
    }
  }, [
    enabled,
    hasWebSession,
    isDailyCheckinWidgetInstalled,
    isHydrated,
    isLoaded,
    syncReadOnlyStatusToWidget,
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
