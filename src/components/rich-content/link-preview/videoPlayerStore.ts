import { useEffect, useSyncExternalStore } from 'react';
import { AppState, Dimensions, type View } from 'react-native';

export type VideoContainerRef = React.ComponentRef<typeof View>;

const VISIBILITY_CHECK_INTERVAL_MS = 400;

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

/**
 * Automatically revert an active video WebView back to its static poster when
 * the component unmounts, the app goes to background, or the card scrolls off-screen.
 */
export function useAutoStopVideoWhenOffscreen(
  viewRef: React.RefObject<VideoContainerRef | null>,
  instanceKey: string,
  isPlaying: boolean,
): void {
  useEffect(() => {
    return () => {
      clearActiveVideoKeyIf(instanceKey);
    };
  }, [instanceKey]);

  useEffect(() => {
    if (!isPlaying) return;

    const appStateSub = AppState.addEventListener('change', (nextState) => {
      if (nextState !== 'active') {
        clearActiveVideoKeyIf(instanceKey);
      }
    });

    const interval = setInterval(() => {
      const node = viewRef.current;
      if (!node || typeof node.measureInWindow !== 'function') return;
      node.measureInWindow((_x, y, width, height) => {
        if (width <= 0 || height <= 0) {
          clearActiveVideoKeyIf(instanceKey);
          return;
        }
        const windowHeight = Dimensions.get('window').height;
        const offTop = y + height < 24;
        const offBottom = y > windowHeight - 24;
        if (offTop || offBottom) {
          clearActiveVideoKeyIf(instanceKey);
        }
      });
    }, VISIBILITY_CHECK_INTERVAL_MS);

    return () => {
      clearInterval(interval);
      appStateSub.remove();
    };
  }, [instanceKey, isPlaying, viewRef]);
}
