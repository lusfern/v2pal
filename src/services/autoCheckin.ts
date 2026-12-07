import { useQueryClient } from '@tanstack/react-query';
import * as Network from 'expo-network';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, type AppStateStatus } from 'react-native';

import {
  members,
  v2exKeys,
  V2exApiError,
  type DailyCheckinStatus,
} from '@/api';
import { useAuth } from '@/store/AuthProvider';
import {
  getPrefItem,
  getScopedPrefItem,
  setPrefItem,
  setScopedPrefItem,
  STORAGE_KEYS,
} from '@/store/storage';
import { useAppTheme } from '@/theme/ThemeProvider';
import { toastSuccess } from '@/utils/toast';

const RETRY_COOLDOWN_MS = 60 * 1000;
/**
 * UTC 00:00（北京时间 08:00）后的缓冲分钟数。
 * 防止设备时钟略快于 V2EX 服务器时，在 08:00 刚过拿到上一天的「已签到」结果并误判为新一天已完成。
 */
const UTC_ROLLOVER_GRACE_MINUTES = 2;

type EnabledListener = (enabled: boolean) => void;

const enabledListeners = new Set<EnabledListener>();
let cachedEnabled: boolean | null = null;
let inFlightCheckin: Promise<void> | null = null;

/** 记录每个账号已完成签到确认的 UTC 日期（YYYY-MM-DD） */
const completedUtcDayByAccount = new Map<string, string>();
/** 记录每个账号上次失败或边界待复查时间，避免短时间内重复重试 */
const lastCooldownAtByAccount = new Map<string, number>();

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

function isNetworkOnline(state: Network.NetworkState): boolean {
  return Boolean(state.isConnected) && state.isInternetReachable !== false;
}

function notifyEnabledListeners(enabled: boolean): void {
  cachedEnabled = enabled;
  for (const listener of enabledListeners) {
    listener(enabled);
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
    lastCooldownAtByAccount.set(accountKey, now.getTime());
    return;
  }
  const utcDay = getUtcDateKey(now);
  completedUtcDayByAccount.set(accountKey, utcDay);
  lastCooldownAtByAccount.delete(accountKey);
  void setScopedPrefItem(STORAGE_KEYS.AUTO_CHECKIN_LAST_UTC_DATE, accountKey, utcDay);
}

