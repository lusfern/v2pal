import { useFocusEffect } from 'expo-router';
import { useDrawerStatus } from 'expo-router/drawer';
import { useCallback } from 'react';
import { BackHandler, Keyboard } from 'react-native';

import { retainCollapsedDetail, useSplitMetrics } from '@/hooks/useDeviceLayout.android';

export function useAndroidSplitLayout(tab: 'home' | 'nodes', onBack: (() => void) | null) {
  const { split, available } = useSplitMetrics();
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
