import { useNavigation } from 'expo-router';
import { useEffect, useSyncExternalStore } from 'react';
import { AppState, Dimensions, type View } from 'react-native';

export type VideoContainerRef = React.ComponentRef<typeof View>;

const VISIBILITY_CHECK_INTERVAL_MS = 400;
const OFFSCREEN_CONFIRM_TICKS = 2;

let activeVideoKey: string | null = null;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) {
    listener();
  }
}

export function getActiveVideoKey(): string | null {
  return activeVideoKey;
}

export function setActiveVideoKey(key: string | null): void {
  if (activeVideoKey === key) return;
  activeVideoKey = key;
  emit();
}

export function clearActiveVideoKeyIf(key: string): void {
  if (activeVideoKey !== key) return;
  activeVideoKey = null;
  emit();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useActiveVideoKey(): string | null {
  return useSyncExternalStore(subscribe, getActiveVideoKey, getActiveVideoKey);
}

/**
 * Subscribe only to whether a specific video instance is active, avoiding
 * unnecessary re-renders on other mounted video cards when playback switches.
 */
export function useIsVideoActive(key: string): boolean {
  return useSyncExternalStore(
    subscribe,
    () => activeVideoKey === key,
    () => activeVideoKey === key,
  );
}

export interface VideoVisibilityCheckInput {
  x: number;
  y: number;
  width: number;
  height: number;
  windowWidth: number;
  windowHeight: number;
  initialWindowWidth: number;
  initialWindowHeight: number;
  isFullscreen: boolean;
}

/**
 * Pure predicate deciding whether a measured video container should be treated
 * as scrolled off-screen. Fullscreen playback and portrait->landscape rotations
 * during playback are exempted so fullscreen video is never torn down mid-play.
 */
export function isVideoMeasuredOffscreen(input: VideoVisibilityCheckInput): boolean {
  if (input.isFullscreen) {
    return false;
  }

  // Portrait playback rotated into landscape (e.g. native AVPlayer / Android custom fullscreen)
  const startedPortrait = input.initialWindowHeight > input.initialWindowWidth;
  const nowLandscape = input.windowWidth > input.windowHeight;
  if (startedPortrait && nowLandscape) {
    return false;
  }
  if (input.initialWindowHeight > 0 && input.windowHeight < input.initialWindowHeight * 0.75) {
    return false;
  }

  if (input.width <= 0 || input.height <= 0) {
    return true;
  }

  const offTop = input.y + input.height < 24;
  const offBottom = input.y > input.windowHeight - 24;
  const offLeft = input.x + input.width < 24;
  const offRight = input.x > input.windowWidth - 24;
  return offTop || offBottom || offLeft || offRight;
}

/**
 * Automatically revert an active video WebView back to its static poster when
 * the component unmounts, the screen blurs, the app goes to background, or the
 * card scrolls off-screen (while never interrupting fullscreen playback).
 */
export function useAutoStopVideoWhenOffscreen(
  viewRef: React.RefObject<VideoContainerRef | null>,
  instanceKey: string,
  isPlaying: boolean,
  isFullscreenRef?: React.RefObject<boolean>,
): void {
  const navigation = useNavigation();

  useEffect(() => {
    return () => {
      clearActiveVideoKeyIf(instanceKey);
    };
  }, [instanceKey]);

  useEffect(() => {
    if (!isPlaying) return;

    if (typeof navigation?.isFocused === 'function' && !navigation.isFocused()) {
      clearActiveVideoKeyIf(instanceKey);
      return;
    }

    const blurUnsub =
      typeof navigation?.addListener === 'function'
        ? navigation.addListener('blur', () => {
            clearActiveVideoKeyIf(instanceKey);
          })
        : undefined;

    const appStateSub = AppState.addEventListener('change', (nextState) => {
      if (nextState !== 'active') {
        clearActiveVideoKeyIf(instanceKey);
      }
    });

    const initialWindow = Dimensions.get('window');
    let consecutiveOffscreenTicks = 0;

    const interval = setInterval(() => {
      if (isFullscreenRef?.current) {
        consecutiveOffscreenTicks = 0;
        return;
      }
      const node = viewRef.current;
      if (!node || typeof node.measureInWindow !== 'function') return;
      node.measureInWindow((x, y, width, height) => {
        const currentWindow = Dimensions.get('window');
        const offscreen = isVideoMeasuredOffscreen({
          x,
          y,
          width,
          height,
          windowWidth: currentWindow.width,
          windowHeight: currentWindow.height,
          initialWindowWidth: initialWindow.width,
          initialWindowHeight: initialWindow.height,
          isFullscreen: Boolean(isFullscreenRef?.current),
        });
        if (offscreen) {
          consecutiveOffscreenTicks += 1;
          if (consecutiveOffscreenTicks >= OFFSCREEN_CONFIRM_TICKS) {
            clearActiveVideoKeyIf(instanceKey);
          }
        } else {
          consecutiveOffscreenTicks = 0;
        }
      });
    }, VISIBILITY_CHECK_INTERVAL_MS);

    return () => {
      clearInterval(interval);
      appStateSub.remove();
      blurUnsub?.();
    };
  }, [instanceKey, isFullscreenRef, isPlaying, navigation, viewRef]);
}