/** 退出登录时清理内存中的签到状态 */
export function resetAutoCheckinSessionState(accountKey?: string): void {
  if (accountKey) {
    completedUtcDayByAccount.delete(accountKey);
    lastCooldownAtByAccount.delete(accountKey);
  } else {
    completedUtcDayByAccount.clear();
    lastCooldownAtByAccount.clear();
  }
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

/**
 * 全局自动签到 Hook：
 * - 严格按 V2EX 官方 UTC 日期（UTC 00:00 / 北京时间 08:00 刷新）判断当日是否需要签到；
 * - 仅在已登录网页会话且开启开关时，于冷启动、刚登录、开启开关、UTC 跨天切回前台、网络恢复时触发；
 * - 今日已签或网络异常静默处理，仅在本次真正成功领取奖励时弹出成功提示；
 * - 签到成功后同步更新 React Query 的签到状态与余额缓存。
 */
export function useAutoCheckin(): void {
  const { isHydrated, hasWebSession, accountKey } = useAuth();
  const { enabled, isLoaded } = useAutoCheckinPreference();
  const { colors } = useAppTheme();
  const queryClient = useQueryClient();

  const latestRef = useRef({
    isHydrated,
    hasWebSession,
    accountKey,
    enabled,
    isLoaded,
    successColor: colors.success,
  });
  latestRef.current = {
    isHydrated,
    hasWebSession,
    accountKey,
    enabled,
    isLoaded,
    successColor: colors.success,
  };

  const prevAppStateRef = useRef<string | null | undefined>(AppState.currentState);

  const tryAutoCheckin = useCallback(
    async (options?: { ignoreCooldown?: boolean }) => {
      const state = latestRef.current;
      if (!state.isHydrated || !state.isLoaded || !state.enabled || !state.hasWebSession) {
        return;
      }
      if (!state.accountKey || state.accountKey === 'guest') {
        return;
      }

      const targetAccount = state.accountKey;
      const utcDay = getUtcDateKey();

      if (completedUtcDayByAccount.get(targetAccount) === utcDay) {
        return;
      }

      if (!options?.ignoreCooldown) {
        const lastCooldownAt = lastCooldownAtByAccount.get(targetAccount);
        if (lastCooldownAt && Date.now() - lastCooldownAt < RETRY_COOLDOWN_MS) {
          return;
        }
      }

      if (inFlightCheckin || queryClient.isMutating({ mutationKey: ['dailyCheckin'] }) > 0) {
        return;
      }

      const task = (async () => {
        try {
          // 冷启动时先检查持久化的 UTC 签到日期，同一 UTC 日内不重复发请求
          const persistedUtcDay = await getScopedPrefItem(
            STORAGE_KEYS.AUTO_CHECKIN_LAST_UTC_DATE,
            targetAccount,
          );
          if (persistedUtcDay === utcDay) {
            completedUtcDayByAccount.set(targetAccount, utcDay);
            return;
          }

          // 读取本地存储期间若登录态或开关发生变化则中止
          const beforeReq = latestRef.current;
          if (!beforeReq.enabled || !beforeReq.hasWebSession || beforeReq.accountKey !== targetAccount) {
            return;
          }

          const result = await members.checkin();

          // 请求期间若用户已退出登录或切换账号，丢弃结果，避免污染缓存
          const current = latestRef.current;
          if (!current.hasWebSession || current.accountKey !== targetAccount) {
            return;
          }

          const finishedAt = new Date();
          markDailyCheckinCompleted(targetAccount, {
            alreadyCheckedIn: result.alreadyCheckedIn,
            now: finishedAt,
          });

          queryClient.setQueryData<DailyCheckinStatus | null>(
            v2exKeys.checkinStatus(),
            (prev) => ({
              checkedIn: result.checkedIn,
              streakDays: result.streakDays ?? prev?.streakDays,
            }),
          );

          if (result.balance) {
            queryClient.setQueryData(v2exKeys.balance(), result.balance);
          } else if (!result.alreadyCheckedIn) {
            void queryClient.invalidateQueries({ queryKey: v2exKeys.balance() });
          }

          if (!result.alreadyCheckedIn && result.checkedIn) {
            const parts: string[] = [];
            if (result.amount > 0) {
              parts.push(`已领取 ${result.amount} 铜币`);
            }
            if (result.streakDays) {
              parts.push(`已连续登录 ${result.streakDays} 天`);
            }
            toastSuccess('自动签到成功', {
              message: parts.length > 0 ? parts.join(' · ') : '今日登录奖励已领取',
              iosIcon: 'checkmark.circle.fill',
              iosIconColor: current.successColor,
            });
          }
        } catch (err) {
          // 自动签到静默失败，不打扰正常阅读；记录失败时间用于冷却防刷
          lastCooldownAtByAccount.set(targetAccount, Date.now());
          if (err instanceof V2exApiError && err.code === 'UNAUTHORIZED') {
            return;
          }
        }
      })();

      inFlightCheckin = task;
      try {
        await task;
      } finally {
        if (inFlightCheckin === task) {
          inFlightCheckin = null;
        }
      }
    },
    [queryClient],
  );

  // 冷启动、刚登录、开启自动签到开关时立即尝试
  useEffect(() => {
    if (!isHydrated || !isLoaded || !enabled || !hasWebSession) {
      return;
    }
    void tryAutoCheckin({ ignoreCooldown: true });
  }, [isHydrated, isLoaded, enabled, hasWebSession, accountKey, tryAutoCheckin]);

  // 退出登录时清理会话内的签到状态
  useEffect(() => {
    if (isHydrated && !hasWebSession) {
      resetAutoCheckinSessionState();
    }
  }, [isHydrated, hasWebSession]);

  // UTC 跨天从后台切回前台、或断网恢复时补签
  useEffect(() => {
    const appStateSub = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      const prevState = prevAppStateRef.current;
      prevAppStateRef.current = nextState;
      if (prevState !== 'active' && nextState === 'active') {
        void tryAutoCheckin();
      }
    });

    const networkSub = Network.addNetworkStateListener((netState) => {
      if (isNetworkOnline(netState) && AppState.currentState === 'active') {
        void tryAutoCheckin({ ignoreCooldown: true });
      }
    });

    return () => {
      appStateSub.remove();
      networkSub.remove();
    };
  }, [tryAutoCheckin]);
}
