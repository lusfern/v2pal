export const DEFAULT_QUIET_START_MINUTES = 23 * 60;
export const DEFAULT_QUIET_END_MINUTES = 8 * 60;

export interface QuietHoursSettings {
  enabled: boolean;
  startMinutes: number;
  endMinutes: number;
}

export const DEFAULT_QUIET_HOURS_SETTINGS: QuietHoursSettings = {
  enabled: true,
  startMinutes: DEFAULT_QUIET_START_MINUTES,
  endMinutes: DEFAULT_QUIET_END_MINUTES,
};

export function normalizeMinutesOfDay(value: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  const truncated = Math.trunc(value);
  if (truncated < 0 || truncated > 1439) return fallback;
  return truncated;
}

export function parseQuietMinutes(raw: string | null, fallback: number): number {
  if (raw === null || raw.trim() === '') return fallback;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 1439) {
    return fallback;
  }
  return parsed;
}

export function formatMinutesOfDay(minutes: number): string {
  const safe = normalizeMinutesOfDay(minutes, 0);
  const hour = String(Math.floor(safe / 60)).padStart(2, '0');
  const minute = String(safe % 60).padStart(2, '0');
  return `${hour}:${minute}`;
}

export function formatQuietRange(startMinutes: number, endMinutes: number): string {
  const start = normalizeMinutesOfDay(startMinutes, DEFAULT_QUIET_START_MINUTES);
  const end = normalizeMinutesOfDay(endMinutes, DEFAULT_QUIET_END_MINUTES);
  const startText = formatMinutesOfDay(start);
  const endText = formatMinutesOfDay(end);
  return start > end ? `${startText} - 次日 ${endText}` : `${startText} - ${endText}`;
}

export function isInQuietHours(now: Date, settings: QuietHoursSettings): boolean {
  if (!settings.enabled) return false;
  const start = normalizeMinutesOfDay(settings.startMinutes, DEFAULT_QUIET_START_MINUTES);
  const end = normalizeMinutesOfDay(settings.endMinutes, DEFAULT_QUIET_END_MINUTES);
  if (start === end) return false;

  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  if (start < end) {
    return nowMinutes >= start && nowMinutes < end;
  }
  return nowMinutes >= start || nowMinutes < end;
}
