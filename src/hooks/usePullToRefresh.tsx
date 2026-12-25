import * as Haptics from '@/utils/haptics';
import React, { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { Platform, RefreshControl, type RefreshControlProps } from 'react-native';

import { useAppTheme } from '@/theme/ThemeProvider';
import {
  buildRefreshFeedback,
  didRefreshSucceed,
  extractRefreshItemIds,
  type RefreshFeedbackState,
  type RefreshItemKey,
} from '@/utils/refreshResult';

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
  getItemIds?: () => readonly RefreshItemKey[] | null | undefined;
  /** Optional predicate to exclude specific newly surfaced keys from the `更新了 N 条` feedback count (does not alter data). */
  shouldIgnoreNewKey?: (key: RefreshItemKey) => boolean;
  enabled?: boolean;
  minDurationMs?: number;
  progressViewOffset?: number;
  successMessage?: string | false;
}

export interface UsePullToRefreshResult {
  refreshing: boolean;
  onRefresh: () => void;
  triggerRefresh: () => void;
  refreshControl: ReactElement<RefreshControlProps> | undefined;
  feedback: RefreshFeedbackState | null;
  showFeedback: (next: Omit<RefreshFeedbackState, 'id'>) => void;
  clearFeedback: (id?: number) => void;
}

export function usePullToRefresh({
  onRefresh,
  getItemIds,
  shouldIgnoreNewKey,
  enabled = true,
  minDurationMs = DEFAULT_MIN_REFRESH_DURATION_MS,
  progressViewOffset,
  successMessage = '已更新',
}: UsePullToRefreshOptions): UsePullToRefreshResult {
  const { colors } = useAppTheme();
  const [refreshing, setRefreshing] = useState(false);
  const [feedback, setFeedback] = useState<RefreshFeedbackState | null>(null);

  const onRefreshRef = useRef(onRefresh);
  const getItemIdsRef = useRef(getItemIds);
  const shouldIgnoreNewKeyRef = useRef(shouldIgnoreNewKey);
  const mountedRef = useRef(true);
  const refreshingRef = useRef(false);
  const feedbackIdRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    onRefreshRef.current = onRefresh;
  }, [onRefresh]);

  useEffect(() => {
    getItemIdsRef.current = getItemIds;
  }, [getItemIds]);

  useEffect(() => {
    shouldIgnoreNewKeyRef.current = shouldIgnoreNewKey;
  }, [shouldIgnoreNewKey]);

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
      const beforeIds = getItemIdsRef.current?.();
      let succeeded = false;
      let nextFeedback: { message: string; tone: 'updated' | 'upToDate' } | null = null;

      void Promise.resolve()
        .then(() => onRefreshRef.current())
        .then((result) => {
          succeeded = didRefreshSucceed(result);
          if (succeeded && successMessage !== false) {
            const afterIds = extractRefreshItemIds(result);
            nextFeedback = buildRefreshFeedback(
              beforeIds,
              afterIds,
              successMessage,
              shouldIgnoreNewKeyRef.current,
            );
          }
        })
        .catch(() => {
          // Query hooks surface their own error states.
        })
        .finally(() => {
          const remaining = minDurationMs - (Date.now() - startedAt);
          const settleDelay =
            remaining > 0 && mountedRef.current
              ? new Promise<void>((resolve) => {
                  timerRef.current = setTimeout(() => {
                    timerRef.current = null;
                    resolve();
                  }, remaining);
                })
              : Promise.resolve();
          return settleDelay.then(() => {
            refreshingRef.current = false;
            if (mountedRef.current) {
              setRefreshing(false);
              if (succeeded && successMessage !== false && nextFeedback) {
                if (Platform.OS === 'ios') {
                  void Haptics.selectionAsync().catch(() => {});
                }
                feedbackIdRef.current += 1;
                setFeedback({
                  id: feedbackIdRef.current,
                  ...nextFeedback,
                });
              }
            }
          });
        });
    },
    [enabled, minDurationMs, successMessage],
  );

  const showFeedback = useCallback((next: Omit<RefreshFeedbackState, 'id'>) => {
    if (!mountedRef.current) return;
    feedbackIdRef.current += 1;
    setFeedback({
      id: feedbackIdRef.current,
      ...next,
    });
  }, []);

  const clearFeedback = useCallback((id?: number) => {
    setFeedback((curr) => (curr && (id === undefined || curr.id === id) ? null : curr));
  }, []);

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
    feedback,
    showFeedback,
    clearFeedback,
  };
}
