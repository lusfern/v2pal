import type { ReplySortOrder, ReplySource } from '@/api/replySortUtils';

export const MIN_REPLIES_FOR_QUICK_SCRUB = 11;
/** Single quick-jump / scrub operation auto-fetch page cap to prevent request storms on huge topics. */
export const MAX_JUMP_AUTO_PAGES = 10;
const WEB_SOURCE_PAGE_SIZE = 100;
const V2_SOURCE_PAGE_SIZE = 20;

export interface QuickJumpActions {
  /** Target floor when moving toward the top of the current reply list. */
  stepTowardTopFloor: number;
  canStepTowardTop: boolean;
  stepTowardTopLabel: string;
  /** Target floor when moving toward the bottom of the current reply list. */
  stepTowardBottomFloor: number;
  canStepTowardBottom: boolean;
  stepTowardBottomLabel: string;
  /** Floor corresponding to the visual bottom of the reply list (`1` in `latest` order, `totalFloors` otherwise). */
  bottomFloor: number;
}

export function resolveQuickJumpActions(params: {
  currentFloor: number;
  totalFloors: number;
  sortOrder?: ReplySortOrder;
  step?: number;
  isJumping?: boolean;
}): QuickJumpActions {
  const { currentFloor, totalFloors, sortOrder = 'default', step = 20, isJumping = false } = params;
  const safeTotal = Math.max(1, Math.floor(Number.isFinite(totalFloors) ? totalFloors : 1));
  const safeCurrent = Math.min(safeTotal, Math.max(1, Math.floor(Number.isFinite(currentFloor) ? currentFloor : 1)));
  const safeStep = Math.max(1, Math.floor(step));

  if (sortOrder === 'latest') {
    return {
      stepTowardTopFloor: Math.min(safeTotal, safeCurrent + safeStep),
      canStepTowardTop: safeCurrent < safeTotal && !isJumping,
      stepTowardTopLabel: `+${safeStep}`,
      stepTowardBottomFloor: Math.max(1, safeCurrent - safeStep),
      canStepTowardBottom: safeCurrent > 1 && !isJumping,
      stepTowardBottomLabel: `-${safeStep}`,
      bottomFloor: 1,
    };
  }

  return {
    stepTowardTopFloor: Math.max(1, safeCurrent - safeStep),
    canStepTowardTop: safeCurrent > 1 && !isJumping,
    stepTowardTopLabel: `-${safeStep}`,
    stepTowardBottomFloor: Math.min(safeTotal, safeCurrent + safeStep),
    canStepTowardBottom: safeCurrent < safeTotal && !isJumping,
    stepTowardBottomLabel: `+${safeStep}`,
    bottomFloor: safeTotal,
  };
}

export interface ReplyPaginationPageLike {
  page: number;
  hasMore: boolean;
  source: ReplySource;
  items: readonly { id: number; floor?: number }[];
}

export interface ReplyFloorScrubMeta {
  totalFloors: number;
  /** Inclusive [minLoadedFloor, maxLoadedFloor] contiguous range of loaded replies. */
  minLoadedFloor: number;
  maxLoadedFloor: number;
  showScrubber: boolean;
}

function getSourcePageSize(source: ReplySource): number | null {
  if (source === 'web') return WEB_SOURCE_PAGE_SIZE;
  if (source === 'v2') return V2_SOURCE_PAGE_SIZE;
  return null;
}

/**
 * Computes floor-level metadata from loaded infinite-query pages and known total reply count.
 */
