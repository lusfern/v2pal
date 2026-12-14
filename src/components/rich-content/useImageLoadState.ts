import type { ImageProgressEventData, ImageSource } from 'expo-image';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform } from 'react-native';

import { isImageKnownLoaded, markImageLoaded } from '@/components/rich-content/types';

export type ImageLoadStatus = 'loading' | 'loaded' | 'error';

interface InternalState {
  uri: string;
  attempt: number;
  status: ImageLoadStatus;
  showIndicator: boolean;
  progress: number | null;
}

interface RetryCounter {
  uri: string;
  count: number;
}

const FAST_PATH_INDICATOR_DELAY_MS = 120;

function isLocalImageUri(uri: string): boolean {
  return /^(?:file|data|content|ph|assets-library):/i.test(uri);
}

function buildInitialState(uri: string, attempt: number, isFastPath: boolean): InternalState {
  if (!uri) {
    return {
      uri,
      attempt,
      status: 'error',
      showIndicator: false,
      progress: null,
    };
  }
  return {
    uri,
    attempt,
    status: isFastPath ? 'loaded' : 'loading',
    showIndicator: !isFastPath,
    progress: null,
  };
}

export function useImageLoadState(uri: string, externalAttempt = 0) {
  const [retryCounter, setRetryCounter] = useState<RetryCounter>(() => ({ uri, count: 0 }));
  const effectiveAttempt = externalAttempt + (retryCounter.uri === uri ? retryCounter.count : 0);
  const isFastPath =
    Boolean(uri) && effectiveAttempt === 0 && (isLocalImageUri(uri) || isImageKnownLoaded(uri));

  const [state, setState] = useState<InternalState>(() =>
    buildInitialState(uri, effectiveAttempt, isFastPath),
  );

  const effectiveState: InternalState =
    state.uri === uri && state.attempt === effectiveAttempt
      ? state
      : buildInitialState(uri, effectiveAttempt, isFastPath);

  const requestKey = `${uri}#${effectiveAttempt}`;
  const pendingLoadKeyRef = useRef<string | null>(null);
  const delayTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearDelayTimer = useCallback(() => {
    if (delayTimerRef.current !== null) {
      clearTimeout(delayTimerRef.current);
      delayTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      clearDelayTimer();
    };
  }, [clearDelayTimer, uri, effectiveAttempt]);

  const onLoadStart = useCallback(() => {
    if (!uri) return;
    pendingLoadKeyRef.current = requestKey;
    clearDelayTimer();

    if (isFastPath) {
      delayTimerRef.current = setTimeout(() => {
        delayTimerRef.current = null;
        if (pendingLoadKeyRef.current !== requestKey) return;
        setState({
          uri,
          attempt: effectiveAttempt,
          status: 'loading',
          showIndicator: true,
          progress: null,
        });
      }, FAST_PATH_INDICATOR_DELAY_MS);
      return;
    }

    setState((prev) => {
      if (
        prev.uri === uri &&
        prev.attempt === effectiveAttempt &&
        prev.status === 'loading' &&
        prev.showIndicator
      ) {
        return prev;
      }
      return {
        uri,
        attempt: effectiveAttempt,
        status: 'loading',
        showIndicator: true,
        progress: null,
      };
    });
  }, [clearDelayTimer, effectiveAttempt, isFastPath, requestKey, uri]);

  const onProgress = useCallback(
    (event: ImageProgressEventData) => {
      if (!uri || event.total <= 0 || event.loaded < 0) return;
      const pct = Math.max(0, Math.min(100, Math.round((event.loaded / event.total) * 100)));
      if (pct <= 0 || pct >= 100) return;

      setState((prev) => {
        const current =
          prev.uri === uri && prev.attempt === effectiveAttempt
            ? prev
            : buildInitialState(uri, effectiveAttempt, isFastPath);
        if (current.status !== 'loading') return prev;
        if (current.progress !== null && Math.abs(pct - current.progress) < 5) {
          return prev;
        }
        return {
          ...current,
          showIndicator: true,
          progress: pct,
        };
      });
    },
    [effectiveAttempt, isFastPath, uri],
  );

  const onLoad = useCallback(() => {
    if (pendingLoadKeyRef.current === requestKey) {
      pendingLoadKeyRef.current = null;
      clearDelayTimer();
    }
    if (uri) {
      markImageLoaded(uri);
    }
    setState({
      uri,
      attempt: effectiveAttempt,
      status: 'loaded',
      showIndicator: false,
      progress: null,
    });
  }, [clearDelayTimer, effectiveAttempt, requestKey, uri]);

  const onDisplay = useCallback(() => {
    if (pendingLoadKeyRef.current === requestKey) {
      pendingLoadKeyRef.current = null;
      clearDelayTimer();
    }
    if (uri) {
      markImageLoaded(uri);
    }
    setState((prev) => {
      if (
        prev.uri === uri &&
        prev.attempt === effectiveAttempt &&
        prev.status === 'loaded' &&
        !prev.showIndicator
      ) {
        return prev;
      }
      return {
        uri,
        attempt: effectiveAttempt,
        status: 'loaded',
        showIndicator: false,
        progress: null,
      };
    });
  }, [clearDelayTimer, effectiveAttempt, requestKey, uri]);

  const onError = useCallback(() => {
    if (pendingLoadKeyRef.current === requestKey) {
      pendingLoadKeyRef.current = null;
      clearDelayTimer();
    }
    setState({
      uri,
      attempt: effectiveAttempt,
      status: 'error',
      showIndicator: false,
      progress: null,
    });
  }, [clearDelayTimer, effectiveAttempt, requestKey, uri]);

  const retry = useCallback(() => {
    clearDelayTimer();
    pendingLoadKeyRef.current = null;
    setRetryCounter((prev) => ({
      uri,
      count: prev.uri === uri ? prev.count + 1 : 1,
    }));
  }, [clearDelayTimer, uri]);

  const source = useMemo<ImageSource>(() => {
    if (effectiveAttempt > 0 && Platform.OS !== 'web') {
      return {
        uri,
        cacheKey: uri,
        headers: { 'Cache-Control': 'no-cache' },
      };
    }
    return {
      uri,
      cacheKey: uri,
    };
  }, [effectiveAttempt, uri]);

  const recyclingKey = effectiveAttempt > 0 ? `${uri}#${effectiveAttempt}` : uri;

  return {
    status: effectiveState.status,
    showIndicator: effectiveState.showIndicator,
    progress: effectiveState.progress,
    attempt: effectiveAttempt,
    source,
    recyclingKey,
    onLoadStart,
    onProgress,
    onLoad,
    onDisplay,
    onError,
    retry,
  };
}
