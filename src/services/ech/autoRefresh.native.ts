import * as BackgroundTask from 'expo-background-task';
import * as TaskManager from 'expo-task-manager';
import { useEffect, useRef, useState } from 'react';
import { AppState, Platform, type AppStateStatus } from 'react-native';

import {
  decideEchAutoRefreshAction,
  ECH_AUTO_REFRESH_INTERVAL_MS,
  ECH_BACKGROUND_TASK_INTERVAL_MINUTES,
  V2PAL_ECH_REFRESH_TASK,
  type EchAutoRefreshAction,
} from './autoRefreshLogic';
import {
  echAvailable,
  echEnabled,
  echStatus,
  hydrateEchFloatingEnabled,
  subscribeEchState,
} from './transport.native';

export {
  decideEchAutoRefreshAction,
  ECH_AUTO_REFRESH_INTERVAL_MS,
  ECH_BACKGROUND_TASK_INTERVAL_MINUTES,
  ECH_REFRESH_MIN_GAP_MS,
  V2PAL_ECH_REFRESH_TASK,
  type EchAutoRefreshAction,
} from './autoRefreshLogic';

const INITIAL_FOREGROUND_CHECK_DELAY_MS = 1_500;

let lastAttemptAt = 0;
let inFlightCheck: Promise<EchAutoRefreshAction> | null = null;

export async function runEchAutoRefreshCheck(): Promise<EchAutoRefreshAction> {
  if (!echAvailable || !echEnabled()) {
    return 'none';
  }
  if (inFlightCheck) {
    return inFlightCheck;
  }

  const task = (async (): Promise<EchAutoRefreshAction> => {
    const current = await echStatus('read').catch(() => null);
    if (!echEnabled()) return 'none';

    const now = Date.now();
    const action = decideEchAutoRefreshAction(current, now, lastAttemptAt);
    if (action === 'none') {
      return 'none';
    }

    lastAttemptAt = now;
    try {
      await echStatus(action);
      return action;
    } catch {
      return 'none';
    }
  })();

  inFlightCheck = task;
  try {
    return await task;
  } finally {
    if (inFlightCheck === task) {
      inFlightCheck = null;
    }
  }
}

export async function syncEchBackgroundRefreshTask(): Promise<boolean> {
  if (Platform.OS === 'web' || !echAvailable) {
    return false;
  }

  try {
    const isRegistered = await TaskManager.isTaskRegisteredAsync(V2PAL_ECH_REFRESH_TASK);
    if (!echEnabled()) {
      if (isRegistered) {
        await BackgroundTask.unregisterTaskAsync(V2PAL_ECH_REFRESH_TASK);
      }
      return false;
    }

    const bgStatus = await BackgroundTask.getStatusAsync();
    const available = bgStatus === BackgroundTask.BackgroundTaskStatus.Available;
    if (available && !isRegistered) {
      await BackgroundTask.registerTaskAsync(V2PAL_ECH_REFRESH_TASK, {
        minimumInterval: ECH_BACKGROUND_TASK_INTERVAL_MINUTES,
      });
    }
    return available;
  } catch {
    return false;
  }
}

if (Platform.OS !== 'web' && !TaskManager.isTaskDefined(V2PAL_ECH_REFRESH_TASK)) {
  TaskManager.defineTask(V2PAL_ECH_REFRESH_TASK, async () => {
    if (!echAvailable || !echEnabled()) {
      return BackgroundTask.BackgroundTaskResult.Success;
    }
    try {
      await hydrateEchFloatingEnabled();
      await runEchAutoRefreshCheck();
      return BackgroundTask.BackgroundTaskResult.Success;
    } catch {
      return BackgroundTask.BackgroundTaskResult.Failed;
    }
  });
}

export function useEchAutoRefresh(enabled = true): void {
  const [echOn, setEchOn] = useState(() => echAvailable && echEnabled());
  const prevAppStateRef = useRef<string | null | undefined>(AppState.currentState);

  useEffect(() => {
    if (!echAvailable) return;
    const sync = () => {
      setEchOn(echEnabled());
    };
    sync();
    return subscribeEchState(sync);
  }, []);

  useEffect(() => {
    if (!echAvailable || !enabled) return;
    void syncEchBackgroundRefreshTask();
  }, [enabled, echOn]);

  useEffect(() => {
    if (!echAvailable || !enabled || !echOn) return;

    const initialTimer = setTimeout(() => {
      if (AppState.currentState === 'active') {
        void runEchAutoRefreshCheck();
      }
    }, INITIAL_FOREGROUND_CHECK_DELAY_MS);

    const intervalId = setInterval(() => {
      if (AppState.currentState === 'active') {
        void runEchAutoRefreshCheck();
      }
    }, ECH_AUTO_REFRESH_INTERVAL_MS);

    prevAppStateRef.current = AppState.currentState;
    const appStateSub = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      const prevState = prevAppStateRef.current;
      prevAppStateRef.current = nextState;
      if (nextState === 'active' && prevState !== 'active') {
        void runEchAutoRefreshCheck();
      }
    });

    return () => {
      clearTimeout(initialTimer);
      clearInterval(intervalId);
      appStateSub.remove();
    };
  }, [enabled, echOn]);
}
