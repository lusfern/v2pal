import { useDrawerProgress } from 'expo-router/drawer';
import React, { useContext, useMemo } from 'react';
import { Platform, type ScrollViewProps } from 'react-native';
import { useCollapsingTabsContext, useTabPageContext } from 'react-native-collapsible-tab';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { scrollTo, useAnimatedReaction } from 'react-native-reanimated';

import { DrawerPanContext } from '@/utils/drawerGesture';

function FeedScrollView(props: ScrollViewProps) {
  const drawerPan = useContext(DrawerPanContext);
  const progress = useDrawerProgress();
  const { activeIndexSV, offsets, cancelHeaderAnimations } = useCollapsingTabsContext();
  const { index, scrollRef } = useTabPageContext();
  const offset = offsets[index];

  // 减速时再次触摸会停止惯性。左侧起滑区先让 Drawer 判断方向，避免列表抢走右滑。
  const native = useMemo(() => {
    const gesture = Gesture.Native();
    return drawerPan ? gesture.requireExternalGestureToFail(drawerPan) : gesture;
  }, [drawerPan]);

  // 只在抽屉开始移动时停住当前页和折叠中的页头，不切换列表的 scrollEnabled。
  useAnimatedReaction(
    () => progress.value > 0,
    (opening, wasOpen) => {
      if (!opening || wasOpen || activeIndexSV.value !== index) return;
      cancelHeaderAnimations();
      if (offset && offset.value >= 0) scrollTo(scrollRef, 0, offset.value, false);
    },
  );

  return (
    <GestureDetector gesture={native}>
      <Animated.ScrollView {...props} />
    </GestureDetector>
  );
}

// LegendList 通过 props 传递内部的滚动 ref，必须原样透传。
export const renderFeedScrollView =
  Platform.OS === 'ios' ? (props: ScrollViewProps) => <FeedScrollView {...props} /> : undefined;
