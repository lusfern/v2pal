import Ionicons from '@react-native-vector-icons/ionicons';
import { useSegments } from 'expo-router';
import { NativeTabs } from 'expo-router/native-tabs';
import React, { useEffect, useState } from 'react';
import { Platform, type ColorValue } from 'react-native';

import { useMyBalance } from '@/api';
import { useCollapsedDetail, useSplitTabBar } from '@/hooks/useDeviceLayout';
import { useDuo } from '@/hooks/useDuo';
import {
  hasMessageNotificationsEnabled,
  syncAppBadgeCount,
  useNotificationPreferences,
  useTokenUnreadCount,
} from '@/services/backgroundNotifications';
import { TabBadgeContext } from '@/store/TabBadgeContext';
import { useAuth } from '@/store/AuthProvider';
import { useAppTheme } from '@/theme/ThemeProvider';
import { emitHomeTabRefresh } from '@/utils/homeRefreshEvent';
import { emitSearchFocusRequest } from '@/utils/searchFocusEvent';
import { scheduleTabBarScrollSync } from '@/utils/tabBarScrollSync';

const TOP_LEVEL_TAB_SEGMENTS = new Set(['index', 'nodes', 'notifications', 'me', 'search']);
const SUPPORTS_TAB_BAR_MINIMIZE =
  Platform.OS === 'ios' && Number.parseInt(String(Platform.Version), 10) >= 26;

type IoniconName = React.ComponentProps<typeof Ionicons>['name'];

/**
 * 精致小尺寸 TabBar 图标：通过自定义 family 将向量图标尺寸收敛至 19pt，
 * 搭配淡雅的低饱和度色彩，提升原生 TabBar 的精致感。
 */
const RefinedIonicons = {
  getImageSource: (name: IoniconName, _size: number, color: ColorValue) =>
    Ionicons.getImageSource(name, 19, color),
};

/**
 * 使用 Expo Router `NativeTabs` 原生 TabBar：
 * - 核心 Tab：首页、节点、消息、我的、搜索
 * - 在普通 iPhone 上表现为系统原生底部 TabBar
 * - 在 iPhone Duo（折叠态 / 书本态 / 分屏态）上由 iOS 系统自动适配为侧边垂直导航栏（Vertical Rail）
 */
