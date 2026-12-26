import * as Device from 'expo-device';
import { Linking, Platform } from 'react-native';

import { presentStoreProductNative } from '../../modules/v2pal-store-product';
import {
  checkAndFetchSilentOtaUpdate,
  compareSemverVersions,
  parseSemver,
} from './appUpdates';

export const APP_STORE_ID = '6843578318';
export const APP_STORE_APP_URL = `itms-apps://apps.apple.com/app/id${APP_STORE_ID}`;
export const APP_STORE_WEB_URL = `https://apps.apple.com/app/id${APP_STORE_ID}`;
export const APP_STORE_REVIEW_URL = `${APP_STORE_WEB_URL}?action=write-review`;

const APP_STORE_LOOKUP_BASE_URL = 'https://itunes.apple.com/lookup';
const APP_STORE_REQUEST_TIMEOUT_MS = 10_000;

export interface ParsedAppStoreRelease {
  version: string;
  releaseNotes: string;
  webUrl: string;
  minimumOsVersion: string | null;
}

export type IosAppUpdateOutcome =
  | {
      status: 'available';
      version: string;
      releaseNotes: string;
      storeUrl: string;
      webUrl: string;
    }
  | {
      status: 'up_to_date';
    }
  | {
      status: 'incompatible_os';
      version: string;
      minimumOsVersion: string;
    }
  | {
      status: 'unsupported';
      reason: string;
    }
  | {
      status: 'error';
      reason: string;
      fallbackUrl: string;
    };

export function parseAppStoreLookup(payload: unknown): ParsedAppStoreRelease | null {
  if (!payload || typeof payload !== 'object') {
    return null;
  }
  const record = payload as Record<string, unknown>;
  if (!Array.isArray(record.results) || record.results.length === 0) {
    return null;
  }

  const first = record.results[0];
  if (!first || typeof first !== 'object') {
    return null;
  }
  const entry = first as Record<string, unknown>;

  const rawVersion = typeof entry.version === 'string' ? entry.version.trim() : '';
  const version = rawVersion.replace(/^v/i, '');
  if (!parseSemver(version)) {
    return null;
  }

  const releaseNotes = typeof entry.releaseNotes === 'string' ? entry.releaseNotes.trim() : '';
  const rawTrackViewUrl = typeof entry.trackViewUrl === 'string' ? entry.trackViewUrl.trim() : '';
  const webUrl = rawTrackViewUrl.startsWith('https://') ? rawTrackViewUrl : APP_STORE_WEB_URL;
  const rawMinOs =
    typeof entry.minimumOsVersion === 'string' ? entry.minimumOsVersion.trim() : '';
  const minimumOsVersion = rawMinOs && parseSemver(rawMinOs) ? rawMinOs : null;

  return {
    version,
    releaseNotes,
    webUrl,
    minimumOsVersion,
  };
}

export function isOsVersionCompatible(
  currentOsVersion: string | null | undefined,
  minimumOsVersion: string | null | undefined,
): boolean {
  if (!currentOsVersion || !minimumOsVersion) {
    return true;
  }
  if (!parseSemver(currentOsVersion) || !parseSemver(minimumOsVersion)) {
    return true;
  }
  return compareSemverVersions(currentOsVersion, minimumOsVersion) >= 0;
}

export function formatAppStoreReleaseNotes(notes: string, maxLength = 240): string {
  const normalized = notes
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (!normalized) {
    return 'App Store 已发布新版本，是否前往更新？';
  }
  if (normalized.length <= maxLength) {
    return normalized;
  }
  return `${normalized.slice(0, maxLength - 1).trimEnd()}…`;
}

function buildLookupUrl(country: string | null, timestamp: number): string {
  const params = [`id=${APP_STORE_ID}`];
  if (country) {
    params.push(`country=${encodeURIComponent(country)}`);
  }
  params.push(`_t=${timestamp}`);
  return `${APP_STORE_LOOKUP_BASE_URL}?${params.join('&')}`;
}

async function fetchLookupPayload(
  url: string,
  fetchImpl: typeof fetch,
): Promise<{ ok: true; payload: unknown } | { ok: false; reason: string }> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), APP_STORE_REQUEST_TIMEOUT_MS);

  try {
    const response = await fetchImpl(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'Cache-Control': 'no-cache',
      },
      signal: controller.signal,
    });

    if (!response.ok) {
      return {
        ok: false,
        reason: `App Store 检查失败（HTTP ${response.status}）`,
      };
    }

    const payload: unknown = await response.json();
    return { ok: true, payload };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      reason: isAbort ? '连接 App Store 超时，请稍后重试' : '无法连接 App Store 检查新版本',
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

