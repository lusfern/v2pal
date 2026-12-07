import * as Updates from 'expo-updates';
import { Platform } from 'react-native';

export type UpdateCheckOutcome =
  | { status: 'downloaded' }
  | { status: 'up_to_date' }
  | { status: 'unsupported'; reason: string };

export function getCurrentUpdateLabel(): string | null {
  if (Platform.OS !== 'android' || __DEV__ || !Updates.isEnabled) {
    return null;
  }
  if (!Updates.isEmbeddedLaunch && Updates.updateId) {
    return `补丁 ${Updates.updateId.slice(0, 7)}`;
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
