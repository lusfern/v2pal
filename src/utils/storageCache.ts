import type { QueryClient } from '@tanstack/react-query';
import {
  cacheDirectory,
  deleteAsync,
  getInfoAsync,
  readDirectoryAsync,
} from 'expo-file-system/legacy';
import { Image } from 'expo-image';
import { Platform } from 'react-native';

import { clearImageLoadCaches } from '@/components/rich-content/types';
import { clearAllNodesCache } from '@/utils/allNodesCache';
import { clearHomeSnapshot } from '@/utils/homeSnapshotCache';
import { clearUserListsSnapshot } from '@/utils/userListsSnapshotCache';
import { clearWeeklyHotCache } from '@/utils/weeklyHotCache';

export const IMAGE_CACHE_MAX_MEMORY_COST = 120 * 1024 * 1024;
export const IMAGE_CACHE_MAX_DISK_SIZE = 200 * 1024 * 1024;
export const IMAGE_CACHE_MAX_MEMORY_COUNT = 300;

let imageCacheConfigured = false;

export function configureImageCache(): void {
  if (imageCacheConfigured || Platform.OS !== 'ios') return;
  imageCacheConfigured = true;
  try {
    Image.configureCache({
      maxMemoryCost: IMAGE_CACHE_MAX_MEMORY_COST,
      maxDiskSize: IMAGE_CACHE_MAX_DISK_SIZE,
      maxMemoryCount: IMAGE_CACHE_MAX_MEMORY_COUNT,
    });
  } catch {
    // ignore if native module unavailable
  }
}

export interface StorageBreakdown {
  /** expo-image / SDWebImage / Glide 等图片磁盘缓存（字节） */
  imageCacheBytes: number;
  /** 其他临时文件与网络缓存（字节） */
  otherCacheBytes: number;
  /** React Query 内存接口缓存估算大小（字节） */
  queryCacheBytes: number;
  /** React Query 缓存条目数量 */
  queryCacheCount: number;
  /** 可清理缓存总计（图片缓存 + 其他缓存 + 接口缓存） */
  clearableBytes: number;
}

export const EMPTY_STORAGE_BREAKDOWN: StorageBreakdown = {
  imageCacheBytes: 0,
  otherCacheBytes: 0,
  queryCacheBytes: 0,
  queryCacheCount: 0,
  clearableBytes: 0,
};

let lastStorageBreakdown: StorageBreakdown | null = null;

export function getLastStorageBreakdown(): StorageBreakdown | null {
  return lastStorageBreakdown;
}

const IMAGE_CACHE_PATTERNS = [
  'sdimagecache',
  'com.hackemist',
  'image_manager_disk_cache',
  'expo-image',
  'expoimage',
  'fresco',
];

const PROTECTED_CACHE_PREFIXES = ['exponentasset-', 'exponentexperiencedata', 'com.apple.'];

const PROTECTED_CACHE_EXTENSIONS = ['.ttf', '.otf', '.woff', '.woff2'];

function isImageCacheEntry(name: string): boolean {
  const lower = name.toLowerCase();
  return IMAGE_CACHE_PATTERNS.some((pattern) => lower.includes(pattern));
}

function isProtectedCacheEntry(name: string): boolean {
  const lower = name.toLowerCase();
  return (
    PROTECTED_CACHE_PREFIXES.some((prefix) => lower.startsWith(prefix)) ||
    PROTECTED_CACHE_EXTENSIONS.some((ext) => lower.endsWith(ext))
  );
}

function getNormalizedCacheBaseUri(): string | null {
  if (!cacheDirectory) return null;
  return cacheDirectory.endsWith('/') ? cacheDirectory : `${cacheDirectory}/`;
}

function estimateValueBytes(value: unknown, seen: WeakSet<object>, depth: number): number {
  if (depth > 12 || value === null || value === undefined) {
    return 0;
  }

  const type = typeof value;
  if (type === 'string') {
    return (value as string).length * 2;
  }
  if (type === 'number') {
    return 8;
  }
  if (type === 'boolean') {
    return 4;
  }
  if (type !== 'object') {
    return 0;
  }

  const obj = value as object;
  if (seen.has(obj)) {
    return 0;
  }
  seen.add(obj);

  if (Array.isArray(obj)) {
    let total = 0;
    for (let i = 0; i < obj.length; i += 1) {
      total += estimateValueBytes(obj[i], seen, depth + 1);
    }
    return total;
  }

  let total = 0;
  const record = obj as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    total += key.length * 2 + estimateValueBytes(record[key], seen, depth + 1);
  }
  return total;
}

async function estimateQueryCacheAsync(
  queryClient?: QueryClient,
): Promise<{ bytes: number; count: number }> {
  if (!queryClient) {
    return { bytes: 0, count: 0 };
  }

  const queries = queryClient.getQueryCache().getAll();
  let bytes = 0;
  let sliceStart = Date.now();

  for (const query of queries) {
    if (query.state.data !== undefined) {
      try {
        bytes += estimateValueBytes(query.state.data, new WeakSet<object>(), 0);
      } catch {
        // Ignore non-traversable payloads
      }
    }

    if (Date.now() - sliceStart >= 8) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      sliceStart = Date.now();
    }
  }

  return { bytes, count: queries.length };
}

