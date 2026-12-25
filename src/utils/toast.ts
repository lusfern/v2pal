import * as Burnt from 'burnt';

import { getRuntimeHapticsEnabled } from '@/utils/haptics';

interface ToastSuccessOptions {
  message?: string;
  /** Optional iOS SF Symbol name for custom icon toast */
  iosIcon?: string;
  /** Custom icon tint color on iOS */
  iosIconColor?: string;
  duration?: number;
}

export function toastSuccess(title: string, options: ToastSuccessOptions = {}): void {
  const { message, iosIcon, iosIconColor, duration = 2 } = options;
  try {
    if (iosIcon) {
      Burnt.toast({
        title,
        message,
        preset: 'custom',
        icon: {
          ios: {
            name: iosIcon,
            color: iosIconColor ?? '#34C759',
          },
        },
        haptic: getRuntimeHapticsEnabled() ? 'success' : 'none',
        from: 'top',
        duration,
      });
    } else {
      Burnt.toast({
        title,
        message,
        preset: 'done',
        haptic: getRuntimeHapticsEnabled() ? 'success' : 'none',
        from: 'top',
        duration,
      });
    }
  } catch {
    // Ignore when native module is unavailable in an older dev build
  }
}

export function toastError(title: string, message?: string, duration?: number): void {
  const textLength = title.length + (message?.length ?? 0);
  const resolvedDuration = duration ?? (textLength > 24 ? 5.5 : 4.5);
  try {
    Burnt.toast({
      title,
      message,
      preset: 'error',
      haptic: getRuntimeHapticsEnabled() ? 'error' : 'none',
      from: 'top',
      duration: resolvedDuration,
    });
  } catch {
    // Ignore when native module is unavailable
  }
}

export function toastInfo(title: string, message?: string, duration?: number): void {
  const resolvedDuration = duration ?? (message ? 3.5 : 2.5);
  try {
    Burnt.toast({
      title,
      message,
      preset: 'none',
      haptic: 'none',
      from: 'top',
      duration: resolvedDuration,
    });
  } catch {
    // Ignore when native module is unavailable
  }
}
