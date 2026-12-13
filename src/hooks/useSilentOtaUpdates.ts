import { useSegments } from 'expo-router';
import * as Updates from 'expo-updates';
import { useEffect, useRef } from 'react';
import { AppState, type AppStateStatus, Platform } from 'react-native';

import {
  checkAndFetchSilentOtaUpdate,
  isOtaAutoReloadBlocked,
  reloadToApplyUpdate,
  shouldAutoReloadOtaUpdate,
  shouldRunSilentOtaCheck,
} from '@/services/appUpdates';

/**
 * 热更新前台静默策略 Hook：
 * 1. 从后台切回前台且距离上次检查 >= 30 分钟时，双端静默检查并后台下载新补丁（不弹窗、不打断）；
 * 2. 若补丁已就绪，且 App 离开后台 >= 2 小时后回到「首页」根路由（无分屏详情/弹窗/编辑页），触发无感重载生效。
 */
export function useSilentOtaUpdates(): void {
  const segments = useSegments();
  const {
    isUpdatePending,
    isChecking,
    isDownloading,
    isRestarting,
    isStartupProcedureRunning,
    lastCheckForUpdateTimeSinceRestart,
  } = Updates.useUpdates();

  const backgroundedAtRef = useRef<number | null>(null);
  const lastCheckAtRef = useRef<number>(0);
  const localPendingRef = useRef(false);
  const inFlightCheckRef = useRef(false);
  const hasTriggeredReloadRef = useRef(false);

  const lastCheckAtMs = lastCheckForUpdateTimeSinceRestart?.getTime() ?? 0;

  const latestRef = useRef({
    segments,
    isUpdatePending,
    isChecking,
    isDownloading,
    isRestarting,
    isStartupProcedureRunning,
    lastCheckAtMs,
  });

  useEffect(() => {
    latestRef.current = {
      segments,
      isUpdatePending,
      isChecking,
      isDownloading,
      isRestarting,
      isStartupProcedureRunning,
      lastCheckAtMs,
    };
  }, [
    isChecking,
    isDownloading,
    isRestarting,
    isStartupProcedureRunning,
    isUpdatePending,
    lastCheckAtMs,
    segments,
  ]);

  useEffect(() => {
    if (Platform.OS === 'web' || __DEV__ || !Updates.isEnabled) {
      return;
    }

    if (lastCheckAtRef.current === 0) {
      lastCheckAtRef.current = Date.now();
    }

    const subscription = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      if (nextState === 'background') {
        if (backgroundedAtRef.current === null) {
          backgroundedAtRef.current = Date.now();
        }
        return;
      }

      if (nextState !== 'active' || backgroundedAtRef.current === null) {
        return;
      }

      const now = Date.now();
      const backgroundDurationMs = now - backgroundedAtRef.current;
      backgroundedAtRef.current = null;

      const state = latestRef.current;
      const pending = state.isUpdatePending || localPendingRef.current;

      if (
        shouldAutoReloadOtaUpdate({
          isUpdatePending: pending,
          backgroundDurationMs,
          segments: state.segments,
          isReloadBlocked: isOtaAutoReloadBlocked(),
          isRestarting: state.isRestarting,
          hasTriggeredReload: hasTriggeredReloadRef.current,
        })
      ) {
        hasTriggeredReloadRef.current = true;
        void reloadToApplyUpdate().catch(() => {
          hasTriggeredReloadRef.current = false;
        });
        return;
      }

      const effectiveLastCheckAt = Math.max(lastCheckAtRef.current, state.lastCheckAtMs);
      const isBusy =
        inFlightCheckRef.current ||
        state.isChecking ||
        state.isDownloading ||
        state.isRestarting ||
        state.isStartupProcedureRunning;

      if (
        !shouldRunSilentOtaCheck({
          now,
          lastCheckAt: effectiveLastCheckAt,
          isUpdatePending: pending,
          isBusy,
        })
      ) {
        return;
      }

      inFlightCheckRef.current = true;
      lastCheckAtRef.current = now;

      void checkAndFetchSilentOtaUpdate()
        .then((downloaded) => {
          if (downloaded) {
            localPendingRef.current = true;
          }
        })
        .catch(() => {
          // Best-effort silent OTA check; ignore network/service failures
        })
        .finally(() => {
          inFlightCheckRef.current = false;
        });
    });

    return () => {
      subscription.remove();
    };
  }, []);
}
