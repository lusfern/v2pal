import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import * as Updates from 'expo-updates';
import { useEffect, useSyncExternalStore } from 'react';

import { STORAGE_KEYS } from '@/store/storage';
import {
  hasAnyVisibleNewFeatureBadge,
  isNewFeatureBadgeVisible,
  markNewFeatureSeenInSet,
  NEW_FEATURE_CONFIG,
  NEW_FEATURE_IDS,
  parseSeenNewFeatures,
  serializeSeenNewFeatures,
  type NewFeatureId,
  type NewFeatureRuntimeContext,
} from '@/utils/newFeatureBadgesState';

export { NEW_FEATURE_CONFIG, NEW_FEATURE_IDS, type NewFeatureId };

const OTA_REVISION = process.env.EXPO_PUBLIC_OTA_REVISION ?? '';

const seenFeatureIds = new Set<string>();
const dirtyBeforeHydrate = new Set<string>();
const listeners = new Set<() => void>();

let hydrated = false;
let hydratePromise: Promise<void> | null = null;
let devIgnoreVersionGate = false;

function emitChange(): void {
  for (const listener of listeners) {
    listener();
  }
}

function subscribeNewFeatureBadges(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getRuntimeContext(): NewFeatureRuntimeContext {
  const isDev = typeof __DEV__ !== 'undefined' && __DEV__;
  const isOtaUpdate =
    !isDev &&
    (Boolean(OTA_REVISION.trim()) || (Boolean(Updates.isEnabled) && !Updates.isEmbeddedLaunch));

  return {
    appVersion: Constants.expoConfig?.version ?? null,
    isOtaUpdate,
    ignoreVersionGate: isDev && devIgnoreVersionGate,
  };
}

function persistSeenFeatures(): void {
  const serialized = serializeSeenNewFeatures(seenFeatureIds);
  void AsyncStorage.setItem(STORAGE_KEYS.SEEN_NEW_FEATURES, serialized).catch((err) => {
    console.warn('[newFeatureBadges] Failed to persist:', err);
  });
}

export function hydrateNewFeatureBadges(): Promise<void> {
  if (hydrated) return Promise.resolve();
  if (hydratePromise) return hydratePromise;

  hydratePromise = AsyncStorage.getItem(STORAGE_KEYS.SEEN_NEW_FEATURES)
    .then((raw) => {
      const diskSet = parseSeenNewFeatures(raw);
      const hadDirtyWrites = dirtyBeforeHydrate.size > 0;
      if (hadDirtyWrites) {
        for (const id of diskSet) {
          seenFeatureIds.add(id);
        }
        persistSeenFeatures();
      } else {
        seenFeatureIds.clear();
        for (const id of diskSet) {
          seenFeatureIds.add(id);
        }
      }
    })
    .catch((err) => {
      console.warn('[newFeatureBadges] Failed to hydrate:', err);
    })
    .finally(() => {
      hydrated = true;
      dirtyBeforeHydrate.clear();
      hydratePromise = null;
      emitChange();
    });

  return hydratePromise;
}

export function markNewFeatureSeen(featureId: NewFeatureId): void {
  if (!hydrated) {
    dirtyBeforeHydrate.add(featureId);
    const changed = markNewFeatureSeenInSet(seenFeatureIds, featureId);
    if (changed) {
      emitChange();
    }
    void hydrateNewFeatureBadges();
    return;
  }

  const changed = markNewFeatureSeenInSet(seenFeatureIds, featureId);
  if (!changed) return;

  emitChange();
  persistSeenFeatures();
}

export async function resetNewFeatureBadges(): Promise<void> {
  seenFeatureIds.clear();
  dirtyBeforeHydrate.clear();
  hydrated = true;
  hydratePromise = null;
  emitChange();
  try {
    await AsyncStorage.removeItem(STORAGE_KEYS.SEEN_NEW_FEATURES);
  } catch (err) {
    console.warn('[newFeatureBadges] Failed to reset:', err);
  }
}

export function setDevIgnoreNewFeatureVersionGate(ignore: boolean): void {
  if (typeof __DEV__ === 'undefined' || !__DEV__) return;
  if (devIgnoreVersionGate === ignore) return;
  devIgnoreVersionGate = ignore;
  emitChange();
}

export function useDevIgnoreNewFeatureVersionGate(): boolean {
  return useSyncExternalStore(
    subscribeNewFeatureBadges,
    () => typeof __DEV__ !== 'undefined' && __DEV__ && devIgnoreVersionGate,
    () => false,
  );
}

export function useNewFeatureBadge(featureId: NewFeatureId): boolean {
  const visible = useSyncExternalStore(
    subscribeNewFeatureBadges,
    () => isNewFeatureBadgeVisible(featureId, seenFeatureIds, hydrated, getRuntimeContext()),
    () => false,
  );

  useEffect(() => {
    void hydrateNewFeatureBadges();
  }, []);

  return visible;
}

export function useAnyNewFeatureBadge(featureIds: readonly NewFeatureId[]): boolean {
  const visible = useSyncExternalStore(
    subscribeNewFeatureBadges,
    () => hasAnyVisibleNewFeatureBadge(featureIds, seenFeatureIds, hydrated, getRuntimeContext()),
    () => false,
  );

  useEffect(() => {
    void hydrateNewFeatureBadges();
  }, []);

  return visible;
}
