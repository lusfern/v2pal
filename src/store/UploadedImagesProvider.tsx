import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

import { useCloudRevision } from '@/store/cloudEvents';
import { getPrefItem, setPrefItem, STORAGE_KEYS } from '@/store/storage';

export const MAX_UPLOADED_IMAGES = 200;
const COLD_START_HYDRATE_DEFER_MS = 400;

export interface UploadedImageRecord {
  url: string;
  uploadedAt: number;
  width?: number;
  height?: number;
}

export interface RecordUploadedImageInput {
  url: string;
  width?: number;
  height?: number;
  previewUri?: string;
}

interface UploadedImagesContextValue {
  items: UploadedImageRecord[];
  isLoaded: boolean;
  recordUploadedImage: (input: RecordUploadedImageInput) => void;
  removeUploadedImage: (url: string) => void;
  removeUploadedImages: (urls: readonly string[]) => void;
  clearUploadedImages: () => Promise<void>;
  getPreviewUri: (url: string) => string;
}

type UploadedImagesActionsContextValue = Pick<
  UploadedImagesContextValue,
  | 'recordUploadedImage'
  | 'removeUploadedImage'
  | 'removeUploadedImages'
  | 'clearUploadedImages'
  | 'getPreviewUri'
>;

// Ephemeral in-memory preview URIs (e.g. local file:// paths) for the current app session.
// Never persisted to AsyncStorage or synced to iCloud.
const sessionPreviewUris = new Map<string, string>();

function isLocalPreviewUri(uri?: string | null): uri is string {
  if (!uri) return false;
  const trimmed = uri.trim();
  return trimmed.startsWith('file://') || trimmed.startsWith('/');
}

export function normalizeUploadedImageUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const httpsUrl = trimmed.replace(/^http:\/\//i, 'https://');
  if (!/^https:\/\/\S+$/i.test(httpsUrl)) return null;
  return httpsUrl;
}

function parseRawUploadedImages(raw: string | null): unknown[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function sanitizeDimension(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.round(value)
    : undefined;
}

export function sanitizeUploadedImages(raw: unknown): UploadedImageRecord[] {
  if (!Array.isArray(raw)) return [];

  const seen = new Set<string>();
  const valid: UploadedImageRecord[] = [];

  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const candidate = entry as Partial<UploadedImageRecord>;
    const url = typeof candidate.url === 'string' ? normalizeUploadedImageUrl(candidate.url) : null;
    if (!url || seen.has(url)) continue;
    seen.add(url);

    const uploadedAt =
      typeof candidate.uploadedAt === 'number' && Number.isFinite(candidate.uploadedAt)
        ? candidate.uploadedAt
        : Date.now();
    const width = sanitizeDimension(candidate.width);
    const height = sanitizeDimension(candidate.height);

    valid.push({
      url,
      uploadedAt,
      ...(width !== undefined ? { width } : {}),
      ...(height !== undefined ? { height } : {}),
    });

    if (valid.length >= MAX_UPLOADED_IMAGES) break;
  }

  return valid;
}

function mergeUploadedImageLists(...lists: UploadedImageRecord[][]): UploadedImageRecord[] {
  const byUrl = new Map<string, UploadedImageRecord>();
  for (const list of lists) {
    for (const item of list) {
      const existing = byUrl.get(item.url);
      if (!existing || item.uploadedAt > existing.uploadedAt) {
        byUrl.set(item.url, item);
      }
    }
  }
  return Array.from(byUrl.values())
    .sort((a, b) => b.uploadedAt - a.uploadedAt)
    .slice(0, MAX_UPLOADED_IMAGES);
}

const UploadedImagesContext = createContext<UploadedImagesContextValue>({
  items: [],
  isLoaded: false,
  recordUploadedImage: () => {},
  removeUploadedImage: () => {},
  removeUploadedImages: () => {},
  clearUploadedImages: async () => {},
  getPreviewUri: (url) => url,
});

const UploadedImagesActionsContext = createContext<UploadedImagesActionsContextValue>({
  recordUploadedImage: () => {},
  removeUploadedImage: () => {},
  removeUploadedImages: () => {},
  clearUploadedImages: async () => {},
  getPreviewUri: (url) => url,
});

