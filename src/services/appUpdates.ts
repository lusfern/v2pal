import * as Updates from 'expo-updates';
import { Platform } from 'react-native';

/**
 * 当前原生版本的 JS 热更新修订号（如 '1' -> 设置页显示 `v1.5.0 (1)`）。
 * 请勿为热更新修改 `app.json` 中的 `version`（`runtimeVersion.policy` 为 `appVersion`）；
 * 每次在同一原生版本下发 EAS Update 时递增此处数字，发新原生大版本时可重置为空字符串 `''`。
 */
export const OTA_REVISION = '1';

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

export async function reloadToApplyUpdate(): Promise<void> {
  await Updates.reloadAsync();
}
