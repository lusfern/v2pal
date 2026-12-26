import * as Clipboard from 'expo-clipboard';
import Constants from 'expo-constants';
import { Observe } from 'expo-observe';
import { router } from 'expo-router';
import React, { useState } from 'react';
import { Alert, Platform, Switch } from 'react-native';

import { clearNativeCookies, getWebSession } from '@/api/client';
import { HeaderToolbar } from '@/components/HeaderToolbar';
import { ProBadge } from '@/components/ProBadge';
import {
  SettingsDivider,
  SettingsNavRow,
  SettingsSection,
} from '@/components/settings/SettingsSectionUi';
import { DeveloperScreen } from '@/dev/DeveloperScreen';
import { triggerDevMockHomeFeedUpdate } from '@/dev/mockUpdates';
import { useDevFloatingVisible } from '@/dev/useDevFloatingVisible';
import { hydrateBackgroundSession } from '@/services/backgroundSession';
import { useAuth } from '@/store/AuthProvider';
import { setDevKeychainReadFailureKeys, STORAGE_KEYS } from '@/store/storage';
import { useAppTheme } from '@/theme/ThemeProvider';
import {
  resetNewFeatureBadges,
  setDevIgnoreNewFeatureVersionGate,
  useDevIgnoreNewFeatureVersionGate,
} from '@/utils/newFeatureBadges';
import { toastError, toastInfo, toastSuccess } from '@/utils/toast';
import { collectWebSessionDiagnostics } from '@/utils/webSessionDiagnostics';
import {
  isCookieStoreNativeAvailable,
  setV2exAuthCookieNative,
} from '../../../modules/v2pal-cookie-store';

