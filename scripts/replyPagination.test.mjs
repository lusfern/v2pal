import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildFloorAnchorList,
  computeFloorProgress,
  computeReplyFloorScrubMeta,
  computeScrollProgress,
  computeScrubScrollOffset,
  computeToolbarScrubberWidth,
  findTargetIndexForFloor,
  isFloorLoaded,
  MAX_JUMP_AUTO_PAGES,
  resolveFloorFromProgress,
  resolveFloorFromScrollProgress,
  resolveQuickJumpActions,
  resolveReplyFloorNumber,
  resolveScrubFloorStep,
  shouldFetchMoreForTargetFloor,
  snapFloorToStep,
  updateVelocityScrubStep,
} from '../src/utils/replyPagination.ts';

function makeReplies(startFloor, count) {
  return Array.from({ length: count }, (_, idx) => ({
    id: startFloor + idx,
    floor: startFloor + idx,
  }));
}

test('computeReplyFloorScrubMeta hides scrubber for <= 10 replies and enables for > 10 replies', () => {
  const shortTopic = computeReplyFloorScrubMeta({
    pages: [{ page: 1, hasMore: false, source: 'web', items: makeReplies(1, 10) }],
    totalReplies: 10,
    hasNextPage: false,
    sortOrder: 'default',
  });
  assert.equal(shortTopic.totalFloors, 10);
  assert.equal(shortTopic.showScrubber, false);

  const longTopic = computeReplyFloorScrubMeta({
    pages: [{ page: 1, hasMore: false, source: 'web', items: makeReplies(1, 11) }],
    totalReplies: 11,
    hasNextPage: false,
    sortOrder: 'default',
  });
  assert.equal(longTopic.totalFloors, 11);
  assert.equal(longTopic.minLoadedFloor, 1);
  assert.equal(longTopic.maxLoadedFloor, 11);
  assert.equal(longTopic.showScrubber, true);
});

test('computeReplyFloorScrubMeta tracks loaded floor bounds across default, latest, and v1', () => {
  const defaultMeta = computeReplyFloorScrubMeta({
    pages: [{ page: 1, hasMore: true, source: 'web', items: makeReplies(1, 100) }],
    totalReplies: 245,
    hasNextPage: true,
    sortOrder: 'default',
  });
  assert.equal(defaultMeta.totalFloors, 245);
  assert.equal(defaultMeta.minLoadedFloor, 1);
  assert.equal(defaultMeta.maxLoadedFloor, 100);

  const latestMeta = computeReplyFloorScrubMeta({
    pages: [{ page: 3, hasMore: true, source: 'web', items: makeReplies(201, 45) }],
    totalReplies: 245,
    hasNextPage: true,
    sortOrder: 'latest',
  });
  assert.equal(latestMeta.totalFloors, 245);
  assert.equal(latestMeta.minLoadedFloor, 201);
  assert.equal(latestMeta.maxLoadedFloor, 245);

  const v1Meta = computeReplyFloorScrubMeta({
    pages: [{ page: 1, hasMore: false, source: 'v1', items: makeReplies(1, 55) }],
    totalReplies: 55,
    hasNextPage: false,
    sortOrder: 'default',
  });
  assert.equal(v1Meta.totalFloors, 55);
  assert.equal(v1Meta.minLoadedFloor, 1);
  assert.equal(v1Meta.maxLoadedFloor, 55);
});

test('resolveReplyFloorNumber uses true floor for default/latest and list index for hot', () => {
  assert.equal(
    resolveReplyFloorNumber({ floor: 42, index: 10, sortOrder: 'default', totalFloors: 100 }),
    42,
  );
  assert.equal(
    resolveReplyFloorNumber({ floor: 85, index: 5, sortOrder: 'latest', totalFloors: 100 }),
    85,
  );
  assert.equal(
    resolveReplyFloorNumber({ floor: 85, index: 5, sortOrder: 'hot', totalFloors: 100 }),
    6,
  );
});

