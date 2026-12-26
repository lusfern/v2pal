import { Stack } from 'expo-router';
import React from 'react';
import { Platform } from 'react-native';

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
        name="hot-ranking"
        options={{
          title: '近期热议',
          ...(Platform.OS === 'ios'
            ? {
                headerBackButtonDisplayMode: 'minimal',
                headerTransparent: true,
                headerStyle: { backgroundColor: 'transparent' },
                headerShadowVisible: false,
                scrollEdgeEffects: { top: 'hidden' },
              }
            : {
                headerShown: false,
              }),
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
        name="settings"
        options={{
          title: '设置',
          headerBackButtonDisplayMode: 'minimal',
        }}
      />
      <Stack.Screen
        name="tab-nodes"
        options={{
          title: '节点',
          headerBackButtonDisplayMode: 'minimal',
        }}
      />
      <Stack.Screen
        name="tab-notifications"
        options={{
          title: '消息',
          headerBackButtonDisplayMode: 'minimal',
        }}
      />
      <Stack.Screen
        name="tab-me"
        options={{
          title: '我的',
          headerBackButtonDisplayMode: 'minimal',
        }}
      />
      <Stack.Screen
        name="tab-search"
        options={{
          title: '搜索',
          headerBackButtonDisplayMode: 'minimal',
          ...(Platform.OS === 'android' ? { headerShown: false } : null),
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
        name="uploaded-images"
        options={{
          title: '已上传图库',
          headerBackButtonDisplayMode: 'minimal',
        }}
      />
    </Stack>
  );
}
