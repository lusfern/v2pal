import AsyncStorage from '@react-native-async-storage/async-storage';

import { getPrefItem, setPrefItem, STORAGE_KEYS } from '@/store/storage';

interface StartupStorageSnapshot {
  onboardingCompleted: boolean;
  hasExistingAppData: boolean;
}

let startupSnapshotPromise: Promise<StartupStorageSnapshot> | null = null;
let onboardingMountResolvers: (() => void)[] = [];
let onboardingMounted = false;

/**
 * 在应用启动初期（任何网络缓存写入前）抓取一次 AsyncStorage 快照，
 * 用于准确区分「首次安装」与「老用户升级」。
 */
export function captureStartupStorageSnapshot(): Promise<StartupStorageSnapshot> {
  if (!startupSnapshotPromise) {
    startupSnapshotPromise = (async () => {
      try {
        const completedRaw = await getPrefItem(STORAGE_KEYS.ONBOARDING_COMPLETED);
        if (completedRaw === '1') {
          return {
            onboardingCompleted: true,
            hasExistingAppData: true,
          };
        }

        const allKeys = await AsyncStorage.getAllKeys();
        const hasExistingAppData = allKeys.some(
          (key) => key.startsWith('v2ex_') && key !== STORAGE_KEYS.ONBOARDING_COMPLETED,
        );

        return {
          onboardingCompleted: false,
          hasExistingAppData,
        };
      } catch {
        // 读取异常时保守跳过引导页，避免阻塞正常使用
        return {
          onboardingCompleted: true,
          hasExistingAppData: false,
        };
      }
    })();
  }

  return startupSnapshotPromise;
}

/**
 * 判断冷启动是否应展示首次安装引导页。
 * 老用户升级（已有登录凭证、已保存账号或已有本地应用数据）会静默标记已完成并跳过。
 */
export async function shouldShowStartupOnboarding(options: {
  isAuthenticated: boolean;
  hasSavedAccounts: boolean;
}): Promise<boolean> {
  const snapshot = await captureStartupStorageSnapshot();
  if (snapshot.onboardingCompleted) {
    return false;
  }

  const isUpgradingExistingUser =
    options.isAuthenticated || options.hasSavedAccounts || snapshot.hasExistingAppData;

  if (isUpgradingExistingUser) {
    await markOnboardingCompleted();
    return false;
  }

  return true;
}

export async function markOnboardingCompleted(): Promise<void> {
  await setPrefItem(STORAGE_KEYS.ONBOARDING_COMPLETED, '1');
}

/**
 * 供 onboarding 页面在首帧布局完成后通知 RootNavigator 安全隐藏 SplashScreen，
 * 避免首次安装时闪现首页内容。
 */
export function notifyOnboardingReady(): void {
  onboardingMounted = true;
  if (onboardingMountResolvers.length === 0) return;
  const resolvers = onboardingMountResolvers;
  onboardingMountResolvers = [];
  for (const resolve of resolvers) {
    resolve();
  }
}

export function resetOnboardingReadyState(): void {
  onboardingMounted = false;
}

export function waitForOnboardingReady(timeoutMs = 450): Promise<void> {
  if (onboardingMounted) {
    return Promise.resolve();
  }

  return new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      onboardingMountResolvers = onboardingMountResolvers.filter((fn) => fn !== finish);
      resolve();
    };

    const timer = setTimeout(finish, timeoutMs);
    onboardingMountResolvers.push(finish);
  });
}
