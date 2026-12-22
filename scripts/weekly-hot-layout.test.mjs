import assert from 'node:assert/strict';
import test from 'node:test';

import {
  DEFAULT_WEEKLY_HOT_LAYOUT_MODE,
  getWeeklyHotEstimatedItemHeight,
  parseWeeklyHotLayoutMode,
  resolveWeeklyHotGridColumns,
  toggleWeeklyHotLayoutMode,
} from '../src/utils/weeklyHotLayout.ts';

test('defaults to compact layout mode and parses persisted values strictly', () => {
  assert.equal(DEFAULT_WEEKLY_HOT_LAYOUT_MODE, 'compact');
  assert.equal(parseWeeklyHotLayoutMode('compact'), 'compact');
  assert.equal(parseWeeklyHotLayoutMode('large'), 'large');
  assert.equal(parseWeeklyHotLayoutMode('square'), 'compact');
  assert.equal(parseWeeklyHotLayoutMode(null), 'compact');
  assert.equal(parseWeeklyHotLayoutMode(undefined), 'compact');
  assert.equal(parseWeeklyHotLayoutMode('grid'), 'compact');
  assert.equal(parseWeeklyHotLayoutMode(''), 'compact');
});

test('toggles cleanly between large and compact modes', () => {
  assert.equal(toggleWeeklyHotLayoutMode('large'), 'compact');
  assert.equal(toggleWeeklyHotLayoutMode('compact'), 'large');
});

test('keeps existing large-mode column breakpoints and widens compact-mode breakpoints', () => {
  // Large mode keeps original breakpoints unchanged
  assert.equal(resolveWeeklyHotGridColumns(390, 'large'), 1);
  assert.equal(resolveWeeklyHotGridColumns(539, 'large'), 1);
  assert.equal(resolveWeeklyHotGridColumns(540, 'large'), 2);
  assert.equal(resolveWeeklyHotGridColumns(859, 'large'), 2);
  assert.equal(resolveWeeklyHotGridColumns(860, 'large'), 3);
  assert.equal(resolveWeeklyHotGridColumns(1199, 'large'), 3);
  assert.equal(resolveWeeklyHotGridColumns(1200, 'large'), 4);

  // Default argument matches compact mode
  assert.equal(resolveWeeklyHotGridColumns(540), 1);
  assert.equal(resolveWeeklyHotGridColumns(700), 2);
  assert.equal(resolveWeeklyHotGridColumns(1100), 3);

  // Compact mode stays single-column until cards have comfortable width for title + thumbnail
  assert.equal(resolveWeeklyHotGridColumns(390, 'compact'), 1);
  assert.equal(resolveWeeklyHotGridColumns(540, 'compact'), 1);
  assert.equal(resolveWeeklyHotGridColumns(699, 'compact'), 1);
  assert.equal(resolveWeeklyHotGridColumns(700, 'compact'), 2);
  assert.equal(resolveWeeklyHotGridColumns(1099, 'compact'), 2);
  assert.equal(resolveWeeklyHotGridColumns(1100, 'compact'), 3);
});

test('estimates item height per thumbnail, layout mode, and grid state', () => {
  assert.equal(
    getWeeklyHotEstimatedItemHeight({ showThumbnail: false, layoutMode: 'large', isGrid: false }),
    104,
  );
  assert.equal(
    getWeeklyHotEstimatedItemHeight({ showThumbnail: false, layoutMode: 'compact', isGrid: true }),
    104,
  );
  assert.equal(
    getWeeklyHotEstimatedItemHeight({ showThumbnail: true, layoutMode: 'compact', isGrid: false }),
    100,
  );
  assert.equal(
    getWeeklyHotEstimatedItemHeight({ showThumbnail: true, layoutMode: 'compact', isGrid: true }),
    100,
  );
  assert.equal(
    getWeeklyHotEstimatedItemHeight({ showThumbnail: true, layoutMode: 'large', isGrid: false }),
    256,
  );
  assert.equal(
    getWeeklyHotEstimatedItemHeight({ showThumbnail: true, layoutMode: 'large', isGrid: true }),
    248,
  );
});