export function computeReplyFloorScrubMeta(params: {
  pages: readonly ReplyPaginationPageLike[] | undefined;
  totalReplies?: number;
  hasNextPage?: boolean;
  sortOrder: ReplySortOrder;
}): ReplyFloorScrubMeta {
  const { pages, totalReplies = 0, hasNextPage = false, sortOrder } = params;
  const safeKnownTotal =
    Number.isFinite(totalReplies) && totalReplies > 0 ? Math.floor(totalReplies) : 0;

  if (!pages || pages.length === 0) {
    const totalFloors = Math.max(1, safeKnownTotal);
    return {
      totalFloors,
      minLoadedFloor: 1,
      maxLoadedFloor: 0,
      showScrubber: totalFloors >= MIN_REPLIES_FOR_QUICK_SCRUB,
    };
  }

  const activeSource = pages[0].source;
  const sourcePageSize = getSourcePageSize(activeSource);

  let loadedItemCount = 0;
  let maxItemFloor = 0;
  let minLoadedFloor = Number.POSITIVE_INFINITY;
  let maxLoadedFloor = 0;

  for (const page of pages) {
    loadedItemCount += page.items.length;
    if (sourcePageSize !== null && page.page > 0) {
      const pageStart = (page.page - 1) * sourcePageSize + 1;
      const pageEnd =
        page.items.length > 0
          ? Math.max(pageStart + page.items.length - 1, page.page * sourcePageSize)
          : page.page * sourcePageSize;
      if (pageStart < minLoadedFloor) minLoadedFloor = pageStart;
      if (pageEnd > maxLoadedFloor) maxLoadedFloor = pageEnd;
    }
    for (const item of page.items) {
      if (item.floor !== undefined && item.floor > 0) {
        if (item.floor > maxItemFloor) maxItemFloor = item.floor;
        if (item.floor < minLoadedFloor) minLoadedFloor = item.floor;
        if (item.floor > maxLoadedFloor) maxLoadedFloor = item.floor;
      }
    }
  }

  const effectiveTotal = Math.max(safeKnownTotal, loadedItemCount, maxItemFloor);

  if (sourcePageSize === null) {
    const totalFloors = Math.max(1, effectiveTotal);
    return {
      totalFloors,
      minLoadedFloor: 1,
      maxLoadedFloor: totalFloors,
      showScrubber: totalFloors >= MIN_REPLIES_FOR_QUICK_SCRUB,
    };
  }

  let totalFloors = Math.max(1, effectiveTotal);
  if (sortOrder !== 'latest' && hasNextPage && totalFloors <= maxLoadedFloor) {
    totalFloors = maxLoadedFloor + sourcePageSize;
  }

  if (!Number.isFinite(minLoadedFloor)) {
    minLoadedFloor = 1;
  }

  const clampedMaxLoaded = Math.min(totalFloors, maxLoadedFloor);
  const clampedMinLoaded = Math.min(clampedMaxLoaded || 1, Math.max(1, minLoadedFloor));

  return {
    totalFloors,
    minLoadedFloor: clampedMinLoaded,
    maxLoadedFloor: clampedMaxLoaded,
    showScrubber: totalFloors >= MIN_REPLIES_FOR_QUICK_SCRUB,
  };
}

/**
 * Resolves the 1-based floor number for a rendered reply item at `index`.
 * - In `default` and `latest` sorts, uses the reply's true floor number.
 * - In `hot` sort (where floors are reordered by thanks), uses 1-based list position.
 */
export function resolveReplyFloorNumber(params: {
  floor?: number;
  index: number;
  sortOrder: ReplySortOrder;
  totalFloors: number;
}): number {
  const { floor, index, sortOrder, totalFloors } = params;
  const safeTotal = Math.max(1, totalFloors);

  if (sortOrder === 'hot') {
    return Math.min(safeTotal, Math.max(1, index + 1));
  }

  const effectiveFloor =
    floor !== undefined && Number.isFinite(floor) && floor > 0 ? floor : Math.max(1, index + 1);
  return Math.min(safeTotal, Math.max(1, effectiveFloor));
}

/**
 * Returns whether `targetFloor` is already within the loaded waterfall range.
 */
export function isFloorLoaded(params: {
  targetFloor: number;
  minLoadedFloor: number;
  maxLoadedFloor: number;
  sortOrder: ReplySortOrder;
  displayRepliesCount: number;
}): boolean {
  const { targetFloor, minLoadedFloor, maxLoadedFloor, sortOrder, displayRepliesCount } = params;
  if (sortOrder === 'hot') {
    return targetFloor <= displayRepliesCount;
  }
  if (maxLoadedFloor <= 0) return false;
  return targetFloor >= minLoadedFloor && targetFloor <= maxLoadedFloor;
}

/**
 * Returns whether the infinite query should fetch another page before scrolling to `targetFloor`.
 */
export function shouldFetchMoreForTargetFloor(params: {
  targetFloor: number;
  totalFloors: number;
  minLoadedFloor: number;
  maxLoadedFloor: number;
  hasNextPage: boolean;
  sortOrder: ReplySortOrder;
  displayRepliesCount: number;
}): boolean {
  const {
    targetFloor,
    totalFloors,
    minLoadedFloor,
    maxLoadedFloor,
    hasNextPage,
    sortOrder,
    displayRepliesCount,
  } = params;

  if (!hasNextPage) return false;
  const clampedTarget = Math.min(Math.max(1, targetFloor), Math.max(1, totalFloors));

  if (sortOrder === 'hot') {
    return displayRepliesCount < clampedTarget;
  }

  if (isFloorLoaded({ targetFloor: clampedTarget, minLoadedFloor, maxLoadedFloor, sortOrder, displayRepliesCount })) {
    return false;
  }

  if (sortOrder === 'latest') {
    return clampedTarget < minLoadedFloor;
  }
  return clampedTarget > maxLoadedFloor;
}

