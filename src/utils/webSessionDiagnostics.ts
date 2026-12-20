import Constants from 'expo-constants';
import { Platform } from 'react-native';

import { isStoredCookieOnlyFallbackActive, isWebSessionExpired } from '@/api/client';
import { extractA2CookiePair, extractA2OCookiePair } from '@/api/cookieParser';
import type { WebSession } from '@/api/types';
import { getCurrentUpdateLabel } from '@/services/appUpdates';
import {
  getV2exAuthCookieSnapshotNative,
  isCookieStoreNativeAvailable,
} from '../../modules/v2pal-cookie-store';

export function maskUsername(username?: string | null): string {
  const trimmed = username?.trim();
  if (!trimmed) return '未登录';
  if (trimmed.length <= 1) return '*';
  if (trimmed.length === 2) return `${trimmed[0]}*`;
  return `${trimmed[0]}***${trimmed[trimmed.length - 1]}`;
}

function formatExpiry(expiresAtMs?: number): string {
  if (typeof expiresAtMs !== 'number' || !Number.isFinite(expiresAtMs)) {
    return '无（会话级）';
  }
  return new Date(expiresAtMs).toLocaleString();
}

export interface WebSessionDiagnosticsResult {
  /** 弹窗展示文本（可选保留完整用户名，不含任何 Cookie 值） */
  displayText: string;
  /** 复制分享文本（用户名自动脱敏，不含任何 Cookie 值） */
  copyText: string;
}

export async function collectWebSessionDiagnostics(options: {
  webSession: WebSession | null;
  webSessionExpired?: boolean;
  maskDisplayUsername?: boolean;
}): Promise<WebSessionDiagnosticsResult> {
  const appVersion = Constants.expoConfig?.version ?? 'unknown';
  const updateLabel = getCurrentUpdateLabel();
  const versionText = `v${appVersion}${updateLabel ? ` (${updateLabel})` : ''}`;

  const nativeAvailable = isCookieStoreNativeAvailable();
  const snapshot = nativeAvailable ? await getV2exAuthCookieSnapshotNative() : null;
  const hasKeychainA2 = Boolean(extractA2CookiePair(options.webSession?.cookie));
  const hasKeychainA2O = Boolean(extractA2OCookiePair(options.webSession?.cookie));
  const expired = Boolean(options.webSessionExpired) || isWebSessionExpired();

  const buildLines = (accountLabel: string): string[] => {
    const lines = [
      `版本：${versionText} (${Platform.OS})`,
      `账号：${accountLabel}`,
      `会话过期标记：${expired ? '是' : '否'}`,
      `Keychain A2 备份：${hasKeychainA2 ? '有' : '无'}`,
      `Keychain A2O 备份：${hasKeychainA2O ? '有' : '无'}`,
      `StoredCookie 兜底：${isStoredCookieOnlyFallbackActive() ? '已激活' : '未激活'}`,
      `原生 Cookie 模块：${nativeAvailable ? '可用' : '不可用（需原生重建）'}`,
    ];

    if (nativeAvailable) {
      const nativeHasA2O = Boolean(
        snapshot?.hasA2O ?? snapshot?.cookieNames?.includes('A2O'),
      );
      lines.push(
        `原生 A2：${snapshot?.hasA2 ? `有（${snapshot.a2Count ?? 1} 条）` : '无'}`,
        `原生 A2O：${nativeHasA2O ? `有${snapshot?.a2oCount ? `（${snapshot.a2oCount} 条）` : ''}` : '无'}`,
        `原生域名：${snapshot?.domain ?? '未知'}`,
        `会话级 Cookie：${
          snapshot?.isSessionOnly === undefined ? '未知' : snapshot.isSessionOnly ? '是' : '否'
        }`,
        `过期时间：${formatExpiry(snapshot?.expiresAtMs)}`,
        `Cookie 列表：${snapshot?.cookieNames?.join(', ') || '空'}`,
      );
    }

    return lines;
  };

  const maskedAccount = maskUsername(options.webSession?.username);
  const displayAccount = options.maskDisplayUsername
    ? maskedAccount
    : (options.webSession?.username ?? '未登录');

  return {
    displayText: buildLines(displayAccount).join('\n'),
    copyText: buildLines(maskedAccount).join('\n'),
  };
}
