import * as Updates from 'expo-updates';
import { Platform } from 'react-native';

/**
 * 当前原生版本的 JS 热更新修订号（如 '1' -> 设置页显示 `v1.5.0 (1)`）。
 * 请勿为热更新修改 `app.json` 中的 `version`（`runtimeVersion.policy` 为 `appVersion`）；
 * 每次在同一原生版本下发 EAS Update 时递增此处数字，发新原生大版本时可重置为空字符串 `''`。
 */
export const OTA_REVISION = '';

/** 前台切回时静默检查热更新的最小冷却时间：30 分钟 */
export const OTA_FOREGROUND_CHECK_COOLDOWN_MS = 30 * 60 * 1000;

/** 静默下载完成后，触发无感重载所需的最短后台停留时间：2 小时 */
export const OTA_AUTO_RELOAD_MIN_BACKGROUND_MS = 2 * 60 * 60 * 1000;

let activeReloadBlockers = 0;

/**
 * 标记当前存在不应被打断的嵌入式视图（如分屏详情），返回幂等的释放函数。
 */
export function acquireOtaReloadBlocker(): () => void {
  activeReloadBlockers += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    activeReloadBlockers = Math.max(0, activeReloadBlockers - 1);
  };
}

export function isOtaAutoReloadBlocked(): boolean {
  return activeReloadBlockers > 0;
}

/** 仅允许在一级「首页」根路由触发自动重载，避开详情、发帖、附言、登录及所有设置/弹窗页 */
export function isHomeRootSegments(segments: readonly string[]): boolean {
  return (
    segments[0] === '(drawer)' &&
    segments[1] === '(tabs)' &&
    segments[2] === '(home)' &&
    (!segments[3] || segments[3] === 'index')
  );
}

export interface AutoReloadCheckParams {
  isUpdatePending: boolean;
  backgroundDurationMs: number;
  segments: readonly string[];
  isReloadBlocked: boolean;
  isRestarting: boolean;
  hasTriggeredReload: boolean;
}

export function shouldAutoReloadOtaUpdate({
  isUpdatePending,
  backgroundDurationMs,
  segments,
  isReloadBlocked,
  isRestarting,
  hasTriggeredReload,
}: AutoReloadCheckParams): boolean {
  if (!isUpdatePending || hasTriggeredReload || isRestarting || isReloadBlocked) {
    return false;
  }
  if (backgroundDurationMs < OTA_AUTO_RELOAD_MIN_BACKGROUND_MS) {
    return false;
  }
  return isHomeRootSegments(segments);
}

export interface SilentOtaCheckParams {
  now: number;
  lastCheckAt: number;
  isUpdatePending: boolean;
  isBusy: boolean;
}

export function shouldRunSilentOtaCheck({
  now,
  lastCheckAt,
  isUpdatePending,
  isBusy,
}: SilentOtaCheckParams): boolean {
  if (isUpdatePending || isBusy) {
    return false;
  }
  if (lastCheckAt <= 0) {
    return true;
  }
  return now - lastCheckAt >= OTA_FOREGROUND_CHECK_COOLDOWN_MS;
}

export type UpdateCheckOutcome =
  { status: 'downloaded' } | { status: 'up_to_date' } | { status: 'unsupported'; reason: string };

export function getCurrentUpdateLabel(): string | null {
  const revision = OTA_REVISION.trim();
  if (revision) {
    return revision;
  }
  if (__DEV__ || !Updates.isEnabled) {
    return null;
  }
  if (!Updates.isEmbeddedLaunch && Updates.updateId) {
    return Platform.OS === 'android'
      ? `补丁 ${Updates.updateId.slice(0, 7)}`
      : Updates.updateId.slice(0, 7);
  }
  return null;
}

/** 切回前台时双端静默检查并后台下载热更新，不阻塞 UI、不弹窗 */
export async function checkAndFetchSilentOtaUpdate(): Promise<boolean> {
  if (Platform.OS === 'web' || __DEV__ || !Updates.isEnabled) {
    return false;
  }

  const check = await Updates.checkForUpdateAsync();
  if (!check.isAvailable) {
    return false;
  }

  const fetchResult = await Updates.fetchUpdateAsync();
  return Boolean(fetchResult.isNew);
}

export async function checkAndFetchOtaUpdate(): Promise<UpdateCheckOutcome> {
  if (Platform.OS !== 'android') {
    return { status: 'unsupported', reason: '请通过应用商店获取最新版本' };
  }

  if (__DEV__) {
    return {
      status: 'unsupported',
      reason: '开发调试模式不支持检查更新，请在正式构建包中使用',
    };
  }

  if (!Updates.isEnabled) {
    return {
      status: 'unsupported',
      reason: '当前安装包未启用在线更新服务',
    };
  }

  const check = await Updates.checkForUpdateAsync();
  if (!check.isAvailable) {
    return { status: 'up_to_date' };
  }

  const fetchResult = await Updates.fetchUpdateAsync();
  if (fetchResult.isNew) {
    return { status: 'downloaded' };
  }

  return { status: 'up_to_date' };
}

export interface ParsedSemver {
  parts: [number, number, number];
  prerelease: string | null;
}

export function parseSemver(raw: string): ParsedSemver | null {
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

export async function reloadToApplyUpdate(): Promise<void> {
  await Updates.reloadAsync();
}
