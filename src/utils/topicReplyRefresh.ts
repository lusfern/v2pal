import type { InfiniteData } from '@tanstack/react-query';

import type { ReadPage } from '@/api/api';
import type { PaginatedResult, Reply } from '@/api/types';

/** Minimum interval between foreground silent probes when NOT at the bottom. */
export const TOPIC_FOREGROUND_CHECK_COOLDOWN_MS = 30 * 1000;

/** Minimum cached reply age before a foreground resume probes when NOT at the bottom. */
export const TOPIC_FOREGROUND_MIN_DATA_AGE_MS = 30 * 1000;

/** Cached reply age threshold before reaching the bottom (or resuming at the bottom) auto-checks. */
export const TOPIC_BOTTOM_AUTO_CHECK_STALE_MS = 10 * 1000;

/** Minimum interval between automatic bottom checks (also used when resuming at the bottom). */
export const TOPIC_BOTTOM_AUTO_CHECK_COOLDOWN_MS = 10 * 1000;

/** Max age of a buffered foreground reply update before tapping triggers a fresh probe. */
export const TOPIC_PENDING_REPLY_TTL_MS = 2 * 60 * 1000;

/** iOS bottom overscroll distance (pt) required to arm manual pull-up refresh. */
export const TOPIC_PULL_UP_TRIGGER_OFFSET = 56;

/** Distance from the bottom edge (pt) considered "at the bottom" for auto-checking. */
export const TOPIC_NEAR_BOTTOM_THRESHOLD = 96;

export interface TopicForegroundCheckInput {
  enabled: boolean;
  isOnline: boolean;
  hasPages: boolean;
  hasNextPage: boolean;
  isLoadingOrRefetching: boolean;
  isFetchingNextPage: boolean;
  isSubmittingReply: boolean;
  isProbeInFlight: boolean;
  isNearBottom?: boolean;
  effectiveUpdatedAt: number;
  lastCheckedAt: number;
  now: number;
  cooldownMs?: number;
  minDataAgeMs?: number;
}

export function shouldRunTopicForegroundCheck(input: TopicForegroundCheckInput): boolean {
  const {
    enabled,
    isOnline,
    hasPages,
    hasNextPage,
    isLoadingOrRefetching,
    isFetchingNextPage,
    isSubmittingReply,
    isProbeInFlight,
    isNearBottom = false,
    effectiveUpdatedAt,
    lastCheckedAt,
    now,
    cooldownMs = isNearBottom
      ? TOPIC_BOTTOM_AUTO_CHECK_COOLDOWN_MS
      : TOPIC_FOREGROUND_CHECK_COOLDOWN_MS,
    minDataAgeMs = isNearBottom
      ? TOPIC_BOTTOM_AUTO_CHECK_STALE_MS
      : TOPIC_FOREGROUND_MIN_DATA_AGE_MS,
  } = input;

  if (!enabled || !isOnline || !hasPages || hasNextPage) return false;
  if (isLoadingOrRefetching || isFetchingNextPage || isSubmittingReply || isProbeInFlight) {
    return false;
  }
  if (lastCheckedAt > 0 && now - lastCheckedAt < cooldownMs) return false;
  if (effectiveUpdatedAt <= 0 || now - effectiveUpdatedAt < minDataAgeMs) return false;
  return true;
}

export interface TopicBottomAutoCheckInput {
  enabled: boolean;
  isOnline: boolean;
  hasPages: boolean;
  hasNextPage: boolean;
  isLoadingOrRefetching: boolean;
  isFetchingNextPage: boolean;
  isSubmittingReply: boolean;
  isProbeInFlight: boolean;
  effectiveUpdatedAt: number;
  lastCheckedAt: number;
  now: number;
  staleMs?: number;
  cooldownMs?: number;
}

export function shouldRunTopicBottomAutoCheck(input: TopicBottomAutoCheckInput): boolean {
  const {
    enabled,
    isOnline,
    hasPages,
    hasNextPage,
    isLoadingOrRefetching,
    isFetchingNextPage,
    isSubmittingReply,
    isProbeInFlight,
    effectiveUpdatedAt,
    lastCheckedAt,
    now,
    staleMs = TOPIC_BOTTOM_AUTO_CHECK_STALE_MS,
    cooldownMs = TOPIC_BOTTOM_AUTO_CHECK_COOLDOWN_MS,
  } = input;

  if (!enabled || !isOnline || !hasPages || hasNextPage) return false;
  if (isLoadingOrRefetching || isFetchingNextPage || isSubmittingReply || isProbeInFlight) {
    return false;
  }
  if (lastCheckedAt > 0 && now - lastCheckedAt < cooldownMs) return false;
  if (effectiveUpdatedAt <= 0 || now - effectiveUpdatedAt < staleMs) return false;
  return true;
}

