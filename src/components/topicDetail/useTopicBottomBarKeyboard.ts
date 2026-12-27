import type { ComponentRef, RefObject } from 'react';
import type { StyleProp, View, ViewStyle } from 'react-native';
import {
  type AnimatedStyle,
  useAnimatedKeyboard,
  useAnimatedStyle,
} from 'react-native-reanimated';

import { spacing } from '@/theme/tokens';

export interface UseTopicBottomBarKeyboardOptions {
  bottomSafeInset: number;
  composerOpen: boolean;
  solidContainerRef: RefObject<ComponentRef<typeof View> | null>;
}

export interface UseTopicBottomBarKeyboardResult {
  glassKeyboardStyle: StyleProp<AnimatedStyle<ViewStyle>>;
  solidKeyboardStyle: StyleProp<AnimatedStyle<ViewStyle>>;
}

export function useTopicBottomBarKeyboard({
  bottomSafeInset,
}: UseTopicBottomBarKeyboardOptions): UseTopicBottomBarKeyboardResult {
  const keyboard = useAnimatedKeyboard();
  const glassKeyboardStyle = useAnimatedStyle(() => {
    const kbHeight = keyboard.height.value;
    const extraGap = Math.min(1, kbHeight / 24) * spacing.md;
    const lift = Math.max(0, kbHeight + extraGap - bottomSafeInset);
    return {
      transform: [{ translateY: -lift }],
    };
  });
  const solidKeyboardStyle = useAnimatedStyle(() => {
    const kbHeight = keyboard.height.value;
    const extraGap = Math.min(1, kbHeight / 24) * spacing.md;
    return {
      paddingBottom: Math.max(bottomSafeInset, kbHeight + extraGap),
    };
  });

  return { glassKeyboardStyle, solidKeyboardStyle };
}
