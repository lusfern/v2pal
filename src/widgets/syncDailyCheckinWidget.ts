import { File } from 'expo-file-system';
import { widgetsDirectory } from 'expo-widgets';
import { Platform } from 'react-native';

import { getUtcDateKey } from '@/utils/date';
import { formatUpdatedAt, isWidgetPlatform } from '@/widgets/shared';

import { DailyCheckinWidget } from './DailyCheckinWidget';
import { getCachedWidgetInstalled, isWidgetInstalledAsync } from './installedWidgets';
import {
  DAILY_CHECKIN_WIDGET_NAME,
  type CheckinWidgetStatus,
  type DailyCheckinWidgetProps,
  type WidgetBalance,
} from './types';

function normalizeAvatarUrl(rawUrl?: string): string | undefined {
  if (!rawUrl) return undefined;
  const trimmed = rawUrl.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith('//')) {
    return `https:${trimmed}`;
  }
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    return trimmed;
  }
  return undefined;
}

function getAvatarFileName(avatarUrl: string, username?: string): string {
  const safeUser = (username || 'member')
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_')
    .slice(0, 32);
  const extMatch = avatarUrl.split('?')[0].match(/\.(png|jpe?g|webp)$/i);
  const ext = extMatch ? extMatch[1].toLowerCase().replace('jpeg', 'jpg') : 'png';
  return `checkin-avatar-${safeUser}.${ext}`;
}

let cachedAvatarRemoteUrl: string | null = null;
let cachedAvatarLocalUri: string | null = null;
let inFlightAvatarDownload: { url: string; promise: Promise<string | undefined> } | null = null;
let latestSyncSeq = 0;
let lastPushedSignature: string | null = null;

function getExistingLocalAvatarUri(avatarUrl?: string, username?: string): string | undefined {
  const normalized = normalizeAvatarUrl(avatarUrl);
  if (!normalized || !widgetsDirectory) {
    return undefined;
  }
  if (cachedAvatarRemoteUrl === normalized && cachedAvatarLocalUri) {
    try {
      if (new File(cachedAvatarLocalUri).exists) {
        return cachedAvatarLocalUri;
      }
    } catch {
      // Fall through to check target file
    }
  }
  try {
    const file = new File(widgetsDirectory, getAvatarFileName(normalized, username));
    if (file.exists) {
      return file.uri;
    }
  } catch {
    // Ignore file lookup failure
  }
  return undefined;
}

async function ensureLocalAvatarUri(
  avatarUrl?: string,
  username?: string,
): Promise<string | undefined> {
  const normalized = normalizeAvatarUrl(avatarUrl);
  if (!normalized || !widgetsDirectory) {
    return undefined;
  }

  if (cachedAvatarRemoteUrl === normalized && cachedAvatarLocalUri) {
    try {
      if (new File(cachedAvatarLocalUri).exists) {
        return cachedAvatarLocalUri;
      }
    } catch {
      // Re-download below
    }
  }

  if (inFlightAvatarDownload && inFlightAvatarDownload.url === normalized) {
    return inFlightAvatarDownload.promise;
  }

  const targetFile = new File(widgetsDirectory, getAvatarFileName(normalized, username));
  const promise = File.downloadFileAsync(normalized, targetFile, { idempotent: true })
    .then((downloaded) => {
      cachedAvatarRemoteUrl = normalized;
      cachedAvatarLocalUri = downloaded.uri;
      return downloaded.uri;
    })
    .catch((error) => {
      if (__DEV__) {
        console.warn('[DailyCheckinWidget] Failed to cache avatar for widget:', error);
      }
      try {
        return targetFile.exists ? targetFile.uri : undefined;
      } catch {
        return undefined;
      }
    })
    .finally(() => {
      if (inFlightAvatarDownload?.url === normalized) {
        inFlightAvatarDownload = null;
      }
    });

  inFlightAvatarDownload = { url: normalized, promise };
  return promise;
}

/**
 * 计算下一个 UTC 00:00:05（次日北京时间 08:00:05）。
 * 留出 5 秒余量，确保系统切到新条目后点开 App 时服务端已完成跨天重置。
 */
export function getNextUtcMidnightDate(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 5));
}

export interface SyncDailyCheckinWidgetInput {
  status: CheckinWidgetStatus;
  streakDays?: number;
  amount?: number;
  balance?: WidgetBalance | null;
  /** 仅用于按账号隔离本地头像缓存文件名，不在小组件上显示 */
  username?: string;
  avatarUrl?: string;
}

