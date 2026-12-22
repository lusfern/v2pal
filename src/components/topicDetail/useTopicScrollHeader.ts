import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Platform,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { cancelAnimation, Easing, useSharedValue, withTiming } from 'react-native-reanimated';
import type { EdgeInsets } from 'react-native-safe-area-context';

import { createHeaderTitleModeStore, TopicHeaderTitle } from '@/components/TopicHeaderTitle';

const HEADER_HIDE_OFFSET = 36;
const HEADER_SHOW_TOP_OFFSET = 24;
const HEADER_HIDE_DELTA = 12;
const HEADER_SHOW_DELTA = 16;
const HEADER_FADE_DURATION_MS = 200;
const DEFAULT_TOPIC_TITLE_BOTTOM_OFFSET = 96;
const HEADER_TITLE_SWITCH_HYSTERESIS = 16;
const HEADER_BACKDROP_SHOW_OFFSET = 16;
const HEADER_BACKDROP_HIDE_OFFSET = 8;

export const IOS_NAV_BAR_ESTIMATED_HEIGHT = 44;
export const HEADER_BACKDROP_FEATHER_TAIL = 36;

interface UseTopicScrollHeaderOptions {
  embedded: boolean;
  topicId: number;
  listStyleEpoch: number;
  topicTitle?: string;
  nodeTitle?: string;
  textPrimaryColor: string;
  insets: EdgeInsets;
}

