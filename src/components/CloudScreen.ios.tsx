import { router, Stack } from 'expo-router';
import { Fragment } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';

import { promptTokenConflict } from '@/components/CloudStartup.ios';
import { HeaderToolbar } from '@/components/HeaderToolbar';
import { SafeScreen } from '@/components/SafeScreen';
import { configure, restoreToken, synchronize, useCloudStatus } from '@/services/cloud/sync.ios';
import { useAuth } from '@/store/AuthProvider';
import type { Group } from '@/store/cloudEvents';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing, typography } from '@/theme/tokens';

export const CLOUD_SYNC_OPTIONS: readonly [Group, string][] = [
  ['appearance', '外观与个性化'],
  ['tabs', '首页标签配置'],
  ['uploadedImages', '已上传图库'],
  ['draft', '发帖草稿'],
  ['history', '浏览历史'],
  ['nodes', '最近发帖节点'],
  ['search', '搜索历史'],
  ['font', '字体大小'],
  ['imgur', '图床 ID（Imgur）'],
  ['token', 'API Token'],
];

export function toggleCloudOption(key: Group | 'enabled', next: boolean) {
  if (key === 'token' && next) {
    Alert.alert(
      '同步 API Token？',
      '当前及后续登录账号的 Token 将加密保存到 iCloud。同一 Apple 账户下的其他设备可通过它登录 V2EX。关闭同步或退出登录会保留云端副本。',
      [
        { text: '取消', style: 'cancel' },
        { text: '开启同步', onPress: () => void configure('token', true) },
      ],
    );
    return;
  }
  void configure(key, next);
}