test('findTargetIndexForFloor locates exact floor or nearest neighbor when floors are missing', () => {
  const ascReplies = makeReplies(1, 50);
  assert.equal(
    findTargetIndexForFloor({
      displayReplies: ascReplies,
      targetFloor: 17,
      sortOrder: 'default',
      totalFloors: 50,
    }),
    16,
  );

  // Missing floor #17 falls back to nearest neighbor (#16 at index 15).
  const withGap = ascReplies.filter((r) => r.floor !== 17);
  const gapIdx = findTargetIndexForFloor({
    displayReplies: withGap,
    targetFloor: 17,
    sortOrder: 'default',
    totalFloors: 50,
  });
  assert.ok(withGap[gapIdx].floor === 16 || withGap[gapIdx].floor === 18);

  const descReplies = [...ascReplies].reverse();
  assert.equal(
    findTargetIndexForFloor({
      displayReplies: descReplies,
      targetFloor: 48,
      sortOrder: 'latest',
      totalFloors: 50,
    }),
    2,
  );

  assert.equal(
    findTargetIndexForFloor({
      displayReplies: descReplies,
      targetFloor: 10,
      sortOrder: 'hot',
      totalFloors: 50,
    }),
    9,
  );
});

test('isFloorLoaded and shouldFetchMoreForTargetFloor handle default, latest, and hot', () => {
  assert.equal(
    isFloorLoaded({
      targetFloor: 73,
      minLoadedFloor: 1,
      maxLoadedFloor: 100,
      sortOrder: 'default',
      displayRepliesCount: 100,
    }),
    true,
  );
  assert.equal(
    shouldFetchMoreForTargetFloor({
      targetFloor: 73,
      totalFloors: 245,
      minLoadedFloor: 1,
      maxLoadedFloor: 100,
      hasNextPage: true,
      sortOrder: 'default',
      displayRepliesCount: 100,
    }),
    false,
  );
  assert.equal(
    shouldFetchMoreForTargetFloor({
      targetFloor: 142,
      totalFloors: 245,
      minLoadedFloor: 1,
      maxLoadedFloor: 100,
      hasNextPage: true,
      sortOrder: 'default',
      displayRepliesCount: 100,
    }),
    true,
  );

  // Latest sort loaded #201..#245: #210 needs no fetch, #180 needs fetch.
  assert.equal(
    shouldFetchMoreForTargetFloor({
      targetFloor: 210,
      totalFloors: 245,
      minLoadedFloor: 201,
      maxLoadedFloor: 245,
      hasNextPage: true,
      sortOrder: 'latest',
      displayRepliesCount: 45,
    }),
    false,
  );
  assert.equal(
    shouldFetchMoreForTargetFloor({
      targetFloor: 180,
      totalFloors: 245,
      minLoadedFloor: 201,
      maxLoadedFloor: 245,
      hasNextPage: true,
      sortOrder: 'latest',
      displayRepliesCount: 45,
    }),
    true,
  );
});

