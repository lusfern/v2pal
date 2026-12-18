import { usePathname } from 'expo-router';
import { Drawer } from 'expo-router/drawer';
import React from 'react';
import { StyleSheet } from 'react-native';
import { useSharedValue } from 'react-native-reanimated';

import { AppDrawerContent } from '@/components/AppDrawerContent';
import { useCollapsedDetail } from '@/hooks/useDeviceLayout';
import { useDuo } from '@/hooks/useDuo';
import { useAppTheme } from '@/theme/ThemeProvider';
import { configureDrawerGesture, DrawerPanContext, type DrawerPanRef } from '@/utils/drawerGesture';
import { onDrawerGestureEnd, onDrawerGestureStart } from '@/utils/drawerGestureGuard';
import { SWIPE_EDGE_WIDTH, SWIPE_MIN_DISTANCE, type SwipeStart } from '@/utils/drawerSwipe';

const TOP_LEVEL_TAB_PATHS = new Set(['/', '/nodes', '/notifications', '/me', '/search']);

export default function DrawerLayout() {
  const { colors } = useAppTheme();
  const { isDuo } = useDuo();
  const collapsedDetail = useCollapsedDetail();
  const pathname = usePathname();
  const isTopLevelTab = TOP_LEVEL_TAB_PATHS.has(pathname);
  const drawerPan = React.useRef<DrawerPanRef['current']>(undefined);
  const start = useSharedValue<SwipeStart>({ x: 0, y: 0, time: 0 });

  return (
    <DrawerPanContext.Provider value={drawerPan}>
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
          swipeEdgeWidth: SWIPE_EDGE_WIDTH,
          swipeMinDistance: SWIPE_MIN_DISTANCE,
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
          options={({ navigation }) => {
            const openFromFeed = () => {
              // 分页先识别时 Drawer 不会发出 gestureEnd，仍需拦截松手时的卡片点击。
              onDrawerGestureEnd();
              navigation.dispatch({ type: 'OPEN_DRAWER' });
            };
            return {
              title: 'V2EX',
              configureGestureHandler: (gesture) =>
                configureDrawerGesture(
                  gesture,
                  start,
                  drawerPan,
                  pathname === '/' ? openFromFeed : undefined,
                ),
            };
          }}
        />
      </Drawer>
    </DrawerPanContext.Provider>
  );
}
