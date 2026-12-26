import { useSyncExternalStore } from 'react';
import { AppState, type AppStateStatus } from 'react-native';

import * as WidgetStatusNative from '../../modules/v2pal-widget-status';

import { isWidgetPlatform } from './shared';
import {
  DAILY_CHECKIN_WIDGET_NAME,
  HOT_TOPIC_POSTER_WIDGET_NAME,
  HOT_TOPICS_WIDGET_NAME,
  NODE_TOPICS_WIDGET_NAME,
} from './types';

export const ALL_WIDGET_NAMES = [
  HOT_TOPICS_WIDGET_NAME,
  HOT_TOPIC_POSTER_WIDGET_NAME,
  DAILY_CHECKIN_WIDGET_NAME,
  NODE_TOPICS_WIDGET_NAME,
] as const;

export type WidgetKindName = (typeof ALL_WIDGET_NAMES)[number];

export interface InstalledWidgetsState {
  status: 'idle' | 'known' | 'unavailable';
  hotTopics: boolean;
  hotTopicPoster: boolean;
  dailyCheckin: boolean;
  nodeTopics: boolean;
}

const IDLE_SNAPSHOT: InstalledWidgetsState = {
  status: 'idle',
  hotTopics: false,
  hotTopicPoster: false,
  dailyCheckin: false,
  nodeTopics: false,
};

const FALLBACK_ALL_TRUE_SNAPSHOT: InstalledWidgetsState = {
  status: 'unavailable',
  hotTopics: true,
  hotTopicPoster: true,
  dailyCheckin: true,
  nodeTopics: true,
};

const WEB_SNAPSHOT: InstalledWidgetsState = {
  status: 'unavailable',
  hotTopics: false,
  hotTopicPoster: false,
  dailyCheckin: false,
  nodeTopics: false,
};

let currentNativeSnapshot: InstalledWidgetsState = IDLE_SNAPSHOT;
let inFlightRefresh: Promise<InstalledWidgetsState> | null = null;
let stateEpoch = 0;

const listeners = new Set<() => void>();
let appStateSubscription: { remove: () => void } | null = null;
let prevAppState: string | null | undefined = AppState?.currentState;

function isSameState(a: InstalledWidgetsState, b: InstalledWidgetsState): boolean {
  return (
    a.status === b.status &&
    a.hotTopics === b.hotTopics &&
    a.hotTopicPoster === b.hotTopicPoster &&
    a.dailyCheckin === b.dailyCheckin &&
    a.nodeTopics === b.nodeTopics
  );
}

function setNativeSnapshot(next: InstalledWidgetsState): void {
  if (isSameState(currentNativeSnapshot, next)) {
    return;
  }
  currentNativeSnapshot = next;
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // Ignore subscriber errors
    }
  }
}

function mapKindToFlag(state: InstalledWidgetsState, kind: WidgetKindName): boolean {
  switch (kind) {
    case HOT_TOPICS_WIDGET_NAME:
      return state.hotTopics;
    case HOT_TOPIC_POSTER_WIDGET_NAME:
      return state.hotTopicPoster;
    case DAILY_CHECKIN_WIDGET_NAME:
      return state.dailyCheckin;
    case NODE_TOPICS_WIDGET_NAME:
      return state.nodeTopics;
  }
}

export function getInstalledWidgetsSnapshot(): InstalledWidgetsState {
  if (!isWidgetPlatform()) {
    return WEB_SNAPSHOT;
  }
  if (!WidgetStatusNative.isWidgetStatusNativeAvailable()) {
    return FALLBACK_ALL_TRUE_SNAPSHOT;
  }
  return currentNativeSnapshot;
}

export function getCachedWidgetInstalled(kind: WidgetKindName): boolean | null {
  if (!isWidgetPlatform()) {
    return false;
  }
  if (!WidgetStatusNative.isWidgetStatusNativeAvailable()) {
    return true;
  }
  if (currentNativeSnapshot.status === 'idle') {
    return null;
  }
  if (currentNativeSnapshot.status === 'unavailable') {
    return true;
  }
  return mapKindToFlag(currentNativeSnapshot, kind);
}