test('computeFloorProgress, snapFloorToStep, resolveFloorFromProgress, and buildFloorAnchorList behave accurately', () => {
  assert.equal(computeFloorProgress(1, 101), 0);
  assert.equal(computeFloorProgress(51, 101), 0.5);
  assert.equal(computeFloorProgress(101, 101), 1);

  assert.equal(resolveScrubFloorStep(15), 1);
  assert.equal(resolveScrubFloorStep(20), 1);
  assert.equal(resolveScrubFloorStep(21), 5);
  assert.equal(resolveScrubFloorStep(60), 5);
  assert.equal(resolveScrubFloorStep(61), 10);

  // Explicit step 1 / 5 / 10 snapping
  assert.equal(snapFloorToStep(17, 50, 1), 17);
  assert.equal(snapFloorToStep(1, 100, 5), 1);
  assert.equal(snapFloorToStep(3, 100, 5), 1);
  assert.equal(snapFloorToStep(4, 100, 5), 5);
  assert.equal(snapFloorToStep(12, 100, 5), 10);
  assert.equal(snapFloorToStep(13, 100, 5), 15);
  assert.equal(snapFloorToStep(98, 100, 5), 100);
  assert.equal(snapFloorToStep(100, 100, 5), 100);
  assert.equal(snapFloorToStep(6, 400, 10), 1);
  assert.equal(snapFloorToStep(7, 400, 10), 10);
  assert.equal(snapFloorToStep(124, 400, 10), 120);
  assert.equal(snapFloorToStep(126, 400, 10), 130);
  assert.equal(snapFloorToStep(396, 400, 10), 400);

  assert.equal(resolveFloorFromProgress(0, 100), 1);
  assert.equal(resolveFloorFromProgress(0.5, 100), 50);
  assert.equal(resolveFloorFromProgress(1, 100), 100);
  assert.equal(resolveFloorFromProgress(-0.2, 100), 1);
  assert.equal(resolveFloorFromProgress(1.5, 100), 100);

  assert.deepEqual(buildFloorAnchorList(35), [1, 10, 20, 30, 35]);
  assert.deepEqual(buildFloorAnchorList(100), [1, 20, 40, 60, 80, 100]);
  assert.deepEqual(buildFloorAnchorList(250), [1, 50, 100, 150, 200, 250]);
});

test('computeScrubScrollOffset maps progress symmetrically from topic top (0) to bottom', () => {
  // Leftmost top zone (progress <= 0.005) always scrolls to topic top (offset 0), never stopping at headerHeight.
  const atStart = computeScrubScrollOffset({
    progress: 0,
    totalFloors: 200,
    displayRepliesCount: 100,
    hasNextPage: true,
    headerHeight: 400,
    contentHeight: 5400,
    layoutHeight: 800,
  });
  assert.equal(atStart, 0);

  // Paginated (100 loaded of 200 total, hasNextPage=true):
  // progress=0.25 -> localRatio=0.5 across 0..4600 -> 2300.
  const midLoaded = computeScrubScrollOffset({
    progress: 0.25,
    totalFloors: 200,
    displayRepliesCount: 100,
    hasNextPage: true,
    contentHeight: 5400,
    layoutHeight: 800,
  });
  assert.equal(midLoaded, 2300);

  // Beyond loaded range clamps cleanly at maxScrollY (4600).
  const beyondLoaded = computeScrubScrollOffset({
    progress: 0.9,
    totalFloors: 200,
    displayRepliesCount: 100,
    hasNextPage: true,
    contentHeight: 5400,
    layoutHeight: 800,
  });
  assert.equal(beyondLoaded, 4600);

  // Fully loaded (hasNextPage=false) with bottomInset=80: maxScrollY = 5400 + 80 - 800 = 4680.
  const fullBottom = computeScrubScrollOffset({
    progress: 1,
    totalFloors: 100,
    displayRepliesCount: 95,
    hasNextPage: false,
    contentHeight: 5400,
    layoutHeight: 800,
    bottomInset: 80,
  });
  assert.equal(fullBottom, 4680);
});