/**
 * Finds the closest index in `displayReplies` for `targetFloor`.
 * Returns `-1` when `displayReplies` is empty.
 */
export function findTargetIndexForFloor(params: {
  displayReplies: readonly { floor?: number }[];
  targetFloor: number;
  sortOrder: ReplySortOrder;
  totalFloors: number;
}): number {
  const { displayReplies, targetFloor, sortOrder, totalFloors } = params;
  if (displayReplies.length === 0) return -1;

  const clampedTarget = Math.min(Math.max(1, targetFloor), Math.max(1, totalFloors));

  if (sortOrder === 'hot') {
    return Math.min(displayReplies.length - 1, Math.max(0, clampedTarget - 1));
  }

  let bestIndex = 0;
  let bestDistance = Number.POSITIVE_INFINITY;

  for (let i = 0; i < displayReplies.length; i += 1) {
    const floor = resolveReplyFloorNumber({
      floor: displayReplies[i].floor,
      index: i,
      sortOrder,
      totalFloors,
    });
    if (floor === clampedTarget) {
      return i;
    }
    const distance = Math.abs(floor - clampedTarget);
    if (distance < bestDistance) {
      bestDistance = distance;
      bestIndex = i;
    }
  }

  return bestIndex;
}

/**
 * Computes normalized 0..1 progress for a 1-based `currentFloor` across `totalFloors`.
 */
export function computeFloorProgress(currentFloor: number, totalFloors: number): number {
  if (!Number.isFinite(totalFloors) || totalFloors <= 1) return 1;
  const clamped = Math.min(Math.max(1, currentFloor), totalFloors);
  return (clamped - 1) / (totalFloors - 1);
}

/**
 * Computes normalized 0..1 reading progress directly from list scroll geometry
 * (top = 0, bottom = 1), independent of threaded reply reordering.
 * Guarantees reaching `1` whenever the scroll view reaches the bottom once all replies
 * are loaded (or no further pages can be loaded).
 */
export function computeScrollProgress(params: {
  contentOffsetY: number;
  restOffsetY?: number;
  contentHeight: number;
  layoutHeight: number;
  bottomInset?: number;
  totalFloors: number;
  loadedCount: number;
  hasNextPage: boolean;
  hasRepliesError?: boolean;
}): number {
  const {
    contentOffsetY,
    restOffsetY = 0,
    contentHeight,
    layoutHeight,
    bottomInset = 0,
    totalFloors,
    loadedCount,
    hasNextPage,
    hasRepliesError = false,
  } = params;

  const safeOffsetY = Number.isFinite(contentOffsetY) ? contentOffsetY : 0;
  const safeRestY = Number.isFinite(restOffsetY) ? restOffsetY : 0;
  const safeContent = Number.isFinite(contentHeight) ? contentHeight : 0;
  const safeLayout = Number.isFinite(layoutHeight) ? layoutHeight : 0;
  const safeBottomInset = Number.isFinite(bottomInset) && bottomInset > 0 ? bottomInset : 0;

  if (safeLayout <= 0 || safeContent <= 0) {
    return 0;
  }

  const maxScrollY = Math.max(safeRestY, safeContent + safeBottomInset - safeLayout);
  const scrollableSpan = maxScrollY - safeRestY;
  if (scrollableSpan <= 1) {
    return 0;
  }

  let loadedRatio: number;
  if (safeOffsetY <= safeRestY + 2) {
    loadedRatio = 0;
  } else if (safeOffsetY >= maxScrollY - 16) {
    loadedRatio = 1;
  } else {
    loadedRatio = Math.min(1, Math.max(0, (safeOffsetY - safeRestY) / scrollableSpan));
  }

  if (!hasNextPage || hasRepliesError || totalFloors <= 1 || loadedCount >= totalFloors) {
    return loadedRatio;
  }

  const loadedFraction = Math.min(1, Math.max(0, loadedCount) / totalFloors);
  return loadedRatio * loadedFraction;
}

/**
 * Maps a monotonic 0..1 scroll progress (top = 0, bottom = 1) into an estimated 1-based floor.
 */
