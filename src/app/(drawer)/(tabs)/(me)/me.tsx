import { router, Stack } from 'expo-router';
import React from 'react';

import { useCurrentMember } from '@/api';
import { EmptyState } from '@/components/EmptyState';
import { MemberProfileContent } from '@/components/MemberProfileContent';
import { SafeScreen } from '@/components/SafeScreen';
import { useAuth } from '@/store/AuthProvider';

export default function MeScreen() {
  const { isAuthenticated } = useAuth();

  const {
    data: member,
    isLoading: isLoadingMe,
    refetch: refetchMe,
  } = useCurrentMember();

  const toolbar = (
    <Stack.Toolbar placement="right">
      <Stack.Toolbar.Button
        icon="gearshape"
        onPress={() => router.push('/settings')}
      >
        设置
      </Stack.Toolbar.Button>
    </Stack.Toolbar>
  );

  if (!isAuthenticated) {
    return (
      <SafeScreen>
        <Stack.Screen options={{ title: '我的' }} />
        {toolbar}
        <EmptyState
          icon="person-circle-outline"
          title="尚未登录 V2EX"
          description="登录后即可查看个人资料、发布的主题和历史回复。"
          actionLabel="登录 V2EX"
          onAction={() => router.push('/web-signin')}
        />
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
