import { usePathname } from 'expo-router';
import { Drawer } from 'expo-router/drawer';
import React from 'react';
import { StyleSheet } from 'react-native';
import type { LegacyPanGesture, PanGesture } from 'react-native-gesture-handler';

import { AppDrawerContent } from '@/components/AppDrawerContent';
import { useCollapsedDetail } from '@/hooks/useDeviceLayout';
import { useDuo } from '@/hooks/useDuo';
import { useAppTheme } from '@/theme/ThemeProvider';
import { onDrawerGestureEnd, onDrawerGestureStart } from '@/utils/drawerGestureGuard';

const TOP_LEVEL_TAB_PATHS = new Set(['/', '/nodes', '/notifications', '/me', '/search']);

function configureDrawerGesture<T extends LegacyPanGesture | PanGesture>(gesture: T): T {
  // SDK 58 的 Drawer 类型声明为 RNGH 3，实际使用 Gesture.Pan() 构建手势。
  if (!('failOffsetY' in gesture)) return gesture;

  // 只有抽屉关闭时才限定边缘宽度。允许右滑略带斜度，左滑交给横向分页。
  const { hitSlop } = gesture.config;
  if (hitSlop && typeof hitSlop === 'object' && 'width' in hitSlop && hitSlop.width != null) {
    gesture.activeOffsetX([-5, 4]).failOffsetX(-4).failOffsetY([-10, 10]);
  }
  return gesture;
}

export default function DrawerLayout() {
  const { colors } = useAppTheme();
  const { isDuo } = useDuo();
  const collapsedDetail = useCollapsedDetail();
  const pathname = usePathname();
  const isTopLevelTab = TOP_LEVEL_TAB_PATHS.has(pathname);

  return (
    <Drawer
      drawerContent={(props) => <AppDrawerContent {...props} />}
      screenListeners={{
        gestureStart: () => onDrawerGestureStart(),
        gestureEnd: () => onDrawerGestureEnd(),
        gestureCancel: () => onDrawerGestureEnd(),
        transitionStart: () => onDrawerGestureStart(),
        transitionEnd: () => onDrawerGestureEnd(),
      }}
      screenOptions={{
        headerShown: false,
        sceneStyle: isDuo ? { backgroundColor: colors.card } : undefined,
        drawerPosition: 'left',
        drawerType: 'front',
        swipeEnabled: isTopLevelTab && !collapsedDetail,
        swipeEdgeWidth: 80,
        swipeMinDistance: 28,
        configureGestureHandler: configureDrawerGesture,
        overlayColor: 'rgba(0, 0, 0, 0.35)',
        drawerStyle: {
          width: 296,
          backgroundColor: colors.card,
          borderRightWidth: StyleSheet.hairlineWidth,
          borderRightColor: colors.divider,
        },
      }}
    >
      <Drawer.Screen
        name="(tabs)"
        options={{
          title: 'V2EX',
        }}
      />
    </Drawer>
  );
}
