import { useEffect, useRef } from 'react';
import { Alert, AppState } from 'react-native';

import { resolveTokenConflict, startCloud, useCloudStatus } from '@/services/cloud/sync.ios';
import { useAuth } from '@/store/AuthProvider';
import { useBrowsingHistory } from '@/store/BrowsingHistoryProvider';
import { useHomeTabs } from '@/store/HomeTabsProvider';
import { useUploadedImages } from '@/store/UploadedImagesProvider';
import { useAppTheme } from '@/theme/ThemeProvider';

export function CloudEnabledLabel() {
  const { config, ready } = useCloudStatus();
  return ready ? (config.enabled ? '已开启' : '已关闭') : null;
}

export function promptTokenConflict(
  scope: string,
  tag: string,
  login: ReturnType<typeof useAuth>['loginWithToken'],
) {
  const resolve = async (choice: 'local' | 'cloud') => {
    const error = await resolveTokenConflict(tag, choice, login);
    if (error) Alert.alert('未能处理 Token 冲突', error);
  };
  Alert.alert(
    'API Token 冲突',
    '@' +
      scope.slice(5) +
      ' 的本机 Token 和 iCloud 中的不同。使用本机会替换云端副本，使用 iCloud 会先验证再登录。稍后处理会保留两份 Token，其他设置继续同步。',
    [
      { text: '稍后处理', style: 'cancel' },
      { text: '使用本机 Token', onPress: () => resolve('local') },
      { text: '使用 iCloud Token', onPress: () => resolve('cloud') },
    ],
  );
}

export default function CloudStartup() {
  const { accountKey, isHydrated, savedTokenAccounts, token, loginWithToken } = useAuth();
  const { conflictTag, busy } = useCloudStatus();
  const prompted = useRef('');
  useEffect(() => {
    if (!conflictTag) {
      prompted.current = '';
      return;
    }
    if (busy || prompted.current === conflictTag) return;
    const show = () => {
      if (AppState.currentState !== 'active' || prompted.current === conflictTag) return;
      prompted.current = conflictTag;
      promptTokenConflict(accountKey, conflictTag, loginWithToken);
    };
    show();
    const sub = AppState.addEventListener('change', show);
    return () => sub.remove();
  }, [accountKey, busy, conflictTag, loginWithToken]);
  const { isLoaded: history } = useBrowsingHistory();
  const { isLoaded: uploadedImages } = useUploadedImages();
  const { isLoaded: tabs } = useHomeTabs();
  const { isHydrated: theme } = useAppTheme();
  const active = token ? savedTokenAccounts.find((item) => item.token === token) : undefined;
  const ready = isHydrated && history && uploadedImages && tabs && theme;
  useEffect(() => {
    if (ready) return startCloud(accountKey, active);
  }, [ready, accountKey, active]);
  return null;
}
