import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

import { deleteSecureItem, getSecureItem, setSecureItem, STORAGE_KEYS } from '@/store/storage';

export const IMGUR_REGISTER_URL = 'https://imgur.com/register';
export const IMGUR_REGISTER_APP_URL = 'https://api.imgur.com/oauth2/addclient';
export const IMGUR_API_DOCS_URL = 'https://apidocs.imgur.com/';

const IMGUR_CLIENT_ID_REGEX = /^[A-Za-z0-9_-]{8,64}$/;

export function validateImgurClientId(raw: string): {
  valid: boolean;
  normalized: string;
  error?: string;
} {
  const normalized = raw.trim();
  if (!normalized) {
    return { valid: true, normalized: '' };
  }
  if (!IMGUR_CLIENT_ID_REGEX.test(normalized)) {
    return {
      valid: false,
      normalized,
      error: 'Client-ID 格式无效，请输入仅包含字母、数字、下划线或短横线的字符串',
    };
  }
  return { valid: true, normalized };
}

interface ImgurContextValue {
  clientId: string;
  isConfigured: boolean;
  isLoaded: boolean;
  setClientId: (clientId: string) => Promise<void>;
  clearClientId: () => Promise<void>;
}

const ImgurContext = createContext<ImgurContextValue>({
  clientId: '',
  isConfigured: false,
  isLoaded: false,
  setClientId: async () => {},
  clearClientId: async () => {},
});

export function ImgurProvider({ children }: { children: React.ReactNode }) {
  const [clientId, setClientIdState] = useState('');
  const [isLoaded, setIsLoaded] = useState(false);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const saved = await getSecureItem(STORAGE_KEYS.IMGUR_CLIENT_ID);
        if (!active) return;
        setClientIdState(saved?.trim() ?? '');
      } finally {
        if (active) {
          setIsLoaded(true);
        }
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const setClientId = useCallback(async (raw: string) => {
    const normalized = raw.trim();
    setClientIdState(normalized);
    if (normalized) {
      await setSecureItem(STORAGE_KEYS.IMGUR_CLIENT_ID, normalized);
    } else {
      await deleteSecureItem(STORAGE_KEYS.IMGUR_CLIENT_ID);
    }
  }, []);

  const clearClientId = useCallback(async () => {
    setClientIdState('');
    await deleteSecureItem(STORAGE_KEYS.IMGUR_CLIENT_ID);
  }, []);

  const value = useMemo<ImgurContextValue>(
    () => ({
      clientId,
      isConfigured: clientId.length > 0,
      isLoaded,
      setClientId,
      clearClientId,
    }),
    [clientId, isLoaded, setClientId, clearClientId],
  );

  return <ImgurContext.Provider value={value}>{children}</ImgurContext.Provider>;
}

export function useImgurConfig() {
  return useContext(ImgurContext);
}
