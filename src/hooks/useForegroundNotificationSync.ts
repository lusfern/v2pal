import { useQueryClient } from '@tanstack/react-query';
import { useSegments } from 'expo-router';
import { useCallback, useEffect, useRef } from 'react';
import { AppState, type AppStateStatus, Platform } from 'react-native';

import { useMyBalance, v2exKeys } from '@/api';
import { withRequestDebugSource } from '@/api/requestDebugLogger';
import {
  checkV2Notifications,
  clearTokenUnreadCount,
  handleWebUnreadCount,
  hasMessageNotificationsEnabled,
  useNotificationPreferences,
} from '@/services/backgroundNotifications';
import { useAuth } from '@/store/AuthProvider';

/** 前台轮询新消息间隔：2 分钟 */
const FOREGROUND_POLL_INTERVAL_MS = 2 * 60 * 1000;
/** 从后台切回前台的最小防抖间隔：30 秒 */
const FOREGROUND_RESUME_MIN_GAP_MS = 30 * 1000;
/** 冷启动 / 登录完成后的首次检查延迟，避免与首页首屏请求争抢带宽 */
const INITIAL_CHECK_DELAY_MS = 1_500;

/**
 * 前台消息与未读数同步 Hook：
 * - App 从后台切回前台（距上次检查 >= 30s）立即检查未读与新回复/新收藏；
 * - 处于前台时每 2 分钟轮询一次：
 *   - 具备网页会话时复用 useMyBalance（GET /mission/daily，2 分钟轮询）更新未读红点，仅网页登录态顺带触发未读提醒；
 *   - 具备 API v2 Token 时检查 v2.notifications.list(1)，精确按新回复/新收藏开关弹出本地通知，并为纯 Token 模式维护未读角标；
 * - 用户正在浏览「消息」Tab 时不弹出重复横幅，切回前台改为直接刷新提醒列表。
 */
export function isNotificationsRouteSegments(segments: readonly string[]): boolean {
  return (
    segments[1] === '(tabs)' &&
    ((segments[2] === '(notifications)' &&
      (!segments[3] || segments[3] === 'notifications')) ||
      segments[3] === 'tab-notifications')
  );
}

export function useForegroundNotificationSync(): void {
  const { isHydrated, isAuthenticated, hasToken, hasWebSession, accountKey } = useAuth();
  const { preferences: notifyPrefs, isLoaded: prefsLoaded } = useNotificationPreferences();
  const { data: myBalance } = useMyBalance();
  const queryClient = useQueryClient();
  const segments: readonly string[] = useSegments();

  const messageNotifyEnabled = hasMessageNotificationsEnabled(notifyPrefs);
  const isOnNotificationsScreen = isNotificationsRouteSegments(segments);

  const prevAppStateRef = useRef<string | null | undefined>(AppState.currentState);
  const lastResumeCheckAtRef = useRef<number>(0);

  const latestRef = useRef({
    isHydrated,
    isAuthenticated,
    hasToken,
    hasWebSession,
    prefsLoaded,
    messageNotifyEnabled,
    isOnNotificationsScreen,
  });

  useEffect(() => {
    latestRef.current = {
      isHydrated,
      isAuthenticated,
      hasToken,
      hasWebSession,
      prefsLoaded,
      messageNotifyEnabled,
      isOnNotificationsScreen,
    };
  }, [
    hasToken,
    hasWebSession,
    isAuthenticated,
    isHydrated,
    isOnNotificationsScreen,
    messageNotifyEnabled,
    prefsLoaded,
  ]);

  // 账号切换或退出登录时重置纯 Token 未读计数与切回节流记录
  useEffect(() => {
    clearTokenUnreadCount();
    lastResumeCheckAtRef.current = 0;
  }, [accountKey, isAuthenticated]);

  const runV2ForegroundCheck = useCallback(async () => {
    if (Platform.OS === 'web') return;
    if (AppState.currentState !== 'active') return;

    const state = latestRef.current;
    if (!state.isHydrated || !state.prefsLoaded || !state.hasToken) return;

    const shouldTrackTokenUnread = !state.hasWebSession;
    if (!state.messageNotifyEnabled && !shouldTrackTokenUnread) return;

    try {
      const outcome = await withRequestDebugSource('ForegroundNotify', () =>
        checkV2Notifications({
          skipHydrate: true,
          suppressNotification: state.isOnNotificationsScreen || !state.messageNotifyEnabled,
          trackTokenUnread: shouldTrackTokenUnread,
        }),
      );
      if (outcome.hasNewItems) {
        void queryClient.invalidateQueries({ queryKey: v2exKeys.notifications() });
      }
    } catch {
      // Best-effort foreground notification polling
    }
  }, [queryClient]);

  // 仅网页登录态：直接复用 useMyBalance（2 分钟轮询 + 切回刷新）结果，0 额外请求
  useEffect(() => {
    if (Platform.OS === 'web') return;
    if (!isHydrated || !prefsLoaded || !hasWebSession || hasToken) return;
    if (!messageNotifyEnabled || !myBalance) return;

    void handleWebUnreadCount(myBalance.unreadNotifications ?? 0, {
      suppressNotification: isOnNotificationsScreen,
    });
  }, [
    hasToken,
    hasWebSession,
    isHydrated,
    isOnNotificationsScreen,
    messageNotifyEnabled,
    myBalance,
    prefsLoaded,
  ]);

  // 具备 API v2 Token：前台 2 分钟定时检查（混合模式仅在开启消息通知时运行；纯 Token 模式始终维护未读红点）
  useEffect(() => {
    if (Platform.OS === 'web') return;
    if (!isHydrated || !prefsLoaded || !hasToken) return;
    if (!messageNotifyEnabled && hasWebSession) return;

    const initialTimer = setTimeout(() => {
      void runV2ForegroundCheck();
    }, INITIAL_CHECK_DELAY_MS);

    const intervalId = setInterval(() => {
      void runV2ForegroundCheck();
    }, FOREGROUND_POLL_INTERVAL_MS);

    return () => {
      clearTimeout(initialTimer);
      clearInterval(intervalId);
    };
  }, [
    hasToken,
    hasWebSession,
    isHydrated,
    messageNotifyEnabled,
    prefsLoaded,
    runV2ForegroundCheck,
  ]);

  // App 从后台切回前台时立即检查（带 30 秒防抖）
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      const prevState = prevAppStateRef.current;
      prevAppStateRef.current = nextState;

      if (prevState === 'active' || nextState !== 'active') return;

      const state = latestRef.current;
      if (!state.isHydrated || !state.isAuthenticated) return;

      const now = Date.now();
      if (now - lastResumeCheckAtRef.current < FOREGROUND_RESUME_MIN_GAP_MS) {
        return;
      }
      lastResumeCheckAtRef.current = now;

      if (state.isOnNotificationsScreen) {
        void queryClient.invalidateQueries({ queryKey: v2exKeys.notifications() });
      }

      if (state.hasWebSession) {
        void queryClient.invalidateQueries({ queryKey: v2exKeys.balance() });
      }

      if (state.hasToken && (state.messageNotifyEnabled || !state.hasWebSession)) {
        void runV2ForegroundCheck();
      }
    });

    return () => {
      subscription.remove();
    };
  }, [queryClient, runV2ForegroundCheck]);
}
