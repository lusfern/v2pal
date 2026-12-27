import { useEffect, useMemo, useRef, useState } from 'react';
import { Keyboard, type KeyboardEvent } from 'react-native';

import { computeAndroidComposerPaddingBottom } from '@/components/topicDetail/topicBottomBarKeyboardUtils';
import type {
  UseTopicBottomBarKeyboardOptions,
  UseTopicBottomBarKeyboardResult,
} from '@/components/topicDetail/useTopicBottomBarKeyboard';
import { spacing } from '@/theme/tokens';

interface AndroidKeyboardMetricsState {
  visible: boolean;
  height: number;
  screenY?: number;
  containerBottomY?: number;
  containerHeight?: number;
}

const CLOSED_KEYBOARD_STATE: AndroidKeyboardMetricsState = {
  visible: false,
  height: 0,
};

/**
 * Android-specific keyboard avoidance for TopicBottomBar.
 *
 * Intentionally avoids `useAnimatedKeyboard()` from `react-native-reanimated` on Android:
 * Reanimated's `WindowsInsetsManager` mutates `WindowCompat.setDecorFitsSystemWindows`
 * and leaves its singleton `Keyboard` state stuck at `OPEN` with the previous height
 * when a screen unmounts (e.g. tapping the header back button) while the reply composer
 * keyboard is open — causing subsequent topic screens to render a stale keyboard-sized
 * gap under the idle bottom bar.
 */
export function useTopicBottomBarKeyboard({
  bottomSafeInset,
  composerOpen,
  solidContainerRef,
}: UseTopicBottomBarKeyboardOptions): UseTopicBottomBarKeyboardResult {
  const [keyboardState, setKeyboardState] =
    useState<AndroidKeyboardMetricsState>(CLOSED_KEYBOARD_STATE);
  const composerOpenRef = useRef(composerOpen);
  const mountedRef = useRef(true);

  useEffect(() => {
    const prevOpen = composerOpenRef.current;
    composerOpenRef.current = composerOpen;
    if (prevOpen && !composerOpen) {
      setKeyboardState(CLOSED_KEYBOARD_STATE);
      Keyboard.dismiss();
    }
  }, [composerOpen]);

  useEffect(() => {
    mountedRef.current = true;

    const applyKeyboardMetrics = (height: number, screenY?: number) => {
      if (!composerOpenRef.current || height <= 0) {
        setKeyboardState(CLOSED_KEYBOARD_STATE);
        return;
      }

      const container = solidContainerRef.current;
      if (container && typeof container.measureInWindow === 'function') {
        container.measureInWindow((_x, y, _width, h) => {
          if (!mountedRef.current || !composerOpenRef.current) return;
          setKeyboardState({
            visible: true,
            height,
            screenY,
            containerBottomY: h > 0 ? y + h : undefined,
            containerHeight: h > 0 ? h : undefined,
          });
        });
        return;
      }

      setKeyboardState({
        visible: true,
        height,
        screenY,
      });
    };

    const handleShow = (event: KeyboardEvent) => {
      const height = event.endCoordinates?.height ?? 0;
      const screenY = event.endCoordinates?.screenY;
      applyKeyboardMetrics(height, screenY);
    };

    const handleHide = () => {
      setKeyboardState(CLOSED_KEYBOARD_STATE);
    };

    if (composerOpenRef.current && Keyboard.isVisible()) {
      const metrics = Keyboard.metrics();
      if (metrics && metrics.height > 0) {
        applyKeyboardMetrics(metrics.height, metrics.screenY);
      }
    }

    const showSub = Keyboard.addListener('keyboardDidShow', handleShow);
    const hideSub = Keyboard.addListener('keyboardDidHide', handleHide);

    return () => {
      mountedRef.current = false;
      showSub.remove();
      hideSub.remove();
      if (composerOpenRef.current) {
        Keyboard.dismiss();
      }
    };
  }, [solidContainerRef]);

  const solidKeyboardStyle = useMemo(
    () => ({
      paddingBottom: computeAndroidComposerPaddingBottom({
        composerOpen,
        keyboardVisible: keyboardState.visible,
        keyboardHeight: keyboardState.height,
        keyboardScreenY: keyboardState.screenY,
        containerBottomY: keyboardState.containerBottomY,
        containerHeight: keyboardState.containerHeight,
        bottomSafeInset,
        gap: spacing.sm,
        fallbackGap: spacing.md,
      }),
    }),
    [
      bottomSafeInset,
      composerOpen,
      keyboardState.containerBottomY,
      keyboardState.containerHeight,
      keyboardState.height,
      keyboardState.screenY,
      keyboardState.visible,
    ],
  );

  return {
    glassKeyboardStyle: undefined,
    solidKeyboardStyle,
  };
}
