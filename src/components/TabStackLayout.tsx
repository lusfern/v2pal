import { Stack } from 'expo-router';
import React from 'react';

import { useDuo } from '@/hooks/useDuo';
import { useAppTheme } from '@/theme/ThemeProvider';

export function TabStackLayout() {
  const { colors } = useAppTheme();
  const { isDuo } = useDuo();

  return (
    <Stack
      screenOptions={{
        headerShadowVisible: false,
        headerStyle: { backgroundColor: colors.card },
        headerTintColor: colors.textPrimary,
        headerTitleStyle: { color: colors.textPrimary },
        contentStyle: { backgroundColor: isDuo ? colors.card : colors.canvas },
      }}
    >
      <Stack.Screen
        name="topic/[id]"
        options={{
          title: '主题详情',
          headerBackButtonDisplayMode: 'minimal',
        }}
      />
      <Stack.Screen
        name="node/[name]"
        options={{
          title: '节点',
          headerBackButtonDisplayMode: 'minimal',
        }}
      />
      <Stack.Screen
        name="member/[username]"
        options={{
          title: '用户主页',
          headerBackButtonDisplayMode: 'minimal',
        }}
      />
      <Stack.Screen
        name="notifications"
        options={{
          title: '消息',
          headerBackButtonDisplayMode: 'minimal',
        }}
      />
      <Stack.Screen
        name="settings"
        options={{
          title: '设置',
          headerBackButtonDisplayMode: 'minimal',
        }}
      />
      <Stack.Screen
        name="history"
        options={{
          title: '浏览历史',
          headerBackButtonDisplayMode: 'minimal',
        }}
      />
      <Stack.Screen
        name="appearance"
        options={{
          title: '主题个性化',
          headerBackButtonDisplayMode: 'minimal',
        }}
      />
      <Stack.Screen
        name="app-icon"
        options={{
          title: '应用图标',
          headerBackButtonDisplayMode: 'minimal',
        }}
      />
      <Stack.Screen
        name="storage"
        options={{
          title: '清理缓存',
          headerBackButtonDisplayMode: 'minimal',
        }}
      />
      <Stack.Screen
        name="moderation"
        options={{
          title: '屏蔽管理',
          headerBackButtonDisplayMode: 'minimal',
        }}
      />
      <Stack.Screen
        name="legal"
        options={{
          title: '隐私与条款',
          headerBackButtonDisplayMode: 'minimal',
        }}
      />
    </Stack>
  );
}