export function resolveFloorFromScrollProgress(
  progress: number,
  totalFloors: number,
  sortOrder: ReplySortOrder = 'default',
): number {
  const safeTotal = Math.max(1, Math.floor(Number.isFinite(totalFloors) ? totalFloors : 1));
  if (safeTotal <= 1) return 1;
  const clamped = Number.isFinite(progress) ? Math.min(1, Math.max(0, progress)) : 0;
  const offset = Math.round(clamped * (safeTotal - 1));
  return sortOrder === 'latest' ? safeTotal - offset : 1 + offset;
}

export const SCRUB_FAST_VELOCITY_THRESHOLD = 250;
export const SCRUB_FAST_HYSTERESIS_THRESHOLD = 180;
export const SCRUB_MEDIUM_VELOCITY_THRESHOLD = 80;
export const SCRUB_SLOW_VELOCITY_THRESHOLD = 65;
export const SCRUB_SLOW_CONFIRM_MS = 120;

export interface VelocityStepState {
  emaVelocity: number;
  step: 1 | 5 | 10;
  slowSinceMs: number;
}

/**
 * Picks the maximum adaptive floor step allowed for a thread's total length.
 */
export function resolveScrubFloorStep(totalFloors: number): 1 | 5 | 10 {
  if (!Number.isFinite(totalFloors) || totalFloors <= 20) return 1;
  if (totalFloors <= 60) return 5;
  return 10;
}

/**
 * Updates the active scrub floor step from horizontal drag velocity (pt/s):
 * - Fast drag upgrades immediately to 5 or 10 (capped by thread length).
 * - Returning to step 1 requires sustained slow speed (`SCRUB_SLOW_CONFIRM_MS`) so
 *   decelerating right before finger release does not cause the floor readout to jump.
 */
export function updateVelocityScrubStep(params: {
  state: VelocityStepState;
  absVelocity: number;
  nowMs: number;
  totalFloors: number;
}): VelocityStepState {
  const { state, absVelocity, nowMs, totalFloors } = params;
  const maxStep = resolveScrubFloorStep(totalFloors);
  const safeVel = Number.isFinite(absVelocity) && absVelocity > 0 ? absVelocity : 0;
  const emaVelocity =
    state.emaVelocity <= 0 ? safeVel : state.emaVelocity * 0.65 + safeVel * 0.35;

  if (maxStep === 1) {
    return { emaVelocity, step: 1, slowSinceMs: 0 };
  }

  if (maxStep >= 10 && emaVelocity >= SCRUB_FAST_VELOCITY_THRESHOLD) {
    return { emaVelocity, step: 10, slowSinceMs: 0 };
  }

  if (state.step === 10 && emaVelocity >= SCRUB_FAST_HYSTERESIS_THRESHOLD) {
    return { emaVelocity, step: 10, slowSinceMs: 0 };
  }

  if (emaVelocity >= SCRUB_MEDIUM_VELOCITY_THRESHOLD) {
    return { emaVelocity, step: 5, slowSinceMs: 0 };
  }

  if (emaVelocity < SCRUB_SLOW_VELOCITY_THRESHOLD) {
    if (state.step === 1) {
      return { emaVelocity, step: 1, slowSinceMs: 0 };
    }
    const slowSinceMs = state.slowSinceMs > 0 ? state.slowSinceMs : nowMs;
    if (nowMs - slowSinceMs >= SCRUB_SLOW_CONFIRM_MS) {
      return { emaVelocity, step: 1, slowSinceMs: 0 };
    }
    return { emaVelocity, step: state.step, slowSinceMs };
  }

  // Hysteresis band [65, 80): keep current step without resetting or advancing slow timer.
  return { emaVelocity, step: state.step, slowSinceMs: 0 };
}

/**
 * Snaps a raw floor number to clean `step`-floor increments (`1, step, 2*step, ..., totalFloors`).
 */
export function snapFloorToStep(
  rawFloor: number,
  totalFloors: number,
  step = resolveScrubFloorStep(totalFloors),
): number {
  if (!Number.isFinite(totalFloors) || totalFloors <= 1) return 1;
  const clamped = Math.min(totalFloors, Math.max(1, Math.round(rawFloor)));
  const safeStep = Math.max(1, Math.floor(step));
  if (safeStep <= 1) return clamped;

  const halfStep = Math.floor(safeStep / 2);
  if (clamped <= 1 + halfStep) return 1;
  if (clamped >= totalFloors - halfStep) return totalFloors;
  const snapped = Math.round(clamped / safeStep) * safeStep;
  return Math.min(totalFloors, Math.max(1, snapped));
}