function normalizeWidgetBalance(balance?: WidgetBalance | null): WidgetBalance | undefined {
  if (!balance) return undefined;
  return {
    gold: Math.max(0, Math.floor(balance.gold || 0)),
    silver: Math.max(0, Math.floor(balance.silver || 0)),
    bronze: Math.max(0, Math.floor(balance.bronze || 0)),
  };
}

function pushWidgetState(input: SyncDailyCheckinWidgetInput, avatarUri?: string): void {
  const now = new Date();
  const resolvedAvatarUri = input.status === 'logged_out' ? undefined : avatarUri;
  const resolvedBalance =
    input.status === 'logged_out' ? undefined : normalizeWidgetBalance(input.balance);
  const signature = JSON.stringify({
    day: getUtcDateKey(now),
    status: input.status,
    streakDays: input.streakDays ?? null,
    amount: input.status === 'checked_in' ? (input.amount ?? null) : null,
    balance: resolvedBalance ?? null,
    avatarUri: resolvedAvatarUri ?? null,
  });
  if (signature === lastPushedSignature) {
    return;
  }

  const baseProps: DailyCheckinWidgetProps = {
    status: input.status,
    streakDays: input.streakDays,
    amount: input.status === 'checked_in' ? input.amount : undefined,
    balance: resolvedBalance,
    avatarUri: resolvedAvatarUri,
    updatedAt: formatUpdatedAt(now),
  };

  try {
    if (Platform.OS === 'ios' && input.status === 'checked_in') {
      const nextRolloverProps: DailyCheckinWidgetProps = {
        status: 'not_checked_in',
        streakDays: input.streakDays,
        balance: resolvedBalance,
        avatarUri: resolvedAvatarUri,
        updatedAt: '',
      };
      DailyCheckinWidget.updateTimeline([
        { date: now, props: baseProps },
        { date: getNextUtcMidnightDate(now), props: nextRolloverProps },
      ]);
      lastPushedSignature = signature;
      return;
    }

    DailyCheckinWidget.updateSnapshot(baseProps);
    lastPushedSignature = signature;
  } catch (error) {
    if (__DEV__) {
      console.warn('[DailyCheckinWidget] Failed to sync widget state:', error);
    }
  }
}

function runDailyCheckinSync(input: SyncDailyCheckinWidgetInput, seq: number): void {
  if (input.status === 'logged_out') {
    pushWidgetState(input, undefined);
    return;
  }

  const existingUri = getExistingLocalAvatarUri(input.avatarUrl, input.username);
  pushWidgetState(input, existingUri);

  const normalizedUrl = normalizeAvatarUrl(input.avatarUrl);
  if (!normalizedUrl || !widgetsDirectory) {
    return;
  }

  // 若本次启动尚未校验/下载过该头像 URL，则在后台静默更新缓存并刷新小组件
  if (cachedAvatarRemoteUrl !== normalizedUrl || !existingUri) {
    void ensureLocalAvatarUri(normalizedUrl, input.username).then((localUri) => {
      if (seq !== latestSyncSeq || !localUri) {
        return;
      }
      if (localUri !== existingUri || cachedAvatarRemoteUrl === normalizedUrl) {
        pushWidgetState(input, localUri);
      }
    });
  }
}

/**
 * 将每日签到状态同步到桌面小组件：
 * - 已签到：在 iOS 上写入 2 条 Timeline Entry，当前展示「已签到」，
 *   到达次日 UTC 00:00:05（北京时间 08:00:05）时自动翻转为「未签到」；
 * - 未签到 / 未登录：立即刷新快照；
 * - 已登录且有头像 URL 时，自动将头像缓存至 `widgetsDirectory` 供原生小组件读取。
 */
export function syncDailyCheckinWidget(input: SyncDailyCheckinWidgetInput): void {
  if (!isWidgetPlatform()) {
    return;
  }

  const seq = ++latestSyncSeq;
  const installed = getCachedWidgetInstalled(DAILY_CHECKIN_WIDGET_NAME);
  if (installed === false) {
    return;
  }
  if (installed === true) {
    runDailyCheckinSync(input, seq);
    return;
  }

  void isWidgetInstalledAsync(DAILY_CHECKIN_WIDGET_NAME).then((isInstalled) => {
    if (isInstalled && seq === latestSyncSeq) {
      runDailyCheckinSync(input, seq);
    }
  });
}