test('computeScrollProgress is strictly monotonic and guarantees reaching 1 at scroll bottom', () => {
  // At rest top (with negative iOS translucent nav bar restOffsetY) -> 0
  assert.equal(
    computeScrollProgress({
      contentOffsetY: -96,
      restOffsetY: -96,
      contentHeight: 2000,
      layoutHeight: 800,
      bottomInset: 80,
      totalFloors: 50,
      loadedCount: 50,
      hasNextPage: false,
    }),
    0,
  );

  // Mid scroll -> monotonic progression independent of threaded reply order
  const p1 = computeScrollProgress({
    contentOffsetY: 200,
    restOffsetY: -96,
    contentHeight: 2000,
    layoutHeight: 800,
    bottomInset: 80,
    totalFloors: 50,
    loadedCount: 50,
    hasNextPage: false,
  });
  const p2 = computeScrollProgress({
    contentOffsetY: 700,
    restOffsetY: -96,
    contentHeight: 2000,
    layoutHeight: 800,
    bottomInset: 80,
    totalFloors: 50,
    loadedCount: 50,
    hasNextPage: false,
  });
  assert.ok(p1 > 0 && p1 < p2 && p2 < 1);

  // Reaching bottom (maxScrollY = 2000 + 80 - 800 = 1280) snaps to 1 even when loadedCount < totalFloors (!hasNextPage)
  assert.equal(
    computeScrollProgress({
      contentOffsetY: 1270,
      restOffsetY: -96,
      contentHeight: 2000,
      layoutHeight: 800,
      bottomInset: 80,
      totalFloors: 50,
      loadedCount: 44,
      hasNextPage: false,
    }),
    1,
  );

  // Paginated (hasNextPage=true): scales by loadedCount / totalFloors
  assert.equal(
    computeScrollProgress({
      contentOffsetY: 4600,
      restOffsetY: 0,
      contentHeight: 5400,
      layoutHeight: 800,
      totalFloors: 200,
      loadedCount: 100,
      hasNextPage: true,
    }),
    0.5,
  );

  // If pagination errored out, reaching scroll bottom still reaches 1
  assert.equal(
    computeScrollProgress({
      contentOffsetY: 4600,
      restOffsetY: 0,
      contentHeight: 5400,
      layoutHeight: 800,
      totalFloors: 200,
      loadedCount: 100,
      hasNextPage: true,
      hasRepliesError: true,
    }),
    1,
  );

  // resolveFloorFromScrollProgress handles default and latest orders monotonically
  assert.equal(resolveFloorFromScrollProgress(0, 100, 'default'), 1);
  assert.equal(resolveFloorFromScrollProgress(1, 100, 'default'), 100);
  assert.equal(resolveFloorFromScrollProgress(0, 100, 'latest'), 100);
  assert.equal(resolveFloorFromScrollProgress(1, 100, 'latest'), 1);
});

test('updateVelocityScrubStep upgrades immediately on fast drags and waits 120ms before dropping to 1', () => {
  // Start slow -> stays at step 1
  let state = { emaVelocity: 0, step: 1, slowSinceMs: 0 };
  state = updateVelocityScrubStep({ state, absVelocity: 40, nowMs: 1000, totalFloors: 200 });
  assert.equal(state.step, 1);

  // Medium speed -> upgrades immediately to 5
  state = updateVelocityScrubStep({ state, absVelocity: 180, nowMs: 1020, totalFloors: 200 });
  assert.equal(state.step, 5);

  // Fast speed (sustained across EMA smoothing) -> upgrades to 10
  state = updateVelocityScrubStep({ state, absVelocity: 500, nowMs: 1040, totalFloors: 200 });
  state = updateVelocityScrubStep({ state, absVelocity: 500, nowMs: 1056, totalFloors: 200 });
  assert.equal(state.step, 10);

  // Decelerating right before release (< 120ms slow) keeps step 5/10 without jumping to 1
  state = { emaVelocity: 20, step: 5, slowSinceMs: 0 };
  state = updateVelocityScrubStep({ state, absVelocity: 10, nowMs: 2000, totalFloors: 200 });
  assert.equal(state.step, 5);
  assert.equal(state.slowSinceMs, 2000);

  state = updateVelocityScrubStep({ state, absVelocity: 10, nowMs: 2080, totalFloors: 200 });
  assert.equal(state.step, 5);

  // Sustained slow speed >= 120ms drops cleanly back to step 1 for fine adjustment
  state = updateVelocityScrubStep({ state, absVelocity: 10, nowMs: 2130, totalFloors: 200 });
  assert.equal(state.step, 1);

  // Short thread (<= 20 replies) stays locked at step 1 even when dragged fast
  const shortState = updateVelocityScrubStep({
    state: { emaVelocity: 0, step: 1, slowSinceMs: 0 },
    absVelocity: 400,
    nowMs: 3000,
    totalFloors: 18,
  });
  assert.equal(shortState.step, 1);
});