export default function DeveloperOptionsScreen() {
  const { colors } = useAppTheme();
  const { webSession, webSessionExpired } = useAuth();
  const { visible: devFloatingVisible, setVisible: setDevFloatingVisible } =
    useDevFloatingVisible();
  const ignoreNewFeatureVersionGate = useDevIgnoreNewFeatureVersionGate();
  const [busyAction, setBusyAction] = useState<
    'inspect' | 'clear' | 'corrupt' | 'keychain' | 'observe-dispatch' | 'observe-error' | null
  >(null);

  const handleInspectCookieState = async () => {
    if (busyAction) return;
    setBusyAction('inspect');
    try {
      const { displayText, copyText } = await collectWebSessionDiagnostics({
        webSession,
        webSessionExpired,
      });
      Alert.alert('当前 Cookie / 会话状态', displayText, [
        { text: '关闭', style: 'cancel' },
        {
          text: '复制诊断信息',
          onPress: () => {
            void Clipboard.setStringAsync(copyText)
              .then(() => {
                toastSuccess('已复制诊断信息', { message: '账号名已自动脱敏，不含 Cookie 凭证' });
              })
              .catch(() => {
                toastError('复制失败', '请稍后重试');
              });
          },
        },
      ]);
    } catch (err) {
      toastError('读取失败', err instanceof Error ? err.message : '请稍后重试');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSimulateLostNativeCookies = async () => {
    if (busyAction) return;
    setBusyAction('clear');
    try {
      await clearNativeCookies();
      toastInfo('已清空原生 Cookie', 'Keychain 备份已保留，现在可直接测试签到、回复等操作');
    } catch (err) {
      toastError('清空失败', err instanceof Error ? err.message : '请稍后重试');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSimulateCorruptNativeA2 = async () => {
    if (busyAction) return;
    if (!isCookieStoreNativeAvailable()) {
      toastError('原生模块不可用', '请先重新构建原生客户端');
      return;
    }
    setBusyAction('corrupt');
    try {
      const ok = await setV2exAuthCookieNative('A2="dev_corrupted_a2_token"');
      if (ok) {
        toastSuccess('已写入失效原生 A2', {
          message: 'Keychain 备份已保留，现在可直接测试签到、回复的强制恢复',
        });
      } else {
        toastError('写入失败', '未能覆盖原生 A2 Cookie');
      }
    } catch (err) {
      toastError('写入失败', err instanceof Error ? err.message : '请稍后重试');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSimulateBgKeychainFailure = async () => {
    if (busyAction) return;
    setBusyAction('keychain');
    setDevKeychainReadFailureKeys([STORAGE_KEYS.WEB_SESSION]);
    try {
      const res = await hydrateBackgroundSession();
      const retained = Boolean(getWebSession());
      toastInfo(
        retained ? '后台 Keychain 失败已安全兜底' : '内存 webSession 已被清空',
        `runtime webSession: ${retained ? '保留' : '空'} · readFailed: ${res.webSessionReadFailed ? '是' : '否'}`,
      );
    } catch (err) {
      toastError('模拟失败', err instanceof Error ? err.message : '请稍后重试');
    } finally {
      setDevKeychainReadFailureKeys(null);
      setBusyAction(null);
    }
  };

  const handleSimulateHomeFeedUpdate = () => {
    const triggered = triggerDevMockHomeFeedUpdate(3);
    if (!triggered) {
      toastInfo('未找到已加载的首页 Tab', '请先打开首页等待列表加载后再试');
      return;
    }
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/');
    }
  };

  const handleDispatchObserveEvents = async () => {
    if (busyAction) return;
    setBusyAction('observe-dispatch');
    try {
      const projectId =
        (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas
          ?.projectId ?? '未读取到';
      Observe.logEvent('dev.observe.ping', {
        attributes: { source: 'developer_options' },
      });
      await Observe.dispatchEvents();
      const clientId = Observe.clientId ? `${Observe.clientId.slice(0, 8)}…` : '未初始化';
      toastSuccess('已触发 Observe 上报', {
        message: `projectId: ${projectId.slice(0, 8)}… · clientId: ${clientId}`,
      });
    } catch (err) {
      toastError('Observe 上报失败', err instanceof Error ? err.message : '请查看控制台日志');
    } finally {
      setBusyAction(null);
    }
  };

  const handleReportObserveTestError = async () => {
    if (busyAction) return;
    setBusyAction('observe-error');
    try {
      Observe.reportError(new Error('Dev Observe test error'), {
        attributes: { source: 'developer_options' },
      });
      await Observe.dispatchEvents();
      toastSuccess('已发送测试错误并触发上报', {
        message: '约 30 秒后可在 Observe -> Errors 查看',
      });
    } catch (err) {
      toastError('测试错误上报失败', err instanceof Error ? err.message : '请查看控制台日志');
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <>
      <HeaderToolbar
        placement="left"
        items={[
          {
            key: 'back',
            label: '返回',
            sfIcon: 'chevron.left',
            androidIcon: 'arrow-back',
            onPress: () => (router.canGoBack() ? router.back() : router.replace('/')),
          },
        ]}
      />
      <DeveloperScreen title="开发者选项">
        <SettingsSection title="界面预览">
          <SettingsNavRow
            icon="ribbon-outline"
            title="PRO 徽章预览"
            value={<ProBadge tier={5} />}
            accessibilityRole="button"
            accessibilityLabel="PRO 徽章预览"
            onPress={() => router.push('/developer/pro-badges')}
          />
        </SettingsSection>

        {__DEV__ && Platform.OS !== 'web' ? (
          <>
            <SettingsSection title="调试工具">
              <SettingsNavRow
                icon="bug-outline"
                title="开发调试悬浮窗"
                trailing={
                  <Switch
                    accessibilityLabel="开发调试悬浮窗"
                    value={devFloatingVisible}
                    onValueChange={setDevFloatingVisible}
                    trackColor={{ false: colors.surface2, true: colors.brand }}
                    ios_backgroundColor={colors.surface2}
                  />
                }
              />
              <SettingsDivider />
              <SettingsNavRow
                icon="sparkles-outline"
                title="模拟首页 3 条新主题更新"
                value="返回首页弹出更新胶囊"
                trailingIcon={null}
                accessibilityRole="button"
                accessibilityLabel="模拟首页 3 条新主题更新"
                onPress={handleSimulateHomeFeedUpdate}
              />
              <SettingsDivider />
              <SettingsNavRow
                icon="sparkles-outline"
                title="忽略新功能版本限制"
                value={`当前 v${Constants.expoConfig?.version ?? 'unknown'}`}
                trailing={
                  <Switch
                    accessibilityLabel="忽略新功能版本限制"
                    value={ignoreNewFeatureVersionGate}
                    onValueChange={setDevIgnoreNewFeatureVersionGate}
                    trackColor={{ false: colors.surface2, true: colors.brand }}
                    ios_backgroundColor={colors.surface2}
                  />
                }
              />
              <SettingsDivider />
              <SettingsNavRow
                icon="refresh-outline"
                title="重置新功能标志"
                value="重新显示设置页 NEW 徽标"
                trailingIcon={null}
                accessibilityRole="button"
                accessibilityLabel="重置新功能标志"
                onPress={() => {
                  void resetNewFeatureBadges().then(() => {
                    toastSuccess('已重置新功能标志', { message: '返回设置页即可重新查看 NEW 徽标' });
                  });
                }}
              />
            </SettingsSection>

            <SettingsSection title="Expo Observe 调试">
              <SettingsNavRow
                icon="cloud-upload-outline"
                title="立即触发 Observe 上报"
                value={busyAction === 'observe-dispatch' ? '上报中...' : '发送 ping 并 flush'}
                disabled={busyAction !== null}
                dimWhenDisabled
                trailingIcon={null}
                accessibilityRole="button"
                accessibilityLabel="立即触发 Observe 上报"
                onPress={() => void handleDispatchObserveEvents()}
              />
              <SettingsDivider />
              <SettingsNavRow
                icon="warning-outline"
                title="发送 Observe 测试错误"
                value={busyAction === 'observe-error' ? '上报中...' : 'reportError + flush'}
                disabled={busyAction !== null}
                dimWhenDisabled
                trailingIcon={null}
                accessibilityRole="button"
                accessibilityLabel="发送 Observe 测试错误"
                onPress={() => void handleReportObserveTestError()}
              />
            </SettingsSection>

            <SettingsSection title="网页会话调试">
              <SettingsNavRow
                icon="shield-checkmark-outline"
                title="查看 Cookie / 会话状态"
                value={busyAction === 'inspect' ? '读取中...' : undefined}
                disabled={busyAction !== null}
                dimWhenDisabled
                accessibilityRole="button"
                accessibilityLabel="查看 Cookie 与会话状态"
                onPress={() => void handleInspectCookieState()}
              />
              <SettingsDivider />
              <SettingsNavRow
                icon="trash-outline"
                title="模拟后台丢失原生 Cookie"
                value={busyAction === 'clear' ? '处理中...' : undefined}
                disabled={busyAction !== null}
                dimWhenDisabled
                trailingIcon={null}
                accessibilityRole="button"
                accessibilityLabel="模拟后台丢失原生 Cookie"
                onPress={() => void handleSimulateLostNativeCookies()}
              />
              <SettingsDivider />
              <SettingsNavRow
                icon="bug-outline"
                title="模拟原生残留失效 A2"
                value={busyAction === 'corrupt' ? '处理中...' : undefined}
                disabled={busyAction !== null}
                dimWhenDisabled
                trailingIcon={null}
                accessibilityRole="button"
                accessibilityLabel="模拟原生残留失效 A2"
                onPress={() => void handleSimulateCorruptNativeA2()}
              />
              <SettingsDivider />
              <SettingsNavRow
                icon="key-outline"
                title="模拟后台 Keychain 读取失败"
                value={busyAction === 'keychain' ? '处理中...' : undefined}
                disabled={busyAction !== null}
                dimWhenDisabled
                trailingIcon={null}
                accessibilityRole="button"
                accessibilityLabel="模拟后台 Keychain 读取失败"
                onPress={() => void handleSimulateBgKeychainFailure()}
              />
            </SettingsSection>
          </>
        ) : null}
      </DeveloperScreen>
    </>
  );
}
