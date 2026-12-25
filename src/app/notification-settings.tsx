import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from '@/utils/haptics';
import { router, Stack } from 'expo-router';
import { useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';

import { HeaderToolbar } from '@/components/HeaderToolbar';
import { HotTopicCooldownPicker } from '@/components/HotTopicCooldownPicker';
import { QuietHoursTimePicker } from '@/components/QuietHoursTimePicker';
import { SafeScreen } from '@/components/SafeScreen';
import { useAutoCheckinPreference } from '@/services/autoCheckin';
import {
  getHotTopicPushSyncState,
  hasAnyNotificationEnabled,
  isHotTopicPushSyncRetryableFailure,
  sendTestHotTopicNotification,
  sendTestLocalNotification,
  setAllNotificationPreferences,
  setHotTopicCooldownMinutes,
  setNotificationPreference,
  setQuietHoursSettings,
  syncHotTopicPushSubscription,
  useHotTopicCooldownMinutes,
  useHotTopicPushSyncState,
  useNotificationPreferences,
  useQuietHoursSettings,
  type NotificationPreferenceKey,
} from '@/services/backgroundNotifications';
import { formatQuietRange } from '@/services/quietHours';
import { useAuth } from '@/store/AuthProvider';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing, typography } from '@/theme/tokens';
import { toastError, toastSuccess } from '@/utils/toast';