async function inspectDiskCacheAsync(): Promise<{
  imageCacheBytes: number;
  otherCacheBytes: number;
}> {
  const baseUri = getNormalizedCacheBaseUri();
  if (!baseUri) {
    return { imageCacheBytes: 0, otherCacheBytes: 0 };
  }

  let names: string[];
  try {
    names = await readDirectoryAsync(baseUri);
  } catch {
    return { imageCacheBytes: 0, otherCacheBytes: 0 };
  }

  const targetNames = names.filter((name) => !isProtectedCacheEntry(name));
  const entrySizes = await Promise.all(
    targetNames.map(async (name) => {
      try {
        const info = await getInfoAsync(`${baseUri}${encodeURIComponent(name)}`);
        return {
          name,
          size: info.exists ? info.size : 0,
        };
      } catch {
        return { name, size: 0 };
      }
    }),
  );

  let imageCacheBytes = 0;
  let otherCacheBytes = 0;
  for (const entry of entrySizes) {
    if (isImageCacheEntry(entry.name)) {
      imageCacheBytes += entry.size;
    } else {
      otherCacheBytes += entry.size;
    }
  }

  return { imageCacheBytes, otherCacheBytes };
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return '0 B';
  }
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  if (unitIndex === 0) {
    return `${Math.round(value)} B`;
  }
  return `${value >= 100 ? value.toFixed(0) : value >= 10 ? value.toFixed(1) : value.toFixed(2)} ${units[unitIndex]}`;
}

export async function inspectAppStorageAsync(queryClient?: QueryClient): Promise<StorageBreakdown> {
  const [disk, query] = await Promise.all([
    inspectDiskCacheAsync(),
    estimateQueryCacheAsync(queryClient),
  ]);

  const breakdown: StorageBreakdown = {
    imageCacheBytes: disk.imageCacheBytes,
    otherCacheBytes: disk.otherCacheBytes,
    queryCacheBytes: query.bytes,
    queryCacheCount: query.count,
    clearableBytes: disk.imageCacheBytes + disk.otherCacheBytes + query.bytes,
  };
  lastStorageBreakdown = breakdown;
  return breakdown;
}

function updateCachedBreakdownAfterClear(patch: Partial<StorageBreakdown>): void {
  if (!lastStorageBreakdown) return;
  const next: StorageBreakdown = {
    ...lastStorageBreakdown,
    ...patch,
  };
  next.clearableBytes = next.imageCacheBytes + next.otherCacheBytes + next.queryCacheBytes;
  lastStorageBreakdown = next;
}

export async function clearImageCache(): Promise<void> {
  clearImageLoadCaches();
  try {
    await Image.clearDiskCache();
  } catch {
    // ignore
  }
  try {
    await Image.clearMemoryCache();
  } catch {
    // ignore
  }

  const baseUri = getNormalizedCacheBaseUri();
  if (baseUri) {
    try {
      const names = await readDirectoryAsync(baseUri);
      await Promise.all(
        names
          .filter((name) => isImageCacheEntry(name))
          .map(async (name) => {
            try {
              await deleteAsync(`${baseUri}${encodeURIComponent(name)}`, { idempotent: true });
            } catch {
              // ignore locked files
            }
          }),
      );
    } catch {
      // ignore
    }
  }

  updateCachedBreakdownAfterClear({ imageCacheBytes: 0 });
}

export async function clearOtherCache(): Promise<void> {
  clearAllNodesCache();
  clearWeeklyHotCache();
  const baseUri = getNormalizedCacheBaseUri();
  if (baseUri) {
    try {
      const names = await readDirectoryAsync(baseUri);
      await Promise.all(
        names
          .filter((name) => !isImageCacheEntry(name) && !isProtectedCacheEntry(name))
          .map(async (name) => {
            try {
              await deleteAsync(`${baseUri}${encodeURIComponent(name)}`, { idempotent: true });
            } catch {
              // ignore locked system files
            }
          }),
      );
    } catch {
      // ignore
    }
  }

  updateCachedBreakdownAfterClear({ otherCacheBytes: 0 });
}

export function clearQueryCache(queryClient: QueryClient): void {
  queryClient.clear();
  clearAllNodesCache();
  clearWeeklyHotCache();
  void clearHomeSnapshot();
  void clearUserListsSnapshot();
  updateCachedBreakdownAfterClear({ queryCacheBytes: 0, queryCacheCount: 0 });
}

export async function clearAllCaches(queryClient: QueryClient): Promise<void> {
  clearQueryCache(queryClient);
  await clearImageCache();
  await clearOtherCache();
  lastStorageBreakdown = { ...EMPTY_STORAGE_BREAKDOWN };
}
