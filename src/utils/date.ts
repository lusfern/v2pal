/**
 * 返回 UTC 时区下的日期键（YYYY-MM-DD）。
 * V2EX 的每日登录奖励等接口严格按 UTC 00:00 刷新。
 */
export function getUtcDateKey(now = new Date()): string {
  const year = now.getUTCFullYear();
  const month = String(now.getUTCMonth() + 1).padStart(2, '0');
  const day = String(now.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}
