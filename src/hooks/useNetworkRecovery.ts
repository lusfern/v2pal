import { focusManager, onlineManager, useQueryClient, type Query } from '@tanstack/react-query';
import * as Network from 'expo-network';
import { useEffect, useRef } from 'react';
import { AppState, Platform, type AppStateStatus } from 'react-native';

import { V2exApiError } from '@/api';

export function isNetworkOnline(state: Network.NetworkState): boolean {
  if (!state.isConnected) return false;
  // Android expo-network derives isInternetReachable from NET_CAPABILITY_VALIDATED
  // (Google generate_204 probe), which is false on mainland China networks without a proxy
  // even when direct/ECH connections work normally.
  if (Platform.OS === 'android') return true;
  return state.isInternetReachable !== false;
}

let onlineListenerRegistered = false;
let currentNetworkType: Network.NetworkStateType | undefined;

export function isCellularNetwork(): boolean {
  return currentNetworkType === Network.NetworkStateType.CELLULAR;
}

/**
 * 将 expo-network 接入 TanStack Query 的 onlineManager：
 * - 断网时查询会自动暂停（paused），避免无意义报错；
 * - 网络恢复（含首次安装授予无线数据权限、信号/Wi-Fi 恢复）时，
 *   TanStack Query 会自动恢复暂停的请求并触发 refetchOnReconnect。
 */
export function ensureNetworkOnlineListener(): void {
  if (onlineListenerRegistered) return;
  onlineListenerRegistered = true;

  onlineManager.setEventListener((setOnline) => {
    void Network.getNetworkStateAsync()
      .then((state) => {
        currentNetworkType = state.type;
        setOnline(isNetworkOnline(state));
      })
      .catch(() => {
        // 获取失败时保持默认在线状态，避免误拦截请求
      });

    const subscription = Network.addNetworkStateListener((state) => {
      currentNetworkType = state.type;
      setOnline(isNetworkOnline(state));
    });

    return () => {
      subscription.remove();
    };
  });
}

ensureNetworkOnlineListener();

/**
 * 判断某个查询是否属于可自动恢复的失败状态。
 * 排除 401/403 鉴权错误与 429 频率限制，避免无意义重试；
 * 正在请求中的查询也跳过，避免与 onlineManager 的自动重连重复并发。
 */
function isRecoverableFailedQuery(query: Query): boolean {
  if (query.state.status !== 'error') return false;
  if (query.state.fetchStatus === 'fetching') return false;

  const error = query.state.error;
  if (error instanceof V2exApiError) {
    if (error.code === 'UNAUTHORIZED' || error.code === 'RATE_LIMITED') {
      return false;
    }
  }
  return true;
}

const FOLLOW_UP_DELAYS_MS = [500, 1500];

/**
 * 结合 expo-network 与 AppState 保障网络恢复后的自动重拉：
 * 1. expo-network 监听底层网络状态变化（iOS NWPathMonitor / Android ConnectivityManager），
 *    在网络连通时重拉因网络错误失败的活跃查询；
 * 2. iOS 首次安装「允许使用无线数据」系统弹窗关闭时，AppState 从 inactive 回到 active，
 *    同步一次最新网络状态并补查尚未恢复的失败查询，避免弹窗期间已失败的首页请求停滞。
 */
export function useNetworkRecovery(): void {
  const queryClient = useQueryClient();
  const prevAppStateRef = useRef<string | null | undefined>(AppState.currentState);

  useEffect(() => {
    focusManager.setFocused(AppState.currentState === 'active');
    const timers = new Set<ReturnType<typeof setTimeout>>();

    const clearTimers = () => {
      for (const timer of timers) {
        clearTimeout(timer);
      }
      timers.clear();
    };

    const refetchFailedActiveQueries = () => {
      void queryClient.refetchQueries({
        type: 'active',
        predicate: isRecoverableFailedQuery,
      });
    };

    const scheduleRecovery = () => {
      clearTimers();
      refetchFailedActiveQueries();

      for (const delay of FOLLOW_UP_DELAYS_MS) {
        const timer = setTimeout(() => {
          timers.delete(timer);
          if (AppState.currentState === 'active' && onlineManager.isOnline()) {
            refetchFailedActiveQueries();
          }
        }, delay);
        timers.add(timer);
      }
    };

    const networkSubscription = Network.addNetworkStateListener((state) => {
      if (isNetworkOnline(state)) {
        scheduleRecovery();
      }
    });

    const appStateSubscription = AppState.addEventListener(
      'change',
      (nextState: AppStateStatus) => {
        focusManager.setFocused(nextState === 'active');
        const prevState = prevAppStateRef.current;
        prevAppStateRef.current = nextState;

        if (prevState !== 'active' && nextState === 'active') {
          void Network.getNetworkStateAsync()
            .then((state) => {
              currentNetworkType = state.type;
              const online = isNetworkOnline(state);
              onlineManager.setOnline(online);
              if (online) {
                scheduleRecovery();
              }
            })
            .catch(() => {
              scheduleRecovery();
            });
        } else if (nextState !== 'active') {
          clearTimers();
        }
      },
    );

    return () => {
      clearTimers();
      networkSubscription.remove();
      appStateSubscription.remove();
    };
  }, [queryClient]);
}
