import type { EchAutoRefreshAction } from './autoRefreshLogic';

export {
  decideEchAutoRefreshAction,
  ECH_AUTO_REFRESH_INTERVAL_MS,
  ECH_BACKGROUND_TASK_INTERVAL_MINUTES,
  ECH_REFRESH_MIN_GAP_MS,
  V2PAL_ECH_REFRESH_TASK,
  type EchAutoRefreshAction,
} from './autoRefreshLogic';

export async function runEchAutoRefreshCheck(): Promise<EchAutoRefreshAction> {
  return 'none';
}

export async function syncEchBackgroundRefreshTask(): Promise<boolean> {
  return false;
}

export function useEchAutoRefresh(_enabled = true): void {}
