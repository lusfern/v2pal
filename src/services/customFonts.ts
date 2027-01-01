import AsyncStorage from '@react-native-async-storage/async-storage';
import * as DocumentPicker from 'expo-document-picker';
import { Directory, File, FileMode, Paths } from 'expo-file-system';
import * as Font from 'expo-font';
import { Platform } from 'react-native';

import { STORAGE_KEYS } from '@/store/storage';
import {
  buildCustomFontFamilyName,
  detectFontFormat,
  MAX_CUSTOM_FONT_BYTES,
  parseOpenTypeNameTable,
  parseSfntDirectory,
  resolveFontDisplayName,
  validateFontDownloadUrl,
  type CustomFontFormat,
} from '@/utils/fontParser';

export interface CustomFontEntry {
  id: string;
  displayName: string;
  familyName: string;
  /** Relative file name inside Paths.document/custom-fonts/ (immune to iOS container UUID changes) */
  fileName: string;
  format: CustomFontFormat;
  sizeBytes: number;
  isVariable: boolean;
  source: 'local' | 'url';
  sourceUrl?: string;
  importedAt: number;
}

export interface CustomFontStorageInfo {
  count: number;
  totalBytes: number;
}

const CUSTOM_FONTS_DIR_NAME = 'custom-fonts';
const MAX_NAME_TABLE_READ_BYTES = 512 * 1024;
const DEFAULT_LOAD_TIMEOUT_MS = 4000;

const inFlightFontLoads = new Map<string, Promise<boolean>>();

function getCustomFontsDirectory(): Directory {
  return new Directory(Paths.document, CUSTOM_FONTS_DIR_NAME);
}

function ensureCustomFontsDirectory(): Directory {
  const dir = getCustomFontsDirectory();
  if (!dir.exists) {
    dir.create({ idempotent: true, intermediates: true });
  }
  return dir;
}

export function getCustomFontFile(entry: Pick<CustomFontEntry, 'fileName'>): File {
  return new File(getCustomFontsDirectory(), entry.fileName);
}

function generateCustomFontId(): string {
  const ts = Date.now().toString(36);
  const rand = Math.random().toString(36).slice(2, 8);
  return `${ts}_${rand}`;
}

function parseCustomFontList(raw: string | null): CustomFontEntry[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const list: CustomFontEntry[] = [];
    for (const item of parsed) {
      if (
        item &&
        typeof item === 'object' &&
        typeof item.id === 'string' &&
        typeof item.displayName === 'string' &&
        typeof item.familyName === 'string' &&
        typeof item.fileName === 'string' &&
        (item.format === 'ttf' || item.format === 'otf')
      ) {
        list.push({
          id: item.id,
          displayName: item.displayName,
          familyName: item.familyName,
          fileName: item.fileName,
          format: item.format,
          sizeBytes: typeof item.sizeBytes === 'number' && item.sizeBytes >= 0 ? item.sizeBytes : 0,
          isVariable: Boolean(item.isVariable),
          source: item.source === 'url' ? 'url' : 'local',
          sourceUrl: typeof item.sourceUrl === 'string' ? item.sourceUrl : undefined,
          importedAt: typeof item.importedAt === 'number' ? item.importedAt : 0,
        });
      }
    }
    return list;
  } catch {
    return [];
  }
}

async function saveCustomFontList(entries: CustomFontEntry[]): Promise<void> {
  try {
    await AsyncStorage.setItem(STORAGE_KEYS.CUSTOM_FONTS, JSON.stringify(entries));
  } catch {
    // ignore storage write errors
  }
}

export async function listCustomFonts(): Promise<CustomFontEntry[]> {
  if (Platform.OS === 'web') return [];
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEYS.CUSTOM_FONTS);
    const entries = parseCustomFontList(raw);
    if (entries.length === 0) return [];

    // Filter out entries whose backing file no longer exists (e.g. after backup restore)
    const valid = entries.filter((entry) => {
      try {
        return getCustomFontFile(entry).exists;
      } catch {
        return false;
      }
    });
    if (valid.length !== entries.length) {
      await saveCustomFontList(valid);
    }
    return valid;
  } catch {
    return [];
  }
}

export async function getActiveCustomFontId(): Promise<string | null> {
  if (Platform.OS === 'web') return null;
  try {
    const value = await AsyncStorage.getItem(STORAGE_KEYS.ACTIVE_CUSTOM_FONT_ID);
    return value && value.trim().length > 0 ? value.trim() : null;
  } catch {
    return null;
  }
}

export async function setActiveCustomFontId(id: string | null): Promise<void> {
  if (Platform.OS === 'web') return;
  try {
    if (!id) {
      await AsyncStorage.removeItem(STORAGE_KEYS.ACTIVE_CUSTOM_FONT_ID);
    } else {
      await AsyncStorage.setItem(STORAGE_KEYS.ACTIVE_CUSTOM_FONT_ID, id);
    }
  } catch {
    // ignore
  }
}

