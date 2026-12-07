import type { QueryClient } from '@tanstack/react-query';
import { Directory, File, Paths } from 'expo-file-system';
import { Image } from 'expo-image';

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

const IMAGE_CACHE_PATTERNS = [
  'sdimagecache',
  'com.hackemist',
  'image_manager_disk_cache',
  'expo-image',
  'expoimage',
  'fresco',
];

const PROTECTED_CACHE_PREFIXES = [
  'exponentasset-',
  'exponentexperiencedata',
  'com.apple.',
];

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

function getEntrySize(entry: Directory | File): number {
  try {
    if (entry instanceof File) {
      return entry.size ?? 0;
    }
    if (typeof entry.size === 'number' && entry.size >= 0) {
      return entry.size;
    }
    let total = 0;
    for (const child of entry.list()) {
      total += getEntrySize(child);
    }
    return total;
  } catch {
    return 0;
  }
}

function estimateQueryCache(queryClient?: QueryClient): { bytes: number; count: number } {
  if (!queryClient) {
    return { bytes: 0, count: 0 };
  }
  const queries = queryClient.getQueryCache().getAll();
  let bytes = 0;
  for (const query of queries) {
    if (query.state.data !== undefined) {
      try {
        bytes += JSON.stringify(query.state.data).length * 2;
      } catch {
        // Ignore non-serializable payloads
      }
    }
  }
  return { bytes, count: queries.length };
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

export function inspectAppStorage(queryClient?: QueryClient): StorageBreakdown {
  let imageCacheBytes = 0;
  let otherCacheBytes = 0;

  try {
    const cacheDir = Paths.cache;
    if (cacheDir.exists) {
      const entries = cacheDir.list();
      for (const entry of entries) {
        if (isProtectedCacheEntry(entry.name)) {
          continue;
        }
        const size = getEntrySize(entry);
        if (isImageCacheEntry(entry.name)) {
          imageCacheBytes += size;
        } else {
          otherCacheBytes += size;
        }
      }
    }
  } catch {
    // Fallback if cache directory cannot be enumerated
    try {
      otherCacheBytes = Paths.cache.size ?? 0;
    } catch {
      otherCacheBytes = 0;
    }
  }

  const { bytes: queryCacheBytes, count: queryCacheCount } = estimateQueryCache(queryClient);
  const clearableBytes = imageCacheBytes + otherCacheBytes + queryCacheBytes;

  return {
    imageCacheBytes,
    otherCacheBytes,
    queryCacheBytes,
    queryCacheCount,
    clearableBytes,
  };
}

export async function clearImageCache(): Promise<void> {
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
  try {
    const cacheDir = Paths.cache;
    if (cacheDir.exists) {
      for (const entry of cacheDir.list()) {
        if (isImageCacheEntry(entry.name)) {
          try {
            entry.delete();
          } catch {
            // ignore locked files
          }
        }
      }
    }
  } catch {
    // ignore
  }
}

export function clearOtherCache(): void {
  try {
    const cacheDir = Paths.cache;
    if (cacheDir.exists) {
      for (const entry of cacheDir.list()) {
        if (!isImageCacheEntry(entry.name) && !isProtectedCacheEntry(entry.name)) {
          try {
            entry.delete();
          } catch {
            // ignore locked system files
          }
        }
      }
    }
  } catch {
    // ignore
  }
}

export function clearQueryCache(queryClient: QueryClient): void {
  queryClient.clear();
}

export async function clearAllCaches(queryClient: QueryClient): Promise<void> {
  clearQueryCache(queryClient);
  await clearImageCache();
  clearOtherCache();
}
