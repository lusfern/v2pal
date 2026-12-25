import * as ExpoHaptics from 'expo-haptics';

export {
  AndroidHaptics,
  ImpactFeedbackStyle,
  NotificationFeedbackType,
} from 'expo-haptics';

let runtimeHapticsEnabled = true;

export function parseHapticsEnabled(raw: string | null | undefined): boolean {
  return raw !== '0';
}

export function setRuntimeHapticsEnabled(enabled: boolean): void {
  runtimeHapticsEnabled = enabled;
}

export function getRuntimeHapticsEnabled(): boolean {
  return runtimeHapticsEnabled;
}

export function selectionAsync(): Promise<void> {
  if (!runtimeHapticsEnabled) return Promise.resolve();
  return ExpoHaptics.selectionAsync();
}

export function impactAsync(
  style: ExpoHaptics.ImpactFeedbackStyle = ExpoHaptics.ImpactFeedbackStyle.Medium,
): Promise<void> {
  if (!runtimeHapticsEnabled) return Promise.resolve();
  return ExpoHaptics.impactAsync(style);
}

export function notificationAsync(
  type: ExpoHaptics.NotificationFeedbackType = ExpoHaptics.NotificationFeedbackType.Success,
): Promise<void> {
  if (!runtimeHapticsEnabled) return Promise.resolve();
  return ExpoHaptics.notificationAsync(type);
}

export function performAndroidHapticsAsync(type: ExpoHaptics.AndroidHaptics): Promise<void> {
  if (!runtimeHapticsEnabled) return Promise.resolve();
  return ExpoHaptics.performAndroidHapticsAsync(type);
}
