import { usePathname } from 'expo-router';
import { Drawer } from 'expo-router/drawer';
import React from 'react';
import { StyleSheet } from 'react-native';

import { AppDrawerContent } from '@/components/AppDrawerContent';
import { useCollapsedDetail } from '@/hooks/useDeviceLayout';
import { useDuo } from '@/hooks/useDuo';
import { useAppTheme } from '@/theme/ThemeProvider';
import { onDrawerGestureEnd, onDrawerGestureStart } from '@/utils/drawerGestureGuard';

const TOP_LEVEL_TAB_PATHS = new Set(['/', '/nodes', '/me', '/search']);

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
        swipeEdgeWidth: 64,
        swipeMinDistance: 36,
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