function confirmDelete() {
  Alert.alert(
    '删除 iCloud 数据？',
    '将删除此 Apple 账户下所有 V2Pal 账号的云端数据，包括当前未勾选的项目。本机数据会保留，其他设备下次连接时将停止同步。',
    [
      { text: '取消', style: 'cancel' },
      { text: '删除', style: 'destructive', onPress: () => void synchronize('delete') },
    ],
  );
}
export default function CloudScreen() {
  const { colors } = useAppTheme();
  const { loginWithToken, accountKey } = useAuth();
  const { config, busy, error, ready, accounts, conflictTag, pushWarning, pendingCount } =
    useCloudStatus();
  const { enabled, groups, last, bytes } = config;
  const disabled = busy || !ready;
  const body = [typography.body, { color: colors.textPrimary }];
  const hint = [typography.metadata, styles.hint, { color: colors.textSecondary }];
  const card = [styles.card, { backgroundColor: colors.card }];
  const divider = (
    <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: colors.divider }} />
  );
  const toggle = (key: Group | 'enabled', title: string, value: boolean) => (
    <View style={styles.row}>
      <Text style={body}>{title}</Text>
      <Switch
        accessibilityLabel={title}
        value={value}
        disabled={disabled}
        onValueChange={(next) => toggleCloudOption(key, next)}
        trackColor={{ true: colors.brand, false: colors.surface2 }}
      />
    </View>
  );
  return (
    <SafeScreen>
      <Stack.Screen options={{ title: 'iCloud 同步' }} />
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
      <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.content}>
        <View style={card}>
          {toggle('enabled', 'iCloud 同步', enabled)}
          {busy || enabled || !!error ? (
            <>
              {divider}
              <View style={styles.row}>
                <Text style={[typography.metadata, { color: colors.textSecondary, flex: 1 }]}>
                  {busy
                    ? '正在同步…'
                    : error ||
                      (last ? '上次同步  ' + new Date(last).toLocaleString('zh-CN') : '等待同步')}
                </Text>
                {busy ? <ActivityIndicator /> : null}
              </View>
            </>
          ) : null}
        </View>
        <Text style={hint}>
          开启后默认同步外观、首页标签配置、已上传图库与发帖草稿。关闭同步会保留本机和云端数据，并重置同步选项。
        </Text>
        {enabled && pushWarning && (
          <Text style={hint}>暂时无法订阅 iCloud 变更，重新打开 App 时仍会同步。</Text>
        )}
        {enabled && pendingCount > 0 && (
          <Text style={hint}>
            有 {pendingCount} 项更改待同步。其他账号的更改会在切回该账号后继续同步。
          </Text>
        )}
        {enabled && conflictTag && (
          <View style={card}>
            <Pressable
              accessibilityRole="button"
              disabled={disabled}
              style={styles.row}
              onPress={() => promptTokenConflict(accountKey, conflictTag, loginWithToken)}
            >
              <Text style={[typography.body, { color: colors.alert }]}>
                处理 @{accountKey.slice(5)} 的 Token 冲突
              </Text>
            </Pressable>
          </View>
        )}
        {enabled && (
          <>
            <Text style={hint}>同步内容</Text>
            <View style={card}>
              {CLOUD_SYNC_OPTIONS.map(([key, label], i) => (
                <Fragment key={key}>
                  {i > 0 ? divider : null}
                  {toggle(key, label, groups[key])}
                </Fragment>
              ))}
            </View>
            <Text style={hint}>
              首页标签、最近发帖节点、发帖草稿和搜索历史按 V2EX
              账号分别同步。浏览历史和已上传图库由各账号共享，删除和清空操作也会同步。Cookie
              和屏蔽记录不会上传。
            </Text>
            <Text style={hint}>
              图床仅同步自定义 Imgur Client-ID，已上传图库同步图片链接与上传时间。API Token
              按账号加密同步，在其他设备上需手动确认登录。
            </Text>
            {groups.token && accounts.length > 0 && (
              <View style={card}>
                {accounts.map((scope, index) => (
                  <Fragment key={scope}>
                    {index > 0 ? divider : null}
                    <Pressable
                      accessibilityRole="button"
                      disabled={disabled}
                      style={styles.row}
                      onPress={() =>
                        Alert.alert(
                          '恢复 API Token',
                          '使用 iCloud 中的 Token 登录 @' + scope.slice(5) + '？',
                          [
                            { text: '取消', style: 'cancel' },
                            {
                              text: '登录',
                              onPress: async () => {
                                const ok = await restoreToken(scope, loginWithToken);
                                if (ok === null) return;
                                Alert.alert(
                                  ok
                                    ? '已登录 @' + scope.slice(5)
                                    : '恢复失败，请检查网络、Token 有效期和本机安全存储。',
                                );
                              },
                            },
                          ],
                        )
                      }
                    >
                      <Text style={[typography.body, { color: colors.brand }]}>
                        恢复 @{scope.slice(5)} 的 API Token
                      </Text>
                    </Pressable>
                  </Fragment>
                ))}
              </View>
            )}
          </>
        )}
        <Text style={hint}>数据管理</Text>
        <View style={card}>
          {enabled ? (
            <>
              <View style={styles.row}>
                <Text style={body}>云端数据大小</Text>
                <Text style={[typography.metadata, { color: colors.textSecondary }]}>
                  {last ? (bytes / 1024).toFixed(1) + ' KB' : '—'}
                </Text>
              </View>
              {divider}
              <Pressable
                accessibilityRole="button"
                disabled={disabled}
                style={styles.row}
                onPress={() => void synchronize()}
              >
                <Text
                  style={[typography.body, { color: colors.brand, opacity: disabled ? 0.5 : 1 }]}
                >
                  立即同步
                </Text>
              </Pressable>
              {divider}
            </>
          ) : null}
          <Pressable
            accessibilityRole="button"
            disabled={disabled}
            style={styles.row}
            onPress={confirmDelete}
          >
            <Text
              style={[
                typography.body,
                { color: colors.isDark ? '#FF6961' : '#D70015', opacity: disabled ? 0.5 : 1 },
              ]}
            >
              删除 iCloud 数据
            </Text>
          </Pressable>
        </View>
        <Text style={hint}>关闭单项同步后，已同步的云端数据仍会保留。</Text>
      </ScrollView>
    </SafeScreen>
  );
}
const styles = StyleSheet.create({
  content: { padding: spacing.lg, paddingBottom: 40 },
  card: { borderRadius: radius.card, borderCurve: 'continuous', paddingHorizontal: spacing.lg },
  row: {
    minHeight: 50,
    paddingVertical: spacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  hint: {
    marginHorizontal: spacing.xs,
    marginTop: spacing.sm,
    marginBottom: spacing.md,
    lineHeight: 18,
  },
});
