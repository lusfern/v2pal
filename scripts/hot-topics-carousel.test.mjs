// Run with node --test scripts/hot-topics-carousel.test.mjs (Node 24).
import assert from 'node:assert/strict';
import { test } from 'node:test';

const {
  HOT_TOPICS_CAROUSEL_MAX_ITEMS,
  HOT_TOPICS_IMAGE_MIN_PRELOAD_AHEAD,
  HOT_TOPICS_IMAGE_PRELOAD_BEHIND,
  buildCarouselImageMask,
  computeCarouselPreloadAhead,
  isCarouselImageEnabled,
} = await import('../src/utils/hotTopicsCarousel.ts');

function enabledIndices(mask, count = HOT_TOPICS_CAROUSEL_MAX_ITEMS) {
  const result = [];
  for (let i = 0; i < count; i += 1) {
    if (isCarouselImageEnabled(mask, i)) {
      result.push(i);
    }
  }
  return result;
}

test('computeCarouselPreloadAhead scales from standard iPhone to Duo/iPad widths and handles edge inputs', () => {
  // Standard iPhone (~390px, cardWidth=289, snapInterval=299) -> 2 cards ahead (0, 1, 2)
  assert.equal(computeCarouselPreloadAhead(390, 16, 299), HOT_TOPICS_IMAGE_MIN_PRELOAD_AHEAD);

  // Unfolded iPhone Duo (~800px, cardWidth=304, snapInterval=314) -> ceil(784 / 314) = 3 ahead
  assert.equal(computeCarouselPreloadAhead(800, 16, 314), 3);

  // iPad landscape (~1024px, cardWidth=304, snapInterval=314) -> ceil(1008 / 314) = 4 ahead
  assert.equal(computeCarouselPreloadAhead(1024, 16, 314), 4);

  // Edge inputs: tiny width or zero/negative snapInterval
  assert.equal(computeCarouselPreloadAhead(100, 16, 0), HOT_TOPICS_IMAGE_MIN_PRELOAD_AHEAD);
  assert.equal(computeCarouselPreloadAhead(0, 16, -10), HOT_TOPICS_IMAGE_MIN_PRELOAD_AHEAD);
});

test('buildCarouselImageMask limits initial load, retains visited cards on advance, and skips middle cards on dot jump', () => {
  const count = HOT_TOPICS_CAROUSEL_MAX_ITEMS;

  // Cold start at index 0 on iPhone: only 0, 1, 2 are enabled (3..9 are deferred)
  let visitedMask = buildCarouselImageMask(0, HOT_TOPICS_IMAGE_PRELOAD_BEHIND, 2, count);
  assert.deepEqual(enabledIndices(visitedMask, count), [0, 1, 2]);

  // Advancing to index 1 adds index 3 while keeping 0..2 enabled
  visitedMask |= buildCarouselImageMask(1, HOT_TOPICS_IMAGE_PRELOAD_BEHIND, 2, count);
  assert.deepEqual(enabledIndices(visitedMask, count), [0, 1, 2, 3]);

  // Direct jump via pagination dot from 0 -> 8 enables 7, 8, 9 without enabling skipped 3..6
  const jumpMask =
    buildCarouselImageMask(0, HOT_TOPICS_IMAGE_PRELOAD_BEHIND, 2, count) |
    buildCarouselImageMask(8, HOT_TOPICS_IMAGE_PRELOAD_BEHIND, 2, count);
  assert.deepEqual(enabledIndices(jumpMask, count), [0, 1, 2, 7, 8, 9]);
});

test('buildCarouselImageMask and isCarouselImageEnabled clamp boundary and invalid indices safely', () => {
  assert.equal(buildCarouselImageMask(0, 1, 2, 0), 0);
  assert.equal(buildCarouselImageMask(0, 1, 2, -3), 0);

  const tailMask = buildCarouselImageMask(9, 1, 2, 10);
  assert.deepEqual(enabledIndices(tailMask, 10), [8, 9]);

  assert.equal(isCarouselImageEnabled(tailMask, -1), false);
  assert.equal(isCarouselImageEnabled(tailMask, 30), false);
  assert.equal(isCarouselImageEnabled(tailMask, 7), false);
  assert.equal(isCarouselImageEnabled(tailMask, 8), true);
  assert.equal(isCarouselImageEnabled(tailMask, 9), true);
});