export function refreshInstalledWidgets(): Promise<InstalledWidgetsState> {
  if (!isWidgetPlatform()) {
    return Promise.resolve(WEB_SNAPSHOT);
  }
  if (!WidgetStatusNative.isWidgetStatusNativeAvailable()) {
    return Promise.resolve(FALLBACK_ALL_TRUE_SNAPSHOT);
  }
  if (inFlightRefresh) {
    return inFlightRefresh;
  }

  const epoch = stateEpoch;
  const task = (async () => {
    const installed = await WidgetStatusNative.getInstalledWidgetsNative(ALL_WIDGET_NAMES);
    if (epoch !== stateEpoch) {
      return getInstalledWidgetsSnapshot();
    }

    if (installed === null) {
      if (currentNativeSnapshot.status === 'known') {
        return currentNativeSnapshot;
      }
      setNativeSnapshot(FALLBACK_ALL_TRUE_SNAPSHOT);
      return currentNativeSnapshot;
    }

    const nextSet = new Set(installed);
    setNativeSnapshot({
      status: 'known',
      hotTopics: nextSet.has(HOT_TOPICS_WIDGET_NAME),
      hotTopicPoster: nextSet.has(HOT_TOPIC_POSTER_WIDGET_NAME),
      dailyCheckin: nextSet.has(DAILY_CHECKIN_WIDGET_NAME),
      nodeTopics: nextSet.has(NODE_TOPICS_WIDGET_NAME),
    });
    return currentNativeSnapshot;
  })().finally(() => {
    if (inFlightRefresh === task) {
      inFlightRefresh = null;
    }
  });

  inFlightRefresh = task;
  return task;
}

export async function isWidgetInstalledAsync(kind: WidgetKindName): Promise<boolean> {
  const cached = getCachedWidgetInstalled(kind);
  if (cached !== null) {
    return cached;
  }
  const resolved = await refreshInstalledWidgets();
  if (resolved.status === 'unavailable') {
    return isWidgetPlatform();
  }
  return mapKindToFlag(resolved, kind);
}

function startAppStateObserver(): void {
  if (appStateSubscription || typeof AppState?.addEventListener !== 'function') {
    return;
  }
  prevAppState = AppState.currentState;
  appStateSubscription = AppState.addEventListener('change', (nextState: AppStateStatus) => {
    const prev = prevAppState;
    prevAppState = nextState;
    if (prev !== 'active' && nextState === 'active') {
      void refreshInstalledWidgets();
    }
  });
}

function stopAppStateObserver(): void {
  if (appStateSubscription) {
    appStateSubscription.remove();
    appStateSubscription = null;
  }
}

function subscribe(listener: () => void): () => void {
  const wasEmpty = listeners.size === 0;
  listeners.add(listener);

  if (wasEmpty) {
    startAppStateObserver();
    if (isWidgetPlatform() && WidgetStatusNative.isWidgetStatusNativeAvailable()) {
      void refreshInstalledWidgets();
    }
  }

  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      stopAppStateObserver();
    }
  };
}

export function useInstalledWidgets(): InstalledWidgetsState {
  return useSyncExternalStore(subscribe, getInstalledWidgetsSnapshot, getInstalledWidgetsSnapshot);
}

export function cacheSharedHotTopicsForWidgets(
  topics: readonly Record<string, unknown>[],
): void {
  if (!isWidgetPlatform() || topics.length === 0) {
    return;
  }
  WidgetStatusNative.cacheSharedHotTopicsNative?.(topics);
}

export function resetInstalledWidgetsForTests(): void {
  stateEpoch += 1;
  inFlightRefresh = null;
  currentNativeSnapshot = IDLE_SNAPSHOT;
  prevAppState = AppState?.currentState;
  stopAppStateObserver();
  listeners.clear();
}
