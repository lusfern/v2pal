import { Platform } from 'react-native';

import {
  checkGooglePlayUpdateNative,
  getAndroidInstallSourceInfo,
  startGooglePlayUpdateNative,
  type AndroidInstallSourceInfo,
  type GooglePlayUpdateStartResult,
} from '../../modules/v2pal-android-update';
import { checkAndFetchOtaUpdate, type UpdateCheckOutcome } from './appUpdates';

export const GITHUB_LATEST_RELEASE_API_URL =
  'https://api.github.com/repos/lusfern/v2pal/releases/latest';
export const GITHUB_RELEASES_PAGE_URL = 'https://github.com/lusfern/v2pal/releases/latest';
export const GOOGLE_PLAY_INSTALLER_PACKAGE = 'com.android.vending';
export const GOOGLE_PLAY_MARKET_URL = 'market://details?id=com.lusitong.v2pal';
export const GOOGLE_PLAY_WEB_URL =
  'https://play.google.com/store/apps/details?id=com.lusitong.v2pal';

const GITHUB_REQUEST_TIMEOUT_MS = 10_000;

export type AndroidDistributionChannel = 'play' | 'github' | 'unknown';

export interface ParsedGitHubRelease {
  version: string;
  releaseUrl: string;
  downloadUrl: string;
  notes: string;
}

export type NativeUpdateCheckResult =
  | {
      status: 'available';
      channel: 'github';
      version: string;
      releaseUrl: string;
      downloadUrl: string;
      notes: string;
    }
  | {
      status: 'available';
      channel: 'play';
      downloaded: boolean;
      availableVersionCode: number | null;
    }
  | { status: 'up_to_date'; channel: 'github' | 'play' }
  | { status: 'error'; channel: 'github' | 'play'; reason: string };

export type AndroidAppUpdateOutcome =
  | {
      status: 'github_update_available';
      version: string;
      releaseUrl: string;
      downloadUrl: string;
      notes: string;
      otaDownloaded: boolean;
    }
  | {
      status: 'play_update_available';
      downloaded: boolean;
      availableVersionCode: number | null;
      otaDownloaded: boolean;
    }
  | {
      status: 'ota_downloaded';
      channel: AndroidDistributionChannel;
      nativeCheckFailed: boolean;
    }
  | {
      status: 'up_to_date';
      channel: AndroidDistributionChannel;
    }
  | {
      status: 'native_check_failed';
      channel: 'github' | 'play';
      reason: string;
      fallbackUrl: string;
    }
  | {
      status: 'unsupported';
      reason: string;
    }
  | {
      status: 'error';
      reason: string;
    };

export function resolveAndroidDistributionChannel(
  info: AndroidInstallSourceInfo | null,
): AndroidDistributionChannel {
  if (!info) {
    return 'unknown';
  }
  if (info.installingPackageName === GOOGLE_PLAY_INSTALLER_PACKAGE) {
    return 'play';
  }
  if (info.buildChannel === 'apk') {
    return 'github';
  }
  if (info.buildChannel === 'play') {
    return 'play';
  }
  return 'github';
}

interface ParsedSemver {
  parts: [number, number, number];
  prerelease: string | null;
}

function parseSemver(raw: string): ParsedSemver | null {
  const cleaned = raw.trim().replace(/^v/i, '');
  const withoutBuild = cleaned.split('+')[0] ?? '';
  const dashIndex = withoutBuild.indexOf('-');
  const core = dashIndex >= 0 ? withoutBuild.slice(0, dashIndex) : withoutBuild;
  const prerelease = dashIndex >= 0 ? withoutBuild.slice(dashIndex + 1).trim() || null : null;

  const segments = core.split('.');
  if (segments.length === 0 || segments.length > 3) {
    return null;
  }

  const nums: [number, number, number] = [0, 0, 0];
  for (let i = 0; i < segments.length; i += 1) {
    if (!/^\d+$/.test(segments[i])) {
      return null;
    }
    nums[i] = Number.parseInt(segments[i], 10);
  }

  return { parts: nums, prerelease };
}

