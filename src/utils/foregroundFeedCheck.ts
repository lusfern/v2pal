import type { TopicSummary } from '@/api/types';

/** Minimum interval between two foreground feed update checks (30s). */
export const FOREGROUND_CHECK_COOLDOWN_MS = 30 * 1000;

/** Minimum age of currently cached feed data before checking for updates on foreground resume (30s). */
export const FOREGROUND_CHECK_MIN_DATA_AGE_MS = 30 * 1000;

/** Minimum age of a mounted tab's data before probing for updates on in-app tab switch (2m). */
export const TAB_SWITCH_STALE_CHECK_MS = 2 * 60 * 1000;

/** Max lifetime of a pre-fetched pending update buffer before falling back to a fresh refetch (2m). */
export const PENDING_UPDATE_BUFFER_TTL_MS = 2 * 60 * 1000;

/** Enter animation duration for the pending update capsule. */
export const PENDING_UPDATE_ENTER_DURATION_MS = 220;

/** Auto-dismiss idle hold duration for the pending update capsule (5s). */
export const PENDING_UPDATE_AUTO_DISMISS_MS = 5 * 1000;

/** Exit animation duration for the pending update capsule (matches RefreshFeedbackPill). */
export const PENDING_UPDATE_EXIT_DURATION_MS = 220;

/**
 * Maximum elapsed time (in ms) after the cold-start cached list first renders during which
 * an arriving fresh payload may silently replace the list if the user has not interacted yet.
 */
export const COLD_START_AUTO_APPLY_WINDOW_MS = 1_200;

export interface ShouldAutoApplyColdStartUpdateParams {
  isScreenFocused: boolean;
  isTabFocused: boolean;
  hasUserInteracted: boolean;
  firstPaintedAt: number;
  now?: number;
  windowMs?: number;
}

/**
 * Decide whether a cold-start network refresh arriving over a cached snapshot should
 * immediately replace the visible list or stay buffered behind PendingUpdatePill.
 */
export function shouldAutoApplyColdStartUpdate({
  isScreenFocused,
  isTabFocused,
  hasUserInteracted,
  firstPaintedAt,
  now = Date.now(),
  windowMs = COLD_START_AUTO_APPLY_WINDOW_MS,
}: ShouldAutoApplyColdStartUpdateParams): boolean {
  if (!isScreenFocused || !isTabFocused || hasUserInteracted) {
    return false;
  }
  if (firstPaintedAt <= 0) {
    return false;
  }
  const elapsedMs = Math.max(0, now - firstPaintedAt);
  return elapsedMs <= windowMs;
}

/**
 * Cap the incoming topic list to the visible head window matching the currently rendered
 * cold-start snapshot length. Snapshots are trimmed to MAX_FEED_SNAPSHOT_ITEMS (30), while
 * live pages (e.g. /?tab=all) can contain 50+ items; without capping, the 20+ tail items
 * beyond the snapshot limit would be falsely counted as "new updates".
 */
export function selectColdStartComparisonWindow(
  incomingTopics: readonly TopicSummary[],
  currentVisibleCount: number,
  isVisible?: (topic: TopicSummary) => boolean,
): TopicSummary[] {
  if (currentVisibleCount <= 0 || incomingTopics.length === 0) {
    return [];
  }
  const windowItems: TopicSummary[] = [];
  const seen = new Set<number>();
  for (const topic of incomingTopics) {
    if (seen.has(topic.id)) continue;
    if (isVisible && !isVisible(topic)) continue;
    seen.add(topic.id);
    windowItems.push(topic);
    if (windowItems.length >= currentVisibleCount) {
      break;
    }
  }
  return windowItems;
}

/**
 * Append only the truncated page-1 tail items from a fresh page onto a cold-start snapshot
 * page when the visible top window has no new topics, keeping the visible order untouched.
 */
export function mergeColdStartTailItems(
  existingItems: readonly TopicSummary[],
  incomingItems: readonly TopicSummary[],
): TopicSummary[] {
  const existingIds = new Set<number>();
  for (const item of existingItems) {
    existingIds.add(item.id);
  }
  const tailItems: TopicSummary[] = [];
  for (const item of incomingItems) {
    if (!existingIds.has(item.id)) {
      existingIds.add(item.id);
      tailItems.push(item);
    }
  }
  if (tailItems.length === 0) {
    return existingItems as TopicSummary[];
  }
  return [...existingItems, ...tailItems];
}

export interface SchedulePendingUpdateAutoDismissOptions {
  holdDurationMs?: number;
  exitDurationMs?: number;
  onStartExit: () => void;
  onCompleteDismiss: () => void;
}

/**
 * Schedule the two-stage auto-dismiss lifecycle for PendingUpdatePill:
 * hold for `holdDurationMs`, trigger exit animation, then invoke `onCompleteDismiss`
 * after `exitDurationMs`. Returns an idempotent cancel function for reset/manual actions/unmount.
 */
export function schedulePendingUpdateAutoDismiss({
  holdDurationMs = PENDING_UPDATE_AUTO_DISMISS_MS,
  exitDurationMs = PENDING_UPDATE_EXIT_DURATION_MS,
  onStartExit,
  onCompleteDismiss,
}: SchedulePendingUpdateAutoDismissOptions): () => void {
  let cancelled = false;
  let hideTimer: ReturnType<typeof setTimeout> | null = null;

  const exitTimer = setTimeout(() => {
    if (cancelled) return;
    onStartExit();
    hideTimer = setTimeout(() => {
      if (cancelled) return;
      onCompleteDismiss();
    }, Math.max(0, exitDurationMs));
  }, Math.max(0, holdDurationMs));

  return () => {
    cancelled = true;
    clearTimeout(exitTimer);
    if (hideTimer !== null) {
      clearTimeout(hideTimer);
      hideTimer = null;
    }
  };
}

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
 * Pass `isExcluded` (e.g. already viewed in browsing history) to omit items from the prompt count
 * without affecting the underlying refreshed data.
 */
export function countNewTopics(
  currentTopics: readonly Pick<TopicSummary, 'id'>[],
  incomingTopics: readonly TopicSummary[],
  isVisible?: (topic: TopicSummary) => boolean,
  isExcluded?: (topic: TopicSummary) => boolean,
): number {
  const effectiveVisible =
    isVisible || isExcluded
      ? (topic: TopicSummary) => {
          if (isVisible && !isVisible(topic)) return false;
          if (isExcluded && isExcluded(topic)) return false;
          return true;
        }
      : undefined;
  return collectNewTopicIds(currentTopics, incomingTopics, effectiveVisible).length;
}

/**
 * Format the interactive pill label for pending foreground feed updates.
 */
export function formatPendingUpdateMessage(count: number): string {
  return `有 ${count} 条更新，点击刷新`;
}
