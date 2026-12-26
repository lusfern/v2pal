import { useObserve } from 'expo-observe';
import { Stack, useLocalSearchParams } from 'expo-router';
import React, { useEffect } from 'react';

import { useMemberProfile } from '@/api';
import { MemberProfileContent } from '@/components/MemberProfileContent';
import { SafeScreen } from '@/components/SafeScreen';

export default function MemberDetailScreen() {
  const { username } = useLocalSearchParams<{ username: string }>();
  const memberUsername = username ?? '';

  const {
    data: member,
    isLoading: isLoadingMember,
    refetch: refetchMember,
  } = useMemberProfile(memberUsername);
  const { markInteractive } = useObserve();

  useEffect(() => {
    if (isLoadingMember) return;
    markInteractive();
  }, [isLoadingMember, markInteractive]);

  return (
    <SafeScreen>
      <Stack.Screen options={{ title: member?.username || memberUsername || '用户主页' }} />
      <MemberProfileContent
        username={memberUsername}
        member={member}
        isLoadingMember={isLoadingMember}
        onRefreshMember={() => refetchMember()}
      />
    </SafeScreen>
  );
}