/**
 * Maps a 0..1 scrub progress value back to a stepped 1-based floor within `1..totalFloors`.
 */
export function resolveFloorFromProgress(
  progress: number,
  totalFloors: number,
  step = resolveScrubFloorStep(totalFloors),
): number {
  if (!Number.isFinite(totalFloors) || totalFloors <= 1) return 1;
  const safeProgress = Number.isFinite(progress) ? Math.min(Math.max(progress, 0), 1) : 0;
  const rawFloor = Math.round(safeProgress * (totalFloors - 1)) + 1;
  return snapFloorToStep(rawFloor, totalFloors, step);
}

export const SCRUB_TOP_PROGRESS_THRESHOLD = 0.005;

/**
 * Maps a continuous 0..1 scrub progress (left/0 = topic top, right/1 = bottom) into a
 * smooth `scrollToOffset` Y coordinate within the currently loaded waterfall range.
 * Symmetric with `computeScrollProgress` so releasing the scrubber stays exactly where
 * the user dragged without any post-release jump.
 */
export function computeScrubScrollOffset(params: {
  progress: number;
  totalFloors: number;
  minLoadedFloor?: number;
  maxLoadedFloor?: number;
  sortOrder?: ReplySortOrder;
  displayRepliesCount: number;
  hasNextPage?: boolean;
  headerHeight?: number;
  contentHeight: number;
  layoutHeight: number;
  bottomInset?: number;
}): number {
  const {
    progress,
    totalFloors,
    displayRepliesCount,
    hasNextPage = false,
    contentHeight,
    layoutHeight,
    bottomInset = 0,
  } = params;

  const clampedProgress = Number.isFinite(progress) ? Math.min(Math.max(progress, 0), 1) : 0;
  if (clampedProgress <= SCRUB_TOP_PROGRESS_THRESHOLD) {
    return 0;
  }

  const safeContent = Number.isFinite(contentHeight) ? contentHeight : 0;
  const safeLayout = Number.isFinite(layoutHeight) ? layoutHeight : 0;
  const safeBottomInset = Number.isFinite(bottomInset) && bottomInset > 0 ? bottomInset : 0;
  const maxScrollY = Math.max(0, safeContent + safeBottomInset - safeLayout);
  if (maxScrollY <= 0 || totalFloors <= 1) {
    return 0;
  }

  let localRatio: number;
  if (!hasNextPage || displayRepliesCount >= totalFloors || displayRepliesCount <= 0) {
    localRatio = clampedProgress;
  } else {
    const loadedFraction = Math.min(1, displayRepliesCount / totalFloors);
    localRatio = Math.min(1, clampedProgress / loadedFraction);
  }

  const clampedRatio = Math.min(Math.max(localRatio, 0), 1);
  return clampedRatio * maxScrollY;
}

/**
 * Builds concise floor anchor chips for the quick-jump popover (e.g. #1, #20, #40, ..., #total).
 */
export function buildFloorAnchorList(totalFloors: number): number[] {
  const safeTotal = Math.max(1, Math.floor(totalFloors));
  const step =
    safeTotal <= 60 ? 10 : safeTotal <= 200 ? 20 : safeTotal <= 600 ? 50 : 100;

  const anchors: number[] = [1];
  for (let floor = step; floor < safeTotal; floor += step) {
    anchors.push(floor);
  }
  if (safeTotal > 1 && anchors[anchors.length - 1] !== safeTotal) {
    anchors.push(safeTotal);
  }
  return anchors;
}

const TOOLBAR_SCRUBBER_RESERVED_WIDTH = 168;
const TOOLBAR_SCRUBBER_MIN_WIDTH = 116;
const TOOLBAR_SCRUBBER_MAX_WIDTH = 196;

/**
 * Computes an explicit width for the reply scrubber when hosted inside a native
 * `Stack.Toolbar.View` (`UIBarButtonItem(customView:)`), which requires fixed bounds.
 */
export function computeToolbarScrubberWidth(availableWidth: number): number {
  if (!Number.isFinite(availableWidth) || availableWidth <= 0) {
    return TOOLBAR_SCRUBBER_MIN_WIDTH;
  }
  const candidate = Math.round(availableWidth - TOOLBAR_SCRUBBER_RESERVED_WIDTH);
  return Math.min(TOOLBAR_SCRUBBER_MAX_WIDTH, Math.max(TOOLBAR_SCRUBBER_MIN_WIDTH, candidate));
}