/**
 * Load a persisted custom font into Expo Font runtime.
 * Idempotent, deduplicated, and protected by a timeout so startup never hangs.
 */
export async function ensureCustomFontLoaded(
  entry: CustomFontEntry,
  timeoutMs = DEFAULT_LOAD_TIMEOUT_MS,
): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  if (Font.isLoaded(entry.familyName)) {
    return true;
  }

  const existing = inFlightFontLoads.get(entry.familyName);
  if (existing) return existing;

  const task = (async () => {
    const file = getCustomFontFile(entry);
    if (!file.exists) {
      return false;
    }

    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      const loaded = await Promise.race<boolean>([
        Font.loadAsync(entry.familyName, file.uri).then(() => true),
        new Promise<boolean>((resolve) => {
          timer = setTimeout(() => resolve(false), timeoutMs);
        }),
      ]);
      return loaded || Font.isLoaded(entry.familyName);
    } catch {
      return false;
    } finally {
      if (timer !== null) {
        clearTimeout(timer);
      }
    }
  })().finally(() => {
    inFlightFontLoads.delete(entry.familyName);
  });

  inFlightFontLoads.set(entry.familyName, task);
  return task;
}

/**
 * Load persisted font metadata and ensure the active custom font is ready.
 * Falls back silently to system default if the active font file is missing or fails to load.
 */
export async function hydrateCustomFontsState(): Promise<{
  fonts: CustomFontEntry[];
  activeFont: CustomFontEntry | null;
}> {
  if (Platform.OS === 'web') {
    return { fonts: [], activeFont: null };
  }

  const [fonts, activeId] = await Promise.all([listCustomFonts(), getActiveCustomFontId()]);
  if (!activeId) {
    return { fonts, activeFont: null };
  }

  const target = fonts.find((item) => item.id === activeId) ?? null;
  if (!target) {
    await setActiveCustomFontId(null);
    return { fonts, activeFont: null };
  }

  const loaded = await ensureCustomFontLoaded(target);
  if (!loaded) {
    await setActiveCustomFontId(null);
    return { fonts, activeFont: null };
  }

  return { fonts, activeFont: target };
}

function inspectFontFileMetadata(
  file: File,
  fallbackFileName?: string,
): {
  format: CustomFontFormat;
  displayName: string;
  isVariable: boolean;
  sizeBytes: number;
} {
  if (!file.exists) {
    throw new Error('字体文件不存在或无法读取');
  }

  const sizeBytes = file.size ?? 0;
  if (sizeBytes <= 0) {
    throw new Error('字体文件为空');
  }
  if (sizeBytes > MAX_CUSTOM_FONT_BYTES) {
    throw new Error('字体文件过大，单个字体不能超过 30 MB');
  }

  let handle: ReturnType<File['open']> | null = null;
  try {
    handle = file.open(FileMode.ReadOnly);
    const header = handle.readBytesSync(12);
    const formatResult = detectFontFormat(header);
    if (!formatResult.ok) {
      throw new Error(formatResult.message);
    }

    const numTables = ((header[4] ?? 0) << 8) | (header[5] ?? 0);
    const dirReadSize = Math.min(12 + Math.min(numTables, 512) * 16, sizeBytes);
    handle.offset = 0;
    const dirBytes = handle.readBytesSync(dirReadSize);
    const dirInfo = parseSfntDirectory(dirBytes);

    let parsedName: string | null = null;
    if (
      dirInfo?.nameTable &&
      dirInfo.nameTable.offset < sizeBytes &&
      dirInfo.nameTable.length > 0 &&
      dirInfo.nameTable.length <= MAX_NAME_TABLE_READ_BYTES
    ) {
      const readableLen = Math.min(dirInfo.nameTable.length, sizeBytes - dirInfo.nameTable.offset);
      handle.offset = dirInfo.nameTable.offset;
      const nameBytes = handle.readBytesSync(readableLen);
      parsedName = parseOpenTypeNameTable(nameBytes);
    }

    return {
      format: formatResult.format,
      displayName: resolveFontDisplayName(parsedName, fallbackFileName),
      isVariable: Boolean(dirInfo?.hasFvar),
      sizeBytes,
    };
  } finally {
    try {
      handle?.close();
    } catch {
      // ignore close failure
    }
  }
}

function safeDeleteFile(file: File | null | undefined): void {
  if (!file) return;
  try {
    if (file.exists) {
      file.delete();
    }
  } catch {
    // ignore cleanup errors
  }
}

