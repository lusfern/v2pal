export const READ_ONLY_STATUS_SYNC_THROTTLE_MS = 12 * 60 * 1000;

export interface ReadOnlySyncRecord {
  at: number;
  utcDay: string;
}

/**
 * 关闭自动签到时对 `/mission/daily` 的前台/网络只读同步做同日节流：
 * 一旦进入新的 UTC 日期（北京时间 08:00 后），立即失效上日节流以保证小组件及时翻转为新一天状态。
 */
export function shouldThrottleReadOnlyCheckinSync(
  lastSync: ReadOnlySyncRecord | undefined,
  nowMs: number,
  currentUtcDay: string,
  throttleMs = READ_ONLY_STATUS_SYNC_THROTTLE_MS,
): boolean {
  if (!lastSync || lastSync.utcDay !== currentUtcDay) {
    return false;
  }
  return nowMs - lastSync.at < throttleMs;
}
