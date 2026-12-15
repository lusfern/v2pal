import * as Haptics from 'expo-haptics';
import React, { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { Platform, RefreshControl, type RefreshControlProps } from 'react-native';

import { useAppTheme } from '@/theme/ThemeProvider';

const DEFAULT_MIN_REFRESH_DURATION_MS = 350;

export function triggerRefreshStartHaptic(): void {
  if (Platform.OS === 'ios') {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    return;
  }
  if (Platform.OS === 'android') {
    void Haptics.performAndroidHapticsAsync(Haptics.AndroidHaptics.Gesture_Start).catch(() => {
      void Haptics.performAndroidHapticsAsync(Haptics.AndroidHaptics.Context_Click).catch(() => {});
    });
  }
}

export interface UsePullToRefreshOptions {
  onRefresh: () => void | Promise<unknown>;
  enabled?: boolean;
  minDurationMs?: number;
  progressViewOffset?: number;
}

export interface UsePullToRefreshResult {
  refreshing: boolean;
  onRefresh: () => void;
  triggerRefresh: () => void;
  refreshControl: ReactElement<RefreshControlProps> | undefined;
}

export function usePullToRefresh({
  onRefresh,
  enabled = true,
  minDurationMs = DEFAULT_MIN_REFRESH_DURATION_MS,
  progressViewOffset,
}: UsePullToRefreshOptions): UsePullToRefreshResult {
  const { colors } = useAppTheme();
  const [refreshing, setRefreshing] = useState(false);

  const onRefreshRef = useRef(onRefresh);
  const mountedRef = useRef(true);
  const refreshingRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    onRefreshRef.current = onRefresh;
  }, [onRefresh]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, []);

  const runRefresh = useCallback(
    (withHaptic: boolean) => {
      if (!enabled || refreshingRef.current) return;

      refreshingRef.current = true;
      setRefreshing(true);

      if (withHaptic) {
        triggerRefreshStartHaptic();
      }

      const startedAt = Date.now();

      void (async () => {
        try {
          await onRefreshRef.current();
        } catch {
          // Query hooks surface their own error states.
        } finally {
          const remaining = minDurationMs - (Date.now() - startedAt);
          if (remaining > 0 && mountedRef.current) {
            await new Promise<void>((resolve) => {
              timerRef.current = setTimeout(() => {
                timerRef.current = null;
                resolve();
              }, remaining);
            });
          }
          refreshingRef.current = false;
          if (mountedRef.current) {
            setRefreshing(false);
          }
        }
      })();
    },
    [enabled, minDurationMs],
  );

  const handlePullRefresh = useCallback(() => {
    runRefresh(true);
  }, [runRefresh]);

  const triggerRefresh = useCallback(() => {
    runRefresh(false);
  }, [runRefresh]);

  const refreshControl = useMemo<ReactElement<RefreshControlProps> | undefined>(() => {
    if (!enabled) return undefined;
    return (
      <RefreshControl
        refreshing={refreshing}
        onRefresh={handlePullRefresh}
        tintColor={colors.brand}
        colors={[colors.brand]}
        progressBackgroundColor={colors.card}
        progressViewOffset={progressViewOffset}
      />
    );
  }, [colors.brand, colors.card, enabled, handlePullRefresh, progressViewOffset, refreshing]);

  return {
    refreshing,
    onRefresh: handlePullRefresh,
    triggerRefresh,
    refreshControl,
  };
}
