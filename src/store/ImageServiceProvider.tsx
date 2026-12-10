import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Platform } from 'react-native';

import { getPrefItem, setPrefItem, STORAGE_KEYS } from '@/store/storage';

export interface ImageServiceConfig {
  enabled: boolean;
  useCustomServer: boolean;
  urlTemplate: string;
}

export const TOPIC_ID_PLACEHOLDER = '{id}';

export const IMAGE_SERVICE_FORMAT_NOTES = [
  '支持路径占位：https://your-domain.com/images/{id}?v=1',
  '支持子路径占位：https://your-domain.com/topic/{id}/image',
] as const;

/**
 * 内置默认生图服务模板，通过环境变量注入（本地写在 .env.local，构建时在 EAS 环境变量配置），
 * 不硬编码在代码仓库中，也不在客户端 UI 中展示。
 */
const BUILT_IN_IMAGE_SERVICE_TEMPLATE = (process.env.EXPO_PUBLIC_IMAGE_SERVICE_URL ?? '').trim();

export function getBuiltInImageServiceTemplate(): string {
  return BUILT_IN_IMAGE_SERVICE_TEMPLATE;
}

export const DEFAULT_IMAGE_SERVICE_CONFIG: ImageServiceConfig = {
  enabled: true,
  useCustomServer: false,
  urlTemplate: '',
};

let imageServiceSnapshot: ImageServiceConfig = DEFAULT_IMAGE_SERVICE_CONFIG;

function resolveImageServiceSnapshot(config: ImageServiceConfig): {
  enabled: boolean;
  urlTemplate: string;
} {
  return {
    enabled: config.enabled,
    urlTemplate: config.useCustomServer
      ? config.urlTemplate.trim()
      : BUILT_IN_IMAGE_SERVICE_TEMPLATE,
  };
}

export function getImageServiceSnapshot(): { enabled: boolean; urlTemplate: string } {
  return resolveImageServiceSnapshot(imageServiceSnapshot);
}

export async function loadImageServiceSnapshot(): Promise<{
  enabled: boolean;
  urlTemplate: string;
}> {
  try {
    const saved = await getPrefItem(STORAGE_KEYS.IMAGE_SERVICE);
    imageServiceSnapshot = parseSavedConfig(saved);
  } catch {
    // Keep existing snapshot on storage failure
  }
  return resolveImageServiceSnapshot(imageServiceSnapshot);
}

const PLACEHOLDER_REGEX = /\{id\}|\{topicId\}|:id\b/g;

export function hasTopicIdPlaceholder(template: string): boolean {
  PLACEHOLDER_REGEX.lastIndex = 0;
  return PLACEHOLDER_REGEX.test(template);
}

export function validateImageServiceTemplate(raw: string): {
  valid: boolean;
  normalized: string;
  error?: string;
} {
  const normalized = raw.trim();
  if (!normalized) {
    return { valid: true, normalized: '' };
  }
  const requiresHttps = Platform.OS === 'ios';
  if (requiresHttps && /^http:\/\//i.test(normalized)) {
    return {
      valid: false,
      normalized,
      error: 'iOS 仅支持 https:// 开头的安全取图地址',
    };
  }
  if (!/^https?:\/\//i.test(normalized)) {
    return {
      valid: false,
      normalized,
      error: requiresHttps
        ? '取图地址必须以 https:// 开头'
        : '取图地址必须以 http:// 或 https:// 开头',
    };
  }
  if (!hasTopicIdPlaceholder(normalized)) {
    return {
      valid: false,
      normalized,
      error: `地址中需要包含帖子 ID 占位符 ${TOPIC_ID_PLACEHOLDER}`,
    };
  }
  return { valid: true, normalized };
}

/**
 * 根据模板和帖子 ID 拼接取图地址；未启用或模板无效时返回 null。
 */
export function buildTopicImageUrl(template: string, topicId: number | string): string | null {
  const trimmed = template.trim();
  const protocolOk =
    Platform.OS === 'ios' ? /^https:\/\//i.test(trimmed) : /^https?:\/\//i.test(trimmed);
  if (!trimmed || !protocolOk) {
    return null;
  }
  if (!hasTopicIdPlaceholder(trimmed)) {
    return null;
  }
  const idStr = encodeURIComponent(String(topicId));
  return trimmed.replace(PLACEHOLDER_REGEX, idStr);
}

