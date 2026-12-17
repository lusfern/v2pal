import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import { cloudEvents, useCloudRevision } from '@/store/cloudEvents';
import { deleteSecureItem, getSecureItem, setSecureItem, STORAGE_KEYS } from '@/store/storage';

const IMGUR_CLIENT_ID_REGEX = /^[A-Za-z0-9_-]{8,64}$/;
const COLD_START_HYDRATE_DEFER_MS = 450;

/**
 * 默认 Imgur Client-ID 列表，通过环境变量注入（本地写在 .env.local，构建时在 EAS 环境变量配置），
 * 不硬编码在代码仓库中，也不在客户端 UI 中展示。
 */
const DEFAULT_IMGUR_CLIENT_IDS: string[] = Array.from(
  new Set(
    String(process.env.EXPO_PUBLIC_IMGUR_CLIENT_IDS ?? '')
      .split(',')
      .map((item) => item.trim())
      .filter((item) => item.length > 0),
  ),
);

export function getDefaultImgurClientIds(): string[] {
  return DEFAULT_IMGUR_CLIENT_IDS;
}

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
  hasCustomClientId: boolean;
  hasDefaultClientIds: boolean;
  isConfigured: boolean;
  isLoaded: boolean;
  setClientId: (clientId: string) => Promise<void>;
  clearClientId: () => Promise<void>;
}

const ImgurContext = createContext<ImgurContextValue>({
  clientId: '',
  hasCustomClientId: false,
  hasDefaultClientIds: DEFAULT_IMGUR_CLIENT_IDS.length > 0,
  isConfigured: DEFAULT_IMGUR_CLIENT_IDS.length > 0,
  isLoaded: false,
  setClientId: async () => {},
  clearClientId: async () => {},
});

export function ImgurProvider({ children }: { children: React.ReactNode }) {
  const [clientId, setClientIdState] = useState('');
  const [isLoaded, setIsLoaded] = useState(false);

  const savedVersion = useRef(0);
  const cloudRevision = useCloudRevision('imgur');
  useEffect(() => {
    let active = true;
    const version = savedVersion.current;
    const runHydrate = async () => {
      try {
        const saved = await getSecureItem(STORAGE_KEYS.IMGUR_CLIENT_ID);
        if (!active || version !== savedVersion.current) return;
        setClientIdState(saved?.trim() ?? '');
      } finally {
        if (active) {
          setIsLoaded(true);
        }
      }
    };

    if (cloudRevision > 0) {
      void runHydrate();
      return () => {
        active = false;
      };
    }

    const timer = setTimeout(() => {
      void runHydrate();
    }, COLD_START_HYDRATE_DEFER_MS);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [cloudRevision]);

  const setClientId = useCallback(async (raw: string) => {
    const normalized = raw.trim();
    if (cloudEvents.writeImgur) {
      await cloudEvents.writeImgur(normalized);
      savedVersion.current++;
      setClientIdState(normalized);
      return;
    }
    setClientIdState(normalized);
    if (normalized) {
      await setSecureItem(STORAGE_KEYS.IMGUR_CLIENT_ID, normalized);
    } else {
      await deleteSecureItem(STORAGE_KEYS.IMGUR_CLIENT_ID);
    }
  }, []);

  const clearClientId = useCallback(() => setClientId(''), [setClientId]);

  const value = useMemo<ImgurContextValue>(() => {
    const hasCustomClientId = clientId.length > 0;
    const hasDefaultClientIds = DEFAULT_IMGUR_CLIENT_IDS.length > 0;
    return {
      clientId,
      hasCustomClientId,
      hasDefaultClientIds,
      isConfigured: hasCustomClientId || hasDefaultClientIds,
      isLoaded,
      setClientId,
      clearClientId,
    };
  }, [clientId, isLoaded, setClientId, clearClientId]);

  return <ImgurContext.Provider value={value}>{children}</ImgurContext.Provider>;
}

export function useImgurConfig() {
  return useContext(ImgurContext);
}
