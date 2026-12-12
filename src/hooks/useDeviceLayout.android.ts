import { hasPlatformFeatureAsync } from 'expo-device';
import * as Hinge from 'expo-hinge';
import { useSyncExternalStore } from 'react';

import { getPrefItem, setPrefItem } from '@/store/storage';

type SplitMode = 'auto' | 'wide' | 'off';
const MODE_KEY = 'v2ex_android_split_mode';
const listeners = new Set<() => void>();
let mode: SplitMode = 'auto';
let modeChanged = false;
let foldable = Hinge.getHinge() !== null;
let initialized = false;
let subscription: ReturnType<typeof Hinge.addHingeListener> | undefined;

function notify() {
  listeners.forEach((listener) => listener());
}

// Device identity stays stable when the cover screen reports an unknown hinge status.
function markFoldable() {
  if (foldable) return;
  foldable = true;
  subscription?.remove();
  subscription = undefined;
  notify();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!initialized) {
    initialized = true;
    void getPrefItem(MODE_KEY).then((saved) => {
      if (!modeChanged && (saved === 'wide' || saved === 'off')) {
        mode = saved;
        notify();
      }
    });
    if (!foldable) {
      void hasPlatformFeatureAsync('android.hardware.sensor.hinge_angle')
        .then((supported) => {
          if (supported) markFoldable();
        })
        .catch(() => {
          // Some Android builds expose hinge events only.
        });
    }
  }
  if (!foldable && !subscription && Hinge.isAvailable()) {
    subscription = Hinge.addHingeListener(({ hinge }) => {
      if (hinge) markFoldable();
    });
    if (Hinge.getHinge()) markFoldable();
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      subscription?.remove();
      subscription = undefined;
    }
  };
}

// Only a focused detail retained after folding should override the parent navigators.
let collapsedDetail: 'home' | 'nodes' | null = null;

export function retainCollapsedDetail(tab: 'home' | 'nodes') {
  collapsedDetail = tab;
  notify();
  return () => {
    if (collapsedDetail !== tab) return;
    collapsedDetail = null;
    notify();
  };
}

export function useCollapsedDetail() {
  return useSyncExternalStore(subscribe, () => collapsedDetail !== null);
}

export function useIsFoldable() {
  return useSyncExternalStore(subscribe, () => foldable);
}

export function useDefaultViewMode() {
  return useIsFoldable() ? 'classic' : 'card';
}

export function useSplitMode() {
  return useSyncExternalStore(subscribe, () => mode);
}

export function setSplitMode(next: SplitMode) {
  modeChanged = true;
  mode = next;
  notify();
  void setPrefItem(MODE_KEY, next);
}

export function resetSplitMode() {
  modeChanged = true;
  mode = 'auto';
  notify();
}
