export {
  getAutoCheckinEnabled,
  getMsUntilNextUtcRolloverCheck,
  isWidgetCheckinUrl,
  markDailyCheckinCompleted,
  resetAutoCheckinSessionState,
  runBackgroundAutoCheckin,
  setAutoCheckinEnabled,
  syncBackgroundAutoCheckinTask,
  useAutoCheckinPreference,
  V2EX_AUTO_CHECKIN_TASK,
} from '@/services/checkin/core';
export { useAutoCheckin } from '@/services/checkin/useAutoCheckin';
