/**
 * 从未知异常中提取可展示的错误提示文案。
 */
export function getErrorMessage(err: unknown, fallback = '请稍后重试'): string {
  return err instanceof Error ? err.message : fallback;
}