async function commitFontFromTempFile(options: {
  sourceFile: File;
  fallbackFileName?: string;
  source: 'local' | 'url';
  sourceUrl?: string;
  deleteSourceAfterCommit: boolean;
}): Promise<CustomFontEntry> {
  const { sourceFile, fallbackFileName, source, sourceUrl, deleteSourceAfterCommit } = options;

  let destinationFile: File | null = null;
  try {
    const metadata = inspectFontFileMetadata(sourceFile, fallbackFileName);
    const id = generateCustomFontId();
    const familyName = buildCustomFontFamilyName(id);
    const fileName = `${id}.${metadata.format}`;

    const fontsDir = ensureCustomFontsDirectory();
    destinationFile = new File(fontsDir, fileName);
    safeDeleteFile(destinationFile);
    await sourceFile.copy(destinationFile);

    // Verify the font actually loads into the platform text engine before persisting metadata
    try {
      await Font.loadAsync(familyName, destinationFile.uri);
    } catch {
      throw new Error('字体加载失败，文件可能已损坏或不被系统支持');
    }

    const entry: CustomFontEntry = {
      id,
      displayName: metadata.displayName,
      familyName,
      fileName,
      format: metadata.format,
      sizeBytes: destinationFile.size ?? metadata.sizeBytes,
      isVariable: metadata.isVariable,
      source,
      sourceUrl,
      importedAt: Date.now(),
    };

    const existing = await listCustomFonts();
    const nextList = [entry, ...existing];
    await saveCustomFontList(nextList);

    return entry;
  } catch (error) {
    safeDeleteFile(destinationFile);
    throw error;
  } finally {
    if (deleteSourceAfterCommit) {
      safeDeleteFile(sourceFile);
    }
  }
}

/**
 * Open the system document picker and import a .ttf or .otf font file.
 * Returns `null` if the user cancels.
 */
export async function importFontFromLocalPicker(): Promise<CustomFontEntry | null> {
  if (Platform.OS === 'web') {
    throw new Error('当前平台暂不支持导入本地字体');
  }

  const result = await DocumentPicker.getDocumentAsync({
    type: '*/*',
    copyToCacheDirectory: true,
    multiple: false,
  });

  if (result.canceled || !result.assets || result.assets.length === 0) {
    return null;
  }

  const asset = result.assets[0];
  if (!asset?.uri) {
    throw new Error('未能读取所选文件');
  }

  const tempFile = new File(asset.uri);
  return commitFontFromTempFile({
    sourceFile: tempFile,
    fallbackFileName: asset.name,
    source: 'local',
    deleteSourceAfterCommit: true,
  });
}

/**
 * Download a .ttf or .otf font file from an http(s) URL, validate, and persist it.
 */
export async function importFontFromUrl(rawUrl: string): Promise<CustomFontEntry> {
  if (Platform.OS === 'web') {
    throw new Error('当前平台暂不支持导入字体');
  }

  const validated = validateFontDownloadUrl(rawUrl);
  if (!validated.ok) {
    throw new Error(validated.message);
  }

  const tempName = `font_download_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.tmp`;
  const tempFile = new File(Paths.cache, tempName);
  safeDeleteFile(tempFile);

  let downloaded: File;
  try {
    downloaded = await File.downloadFileAsync(validated.url, tempFile, { idempotent: true });
  } catch (error) {
    safeDeleteFile(tempFile);
    const detail = error instanceof Error ? error.message : '';
    if (detail.includes('404')) {
      throw new Error('下载失败（404），请检查链接是否正确');
    }
    throw new Error('下载字体失败，请检查网络连接与链接地址');
  }

  return commitFontFromTempFile({
    sourceFile: downloaded,
    fallbackFileName: validated.fileName,
    source: 'url',
    sourceUrl: validated.url,
    deleteSourceAfterCommit: true,
  });
}

export async function deleteCustomFont(id: string): Promise<{
  fonts: CustomFontEntry[];
  wasActive: boolean;
}> {
  const [fonts, activeId] = await Promise.all([listCustomFonts(), getActiveCustomFontId()]);
  const target = fonts.find((item) => item.id === id) ?? null;
  if (target) {
    safeDeleteFile(getCustomFontFile(target));
  }

  const nextFonts = fonts.filter((item) => item.id !== id);
  await saveCustomFontList(nextFonts);

  const wasActive = activeId === id;
  if (wasActive) {
    await setActiveCustomFontId(null);
  }

  return { fonts: nextFonts, wasActive };
}

export async function clearAllCustomFonts(): Promise<void> {
  if (Platform.OS === 'web') return;
  try {
    const dir = getCustomFontsDirectory();
    if (dir.exists) {
      dir.delete();
    }
  } catch {
    // ignore
  }
  await Promise.all([
    AsyncStorage.removeItem(STORAGE_KEYS.CUSTOM_FONTS).catch(() => {}),
    AsyncStorage.removeItem(STORAGE_KEYS.ACTIVE_CUSTOM_FONT_ID).catch(() => {}),
  ]);
}

export async function inspectCustomFontsStorage(): Promise<CustomFontStorageInfo> {
  if (Platform.OS === 'web') {
    return { count: 0, totalBytes: 0 };
  }
  const fonts = await listCustomFonts();
  let totalBytes = 0;
  for (const font of fonts) {
    try {
      const file = getCustomFontFile(font);
      totalBytes += file.exists ? (file.size ?? font.sizeBytes) : 0;
    } catch {
      totalBytes += font.sizeBytes;
    }
  }
  return { count: fonts.length, totalBytes };
}