export function isPendingTopicUpdateFresh(
  fetchedAt: number,
  now: number,
  ttlMs = TOPIC_PENDING_REPLY_TTL_MS,
): boolean {
  return fetchedAt > 0 && now - fetchedAt < ttlMs;
}

export function buildLastPageProbeParam(
  lastPage: PaginatedResult<Reply>,
  lastPageParam?: unknown,
): ReadPage {
  if (lastPage.source === 'web' || lastPage.source === 'v2') {
    return { page: lastPage.page, source: lastPage.source };
  }
  if (typeof lastPageParam === 'number' && lastPageParam > 0) {
    return lastPageParam;
  }
  return lastPage.page > 0 ? lastPage.page : 1;
}

export interface DiffNewRepliesOptions {
  isReplyHidden?: (replyId: number) => boolean;
  isUserBlocked?: (username?: string, memberId?: number) => boolean;
  excludedReplyIds?: ReadonlySet<number>;
}

export interface DiffNewRepliesResult {
  newReplies: Reply[];
  count: number;
  firstNewReplyId: number | null;
  firstNewFloor?: number;
}

export function diffNewReplies(
  existingPages: readonly PaginatedResult<Reply>[] | undefined,
  probedPages: readonly PaginatedResult<Reply>[],
  options?: DiffNewRepliesOptions,
): DiffNewRepliesResult {
  const existingIds = new Set<number>();
  if (existingPages) {
    for (const page of existingPages) {
      for (const item of page.items) {
        existingIds.add(item.id);
      }
    }
  }

  const seenNewIds = new Set<number>();
  const newReplies: Reply[] = [];

  for (const page of probedPages) {
    for (const item of page.items) {
      if (existingIds.has(item.id) || seenNewIds.has(item.id)) continue;
      if (options?.excludedReplyIds?.has(item.id)) continue;
      if (options?.isReplyHidden?.(item.id)) continue;
      if (options?.isUserBlocked?.(item.member.username, item.member.id)) continue;
      seenNewIds.add(item.id);
      newReplies.push(item);
    }
  }

  const first = newReplies[0];
  return {
    newReplies,
    count: newReplies.length,
    firstNewReplyId: first ? first.id : null,
    firstNewFloor: first?.floor,
  };
}

/**
 * Replaces the tail page of an existing InfiniteData cache with the freshly probed tail page
 * (and any newly opened next page), keeping all preceding pages intact to avoid UI flicker.
 */
export function mergeProbedTailPages(
  current: InfiniteData<PaginatedResult<Reply>, unknown> | undefined,
  probedPages: readonly PaginatedResult<Reply>[],
  probedPageParams: readonly ReadPage[],
): InfiniteData<PaginatedResult<Reply>, unknown> | undefined {
  if (!current || current.pages.length === 0 || probedPages.length === 0) {
    return current;
  }

  const lastIndex = current.pages.length - 1;
  const currentTail = current.pages[lastIndex];
  const probedTail = probedPages[0];
  if (currentTail.page !== probedTail.page) {
    return current;
  }

  const preservedTailParam = current.pageParams[lastIndex] ?? probedPageParams[0];
  const extraPages = probedPages.slice(1);
  const extraPageParams = probedPageParams.slice(1);

  return {
    pages: [...current.pages.slice(0, lastIndex), probedTail, ...extraPages],
    pageParams: [...current.pageParams.slice(0, lastIndex), preservedTailParam, ...extraPageParams],
  };
}

export function formatPendingRepliesMessage(count: number): string {
  const safeCount = Math.max(1, Math.floor(count));
  return `有 ${safeCount} 条新回复`;
}

export interface ScrollGeometry {
  contentOffsetY: number;
  layoutHeight: number;
  contentHeight: number;
  /** Resting scroll offset at the top (may be negative on iOS with automatic nav bar insets). */
  restOffsetY?: number;
}

export function computeBottomOverscroll({
  contentOffsetY,
  layoutHeight,
  contentHeight,
  restOffsetY = 0,
}: ScrollGeometry): number {
  if (layoutHeight <= 0) return 0;
  const maxScrollY = Math.max(restOffsetY, contentHeight - layoutHeight);
  return Math.max(0, contentOffsetY - maxScrollY);
}

export function isScrollNearBottom(
  geometry: ScrollGeometry,
  threshold = TOPIC_NEAR_BOTTOM_THRESHOLD,
): boolean {
  const { contentOffsetY, layoutHeight, contentHeight, restOffsetY = 0 } = geometry;
  if (layoutHeight <= 0) return false;
  const maxScrollY = Math.max(restOffsetY, contentHeight - layoutHeight);
  return contentOffsetY >= maxScrollY - threshold;
}
