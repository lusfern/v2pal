import type { EchNode } from './request';

export const V2PAL_ECH_REFRESH_TASK = 'v2pal-ech-auto-refresh';
export const ECH_AUTO_REFRESH_INTERVAL_MS = 30 * 60 * 1000;
export const ECH_BACKGROUND_TASK_INTERVAL_MINUTES = 30;
export const ECH_REFRESH_MIN_GAP_MS = 5 * 60 * 1000;

export type EchAutoRefreshAction = 'none' | 'reselect' | 'refresh';

export function decideEchAutoRefreshAction(
  node: EchNode | null | undefined,
  now: number,
  lastAttemptAt = 0,
): EchAutoRefreshAction {
  if (lastAttemptAt > 0 && now >= lastAttemptAt && now - lastAttemptAt < ECH_REFRESH_MIN_GAP_MS) {
    return 'none';
  }
  if (!node?.ip || !node.cache) {
    return 'refresh';
  }
  if (now >= node.cache.expires) {
    return 'refresh';
  }
  const lastRankedAt =
    typeof node.cache.rankedAt === 'number' && node.cache.rankedAt > 0
      ? node.cache.rankedAt
      : node.cache.fetched;
  if (lastRankedAt > now || now - lastRankedAt >= ECH_AUTO_REFRESH_INTERVAL_MS) {
    return 'reselect';
  }
  return 'none';
}
