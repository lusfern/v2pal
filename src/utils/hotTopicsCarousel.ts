export const HOT_TOPICS_CAROUSEL_MAX_ITEMS = 10;
export const HOT_TOPICS_IMAGE_PRELOAD_BEHIND = 1;
export const HOT_TOPICS_IMAGE_MIN_PRELOAD_AHEAD = 2;

const MAX_BITMASK_INDEX = 29;

/** Compute how many cards ahead of the active index should eagerly mount cover images. */
export function computeCarouselPreloadAhead(
  effectiveWidth: number,
  horizontalPadding: number,
  snapInterval: number,
): number {
  if (!Number.isFinite(effectiveWidth) || !Number.isFinite(snapInterval) || snapInterval <= 0) {
    return HOT_TOPICS_IMAGE_MIN_PRELOAD_AHEAD;
  }
  const availableWidth = Math.max(0, effectiveWidth - horizontalPadding);
  const visibleCount = Math.max(1, Math.ceil(availableWidth / snapInterval));
  return Math.max(HOT_TOPICS_IMAGE_MIN_PRELOAD_AHEAD, visibleCount);
}

/** Build a bitmask of card indices within `[activeIndex - behind, activeIndex + ahead]`. */
export function buildCarouselImageMask(
  activeIndex: number,
  behind: number,
  ahead: number,
  itemCount: number,
): number {
  if (itemCount <= 0) return 0;
  const maxAllowedIndex = Math.min(itemCount - 1, MAX_BITMASK_INDEX);
  const start = Math.max(0, Math.floor(activeIndex - Math.max(0, behind)));
  const end = Math.min(maxAllowedIndex, Math.floor(activeIndex + Math.max(0, ahead)));
  if (start > end) return 0;

  let mask = 0;
  for (let i = start; i <= end; i += 1) {
    mask |= 1 << i;
  }
  return mask;
}

/** Return whether card `index` has been enabled for image loading in `mask`. */
export function isCarouselImageEnabled(mask: number, index: number): boolean {
  if (index < 0 || index > MAX_BITMASK_INDEX) return false;
  return (mask & (1 << index)) !== 0;
}
