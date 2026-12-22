import type { TopicSummary } from '@/api/types';

/** Minimum interval between two foreground feed update checks (30s). */
export const FOREGROUND_CHECK_COOLDOWN_MS = 30 * 1000;

/** Minimum age of currently cached feed data before checking for updates on foreground resume (30s). */
export const FOREGROUND_CHECK_MIN_DATA_AGE_MS = 30 * 1000;

/** Minimum age of a mounted tab's data before probing for updates on in-app tab switch (2m). */
export const TAB_SWITCH_STALE_CHECK_MS = 2 * 60 * 1000;

/** Max lifetime of a pre-fetched pending update buffer before falling back to a fresh refetch (2m). */
export const PENDING_UPDATE_BUFFER_TTL_MS = 2 * 60 * 1000;

export type ForegroundCheckTrigger = 'resume' | 'tab-focus';

export interface ShouldRunForegroundFeedCheckParams {
  trigger?: ForegroundCheckTrigger;
  isScreenFocused: boolean;
  isTabFocused: boolean;
  lastForegroundResumeAt: number;
  isResumeConsumed: boolean;
  isOnline: boolean;
  hasExistingData: boolean;
  isFetching: boolean;
  isChecking: boolean;
  lastDataUpdatedAt: number;
  lastCheckAt: number;
  now?: number;
}

/**
 * Decide whether the active feed should silently probe for new topics:
 * 1. After a background->foreground resume (immediately for the focused tab, or lazily when
 *    switching back to a previously visited tab) if data is older than 30s;
 * 2. On in-app tab switch back to a mounted tab whose cached data is at least 2m old.
 */
export function shouldRunForegroundFeedCheck({
  trigger = 'resume',
  isScreenFocused,
  isTabFocused,
  lastForegroundResumeAt,
  isResumeConsumed,
  isOnline,
  hasExistingData,
  isFetching,
  isChecking,
  lastDataUpdatedAt,
  lastCheckAt,
  now = Date.now(),
}: ShouldRunForegroundFeedCheckParams): boolean {
  if (
    !isScreenFocused ||
    !isTabFocused ||
    !isOnline ||
    !hasExistingData ||
    isFetching ||
    isChecking
  ) {
    return false;
  }

  if (lastCheckAt > 0 && now - lastCheckAt < FOREGROUND_CHECK_COOLDOWN_MS) {
    return false;
  }

  const hasUnconsumedResume =
    lastForegroundResumeAt > 0 &&
    !isResumeConsumed &&
    lastDataUpdatedAt < lastForegroundResumeAt &&
    (lastDataUpdatedAt <= 0 || now - lastDataUpdatedAt >= FOREGROUND_CHECK_MIN_DATA_AGE_MS);

  if (hasUnconsumedResume) {
    return true;
  }

  if (
    trigger === 'tab-focus' &&
    lastDataUpdatedAt > 0 &&
    now - lastDataUpdatedAt >= TAB_SWITCH_STALE_CHECK_MS
  ) {
    return true;
  }

  return false;
}

/**
 * Return whether a buffered pending update is still fresh enough to apply directly without refetching.
 */
export function isPendingUpdateBufferFresh(fetchedAt: number, now = Date.now()): boolean {
  return fetchedAt > 0 && now - fetchedAt < PENDING_UPDATE_BUFFER_TTL_MS;
}

/**
 * Collect unique visible incoming topic IDs that are not present in the currently displayed list.
 */
export function collectNewTopicIds(
  currentTopics: readonly Pick<TopicSummary, 'id'>[],
  incomingTopics: readonly TopicSummary[],
  isVisible?: (topic: TopicSummary) => boolean,
): number[] {
  if (currentTopics.length === 0 || incomingTopics.length === 0) {
    return [];
  }

  const currentIds = new Set<number>();
  for (const topic of currentTopics) {
    currentIds.add(topic.id);
  }

  const newIds = new Set<number>();
  for (const topic of incomingTopics) {
    if (currentIds.has(topic.id) || newIds.has(topic.id)) {
      continue;
    }
    if (isVisible && !isVisible(topic)) {
      continue;
    }
    newIds.add(topic.id);
  }

  return Array.from(newIds);
}

/**
 * Count how many visible incoming topics are not present in the currently displayed list.
 */
export function countNewTopics(
  currentTopics: readonly Pick<TopicSummary, 'id'>[],
  incomingTopics: readonly TopicSummary[],
  isVisible?: (topic: TopicSummary) => boolean,
): number {
  return collectNewTopicIds(currentTopics, incomingTopics, isVisible).length;
}

/**
 * Format the interactive pill label for pending foreground feed updates.
 */
export function formatPendingUpdateMessage(count: number): string {
  return `有 ${count} 条更新，点击刷新`;
}
