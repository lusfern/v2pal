import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

import {
  COLLAPSIBLE_BODY_MIN_HEIGHT,
  hasScrolledPastTopicBody,
  isLongTopicBody,
  markTopicBodyReadInSet,
  parseTopicBodyReadEntries,
  REACHED_EMPTY_REPLIES_BUFFER,
  REACHED_REPLIES_VISIBLE_BUFFER,
  resolveTopicBodyCollapseState,
  serializeTopicBodyReadEntries,
} from '../src/utils/topicBodyReadState.ts';

test('parseTopicBodyReadEntries handles null, corrupt JSON, invalid IDs, dedupe, and LRU cap', () => {
  assert.equal(parseTopicBodyReadEntries(null).size, 0);
  assert.equal(parseTopicBodyReadEntries('not-json').size, 0);
  assert.equal(parseTopicBodyReadEntries('{"100":true}').size, 0);

  const raw = JSON.stringify([101, 0, -5, '102', 1.5, 103, 101, 104]);
  const parsed = parseTopicBodyReadEntries(raw, 2);
  // Most recent 2 valid IDs: 101 then 104 (103 evicted)
  assert.deepEqual(Array.from(parsed.values()), [101, 104]);
});

test('markTopicBodyReadInSet maintains LRU order, skips no-op tail writes, and enforces maxEntries', () => {
  const set = new Set();

  assert.equal(markTopicBodyReadInSet(set, 0, 3), false);
  assert.equal(markTopicBodyReadInSet(set, -1, 3), false);

  assert.equal(markTopicBodyReadInSet(set, 100, 3), true);
  assert.equal(markTopicBodyReadInSet(set, 200, 3), true);
  assert.equal(markTopicBodyReadInSet(set, 300, 3), true);
  // Marking the most-recent entry again is a no-op
  assert.equal(markTopicBodyReadInSet(set, 300, 3), false);
  // Marking an older entry moves it to the tail
  assert.equal(markTopicBodyReadInSet(set, 100, 3), true);
  // Inserting a 4th entry evicts the oldest (200)
  assert.equal(markTopicBodyReadInSet(set, 400, 3), true);

  assert.deepEqual(Array.from(set.values()), [300, 100, 400]);

  const serialized = serializeTopicBodyReadEntries(set, 3);
  assert.deepEqual(Array.from(parseTopicBodyReadEntries(serialized, 3).values()), [300, 100, 400]);
});

test('isLongTopicBody enforces COLLAPSIBLE_BODY_MIN_HEIGHT boundary', () => {
  assert.equal(isLongTopicBody(0), false);
  assert.equal(isLongTopicBody(COLLAPSIBLE_BODY_MIN_HEIGHT - 1), false);
  assert.equal(isLongTopicBody(COLLAPSIBLE_BODY_MIN_HEIGHT), true);
  assert.equal(isLongTopicBody(1200), true);
  assert.equal(isLongTopicBody(Number.NaN), false);
});

test('hasScrolledPastTopicBody requires user scroll, non-preview, long body, and reaching replies', () => {
  const base = {
    isTopicPreview: false,
    hasUserScrolled: true,
    bodyHeight: 900,
    repliesStartY: 1120,
    contentOffsetY: 500,
    layoutHeight: 700, // visibleBottomY = 1200 >= 1120 + 24
    hasReplies: true,
  };

  assert.equal(hasScrolledPastTopicBody(base), true);

  // Preview data or programmatic scroll without user drag must not mark read
  assert.equal(hasScrolledPastTopicBody({ ...base, isTopicPreview: true }), false);
  assert.equal(hasScrolledPastTopicBody({ ...base, hasUserScrolled: false }), false);

  // Short topic body is never marked read for collapsing
  assert.equal(
    hasScrolledPastTopicBody({ ...base, bodyHeight: COLLAPSIBLE_BODY_MIN_HEIGHT - 10 }),
    false,
  );

  // Still reading body above replies section
  assert.equal(
    hasScrolledPastTopicBody({
      ...base,
      contentOffsetY: 1120 + REACHED_REPLIES_VISIBLE_BUFFER - 700 - 1,
    }),
    false,
  );
  assert.equal(
    hasScrolledPastTopicBody({
      ...base,
      contentOffsetY: 1120 + REACHED_REPLIES_VISIBLE_BUFFER - 700,
    }),
    true,
  );

  // Zero-reply long topic marks read once the bottom of the header enters the viewport
  assert.equal(
    hasScrolledPastTopicBody({
      ...base,
      hasReplies: false,
      contentOffsetY: 1120 - REACHED_EMPTY_REPLIES_BUFFER - 700 - 1,
    }),
    false,
  );
  assert.equal(
    hasScrolledPastTopicBody({
      ...base,
      hasReplies: false,
      contentOffsetY: 1120 - REACHED_EMPTY_REPLIES_BUFFER - 700,
    }),
    true,
  );

  // Unmeasured layout or header never triggers
  assert.equal(hasScrolledPastTopicBody({ ...base, repliesStartY: 0 }), false);
  assert.equal(hasScrolledPastTopicBody({ ...base, layoutHeight: 0 }), false);
});

test('resolveTopicBodyCollapseState stays stable without layout-height or preview feedback loops', () => {
  // First visit: never collapsed
  assert.deepEqual(
    resolveTopicBodyCollapseState({
      wasReadOnEntry: false,
      isExpanded: false,
    }),
    { shouldClip: false, showExpandControl: false, showCollapseControl: false },
  );

  // Re-entry to a previously-read long topic: clipped immediately with gradient & "查看全文"
  // (independent of child layout height and preview transitions so it can never flash or oscillate)
  assert.deepEqual(
    resolveTopicBodyCollapseState({
      wasReadOnEntry: true,
      isExpanded: false,
    }),
    { shouldClip: true, showExpandControl: true, showCollapseControl: false },
  );

  // Re-entry when user taps "查看全文": unclipped with "收起正文"
  assert.deepEqual(
    resolveTopicBodyCollapseState({
      wasReadOnEntry: true,
      isExpanded: true,
    }),
    { shouldClip: false, showExpandControl: false, showCollapseControl: true },
  );
});

test('TopicDetailHeader isolates Android expand/collapse container to avoid clipped height sticking', () => {
  const headerSource = fs.readFileSync(
    new URL('../src/components/topicDetail/TopicDetailHeader.tsx', import.meta.url),
    'utf8',
  );

  // Android remounts the body clip wrapper with collapsable={false} and explicit overflow: 'visible'
  // so Fabric/Yoga does not keep the collapsed maxHeight or clipBounds when expanding back to full text.
  assert.match(headerSource, /Platform\.OS === 'android'\s*\?\s*bodyCollapseState\.shouldClip/);
  assert.match(headerSource, /collapsable=\{Platform\.OS === 'android' \? false : undefined\}/);
  assert.match(
    headerSource,
    /bodyExpanded:\s*\{\s*overflow:\s*'visible',\s*position:\s*'relative',/,
  );
  // iOS keeps its existing unkeyed undefined-style expanded container unchanged.
  assert.match(
    headerSource,
    /Platform\.OS === 'android'\s*\?\s*styles\.bodyExpanded\s*:\s*undefined/,
  );
});