interface ImageServiceContextValue {
  enabled: boolean;
  useCustomServer: boolean;
  urlTemplate: string;
  hasBuiltInService: boolean;
  isLoaded: boolean;
  setEnabled: (enabled: boolean) => Promise<void>;
  setUseCustomServer: (useCustomServer: boolean) => Promise<void>;
  setUrlTemplate: (urlTemplate: string) => Promise<void>;
  getTopicImageUrl: (topicId: number | string) => string | null;
}

const ImageServiceContext = createContext<ImageServiceContextValue>({
  enabled: DEFAULT_IMAGE_SERVICE_CONFIG.enabled,
  useCustomServer: DEFAULT_IMAGE_SERVICE_CONFIG.useCustomServer,
  urlTemplate: DEFAULT_IMAGE_SERVICE_CONFIG.urlTemplate,
  hasBuiltInService: Boolean(BUILT_IN_IMAGE_SERVICE_TEMPLATE),
  isLoaded: false,
  setEnabled: async () => {},
  setUseCustomServer: async () => {},
  setUrlTemplate: async () => {},
  getTopicImageUrl: () => null,
});

function parseSavedConfig(raw: string | null): ImageServiceConfig {
  if (!raw) return DEFAULT_IMAGE_SERVICE_CONFIG;
  try {
    const parsed = JSON.parse(raw) as Partial<ImageServiceConfig>;
    const savedTemplate =
      typeof parsed.urlTemplate === 'string'
        ? parsed.urlTemplate
        : DEFAULT_IMAGE_SERVICE_CONFIG.urlTemplate;
    return {
      enabled:
        typeof parsed.enabled === 'boolean' ? parsed.enabled : DEFAULT_IMAGE_SERVICE_CONFIG.enabled,
      useCustomServer:
        typeof parsed.useCustomServer === 'boolean'
          ? parsed.useCustomServer
          : Boolean(savedTemplate.trim()),
      urlTemplate: savedTemplate,
    };
  } catch {
    return DEFAULT_IMAGE_SERVICE_CONFIG;
  }
}

export function ImageServiceProvider({ children }: { children: React.ReactNode }) {
  const [config, setConfig] = useState<ImageServiceConfig>(DEFAULT_IMAGE_SERVICE_CONFIG);
  const [isLoaded, setIsLoaded] = useState(false);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const saved = await getPrefItem(STORAGE_KEYS.IMAGE_SERVICE);
        if (!active) return;
        const parsed = parseSavedConfig(saved);
        imageServiceSnapshot = parsed;
        setConfig(parsed);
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

  const persist = useCallback(async (next: ImageServiceConfig) => {
    imageServiceSnapshot = next;
    setConfig(next);
    await setPrefItem(STORAGE_KEYS.IMAGE_SERVICE, JSON.stringify(next));
  }, []);

  const setEnabled = useCallback(
    async (enabled: boolean) => {
      await persist({ ...config, enabled });
    },
    [config, persist],
  );

  const setUseCustomServer = useCallback(
    async (useCustomServer: boolean) => {
      await persist({ ...config, useCustomServer });
    },
    [config, persist],
  );

  const setUrlTemplate = useCallback(
    async (urlTemplate: string) => {
      await persist({ ...config, urlTemplate: urlTemplate.trim() });
    },
    [config, persist],
  );

  const getTopicImageUrl = useCallback(
    (topicId: number | string) => {
      if (!config.enabled) return null;
      const activeTemplate = config.useCustomServer
        ? config.urlTemplate
        : BUILT_IN_IMAGE_SERVICE_TEMPLATE;
      return buildTopicImageUrl(activeTemplate, topicId);
    },
    [config.enabled, config.useCustomServer, config.urlTemplate],
  );

  const value = useMemo<ImageServiceContextValue>(
    () => ({
      enabled: config.enabled,
      useCustomServer: config.useCustomServer,
      urlTemplate: config.urlTemplate,
      hasBuiltInService: Boolean(BUILT_IN_IMAGE_SERVICE_TEMPLATE),
      isLoaded,
      setEnabled,
      setUseCustomServer,
      setUrlTemplate,
      getTopicImageUrl,
    }),
    [
      config.enabled,
      config.useCustomServer,
      config.urlTemplate,
      isLoaded,
      setEnabled,
      setUseCustomServer,
      setUrlTemplate,
      getTopicImageUrl,
    ],
  );

  return <ImageServiceContext.Provider value={value}>{children}</ImageServiceContext.Provider>;
}

export function useImageService() {
  return useContext(ImageServiceContext);
}
