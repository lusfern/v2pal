import { File, FileMode, Paths } from 'expo-file-system';
import { Image } from 'expo-image';
import { Alert, Linking, Platform } from 'react-native';

import { upgradeInsecureImageUrl } from '@/components/rich-content/imageUrl';
import { toastError, toastSuccess } from '@/utils/toast';

const RECOGNIZED_IMAGE_EXTENSIONS = new Set([
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'bmp',
  'avif',
  'heic',
  'heif',
]);

function normalizeImageExtension(ext: string): string | null {
  const lower = ext.toLowerCase();
  if (!RECOGNIZED_IMAGE_EXTENSIONS.has(lower)) return null;
  return lower === 'jpeg' ? 'jpg' : lower;
}

function detectImageExtensionFromBytes(bytes: Uint8Array): string | null {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'png';
  }

  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'jpg';
  }

  if (
    bytes.length >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return 'gif';
  }

  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'webp';
  }

  if (bytes.length >= 2 && bytes[0] === 0x42 && bytes[1] === 0x4d) {
    return 'bmp';
  }

  // ISO BMFF (`ftyp` box) for HEIC/HEIF/AVIF
  if (
    bytes.length >= 12 &&
    bytes[4] === 0x66 &&
    bytes[5] === 0x74 &&
    bytes[6] === 0x79 &&
    bytes[7] === 0x70
  ) {
    const brand = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]).toLowerCase();
    if (brand === 'avif' || brand === 'avis') return 'avif';
    if (brand === 'heic' || brand === 'heix' || brand === 'mif1' || brand === 'msf1') {
      return 'heic';
    }
  }

  return null;
}

