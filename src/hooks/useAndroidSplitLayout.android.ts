import { useFocusEffect } from 'expo-router';
import { useDrawerStatus } from 'expo-router/drawer';
import { useCallback } from 'react';
import { BackHandler, Keyboard, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  retainCollapsedDetail,
  useIsFoldable,
  useSplitMode,
} from '@/hooks/useDeviceLayout.android';

export function useAndroidSplitLayout(tab: 'home' | 'nodes', onBack: (() => void) | null) {
  const foldable = useIsFoldable();
  const mode = useSplitMode();
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const available = width - insets.left - insets.right;
  const drawer = useDrawerStatus();

  useFocusEffect(
    useCallback(() => {
      if (!onBack || drawer === 'open') return;
      const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
        if (Keyboard.isVisible()) {
          Keyboard.dismiss();
        } else {
          onBack();
        }
        return true;
      });
      return () => subscription.remove();
    }, [drawer, onBack]),
  );

  const enabled = mode === 'wide' || (mode === 'auto' && foldable);
  // Window bounds are independent of the reply keyboard's content insets.
  const split = enabled && available >= 700 && height >= 480;
  const collapsed = !split && onBack !== null;
  useFocusEffect(
    useCallback(() => {
      if (collapsed) return retainCollapsedDetail(tab);
    }, [collapsed, tab]),
  );

  const primaryWidth =
    tab === 'home'
      ? Math.min(420, Math.max(300, Math.round(available * 0.42)))
      : Math.min(360, Math.max(270, Math.round(available * 0.36)));

  return { split, primaryWidth };
}
