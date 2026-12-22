import { usePathname } from 'expo-router';
import {
  Drawer,
  getDrawerStatusFromState,
  type DrawerContentComponentProps,
} from 'expo-router/drawer';
import React, { useCallback, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSharedValue } from 'react-native-reanimated';

import { AppDrawerContent } from '@/components/AppDrawerContent';
import { useCollapsedDetail } from '@/hooks/useDeviceLayout';
import { useDuo } from '@/hooks/useDuo';
import { useAppTheme } from '@/theme/ThemeProvider';
import { configureDrawerGesture, DrawerPanContext, type DrawerPanRef } from '@/utils/drawerGesture';
import { onDrawerGestureEnd, onDrawerGestureStart } from '@/utils/drawerGestureGuard';
import { SWIPE_EDGE_WIDTH, SWIPE_MIN_DISTANCE, type SwipeStart } from '@/utils/drawerSwipe';

const TOP_LEVEL_TAB_PATHS = new Set(['/', '/nodes', '/notifications', '/me', '/search']);
const DRAWER_PREMOUNT_DELAY_MS = 1_200;

/**
 * 延迟抽屉重内容的首次挂载，避免冷启动首帧立即渲染完整抽屉子树与订阅；
 * 打开抽屉时立即挂载，或冷启动 1.2s 后静默预挂载，保证首次边缘滑出无空白闪烁。
 */
const DeferredDrawerContent = React.memo(function DeferredDrawerContent(
  props: DrawerContentComponentProps,
) {
  const { colors } = useAppTheme();
  const isOpen = getDrawerStatusFromState(props.state, 'closed') === 'open';
  const [mounted, setMounted] = useState(isOpen);

  if (isOpen && !mounted) {
    setMounted(true);
  }

  useEffect(() => {
    if (mounted) return;
    const timer = setTimeout(() => {
      setMounted(true);
    }, DRAWER_PREMOUNT_DELAY_MS);
    return () => clearTimeout(timer);
  }, [mounted]);

  if (!mounted) {
    return <View style={{ flex: 1, backgroundColor: colors.card }} />;
  }

  return <AppDrawerContent {...props} />;
});

export default function DrawerLayout() {
  const { colors } = useAppTheme();
  const { isDuo } = useDuo();
  const collapsedDetail = useCollapsedDetail();
  const pathname = usePathname();
  const isTopLevelTab = TOP_LEVEL_TAB_PATHS.has(pathname);
  const drawerPan = React.useRef<DrawerPanRef['current']>(undefined);
  const start = useSharedValue<SwipeStart>({ x: 0, y: 0, time: 0 });

  const renderDrawerContent = useCallback(
    (props: DrawerContentComponentProps) => <DeferredDrawerContent {...props} />,
    [],
  );

  return (
    <DrawerPanContext.Provider value={drawerPan}>
      <Drawer
        drawerContent={renderDrawerContent}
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