function extractExtensionFromPathOrUrl(uri: string): string | null {
  try {
    const parsed = new URL(uri);
    const pathMatch = parsed.pathname.match(/\.([a-z0-9]+)$/i);
    if (pathMatch) {
      const normalized = normalizeImageExtension(pathMatch[1]);
      if (normalized) return normalized;
    }
    const formatParam = parsed.searchParams.get('format') || parsed.searchParams.get('fm');
    if (formatParam) {
      const normalized = normalizeImageExtension(formatParam);
      if (normalized) return normalized;
    }
    return null;
  } catch {
    const clean = uri.split(/[?#]/)[0] ?? '';
    const match = clean.match(/\.([a-z0-9]+)$/i);
    return match ? normalizeImageExtension(match[1]) : null;
  }
}

function readFileHeaderBytes(file: File): Uint8Array | null {
  let handle: ReturnType<File['open']> | null = null;
  try {
    handle = file.open(FileMode.ReadOnly);
    return handle.readBytesSync(16);
  } catch {
    return null;
  } finally {
    try {
      handle?.close();
    } catch {
      // ignore close failure
    }
  }
}

function normalizeFileUri(pathOrUri: string): string {
  if (pathOrUri.startsWith('file://')) return pathOrUri;
  if (pathOrUri.startsWith('/')) return `file://${pathOrUri}`;
  return pathOrUri;
}

function resolveExtensionForFile(file: File, fallbackUrl?: string): string {
  const headerBytes = readFileHeaderBytes(file);
  const fromMagic = headerBytes ? detectImageExtensionFromBytes(headerBytes) : null;
  if (fromMagic) return fromMagic;

  const fromFileName = extractExtensionFromPathOrUrl(file.uri);
  if (fromFileName) return fromFileName;

  if (fallbackUrl) {
    const fromUrl = extractExtensionFromPathOrUrl(fallbackUrl);
    if (fromUrl) return fromUrl;
  }

  return 'jpg';
}

/**
 * Save a local or remote image URI to the device photo library.
 * Requests write-only photo library permission when needed and cleans up temporary cache files.
 */
export async function saveImageToGallery(uri: string): Promise<boolean> {
  const trimmed = uri.trim();
  if (!trimmed) return false;

  if (Platform.OS === 'web') {
    toastError('当前平台不支持保存图片');
    return false;
  }

  let MediaLibrary: typeof import('expo-media-library');
  try {
    MediaLibrary = await import('expo-media-library');
  } catch {
    toastError('无法保存图片', '当前开发包尚未包含相册模块，请重新构建原生应用');
    return false;
  }

  let permission: Awaited<ReturnType<typeof MediaLibrary.getPermissionsAsync>>;
  try {
    permission = await MediaLibrary.getPermissionsAsync(true);
    if (!permission.granted) {
      permission = await MediaLibrary.requestPermissionsAsync(true);
    }
  } catch {
    toastError('无法保存图片', '当前开发包尚未包含相册模块，请重新构建原生应用');
    return false;
  }

  if (!permission.granted) {
    if (!permission.canAskAgain) {
      Alert.alert('无法保存到相册', '请在系统设置中允许 V2Pal 添加照片到相册。', [
        { text: '取消', style: 'cancel' },
        { text: '前往设置', onPress: () => void Linking.openSettings() },
      ]);
    } else {
      toastError('未授予相册权限', '请允许添加照片到相册以保存图片');
    }
    return false;
  }

  const tempFiles: File[] = [];
  const createTempFile = (ext: string): File => {
    const file = new File(
      Paths.cache,
      `v2pal-save-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`,
    );
    tempFiles.push(file);
    return file;
  };

  try {
    let localUriToSave: string | null = null;

    if (trimmed.startsWith('file://') || trimmed.startsWith('/')) {
      const sourceFile = new File(normalizeFileUri(trimmed));
      if (!sourceFile.exists) {
        throw new Error('Local image file does not exist');
      }
      const existingExt = extractExtensionFromPathOrUrl(sourceFile.uri);
      if (existingExt) {
        localUriToSave = sourceFile.uri;
      } else {
        const ext = resolveExtensionForFile(sourceFile);
        const tempFile = createTempFile(ext);
        await sourceFile.copy(tempFile, { overwrite: true });
        localUriToSave = tempFile.uri;
      }
    } else if (/^(?:https?:)?\/\//i.test(trimmed)) {
      const normalizedUrl = upgradeInsecureImageUrl(
        trimmed.startsWith('//') ? `https:${trimmed}` : trimmed,
      );
      const urlExt = extractExtensionFromPathOrUrl(normalizedUrl);

      let cachedPath: string | null = null;
      try {
        cachedPath = await Image.getCachePathAsync(normalizedUrl);
      } catch {
        cachedPath = null;
      }

      if (cachedPath) {
        const cachedFile = new File(normalizeFileUri(cachedPath));
        if (cachedFile.exists && cachedFile.size > 0) {
          const ext = resolveExtensionForFile(cachedFile, normalizedUrl);
          const tempFile = createTempFile(ext);
          await cachedFile.copy(tempFile, { overwrite: true });
          localUriToSave = tempFile.uri;
        }
      }

      if (!localUriToSave) {
        const initialExt = urlExt ?? 'jpg';
        const downloadTarget = createTempFile(initialExt);
        const downloaded = await File.downloadFileAsync(normalizedUrl, downloadTarget, {
          idempotent: true,
        });
        if (!downloaded.exists || downloaded.size <= 0) {
          throw new Error('Downloaded image file is empty');
        }
        localUriToSave = downloaded.uri;

        if (!urlExt) {
          const headerBytes = readFileHeaderBytes(downloaded);
          const detectedExt = headerBytes ? detectImageExtensionFromBytes(headerBytes) : null;
          if (detectedExt && detectedExt !== initialExt) {
            const renamed = createTempFile(detectedExt);
            await downloaded.move(renamed, { overwrite: true });
            localUriToSave = renamed.uri;
          }
        }
      }
    } else {
      toastError('保存失败', '暂不支持保存该类型的图片链接');
      return false;
    }

    await MediaLibrary.Asset.create(localUriToSave);
    toastSuccess('已保存到相册');
    return true;
  } catch {
    toastError('保存失败', '请检查网络或相册权限后重试');
    return false;
  } finally {
    for (const tempFile of tempFiles) {
      try {
        if (tempFile.exists) {
          tempFile.delete();
        }
      } catch {
        // Ignore temp file cleanup failures
      }
    }
  }
}
