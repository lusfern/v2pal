import { Stack, useNavigation } from 'expo-router';
import { type ComponentProps, useEffect, useMemo, useState } from 'react';
import { Platform } from 'react-native';

type HeaderlessStackNavigation = {
  getState: () => { routes?: readonly unknown[] } | undefined;
  isFocused?: () => boolean;
  addListener: (
    event: string,
    callback: (event: { data?: { closing?: boolean } }) => void,
  ) => () => void;
};

type StackScreenOptions = Exclude<
  ComponentProps<typeof Stack.Screen>['options'],
  ((...args: never[]) => unknown) | undefined
>;

/**
 * Keeps an iOS headerless screen (`headerShown: false`) from sliding the pushed
 * child's `UINavigationBar` / Liquid Glass back button horizontally during an
 * interactive swipe-back gesture.
 *
 * While the screen is settled at the top of its stack, `headerShown` stays `false`
 * so custom top-bar controls remain fully touchable. When a child screen is pushed
 * (`blur` with `routes.length > 1`), it switches to a transparent, empty-title
 * native header so UIKit keeps the shared `UINavigationBar` pinned at `x = 0`
 * during the pop transition, then hides it again once `transitionEnd` (`closing: false`)
 * fires (with a 500ms `focus` fallback).
 */
export function useHeaderlessScreenOptions(title: string, enabled = true): StackScreenOptions {
  const navigation = useNavigation() as unknown as HeaderlessStackNavigation;
  const active = Platform.OS === 'ios' && enabled;

  const [keepTransparentForReturn, setKeepTransparentForReturn] = useState(false);

  useEffect(() => {
    if (!active) {
      return;
    }

    let initialSyncCancelled = false;
    queueMicrotask(() => {
      if (!initialSyncCancelled) {
        setKeepTransparentForReturn((navigation.getState()?.routes?.length ?? 0) > 1);
      }
    });

    let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
    const clearFallbackTimer = () => {
      if (fallbackTimer !== null) {
        clearTimeout(fallbackTimer);
        fallbackTimer = null;
      }
    };

    const unsubscribeBlur = navigation.addListener('blur', () => {
      initialSyncCancelled = true;
      clearFallbackTimer();
      if ((navigation.getState()?.routes?.length ?? 0) > 1) {
        setKeepTransparentForReturn(true);
      }
    });

    const unsubscribeTransitionEnd = navigation.addListener('transitionEnd', (event) => {
      if (event.data?.closing === false) {
        initialSyncCancelled = true;
        clearFallbackTimer();
        setKeepTransparentForReturn(false);
      }
    });

    const unsubscribeFocus = navigation.addListener('focus', () => {
      initialSyncCancelled = true;
      clearFallbackTimer();
      if ((navigation.getState()?.routes?.length ?? 0) <= 1) {
        fallbackTimer = setTimeout(() => {
          fallbackTimer = null;
          const isStillFocused = navigation.isFocused ? navigation.isFocused() : true;
          if (isStillFocused && (navigation.getState()?.routes?.length ?? 0) <= 1) {
            setKeepTransparentForReturn(false);
          }
        }, 500);
      }
    });

    return () => {
      initialSyncCancelled = true;
      clearFallbackTimer();
      unsubscribeBlur();
      unsubscribeTransitionEnd();
      unsubscribeFocus();
    };
  }, [active, navigation]);

  return useMemo<StackScreenOptions>(() => {
    if (!active) {
      return {
        title,
        headerShown: false,
      };
    }

    if (keepTransparentForReturn) {
      return {
        title: '',
        headerShown: true,
        headerTransparent: true,
        headerStyle: { backgroundColor: 'transparent' },
        headerShadowVisible: false,
        scrollEdgeEffects: { top: 'hidden' as const },
      };
    }

    return {
      title: '',
      headerShown: false,
    };
  }, [active, keepTransparentForReturn, title]);
}
