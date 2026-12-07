import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from 'expo-haptics';
import { router, Stack } from 'expo-router';
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useCurrentMember } from '@/api';
import { EmptyState } from '@/components/EmptyState';
import { MemberProfileContent } from '@/components/MemberProfileContent';
import { SafeScreen } from '@/components/SafeScreen';
import { useAuth } from '@/store/AuthProvider';
import { useBrowsingHistory } from '@/store/BrowsingHistoryProvider';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing, typography } from '@/theme/tokens';

export default function MeScreen() {
  const { isAuthenticated } = useAuth();
  const { items: historyItems } = useBrowsingHistory();
  const { colors } = useAppTheme();

  const { data: member, isLoading: isLoadingMe, refetch: refetchMe } = useCurrentMember();

  const toolbar = (
    <Stack.Toolbar placement="right">
      <Stack.Toolbar.Button
        icon="clock.arrow.circlepath"
        onPress={() => {
          void Haptics.selectionAsync();
          router.push('/history');
        }}
      >
        浏览历史
      </Stack.Toolbar.Button>
      <Stack.Toolbar.Button icon="gearshape" onPress={() => router.push('/settings')}>
        设置
      </Stack.Toolbar.Button>
    </Stack.Toolbar>
  );

  if (!isAuthenticated) {
    return (
      <SafeScreen>
        <Stack.Screen options={{ title: '我的' }} />
        {toolbar}
        <View style={styles.guestContainer}>
          <EmptyState
            icon="person-circle-outline"
            title="尚未登录 V2EX"
            description="登录后即可查看个人资料、发布的主题和历史回复。"
            actionLabel="登录 V2EX"
            onAction={() => router.push('/web-signin')}
          />
          <View style={styles.guestHistoryWrap}>
            <Pressable
              onPress={() => {
                void Haptics.selectionAsync();
                router.push('/history');
              }}
              style={({ pressed }) => [
                styles.guestHistoryBtn,
                {
                  backgroundColor: colors.card,
                  borderColor: colors.divider,
                  opacity: pressed ? 0.72 : 1,
                },
              ]}
            >
              <Ionicons name="time-outline" size={16} color={colors.textSecondary} />
              <Text style={[typography.body, { color: colors.textPrimary, fontWeight: '600' }]}>
                浏览历史
              </Text>
              {historyItems.length > 0 ? (
                <Text
                  style={[typography.metadata, { color: colors.textTertiary }]}
                  allowFontScaling={false}
                >
                  {historyItems.length}
                </Text>
              ) : null}
              <Ionicons name="chevron-forward" size={15} color={colors.textTertiary} />
            </Pressable>
          </View>
        </View>
      </SafeScreen>
    );
  }

  return (
    <SafeScreen>
      <Stack.Screen options={{ title: member?.username || '我的' }} />
      {toolbar}
      <MemberProfileContent
        username={member?.username}
        member={member}
        isLoadingMember={isLoadingMe}
        onRefreshMember={() => void refetchMe()}
        isSelf
      />
    </SafeScreen>
  );
}

const styles = StyleSheet.create({
  guestContainer: {
    flex: 1,
  },
  guestHistoryWrap: {
    alignItems: 'center',
    paddingBottom: spacing.xxl,
  },
  guestHistoryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm + 2,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
  },
});