export function compareSemverVersions(a: string, b: string): number {
  const parsedA = parseSemver(a);
  const parsedB = parseSemver(b);
  if (!parsedA || !parsedB) {
    return 0;
  }

  for (let i = 0; i < 3; i += 1) {
    if (parsedA.parts[i] > parsedB.parts[i]) return 1;
    if (parsedA.parts[i] < parsedB.parts[i]) return -1;
  }

  if (parsedA.prerelease === null && parsedB.prerelease !== null) return 1;
  if (parsedA.prerelease !== null && parsedB.prerelease === null) return -1;
  if (parsedA.prerelease !== null && parsedB.prerelease !== null) {
    if (parsedA.prerelease > parsedB.prerelease) return 1;
    if (parsedA.prerelease < parsedB.prerelease) return -1;
  }
  return 0;
}

function pickApkAssetUrl(assets: unknown): string | null {
  if (!Array.isArray(assets)) {
    return null;
  }
  const apkAssets = assets.filter(
    (item): item is { name?: string; browser_download_url?: string } =>
      Boolean(item) &&
      typeof item === 'object' &&
      typeof (item as { browser_download_url?: unknown }).browser_download_url === 'string' &&
      ((item as { name?: string }).name?.toLowerCase().endsWith('.apk') ||
        (item as { browser_download_url: string }).browser_download_url
          .toLowerCase()
          .endsWith('.apk')),
  );
  if (apkAssets.length === 0) {
    return null;
  }
  const preferred =
    apkAssets.find((asset) => {
      const name = (asset.name ?? '').toLowerCase();
      return name.includes('arm64') || name.includes('v2pal');
    }) ?? apkAssets[0];
  return preferred.browser_download_url ?? null;
}

export function parseGitHubLatestRelease(payload: unknown): ParsedGitHubRelease | null {
  if (!payload || typeof payload !== 'object') {
    return null;
  }
  const record = payload as Record<string, unknown>;
  if (record.draft === true || record.prerelease === true) {
    return null;
  }

  const rawTag = typeof record.tag_name === 'string' ? record.tag_name.trim() : '';
  const version = rawTag.replace(/^v/i, '');
  if (!parseSemver(version)) {
    return null;
  }

  const releaseUrl =
    typeof record.html_url === 'string' && record.html_url.trim().length > 0
      ? record.html_url.trim()
      : GITHUB_RELEASES_PAGE_URL;
  const downloadUrl = pickApkAssetUrl(record.assets) ?? releaseUrl;
  const notes = typeof record.body === 'string' ? record.body.trim() : '';

  return {
    version,
    releaseUrl,
    downloadUrl,
    notes,
  };
}

export function formatGitHubReleaseNotes(notes: string, maxLength = 240): string {
  const normalized = notes
    .replace(/\r\n/g, '\n')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (!normalized) {
    return 'GitHub Releases 已发布新版本，是否前往下载安装？';
  }
  if (normalized.length <= maxLength) {
    return normalized;
  }
  return `${normalized.slice(0, maxLength - 1).trimEnd()}…`;
}

export async function checkGitHubReleaseUpdate(
  currentVersion: string,
  fetchImpl: typeof fetch = fetch,
): Promise<NativeUpdateCheckResult> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), GITHUB_REQUEST_TIMEOUT_MS);

  try {
    const response = await fetchImpl(GITHUB_LATEST_RELEASE_API_URL, {
      method: 'GET',
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'V2Pal-Android',
      },
      signal: controller.signal,
    });

    if (!response.ok) {
      return {
        status: 'error',
        channel: 'github',
        reason:
          response.status === 403
            ? 'GitHub 接口访问受限，请稍后重试'
            : `GitHub 检查失败（HTTP ${response.status}）`,
      };
    }

    const payload: unknown = await response.json();
    const release = parseGitHubLatestRelease(payload);
    if (!release) {
      return {
        status: 'error',
        channel: 'github',
        reason: '未能解析 GitHub 最新发布版本信息',
      };
    }

    if (compareSemverVersions(release.version, currentVersion) > 0) {
      return {
        status: 'available',
        channel: 'github',
        version: release.version,
        releaseUrl: release.releaseUrl,
        downloadUrl: release.downloadUrl,
        notes: release.notes,
      };
    }

    return { status: 'up_to_date', channel: 'github' };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      status: 'error',
      channel: 'github',
      reason: isAbort ? '连接 GitHub 超时' : '无法连接 GitHub 检查新版本',
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function checkGooglePlayUpdate(): Promise<NativeUpdateCheckResult> {
  try {
    const result = await checkGooglePlayUpdateNative();
    if (!result) {
      return {
        status: 'error',
        channel: 'play',
        reason: '当前安装包不支持 Google Play 应用内更新',
      };
    }

    if (result.available || result.downloaded) {
      return {
        status: 'available',
        channel: 'play',
        downloaded: result.downloaded,
        availableVersionCode: result.availableVersionCode,
      };
    }

    return { status: 'up_to_date', channel: 'play' };
  } catch {
    return {
      status: 'error',
      channel: 'play',
      reason: '无法连接 Google Play 检查新版本',
    };
  }
}

