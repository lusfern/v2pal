import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from 'expo-haptics';
import { Stack } from 'expo-router';
import React from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { EmptyState } from '@/components/EmptyState';
import { SafeScreen } from '@/components/SafeScreen';
import { useModeration } from '@/store/ModerationProvider';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing, typography } from '@/theme/tokens';
import { formatDate } from '@/utils/format';
import { toastSuccess } from '@/utils/toast';

export default function ModerationScreen() {
  const { colors } = useAppTheme();
  const {
    blockedUsers,
    hiddenTopics,
    hiddenReplyIds,
    unblockUser,
    unhideTopic,
    clearAllModeration,
  } = useModeration();

  const hasAny = blockedUsers.length > 0 || hiddenTopics.length > 0 || hiddenReplyIds.length > 0;

  const handleClearAll = () => {
    Alert.alert('清空全部屏蔽记录', '确定解除所有已屏蔽用户、已隐藏主题和回复吗？', [
      { text: '取消', style: 'cancel' },
      {
        text: '确认清空',
        style: 'destructive',
        onPress: async () => {
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          await clearAllModeration();
          toastSuccess('已清空全部屏蔽记录');
        },
      },
    ]);
  };

  return (
    <SafeScreen>
      <Stack.Screen options={{ title: '屏蔽管理' }} />

      {!hasAny ? (
        <EmptyState
          icon="shield-checkmark-outline"
          title="暂无屏蔽记录"
          description="在主题详情、回复或用户主页中，你可以随时举报不当内容或屏蔽指定用户。"
        />
      ) : (
        <ScrollView
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={styles.content}
        >
          {blockedUsers.length > 0 ? (
            <>
              <Text
                style={[
                  typography.sectionHeader,
                  styles.sectionTitle,
                  { color: colors.textSecondary },
                ]}
              >
                已屏蔽用户 ({blockedUsers.length})
              </Text>
              <View style={[styles.card, { backgroundColor: colors.card }]}>
                {blockedUsers.map((item, idx) => (
                  <React.Fragment key={item.username.toLowerCase()}>
                    {idx > 0 ? (
                      <View style={[styles.divider, { backgroundColor: colors.divider }]} />
                    ) : null}
                    <View style={styles.row}>
                      <View style={styles.rowInfo}>
                        <Text
                          style={[
                            typography.body,
                            { color: colors.textPrimary, fontWeight: '600' },
                          ]}
                          numberOfLines={1}
                        >
                          @{item.username}
                        </Text>
                        <Text style={[typography.metadata, { color: colors.textTertiary }]}>
                          屏蔽于 {formatDate(Math.floor(item.blockedAt / 1000))}
                        </Text>
                      </View>
                      <Pressable
                        onPress={async () => {
                          void Haptics.selectionAsync();
                          await unblockUser(item.username);
                          toastSuccess(`已取消屏蔽 @${item.username}`);
                        }}
                        style={({ pressed }) => [
                          styles.actionPill,
                          {
                            backgroundColor: colors.surface2,
                            opacity: pressed ? 0.65 : 1,
                          },
                        ]}
                      >
                        <Text style={[typography.metadata, { color: colors.textPrimary }]}>
                          解除屏蔽
                        </Text>
                      </Pressable>
                    </View>
                  </React.Fragment>
                ))}
              </View>
            </>
          ) : null}

          {hiddenTopics.length > 0 ? (
            <>
              <Text
                style={[
                  typography.sectionHeader,
                  styles.sectionTitle,
                  { color: colors.textSecondary },
                ]}
              >
                已隐藏主题 ({hiddenTopics.length})
              </Text>
              <View style={[styles.card, { backgroundColor: colors.card }]}>
                {hiddenTopics.map((item, idx) => (
                  <React.Fragment key={item.id}>
                    {idx > 0 ? (
                      <View style={[styles.divider, { backgroundColor: colors.divider }]} />
                    ) : null}
                    <View style={styles.row}>
                      <View style={styles.rowInfo}>
                        <Text
                          style={[typography.body, { color: colors.textPrimary }]}
                          numberOfLines={2}
                        >
                          {item.title || `主题 #${item.id}`}
                        </Text>
                        <Text style={[typography.metadata, { color: colors.textTertiary }]}>
                          #{item.id} • 隐藏于 {formatDate(Math.floor(item.hiddenAt / 1000))}
                        </Text>
                      </View>
                      <Pressable
                        onPress={async () => {
                          void Haptics.selectionAsync();
                          await unhideTopic(item.id);
                          toastSuccess('已恢复显示该主题');
                        }}
                        style={({ pressed }) => [
                          styles.actionPill,
                          {
                            backgroundColor: colors.surface2,
                            opacity: pressed ? 0.65 : 1,
                          },
                        ]}
                      >
                        <Text style={[typography.metadata, { color: colors.textPrimary }]}>
                          恢复显示
                        </Text>
                      </Pressable>
                    </View>
                  </React.Fragment>
                ))}
              </View>
            </>
          ) : null}

          {hiddenReplyIds.length > 0 ? (
            <View style={[styles.infoBox, { backgroundColor: colors.card }]}>
              <Ionicons name="eye-off-outline" size={16} color={colors.textSecondary} />
              <Text style={[typography.metadata, { color: colors.textSecondary, flex: 1 }]}>
                已隐藏 {hiddenReplyIds.length} 条已举报回复，可通过下方按钮一并重置。
              </Text>
            </View>
          ) : null}

          <Pressable
            onPress={handleClearAll}
            style={({ pressed }) => [
              styles.clearBtn,
              {
                borderColor: colors.alert,
                opacity: pressed ? 0.7 : 1,
              },
            ]}
          >
            <Ionicons name="trash-outline" size={16} color={colors.alert} />
            <Text style={[typography.body, { color: colors.alert, fontWeight: '600' }]}>
              清空全部屏蔽记录
            </Text>
          </Pressable>
        </ScrollView>
      )}
    </SafeScreen>
  );
}

const styles = StyleSheet.create({
  content: {
    padding: spacing.lg,
    paddingBottom: 40,
    gap: spacing.md,
  },
  sectionTitle: {
    marginTop: spacing.xs,
    marginLeft: spacing.xs,
  },
  card: {
    borderRadius: radius.card,
    padding: spacing.lg,
    gap: spacing.md,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  rowInfo: {
    flex: 1,
    gap: 2,
  },
  actionPill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radius.pill,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
  },
  infoBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radius.card,
  },
  clearBtn: {
    marginTop: spacing.sm,
    height: 44,
    borderRadius: radius.pill,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
});