export interface CheckAppStoreUpdateOptions {
  country?: string | null;
  currentOsVersion?: string | null;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

export async function checkAppStoreUpdate(
  currentVersion: string,
  options: CheckAppStoreUpdateOptions = {},
): Promise<IosAppUpdateOutcome> {
  const country = options.country === undefined ? 'cn' : options.country;
  const currentOsVersion =
    options.currentOsVersion === undefined ? Device.osVersion : options.currentOsVersion;
  const fetchImpl = options.fetchImpl ?? fetch;
  const timestamp = (options.now ?? Date.now)();

  const primary = await fetchLookupPayload(buildLookupUrl(country, timestamp), fetchImpl);
  let release = primary.ok ? parseAppStoreLookup(primary.payload) : null;
  let lastErrorReason = primary.ok ? null : primary.reason;

  // 若指定地区未查到结果（如仅在外区上架或地区缓存未同步），回退至默认全局查询
  if (!release && country) {
    const fallback = await fetchLookupPayload(buildLookupUrl(null, timestamp), fetchImpl);
    if (fallback.ok) {
      release = parseAppStoreLookup(fallback.payload);
    } else if (!lastErrorReason) {
      lastErrorReason = fallback.reason;
    }
  }

  if (!release) {
    return {
      status: 'error',
      reason: lastErrorReason ?? '未能获取 App Store 最新版本信息',
      fallbackUrl: APP_STORE_WEB_URL,
    };
  }

  if (compareSemverVersions(release.version, currentVersion) > 0) {
    if (
      release.minimumOsVersion &&
      !isOsVersionCompatible(currentOsVersion, release.minimumOsVersion)
    ) {
      return {
        status: 'incompatible_os',
        version: release.version,
        minimumOsVersion: release.minimumOsVersion,
      };
    }

    return {
      status: 'available',
      version: release.version,
      releaseNotes: release.releaseNotes,
      storeUrl: APP_STORE_APP_URL,
      webUrl: release.webUrl,
    };
  }

  return { status: 'up_to_date' };
}

export interface IosUpdateCheckDeps {
  checkStore?: (currentVersion: string) => Promise<IosAppUpdateOutcome>;
  triggerSilentOta?: () => Promise<boolean>;
}

export async function checkIosAppUpdates(
  currentVersion: string,
  deps: IosUpdateCheckDeps = {},
): Promise<IosAppUpdateOutcome> {
  if (Platform.OS !== 'ios') {
    return { status: 'unsupported', reason: '请通过对应平台的应用商店获取最新版本' };
  }

  // 仅在后台静默拉取可能存在的 JS 热更补丁，不向用户弹窗或展示热更文案
  const triggerSilentOta = deps.triggerSilentOta ?? checkAndFetchSilentOtaUpdate;
  void triggerSilentOta().catch(() => {});

  const checkStore = deps.checkStore ?? checkAppStoreUpdate;
  return checkStore(currentVersion);
}

export interface OpenAppStoreDeps {
  presentNative?: (appId: string) => Promise<boolean>;
  openUrl?: (url: string) => Promise<unknown>;
  openWebFallback?: (url: string) => Promise<unknown>;
}

/**
 * 优先在应用内弹出原生 SKStoreProductViewController 商店卡片，
 * 失败或不可用时自动回退至 itms-apps:// 直链与网页版 App Store。
 */
export async function openAppStoreProductPage(
  webUrl: string = APP_STORE_WEB_URL,
  deps: OpenAppStoreDeps = {},
): Promise<'in_app' | 'app_store' | 'web'> {
  const presentNative = deps.presentNative ?? presentStoreProductNative;
  if (await presentNative(APP_STORE_ID)) {
    return 'in_app';
  }

  const openUrl = deps.openUrl ?? ((url: string) => Linking.openURL(url));
  try {
    await openUrl(APP_STORE_APP_URL);
    return 'app_store';
  } catch {
    const openWeb = deps.openWebFallback ?? openUrl;
    await openWeb(webUrl);
    return 'web';
  }
}
