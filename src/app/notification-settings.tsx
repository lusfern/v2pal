import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from 'expo-haptics';
import { router, Stack } from 'expo-router';
import { useState } from 'react';
import {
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
import { SafeScreen } from '@/components/SafeScreen';
import { useAutoCheckinPreference } from '@/services/autoCheckin';
import {
  hasAnyNotificationEnabled,
  sendTestLocalNotification,
  setAllNotificationPreferences,
  setNotificationPreference,
  useNotificationPreferences,
  type NotificationPreferenceKey,
} from '@/services/backgroundNotifications';
import { useAuth } from '@/store/AuthProvider';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing, typography } from '@/theme/tokens';
import { toastError, toastSuccess } from '@/utils/toast';

export default function NotificationSettingsScreen() {
  const { colors } = useAppTheme();
  const { isAuthenticated, hasToken, hasWebSession } = useAuth();
  const { enabled: autoCheckinEnabled } = useAutoCheckinPreference();
  const { preferences: notifyPrefs } = useNotificationPreferences();
  const [isUpdating, setIsUpdating] = useState(false);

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
    if (isUpdating) return;
    void Haptics.selectionAsync();
    setIsUpdating(true);
    try {
      const result = await setAllNotificationPreferences(nextValue);
      if (nextValue && !result.granted) {
        showPermissionAlert();
      }
    } finally {
      setIsUpdating(false);
    }
  };

  const handleToggleType = async (key: NotificationPreferenceKey, nextValue: boolean) => {
    if (isUpdating) return;
    void Haptics.selectionAsync();
    setIsUpdating(true);
    try {
      const result = await setNotificationPreference(key, nextValue);
      if (nextValue && !result.granted) {
        showPermissionAlert();
      }
    } finally {
      setIsUpdating(false);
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
                允许在后台接收签到与社区消息提醒
              </Text>
            </View>
            <Switch
              value={anyNotifyEnabled}
              disabled={isUpdating}
              onValueChange={(val) => void handleToggleMaster(val)}
              trackColor={{ false: colors.surface2, true: colors.brand }}
              ios_backgroundColor={colors.surface2}
            />
          </View>
        </View>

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
                      ? '自动签到成功领取铜币后发送系统通知'
                      : '需先在设置中开启「自动签到」后生效'}
                  </Text>
                </View>
                <Switch
                  value={notifyPrefs.checkin}
                  disabled={isUpdating}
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
                  disabled={isUpdating}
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
                  disabled={isUpdating}
                  onValueChange={(val) => void handleToggleType('collect', val)}
                  trackColor={{ false: colors.surface2, true: colors.brand }}
                  ios_backgroundColor={colors.surface2}
                />
              </View>
            </View>
          </>
        ) : null}

        <Text style={[typography.metadata, styles.hintText, { color: colors.textTertiary }]}>
          前台每 2 分钟及切回应用时自动检查，后台由系统定时检查（最短间隔约 15
          分钟，实际频率由系统调度）；新回复与新收藏会同步更新桌面角标，账号凭证仅保存在本机。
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
              登录 V2EX 账号后即可接收后台消息与签到成功通知。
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
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: 4,
  },
});