test('computeToolbarScrubberWidth clamps explicit width for narrow, standard, wide, and invalid inputs', () => {
  // Invalid / non-positive widths fall back to the minimum usable toolbar scrubber width.
  assert.equal(computeToolbarScrubberWidth(0), 116);
  assert.equal(computeToolbarScrubberWidth(-50), 116);
  assert.equal(computeToolbarScrubberWidth(Number.NaN), 116);
  assert.equal(computeToolbarScrubberWidth(Number.POSITIVE_INFINITY), 116);

  // Narrow split pane clamps to minimum 116pt so side toolbar buttons are never squeezed.
  assert.equal(computeToolbarScrubberWidth(260), 116);

  // Intermediate width reserves 168pt for left/right toolbar buttons & spacers.
  assert.equal(computeToolbarScrubberWidth(320), 152);

  // Wide unfolded Duo screen caps at 196pt to match the regular iPhone scrubber max width.
  assert.equal(computeToolbarScrubberWidth(430), 196);
  assert.equal(computeToolbarScrubberWidth(768), 196);
});

test('resolveQuickJumpActions aligns bottom target and step direction for default, hot, and latest orders', () => {
  // Default ascending order: top is #1, bottom is #totalFloors
  const ascMid = resolveQuickJumpActions({
    currentFloor: 40,
    totalFloors: 100,
    sortOrder: 'default',
    step: 20,
  });
  assert.equal(ascMid.bottomFloor, 100);
  assert.equal(ascMid.stepTowardTopFloor, 20);
  assert.equal(ascMid.stepTowardTopLabel, '-20');
  assert.equal(ascMid.canStepTowardTop, true);
  assert.equal(ascMid.stepTowardBottomFloor, 60);
  assert.equal(ascMid.stepTowardBottomLabel, '+20');
  assert.equal(ascMid.canStepTowardBottom, true);

  // Latest descending order: top is #totalFloors, bottom is #1
  const latestTop = resolveQuickJumpActions({
    currentFloor: 100,
    totalFloors: 100,
    sortOrder: 'latest',
    step: 20,
  });
  assert.equal(latestTop.bottomFloor, 1);
  assert.equal(latestTop.canStepTowardTop, false);
  assert.equal(latestTop.stepTowardTopFloor, 100);
  assert.equal(latestTop.stepTowardTopLabel, '+20');
  assert.equal(latestTop.canStepTowardBottom, true);
  assert.equal(latestTop.stepTowardBottomFloor, 80);
  assert.equal(latestTop.stepTowardBottomLabel, '-20');

  const latestBottom = resolveQuickJumpActions({
    currentFloor: 1,
    totalFloors: 100,
    sortOrder: 'latest',
    step: 20,
  });
  assert.equal(latestBottom.canStepTowardTop, true);
  assert.equal(latestBottom.stepTowardTopFloor, 21);
  assert.equal(latestBottom.canStepTowardBottom, false);
  assert.equal(latestBottom.stepTowardBottomFloor, 1);

  // Jumping disables step buttons
  const jumping = resolveQuickJumpActions({
    currentFloor: 50,
    totalFloors: 100,
    sortOrder: 'latest',
    isJumping: true,
  });
  assert.equal(jumping.canStepTowardTop, false);
  assert.equal(jumping.canStepTowardBottom, false);

  // Auto-fetch page cap is bounded
  assert.ok(MAX_JUMP_AUTO_PAGES > 0 && MAX_JUMP_AUTO_PAGES <= 15);
});

