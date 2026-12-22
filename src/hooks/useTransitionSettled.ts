import { useNavigation } from 'expo-router';
import { useEffect, useState } from 'react';

export interface TransitionNavigationLike {
  addListener?: (
    event: string,
    callback: (event: { data?: { closing?: boolean } }) => void,
  ) => () => void;
}

export interface ScheduleTransitionSettledOptions {
  navigation?: TransitionNavigationLike | null;
  fallbackDelayMs?: number;
  extraDelayMs?: number;
  onSettled: () => void;
}

const DEFAULT_FALLBACK_DELAY_MS = 480;

/**
 * 订阅当前页面的 `transitionEnd`（忽略 `closing: true` 的退出转场），并附带兜底超时，
 * 在页面入场动画完全结束后再触发 `onSettled`（可选追加 `extraDelayMs` 用于多组件错峰挂载）。
 */
export function scheduleTransitionSettled({
  navigation,
  fallbackDelayMs = DEFAULT_FALLBACK_DELAY_MS,
  extraDelayMs = 0,
  onSettled,
}: ScheduleTransitionSettledOptions): () => void {
  let cancelled = false;
  let triggered = false;
  let rafId: number | null = null;
  let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
  let extraTimer: ReturnType<typeof setTimeout> | null = null;

  const clearTimers = () => {
    if (rafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (fallbackTimer !== null) {
      clearTimeout(fallbackTimer);
      fallbackTimer = null;
    }
    if (extraTimer !== null) {
      clearTimeout(extraTimer);
      extraTimer = null;
    }
  };

  const commit = () => {
    if (cancelled) return;
    onSettled();
  };

  const trigger = () => {
    if (cancelled || triggered) return;
    triggered = true;
    if (rafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (fallbackTimer !== null) {
      clearTimeout(fallbackTimer);
      fallbackTimer = null;
    }
    if (extraDelayMs > 0) {
      extraTimer = setTimeout(() => {
        extraTimer = null;
        commit();
      }, extraDelayMs);
      return;
    }
    if (typeof requestAnimationFrame === 'function') {
      rafId = requestAnimationFrame(() => {
        rafId = null;
        commit();
      });
    } else {
      commit();
    }
  };

  const unsubscribe =
    navigation?.addListener?.('transitionEnd', (event) => {
      if (event?.data?.closing === true) return;
      trigger();
    }) ?? null;

  if (typeof requestAnimationFrame === 'function') {
    rafId = requestAnimationFrame(() => {
      rafId = null;
      if (cancelled || triggered) return;
      fallbackTimer = setTimeout(() => {
        fallbackTimer = null;
        trigger();
      }, fallbackDelayMs);
    });
  } else {
    fallbackTimer = setTimeout(() => {
      fallbackTimer = null;
      trigger();
    }, fallbackDelayMs);
  }

  return () => {
    cancelled = true;
    unsubscribe?.();
    clearTimers();
  };
}

export interface UseTransitionSettledOptions {
  enabled?: boolean;
  fallbackDelayMs?: number;
  extraDelayMs?: number;
}

/**
 * 返回当前页面入场转场动画是否已稳定结束。
 * 用于将 Skia Canvas、SwiftUI ColorPicker、原生模块 IPC 等重型初始化推迟到转场之后执行。
 */
export function useTransitionSettled(options?: UseTransitionSettledOptions): boolean {
  const enabled = options?.enabled ?? true;
  const fallbackDelayMs = options?.fallbackDelayMs ?? DEFAULT_FALLBACK_DELAY_MS;
  const extraDelayMs = options?.extraDelayMs ?? 0;
  const navigation = useNavigation() as unknown as TransitionNavigationLike;
  const [settled, setSettled] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    return scheduleTransitionSettled({
      navigation,
      fallbackDelayMs,
      extraDelayMs,
      onSettled: () => setSettled(true),
    });
  }, [enabled, extraDelayMs, fallbackDelayMs, navigation]);

  return enabled && settled;
}