export default function TabsLayout() {
  const { colors } = useAppTheme();
  const { isDuo } = useDuo();
  const collapsedDetail = useCollapsedDetail();
  const { isAuthenticated, hasWebSession } = useAuth();
  const { data: myBalance } = useMyBalance();
  const segments: readonly string[] = useSegments();
  const [routeHidesTabs, setIsTabBarHidden] = useState(false);
  const splitTabBar = useSplitTabBar(segments);
  const isTabBarHidden = routeHidesTabs || collapsedDetail || splitTabBar;

  const { preferences: notifyPrefs } = useNotificationPreferences();
  const messageNotifyEnabled = hasMessageNotificationsEnabled(notifyPrefs);
  const tokenUnreadCount = useTokenUnreadCount();

  const unreadCount = isAuthenticated
    ? hasWebSession
      ? (myBalance?.unreadNotifications ?? 0)
      : tokenUnreadCount
    : 0;
  const unreadBadge =
    unreadCount > 0 ? (unreadCount > 99 ? '99+' : String(unreadCount)) : undefined;

  useEffect(() => {
    if (messageNotifyEnabled) {
      void syncAppBadgeCount(unreadCount);
    }
  }, [messageNotifyEnabled, unreadCount]);

  if (segments[1] === '(tabs)') {
    const subSegment = segments[3];
    const shouldHide = Boolean(subSegment && !TOP_LEVEL_TAB_SEGMENTS.has(subSegment));
    if (shouldHide !== routeHidesTabs) {
      setIsTabBarHidden(shouldHide);
    }
  }

  const routeSignature = segments.join('/');
  const isTabsActive = segments[1] === '(tabs)';
  useEffect(() => {
    if (!isTabsActive || isTabBarHidden) return;
    scheduleTabBarScrollSync({ force: true });
  }, [isTabsActive, isTabBarHidden, routeSignature]);

  const inactiveColor = colors.isDark ? '#6E7176' : '#A6AAB2';
  const activeColor = colors.brand;
  const contentStyle = isDuo ? { backgroundColor: colors.card } : undefined;

  const tabs = (
    <NativeTabs
      hidden={isTabBarHidden}
      minimizeBehavior={SUPPORTS_TAB_BAR_MINIMIZE ? 'onScrollDown' : undefined}
      labelVisibilityMode="labeled"
      tintColor={activeColor}
      backgroundColor={colors.tabBarBg}
      blurEffect="none"
      shadowColor={colors.divider}
      disableTransparentOnScrollEdge
      indicatorColor={colors.surface2}
      iconColor={{ default: inactiveColor, selected: activeColor }}
      labelStyle={{
        default: { color: inactiveColor, fontSize: 10, fontWeight: '400' },
        selected: { color: activeColor, fontSize: 10, fontWeight: '500' },
      }}
    >
      <NativeTabs.Trigger
        name="(home)"
        contentStyle={contentStyle}
        disableScrollToTop
        listeners={({ navigation }) => ({
          tabPress: () => {
            if (navigation.isFocused() && !isTabBarHidden) {
              emitHomeTabRefresh();
            }
          },
        })}
      >
        <NativeTabs.Trigger.Label>首页</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon
          renderingMode="template"
          sf={{ default: 'house', selected: 'house.fill' }}
          src={<NativeTabs.Trigger.VectorIcon family={RefinedIonicons} name="home-outline" />}
        />
      </NativeTabs.Trigger>

      <NativeTabs.Trigger name="(nodes)" contentStyle={contentStyle}>
        <NativeTabs.Trigger.Label>节点</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon
          renderingMode="template"
          sf={{ default: 'square.grid.2x2', selected: 'square.grid.2x2.fill' }}
          src={<NativeTabs.Trigger.VectorIcon family={RefinedIonicons} name="grid-outline" />}
        />
      </NativeTabs.Trigger>

      <NativeTabs.Trigger name="(notifications)" contentStyle={contentStyle}>
        <NativeTabs.Trigger.Label>消息</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon
          renderingMode="template"
          sf={{ default: 'bell', selected: 'bell.fill' }}
          src={
            <NativeTabs.Trigger.VectorIcon family={RefinedIonicons} name="notifications-outline" />
          }
        />
        <NativeTabs.Trigger.Badge hidden={!unreadBadge}>{unreadBadge}</NativeTabs.Trigger.Badge>
      </NativeTabs.Trigger>

      <NativeTabs.Trigger name="(me)" contentStyle={contentStyle}>
        <NativeTabs.Trigger.Label>我的</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon
          renderingMode="template"
          sf={{ default: 'person', selected: 'person.fill' }}
          src={<NativeTabs.Trigger.VectorIcon family={RefinedIonicons} name="person-outline" />}
        />
      </NativeTabs.Trigger>

      <NativeTabs.Trigger
        name="(search)"
        role="search"
        contentStyle={contentStyle}
        listeners={
          Platform.OS === 'android'
            ? {
                tabPress: () => {
                  emitSearchFocusRequest();
                },
              }
            : undefined
        }
      >
        <NativeTabs.Trigger.Label>搜索</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon
          renderingMode="template"
          sf="magnifyingglass"
          src={<NativeTabs.Trigger.VectorIcon family={RefinedIonicons} name="search-outline" />}
        />
      </NativeTabs.Trigger>
    </NativeTabs>
  );

  return Platform.OS === 'android' ? (
    <TabBadgeContext.Provider value={unreadBadge}>{tabs}</TabBadgeContext.Provider>
  ) : (
    tabs
  );
}