export function useTopicScrollHeader({
  embedded,
  topicId,
  listStyleEpoch,
  topicTitle,
  nodeTitle,
  textPrimaryColor,
  insets,
}: UseTopicScrollHeaderOptions) {
  const useFrostedIosHeader = !embedded && Platform.OS === 'ios';
  const shouldAutoHideHeaderTitle = useFrostedIosHeader;
  const headerTitleVisibility = useSharedValue(1);
  const headerBackdropVisibility = useSharedValue(0);
  const [headerTitleModeStore] = useState(createHeaderTitleModeStore);
  const [headerBackdropMounted, setHeaderBackdropMounted] = useState(false);

  const isHeaderTitleHiddenRef = useRef(false);
  const isScrolledPastTopRef = useRef(false);
  const isHeaderBackdropVisibleRef = useRef(false);
  const headerBackdropMountedRef = useRef(false);
  const topicTitleBottomYRef = useRef<number | null>(null);
  const hasTopicTitleRef = useRef(false);
  const restScrollOffsetYRef = useRef<number | null>(null);
  const lastScrollYRef = useRef<number | null>(null);
  const scrollDeltaRef = useRef(0);

  const syncHeaderBackdropVisibility = useCallback(() => {
    const shouldShow =
      useFrostedIosHeader && !isHeaderTitleHiddenRef.current && isScrolledPastTopRef.current;
    if (shouldShow && !headerBackdropMountedRef.current) {
      headerBackdropMountedRef.current = true;
      setHeaderBackdropMounted(true);
    }
    if (isHeaderBackdropVisibleRef.current === shouldShow) return;
    isHeaderBackdropVisibleRef.current = shouldShow;
    headerBackdropVisibility.set(
      withTiming(shouldShow ? 1 : 0, {
        duration: HEADER_FADE_DURATION_MS,
        easing: Easing.out(Easing.cubic),
      }),
    );
  }, [headerBackdropVisibility, useFrostedIosHeader]);

  const setHeaderTitleHidden = useCallback(
    (hidden: boolean) => {
      const nextHidden = shouldAutoHideHeaderTitle ? hidden : false;
      if (isHeaderTitleHiddenRef.current !== nextHidden) {
        isHeaderTitleHiddenRef.current = nextHidden;
        headerTitleVisibility.set(
          withTiming(nextHidden ? 0 : 1, {
            duration: HEADER_FADE_DURATION_MS,
            easing: Easing.out(Easing.cubic),
          }),
        );
      }
      syncHeaderBackdropVisibility();
    },
    [headerTitleVisibility, shouldAutoHideHeaderTitle, syncHeaderBackdropVisibility],
  );

  useEffect(() => {
    hasTopicTitleRef.current = Boolean(topicTitle?.trim());
    if (!hasTopicTitleRef.current) {
      headerTitleModeStore.setShowTopicTitle(false);
    }
  }, [topicTitle, headerTitleModeStore]);

  useEffect(() => {
    isHeaderTitleHiddenRef.current = false;
    isScrolledPastTopRef.current = false;
    isHeaderBackdropVisibleRef.current = false;
    if (headerBackdropMountedRef.current) {
      headerBackdropMountedRef.current = false;
      setHeaderBackdropMounted(false);
    }
    topicTitleBottomYRef.current = null;
    restScrollOffsetYRef.current = null;
    lastScrollYRef.current = null;
    scrollDeltaRef.current = 0;
    headerTitleModeStore.setShowTopicTitle(false);
    cancelAnimation(headerTitleVisibility);
    cancelAnimation(headerBackdropVisibility);
    headerTitleVisibility.set(1);
    headerBackdropVisibility.set(0);
    return () => {
      cancelAnimation(headerTitleVisibility);
      cancelAnimation(headerBackdropVisibility);
    };
  }, [
    topicId,
    listStyleEpoch,
    embedded,
    headerTitleVisibility,
    headerBackdropVisibility,
    headerTitleModeStore,
  ]);

  const handleTopicTitleLayout = useCallback(
    (event: LayoutChangeEvent) => {
      if (embedded) return;
      const { y, height } = event.nativeEvent.layout;
      if (height > 0) {
        topicTitleBottomYRef.current = y + height;
      }
    },
    [embedded],
  );

  const handleTopicScrollBeginDrag = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      if (embedded) return;
      const y = event.nativeEvent.contentOffset.y;
      const expectedRestY = useFrostedIosHeader ? -(insets.top + IOS_NAV_BAR_ESTIMATED_HEIGHT) : 0;
      if (restScrollOffsetYRef.current === null && Math.abs(y - expectedRestY) <= 28) {
        restScrollOffsetYRef.current = y;
      }
      lastScrollYRef.current = y;
      scrollDeltaRef.current = 0;
    },
    [embedded, insets.top, useFrostedIosHeader],
  );

  const handleTopicScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      if (embedded) return;
      const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
      const y = contentOffset.y;
      const expectedRestY = useFrostedIosHeader ? -(insets.top + IOS_NAV_BAR_ESTIMATED_HEIGHT) : 0;
      const restY = restScrollOffsetYRef.current ?? expectedRestY;
      const topInset = Math.max(0, -restY);
      const scrolledY = y - restY;

      // Short topic that doesn't meaningfully scroll: never hide header title.
      if (contentSize.height + topInset <= layoutMeasurement.height + 24) {
        isScrolledPastTopRef.current = false;
        headerTitleModeStore.setShowTopicTitle(false);
        setHeaderTitleHidden(false);
        syncHeaderBackdropVisibility();
        lastScrollYRef.current = y;
        scrollDeltaRef.current = 0;
        return;
      }

      if (scrolledY <= HEADER_BACKDROP_HIDE_OFFSET) {
        isScrolledPastTopRef.current = false;
      } else if (scrolledY >= HEADER_BACKDROP_SHOW_OFFSET) {
        isScrolledPastTopRef.current = true;
      }
      syncHeaderBackdropVisibility();

      const titleSwitchOffset = Math.max(
        HEADER_HIDE_OFFSET,
        topicTitleBottomYRef.current ?? DEFAULT_TOPIC_TITLE_BOTTOM_OFFSET,
      );
      if (
        !hasTopicTitleRef.current ||
        scrolledY <= titleSwitchOffset - HEADER_TITLE_SWITCH_HYSTERESIS
      ) {
        headerTitleModeStore.setShowTopicTitle(false);
      } else if (scrolledY >= titleSwitchOffset) {
        headerTitleModeStore.setShowTopicTitle(true);
      }

      // Near top or pulling to refresh: always show header title.
      if (scrolledY <= HEADER_SHOW_TOP_OFFSET) {
        headerTitleModeStore.setShowTopicTitle(false);
        setHeaderTitleHidden(false);
        syncHeaderBackdropVisibility();
        lastScrollYRef.current = y;
        scrollDeltaRef.current = 0;
        return;
      }

      if (!shouldAutoHideHeaderTitle) {
        lastScrollYRef.current = y;
        scrollDeltaRef.current = 0;
        return;
      }

      const prevY = lastScrollYRef.current;
      lastScrollYRef.current = y;
      if (prevY === null) return;

      const dy = y - prevY;
      if (Math.abs(dy) < 0.5) return;

      // Ignore upward bounce while overscrolled past the bottom edge.
      const maxRestingOffsetY = Math.max(
        restY,
        contentSize.height - layoutMeasurement.height + insets.bottom,
      );
      if (dy < 0 && y > maxRestingOffsetY) {
        scrollDeltaRef.current = 0;
        return;
      }

      // Accumulate contiguous movement in the current direction.
      if ((dy > 0 && scrollDeltaRef.current < 0) || (dy < 0 && scrollDeltaRef.current > 0)) {
        scrollDeltaRef.current = dy;
      } else {
        scrollDeltaRef.current += dy;
      }

      if (
        !isHeaderTitleHiddenRef.current &&
        scrolledY > HEADER_HIDE_OFFSET &&
        scrollDeltaRef.current > HEADER_HIDE_DELTA
      ) {
        setHeaderTitleHidden(true);
        scrollDeltaRef.current = 0;
      } else if (isHeaderTitleHiddenRef.current && scrollDeltaRef.current < -HEADER_SHOW_DELTA) {
        setHeaderTitleHidden(false);
        scrollDeltaRef.current = 0;
      }
    },
    [
      embedded,
      headerTitleModeStore,
      insets.bottom,
      insets.top,
      setHeaderTitleHidden,
      shouldAutoHideHeaderTitle,
      syncHeaderBackdropVisibility,
      useFrostedIosHeader,
    ],
  );

  const handleTopicScrollToTop = useCallback(() => {
    if (embedded) return;
    scrollDeltaRef.current = 0;
    isScrolledPastTopRef.current = false;
    headerTitleModeStore.setShowTopicTitle(false);
    setHeaderTitleHidden(false);
    syncHeaderBackdropVisibility();
  }, [embedded, headerTitleModeStore, setHeaderTitleHidden, syncHeaderBackdropVisibility]);

  const headerTitleText = nodeTitle || '主题详情';
  const renderHeaderTitle = useCallback(
    () =>
      React.createElement(TopicHeaderTitle, {
        nodeTitle: headerTitleText,
        topicTitle,
        color: textPrimaryColor,
        visibility: headerTitleVisibility,
        modeStore: headerTitleModeStore,
      }),
    [headerTitleModeStore, headerTitleText, headerTitleVisibility, textPrimaryColor, topicTitle],
  );

  const stackScreenOptions = useMemo(
    () => ({
      title: headerTitleText,
      headerTitle: renderHeaderTitle,
      ...(useFrostedIosHeader
        ? {
            headerTransparent: true,
            headerStyle: { backgroundColor: 'transparent' },
            headerShadowVisible: false,
            scrollEdgeEffects: { top: 'hidden' as const },
          }
        : {}),
    }),
    [headerTitleText, renderHeaderTitle, useFrostedIosHeader],
  );

  return {
    useFrostedIosHeader,
    headerBackdropMounted,
    headerBackdropVisibility,
    handleTopicTitleLayout,
    handleTopicScrollBeginDrag,
    handleTopicScroll,
    handleTopicScrollToTop,
    stackScreenOptions,
  };
}