export default function NotificationSettingsScreen() {
  const { colors } = useAppTheme();
  const { isAuthenticated, hasToken, hasWebSession } = useAuth();
  const { enabled: autoCheckinEnabled } = useAutoCheckinPreference();
  const { preferences: notifyPrefs } = useNotificationPreferences();
  const { settings: quietHours } = useQuietHoursSettings();
  const { cooldownMinutes: hotTopicCooldownMinutes } = useHotTopicCooldownMinutes();
  const pushSyncState = useHotTopicPushSyncState();
  const [retryingPushSync, setRetryingPushSync] = useState(false);
  const masterUpdatingRef = useRef(false);

  const anyNotifyEnabled = hasAnyNotificationEnabled(notifyPrefs);

  const showPermissionAlert = () => {
    Alert.alert('未开启系统通知权限', '请在系统设置中允许 V2Pal 发送通知后再开启此功能。', [
      { text: '取消', style: 'cancel' },
      {
        text: '前往系统设置',
        onPress: () => void Linking.openSettings(),
      },
    ]);
  };

  const handleToggleMaster = async (nextValue: boolean) => {
    if (masterUpdatingRef.current) return;
    void Haptics.selectionAsync();
    masterUpdatingRef.current = true;
    try {
      const result = await setAllNotificationPreferences(nextValue);
      if (nextValue && !result.granted) {
        showPermissionAlert();
      } else if (getHotTopicPushSyncState().pendingRetry) {
        toastError('热帖推送同步失败，请检查网络后重试');
      }
    } finally {
      masterUpdatingRef.current = false;
    }
  };

  const handleToggleType = async (key: NotificationPreferenceKey, nextValue: boolean) => {
    void Haptics.selectionAsync();
    const result = await setNotificationPreference(key, nextValue);
    if (nextValue && !result.granted) {
      showPermissionAlert();
    } else if (key === 'hotTopics' && getHotTopicPushSyncState().pendingRetry) {
      toastError('热帖推送同步失败，请检查网络后重试');
    }
  };

  const handleSendTest = async () => {
    void Haptics.selectionAsync();
    try {
      await sendTestLocalNotification();
      toastSuccess('已发送示例通知');
    } catch (err) {
      toastError(err instanceof Error ? err.message : '发送示例通知失败');
    }
  };

  const handleSendTestHotTopic = async () => {
    void Haptics.selectionAsync();
    try {
      await sendTestHotTopicNotification();
      toastSuccess('已发送热帖示例通知');
    } catch (err) {
      toastError(err instanceof Error ? err.message : '发送热帖示例通知失败');
    }
  };

  const handleUpdateQuietHours = async (
    partial: Parameters<typeof setQuietHoursSettings>[0],
  ) => {
    const wasPendingRetry = getHotTopicPushSyncState().pendingRetry;
    const next = await setQuietHoursSettings(partial);
    const syncResult = await syncHotTopicPushSubscription({ quietHoursOverride: next });
    if (isHotTopicPushSyncRetryableFailure(syncResult.reason)) {
      toastError('已保存到本地，但免打扰设置同步到推送服务端失败，请检查网络后重试');
    } else if (wasPendingRetry && syncResult.synced) {
      toastSuccess('推送设置已同步到服务端');
    }
  };

  const handleToggleQuietHours = (enabled: boolean) => {
    void Haptics.selectionAsync();
    void handleUpdateQuietHours({ enabled });
  };

  const handleSelectHotTopicCooldown = async (minutes: number) => {
    const wasPendingRetry = getHotTopicPushSyncState().pendingRetry;
    if (minutes === hotTopicCooldownMinutes && !wasPendingRetry) return;
    const next = await setHotTopicCooldownMinutes(minutes);
    const syncResult = await syncHotTopicPushSubscription({ cooldownMinutesOverride: next });
    if (isHotTopicPushSyncRetryableFailure(syncResult.reason)) {
      toastError('已保存到本地，但推送间隔同步失败，服务端暂沿用旧设置，请检查网络后重试');
    } else if (wasPendingRetry && syncResult.synced) {
      toastSuccess('推送设置已同步到服务端');
    }
  };

  const handleRetryPushSync = async () => {
    if (retryingPushSync) return;
    void Haptics.selectionAsync();
    setRetryingPushSync(true);
    try {
      const syncResult = await syncHotTopicPushSubscription();
      if (isHotTopicPushSyncRetryableFailure(syncResult.reason)) {
        toastError('推送设置同步失败，请检查网络后重试');
      } else if (syncResult.synced) {
        toastSuccess('推送设置已同步到服务端');
      }
    } finally {
      setRetryingPushSync(false);
    }
  };

  return (
    <SafeScreen>
      <Stack.Screen options={{ title: '消息通知' }} />
      {Platform.OS === 'ios' ? (
        <HeaderToolbar
          placement="right"
          items={[
            {
              key: 'close',
              label: '完成',
              sfIcon: 'xmark',
              accessibilityLabel: '关闭',
              onPress: () => router.back(),
            },
          ]}
        />
      ) : null}
      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.content}
        contentInsetAdjustmentBehavior="automatic"
      >
        <View style={[styles.card, { backgroundColor: colors.card }]}>
          <View style={styles.switchRow}>
            <View style={[styles.iconBadge, { backgroundColor: colors.surface2 }]}>
              <Ionicons name="notifications-outline" size={18} color={colors.textSecondary} />
            </View>
            <View style={styles.switchMeta}>
              <Text style={[typography.body, { color: colors.textPrimary, fontWeight: '600' }]}>
                开启消息通知
              </Text>
              <Text style={[typography.metadata, { color: colors.textTertiary }]}>
                允许在后台接收签到、社区消息与新热帖提醒
              </Text>
            </View>
            <Switch
              value={anyNotifyEnabled}
              onValueChange={(val) => void handleToggleMaster(val)}
              trackColor={{ false: colors.surface2, true: colors.brand }}
              ios_backgroundColor={colors.surface2}
            />
          </View>
        </View>

        {pushSyncState.pendingRetry ? (
          <View
            style={[
              styles.syncWarningBanner,
              {
                backgroundColor: `${colors.warning}16`,
                borderColor: `${colors.warning}50`,
              },
            ]}
          >
            <Ionicons
              name="cloud-offline-outline"
              size={18}
              color={colors.warning}
              style={styles.syncWarningIcon}
            />
            <View style={styles.syncWarningBody}>
              <Text style={[typography.metadata, { color: colors.textPrimary, lineHeight: 18 }]}>
                热帖推送设置尚未同步到服务端，当前仍沿用上次生效的配置。恢复网络后会自动重试，也可立即手动同步。
              </Text>
              <Pressable
                accessibilityRole="button"
                disabled={retryingPushSync}
                onPress={() => void handleRetryPushSync()}
                style={({ pressed }) => [
                  styles.syncRetryButton,
                  {
                    backgroundColor: colors.card,
                    borderColor: colors.divider,
                    opacity: pressed || retryingPushSync ? 0.65 : 1,
                  },
                ]}
              >
                {retryingPushSync ? (
                  <ActivityIndicator size="small" color={colors.brand} />
                ) : (
                  <Ionicons name="refresh-outline" size={14} color={colors.brand} />
                )}
                <Text
                  style={[
                    typography.metadata,
                    { color: colors.brand, fontWeight: '600' },
                  ]}
                >
                  {retryingPushSync ? '同步中...' : '立即重试'}
                </Text>
              </Pressable>
            </View>
          </View>
        ) : null}

        {anyNotifyEnabled ? (
          <>
            <Text
              style={[
                typography.sectionHeader,
                styles.sectionTitle,
                { color: colors.textSecondary },
              ]}
            >
              通知类型
            </Text>
            <View style={[styles.card, { backgroundColor: colors.card }]}>
              <View style={styles.switchRow}>
                <View style={[styles.iconBadge, { backgroundColor: colors.surface2 }]}>
                  <Ionicons
                    name="checkmark-circle-outline"
                    size={18}
                    color={colors.textSecondary}
                  />
                </View>
                <View style={styles.switchMeta}>
                  <Text style={[typography.body, { color: colors.textPrimary, fontWeight: '500' }]}>
                    签到成功通知
                  </Text>
                  <Text style={[typography.metadata, { color: colors.textTertiary }]}>
                    {autoCheckinEnabled
                      ? '后台自动签到成功领取铜币后发送系统通知'
                      : '需先在设置中开启「自动签到」后生效'}
                  </Text>
                </View>
                <Switch
                  value={notifyPrefs.checkin}
                  onValueChange={(val) => void handleToggleType('checkin', val)}
                  trackColor={{ false: colors.surface2, true: colors.brand }}
                  ios_backgroundColor={colors.surface2}
                />
              </View>

              <View style={[styles.divider, { backgroundColor: colors.divider }]} />

              <View style={styles.switchRow}>
                <View style={[styles.iconBadge, { backgroundColor: colors.surface2 }]}>
                  <Ionicons name="chatbubble-outline" size={18} color={colors.textSecondary} />
                </View>
                <View style={styles.switchMeta}>
                  <Text style={[typography.body, { color: colors.textPrimary, fontWeight: '500' }]}>
                    新回复通知
                  </Text>
                  <Text style={[typography.metadata, { color: colors.textTertiary }]}>
                    收到主题新回复或回复中 @ 提及时通知
                  </Text>
                </View>
                <Switch
                  value={notifyPrefs.reply}
                  onValueChange={(val) => void handleToggleType('reply', val)}
                  trackColor={{ false: colors.surface2, true: colors.brand }}
                  ios_backgroundColor={colors.surface2}
                />
              </View>

              <View style={[styles.divider, { backgroundColor: colors.divider }]} />

              <View style={styles.switchRow}>
                <View style={[styles.iconBadge, { backgroundColor: colors.surface2 }]}>
                  <Ionicons name="bookmark-outline" size={18} color={colors.textSecondary} />
                </View>
                <View style={styles.switchMeta}>
                  <Text style={[typography.body, { color: colors.textPrimary, fontWeight: '500' }]}>
                    新收藏通知
                  </Text>
                  <Text style={[typography.metadata, { color: colors.textTertiary }]}>
                    发布的主题被其他成员收藏时通知
                  </Text>
                </View>
                <Switch
                  value={notifyPrefs.collect}
                  onValueChange={(val) => void handleToggleType('collect', val)}
                  trackColor={{ false: colors.surface2, true: colors.brand }}
                  ios_backgroundColor={colors.surface2}
                />
              </View>

              <View style={[styles.divider, { backgroundColor: colors.divider }]} />

              <View style={styles.switchRow}>
                <View style={[styles.iconBadge, { backgroundColor: colors.surface2 }]}>
                  <Ionicons name="flame-outline" size={18} color={colors.textSecondary} />
                </View>
                <View style={styles.switchMeta}>
                  <Text style={[typography.body, { color: colors.textPrimary, fontWeight: '500' }]}>
                    新热帖通知
                  </Text>
                  <Text style={[typography.metadata, { color: colors.textTertiary }]}>
                    有新主题登上今日热议榜时通过服务端推送提醒，免登录可用
                  </Text>
                </View>
                <Switch
                  value={notifyPrefs.hotTopics}
                  onValueChange={(val) => void handleToggleType('hotTopics', val)}
                  trackColor={{ false: colors.surface2, true: colors.brand }}
                  ios_backgroundColor={colors.surface2}
                />
              </View>

              {notifyPrefs.hotTopics ? (
                <>
                  <View style={[styles.divider, { backgroundColor: colors.divider }]} />
                  <HotTopicCooldownPicker
                    cooldownMinutes={hotTopicCooldownMinutes}
                    onSelect={(minutes) => void handleSelectHotTopicCooldown(minutes)}
                  />
                </>
              ) : null}
            </View>

            <Text
              style={[
                typography.sectionHeader,
                styles.sectionTitle,
                { color: colors.textSecondary },
              ]}
            >
              免打扰
            </Text>
            <View style={[styles.card, { backgroundColor: colors.card }]}>
              <View style={styles.switchRow}>
                <View style={[styles.iconBadge, { backgroundColor: colors.surface2 }]}>
                  <Ionicons name="moon-outline" size={18} color={colors.textSecondary} />
                </View>
                <View style={styles.switchMeta}>
                  <Text style={[typography.body, { color: colors.textPrimary, fontWeight: '500' }]}>
                    免打扰时段
                  </Text>
                  <Text style={[typography.metadata, { color: colors.textTertiary }]}>
                    {!quietHours.enabled
                      ? '开启后在指定时段内静音，所有通知均不弹窗'
                      : quietHours.startMinutes === quietHours.endMinutes
                        ? '开始与结束时间相同，当前免打扰暂不生效'
                        : `${formatQuietRange(quietHours.startMinutes, quietHours.endMinutes)} 所有通知均不弹窗（仍保留未读角标）`}
                  </Text>
                </View>
                <Switch
                  value={quietHours.enabled}
                  onValueChange={handleToggleQuietHours}
                  trackColor={{ false: colors.surface2, true: colors.brand }}
                  ios_backgroundColor={colors.surface2}
                />
              </View>

              {quietHours.enabled ? (
                <QuietHoursTimePicker
                  startMinutes={quietHours.startMinutes}
                  endMinutes={quietHours.endMinutes}
                  onChangeStart={(startMinutes) => void handleUpdateQuietHours({ startMinutes })}
                  onChangeEnd={(endMinutes) => void handleUpdateQuietHours({ endMinutes })}
                />
              ) : null}
            </View>
          </>
        ) : null}

        <Text style={[typography.metadata, styles.hintText, { color: colors.textTertiary }]}>
          账号消息在前台每 2 分钟及切回应用时检查，后台由系统定时检查（最短约 15
          分钟，实际频率由系统调度）；新热帖优先由服务端推送（点击直达帖子详情，不计入桌面未读角标，前台浏览时自动静默），服务端暂不可用时自动回退本地后台检查，账号凭证仅保存在本机。
        </Text>

        {hasWebSession && !hasToken ? (
          <View
            style={[
              styles.infoBanner,
              {
                backgroundColor: `${colors.brand}12`,
                borderColor: `${colors.brand}30`,
              },
            ]}
          >
            <Ionicons name="information-circle-outline" size={17} color={colors.brand} />
            <Text
              style={[typography.metadata, styles.infoBannerText, { color: colors.textSecondary }]}
            >
              当前为网页会话模式，新回复与新收藏将合并提醒；配置 API v2 Token
              后支持精确区分两类通知。
            </Text>
          </View>
        ) : !isAuthenticated ? (
          <View
            style={[
              styles.infoBanner,
              {
                backgroundColor: colors.card,
                borderColor: colors.divider,
              },
            ]}
          >
            <Ionicons name="person-outline" size={17} color={colors.textSecondary} />
            <Text
              style={[typography.metadata, styles.infoBannerText, { color: colors.textSecondary }]}
            >
              未登录时仍可接收「新热帖通知」；登录 V2EX 账号后可同时接收签到、新回复与新收藏通知。
            </Text>
          </View>
        ) : null}

        {__DEV__ && anyNotifyEnabled ? (
          <>
            <Text
              style={[
                typography.sectionHeader,
                styles.sectionTitle,
                { color: colors.textSecondary },
              ]}
            >
              调试
            </Text>
            <View style={[styles.card, { backgroundColor: colors.card }]}>
              <Pressable
                onPress={() => void handleSendTest()}
                style={({ pressed }) => [styles.actionRow, { opacity: pressed ? 0.6 : 1 }]}
              >
                <Ionicons name="paper-plane-outline" size={18} color={colors.brand} />
                <Text style={[typography.body, { color: colors.brand, flex: 1 }]}>
                  发送示例通知
                </Text>
                <Ionicons name="chevron-forward" size={16} color={colors.textTertiary} />
              </Pressable>

              <View style={[styles.divider, { backgroundColor: colors.divider }]} />

              <Pressable
                onPress={() => void handleSendTestHotTopic()}
                style={({ pressed }) => [styles.actionRow, { opacity: pressed ? 0.6 : 1 }]}
              >
                <Ionicons name="flame-outline" size={18} color={colors.brand} />
                <Text style={[typography.body, { color: colors.brand, flex: 1 }]}>
                  发送热帖示例通知
                </Text>
                <Ionicons name="chevron-forward" size={16} color={colors.textTertiary} />
              </Pressable>
            </View>
          </>
        ) : null}
      </ScrollView>
    </SafeScreen>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  content: {
    padding: spacing.lg,
    paddingBottom: 40,
  },
  sectionTitle: {
    marginTop: spacing.lg,
    marginBottom: spacing.sm,
    marginLeft: spacing.xs,
  },
  card: {
    borderRadius: radius.card,
    borderCurve: 'continuous',
    padding: spacing.lg,
    gap: spacing.md,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: 2,
  },
  iconBadge: {
    width: 34,
    height: 34,
    borderRadius: 10,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  switchMeta: {
    flex: 1,
    gap: 2,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
  },
  hintText: {
    marginTop: spacing.md,
    paddingHorizontal: spacing.xs,
    lineHeight: 18,
  },
  infoBanner: {
    marginTop: spacing.md,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radius.md,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
  },
  infoBannerText: {
    flex: 1,
    lineHeight: 18,
  },
  syncWarningBanner: {
    marginTop: spacing.md,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radius.md,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
  },
  syncWarningIcon: {
    marginTop: 1,
  },
  syncWarningBody: {
    flex: 1,
    gap: spacing.sm,
  },
  syncRetryButton: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: 4,
  },
});
