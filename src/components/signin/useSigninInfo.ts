import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';

import { auth, type SigninInfo } from '@/api';

interface UseSigninInfoOptions {
  enabled: boolean;
  onClearAccountError?: () => void;
}

export function useSigninInfo({ enabled, onClearAccountError }: UseSigninInfoOptions) {
  const signinInfoReqIdRef = useRef(0);
  const signinInfoRef = useRef<SigninInfo | null>(null);
  const signinInfoAbortRef = useRef<AbortController | null>(null);
  const onClearAccountErrorRef = useRef(onClearAccountError);

  const [signinInfo, setSigninInfo] = useState<SigninInfo | null>(null);
  const [loadingSigninInfo, setLoadingSigninInfo] = useState(false);
  const [signinInfoError, setSigninInfoError] = useState<string | null>(null);

  useEffect(() => {
    onClearAccountErrorRef.current = onClearAccountError;
  }, [onClearAccountError]);

  const loadSigninInfo = useCallback(
    async (options?: { keepError?: boolean; forceClearSession?: boolean }) => {
      if (Platform.OS === 'web') return;
      signinInfoAbortRef.current?.abort();
      const controller = new AbortController();
      signinInfoAbortRef.current = controller;
      const reqId = ++signinInfoReqIdRef.current;
      setLoadingSigninInfo(true);
      setSigninInfoError(null);
      if (!options?.keepError) {
        onClearAccountErrorRef.current?.();
      }

      try {
        const info = await auth.signinInfo({
          forceClearSession: options?.forceClearSession,
          signal: controller.signal,
        });
        if (controller.signal.aborted || reqId !== signinInfoReqIdRef.current) return;
        signinInfoRef.current = info;
        setSigninInfo(info);
      } catch (err) {
        if (controller.signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
          return;
        }
        if (reqId !== signinInfoReqIdRef.current) return;
        setSigninInfoError(
          err instanceof Error ? err.message : '加载登录验证码失败，请重试或使用底部网页登录',
        );
      } finally {
        if (signinInfoAbortRef.current === controller) {
          signinInfoAbortRef.current = null;
        }
        if (reqId === signinInfoReqIdRef.current) {
          setLoadingSigninInfo(false);
        }
      }
    },
    [],
  );

  const abortSigninInfo = useCallback(() => {
    signinInfoAbortRef.current?.abort();
    signinInfoAbortRef.current = null;
    signinInfoReqIdRef.current += 1;
    setLoadingSigninInfo(false);
  }, []);

  const clearSigninInfoError = useCallback(() => {
    setSigninInfoError(null);
  }, []);

  useEffect(() => {
    return () => {
      signinInfoAbortRef.current?.abort();
    };
  }, []);

  const shouldAutoLoadSigninInfo = enabled && !signinInfo && Platform.OS !== 'web';
  const isLoadingSigninInfo = loadingSigninInfo || (shouldAutoLoadSigninInfo && !signinInfoError);

  useEffect(() => {
    if (!shouldAutoLoadSigninInfo) return;
    let active = true;
    signinInfoAbortRef.current?.abort();
    const controller = new AbortController();
    signinInfoAbortRef.current = controller;
    const reqId = ++signinInfoReqIdRef.current;

    void auth
      .signinInfo({ signal: controller.signal })
      .then((info) => {
        if (!active || controller.signal.aborted || reqId !== signinInfoReqIdRef.current) return;
        setSigninInfoError(null);
        signinInfoRef.current = info;
        setSigninInfo(info);
      })
      .catch((err) => {
        if (controller.signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
          return;
        }
        if (!active || reqId !== signinInfoReqIdRef.current) return;
        setSigninInfoError(
          err instanceof Error ? err.message : '加载登录验证码失败，请重试或使用底部网页登录',
        );
      })
      .finally(() => {
        if (signinInfoAbortRef.current === controller) {
          signinInfoAbortRef.current = null;
        }
      });

    return () => {
      active = false;
      controller.abort();
      if (signinInfoAbortRef.current === controller) {
        signinInfoAbortRef.current = null;
      }
    };
  }, [shouldAutoLoadSigninInfo]);

  return {
    signinInfo,
    signinInfoRef,
    isLoadingSigninInfo,
    signinInfoError,
    clearSigninInfoError,
    loadSigninInfo,
    abortSigninInfo,
  };
}