export async function startGooglePlayUpdate(): Promise<GooglePlayUpdateStartResult> {
  return startGooglePlayUpdateNative();
}

export interface AndroidUpdateCheckDeps {
  getInstallSourceInfo?: () => AndroidInstallSourceInfo | null;
  checkGitHub?: (currentVersion: string) => Promise<NativeUpdateCheckResult>;
  checkPlay?: () => Promise<NativeUpdateCheckResult>;
  checkOta?: () => Promise<UpdateCheckOutcome>;
}

export async function checkAndroidAppUpdates(
  currentVersion: string,
  deps: AndroidUpdateCheckDeps = {},
): Promise<AndroidAppUpdateOutcome> {
  if (Platform.OS !== 'android') {
    return { status: 'unsupported', reason: '请通过应用商店获取最新版本' };
  }

  if (__DEV__) {
    return {
      status: 'unsupported',
      reason: '开发调试模式不支持检查更新，请在正式构建包中使用',
    };
  }

  const getSource = deps.getInstallSourceInfo ?? getAndroidInstallSourceInfo;
  const checkOta = deps.checkOta ?? checkAndFetchOtaUpdate;
  const channel = resolveAndroidDistributionChannel(getSource());

  if (channel === 'unknown') {
    const otaOutcome = await checkOta();
    if (otaOutcome.status === 'downloaded') {
      return { status: 'ota_downloaded', channel: 'unknown', nativeCheckFailed: false };
    }
    if (otaOutcome.status === 'up_to_date') {
      return { status: 'up_to_date', channel: 'unknown' };
    }
    return { status: 'unsupported', reason: otaOutcome.reason };
  }

  const checkNative =
    channel === 'play'
      ? (deps.checkPlay ?? checkGooglePlayUpdate)
      : () => (deps.checkGitHub ?? checkGitHubReleaseUpdate)(currentVersion);

  const [nativeSettled, otaSettled] = await Promise.allSettled([checkNative(), checkOta()]);

  const nativeResult: NativeUpdateCheckResult =
    nativeSettled.status === 'fulfilled'
      ? nativeSettled.value
      : {
          status: 'error',
          channel,
          reason:
            channel === 'play' ? '无法连接 Google Play 检查新版本' : '无法连接 GitHub 检查新版本',
        };

  const otaOutcome: UpdateCheckOutcome | null =
    otaSettled.status === 'fulfilled' ? otaSettled.value : null;
  const otaDownloaded = otaOutcome?.status === 'downloaded';

  if (nativeResult.status === 'available') {
    if (nativeResult.channel === 'play') {
      return {
        status: 'play_update_available',
        downloaded: nativeResult.downloaded,
        availableVersionCode: nativeResult.availableVersionCode,
        otaDownloaded,
      };
    }
    return {
      status: 'github_update_available',
      version: nativeResult.version,
      releaseUrl: nativeResult.releaseUrl,
      downloadUrl: nativeResult.downloadUrl,
      notes: nativeResult.notes,
      otaDownloaded,
    };
  }

  if (otaDownloaded) {
    return {
      status: 'ota_downloaded',
      channel,
      nativeCheckFailed: nativeResult.status === 'error',
    };
  }

  if (nativeResult.status === 'up_to_date') {
    return { status: 'up_to_date', channel };
  }

  if (otaOutcome?.status === 'up_to_date') {
    return {
      status: 'native_check_failed',
      channel,
      reason: nativeResult.reason,
      fallbackUrl: channel === 'play' ? GOOGLE_PLAY_WEB_URL : GITHUB_RELEASES_PAGE_URL,
    };
  }

  return {
    status: 'error',
    reason: nativeResult.reason || '检查更新失败，请稍后重试',
  };
}