export function UploadedImagesProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<UploadedImageRecord[]>([]);
  const [isLoaded, setIsLoaded] = useState(false);

  const cloudRevision = useCloudRevision('uploadedImages');
  useEffect(() => {
    let active = true;
    const runHydrate = async () => {
      try {
        const raw = await getPrefItem(STORAGE_KEYS.UPLOADED_IMAGES);
        const loadedItems = sanitizeUploadedImages(parseRawUploadedImages(raw));
        if (!active) return;

        if (cloudRevision > 0) {
          setItems(loadedItems);
          return;
        }

        setItems((prev) => {
          if (prev.length === 0) return loadedItems;
          const merged = mergeUploadedImageLists(prev, loadedItems);
          void setPrefItem(STORAGE_KEYS.UPLOADED_IMAGES, JSON.stringify(merged));
          return merged;
        });
      } catch {
        if (active) {
          setItems((prev) => prev);
        }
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

  const recordUploadedImage = useCallback((input: RecordUploadedImageInput) => {
    const url = normalizeUploadedImageUrl(input.url);
    if (!url) return;

    if (isLocalPreviewUri(input.previewUri)) {
      const preview = input.previewUri.trim();
      sessionPreviewUris.set(url, preview.startsWith('/') ? `file://${preview}` : preview);
    }

    const width = sanitizeDimension(input.width);
    const height = sanitizeDimension(input.height);
    const nextItem: UploadedImageRecord = {
      url,
      uploadedAt: Date.now(),
      ...(width !== undefined ? { width } : {}),
      ...(height !== undefined ? { height } : {}),
    };

    setItems((prev) => {
      const next = [nextItem, ...prev.filter((item) => item.url !== url)].slice(
        0,
        MAX_UPLOADED_IMAGES,
      );
      void setPrefItem(STORAGE_KEYS.UPLOADED_IMAGES, JSON.stringify(next));
      return next;
    });
  }, []);

  const removeUploadedImage = useCallback((rawUrl: string) => {
    const url = normalizeUploadedImageUrl(rawUrl) ?? rawUrl.trim();
    if (!url) return;
    sessionPreviewUris.delete(url);
    setItems((prev) => {
      const next = prev.filter((item) => item.url !== url);
      void setPrefItem(STORAGE_KEYS.UPLOADED_IMAGES, JSON.stringify(next), url);
      return next;
    });
  }, []);

  const removeUploadedImages = useCallback((rawUrls: readonly string[]) => {
    const uniqueUrls = Array.from(
      new Set(
        rawUrls
          .map((raw) => normalizeUploadedImageUrl(raw) ?? raw.trim())
          .filter((url) => url.length > 0),
      ),
    );
    if (uniqueUrls.length === 0) return;

    const removeSet = new Set(uniqueUrls);
    for (const url of uniqueUrls) {
      sessionPreviewUris.delete(url);
    }
    setItems((prev) => {
      const next = prev.filter((item) => !removeSet.has(item.url));
      void setPrefItem(STORAGE_KEYS.UPLOADED_IMAGES, JSON.stringify(next), uniqueUrls);
      return next;
    });
  }, []);

  const clearUploadedImages = useCallback(async () => {
    sessionPreviewUris.clear();
    setItems([]);
    await setPrefItem(STORAGE_KEYS.UPLOADED_IMAGES, JSON.stringify([]));
  }, []);

  const getPreviewUri = useCallback((rawUrl: string) => {
    const normalized = normalizeUploadedImageUrl(rawUrl) ?? rawUrl;
    return sessionPreviewUris.get(normalized) ?? normalized;
  }, []);

  const actionsValue = useMemo<UploadedImagesActionsContextValue>(
    () => ({
      recordUploadedImage,
      removeUploadedImage,
      removeUploadedImages,
      clearUploadedImages,
      getPreviewUri,
    }),
    [
      recordUploadedImage,
      removeUploadedImage,
      removeUploadedImages,
      clearUploadedImages,
      getPreviewUri,
    ],
  );

  const value = useMemo<UploadedImagesContextValue>(
    () => ({
      items,
      isLoaded,
      recordUploadedImage,
      removeUploadedImage,
      removeUploadedImages,
      clearUploadedImages,
      getPreviewUri,
    }),
    [
      items,
      isLoaded,
      recordUploadedImage,
      removeUploadedImage,
      removeUploadedImages,
      clearUploadedImages,
      getPreviewUri,
    ],
  );

  return (
    <UploadedImagesActionsContext.Provider value={actionsValue}>
      <UploadedImagesContext.Provider value={value}>{children}</UploadedImagesContext.Provider>
    </UploadedImagesActionsContext.Provider>
  );
}

export function useUploadedImages() {
  return useContext(UploadedImagesContext);
}

export function useUploadedImagesActions() {
  return useContext(UploadedImagesActionsContext);
}
