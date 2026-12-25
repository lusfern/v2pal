import assert from 'node:assert/strict';
import test from 'node:test';

import {
  collectNewTopicIds,
  countNewTopics,
  FOREGROUND_CHECK_COOLDOWN_MS,
  FOREGROUND_CHECK_MIN_DATA_AGE_MS,
  formatPendingUpdateMessage,
  isPendingUpdateBufferFresh,
  PENDING_UPDATE_AUTO_DISMISS_MS,
  PENDING_UPDATE_BUFFER_TTL_MS,
  PENDING_UPDATE_ENTER_DURATION_MS,
  PENDING_UPDATE_EXIT_DURATION_MS,
  schedulePendingUpdateAutoDismiss,
  shouldRunForegroundFeedCheck,
  TAB_SWITCH_STALE_CHECK_MS,
} from '../src/utils/foregroundFeedCheck.ts';

function makeTopic(id, username = 'alice') {
  return {
    id,
    title: `Topic ${id}`,
    replies: 0,
    created: 1700000000 + id,
    member: { username },
  };
}

test('shouldRunForegroundFeedCheck allows resume check only when all preconditions pass', () => {
  const now = 1_000_000;
  const base = {
    trigger: 'resume',
    isScreenFocused: true,
    isTabFocused: true,
    lastForegroundResumeAt: now - 5_000,
    isResumeConsumed: false,
    isOnline: true,
    hasExistingData: true,
    isFetching: false,
    isChecking: false,
    lastDataUpdatedAt: now - FOREGROUND_CHECK_MIN_DATA_AGE_MS,
    lastCheckAt: now - FOREGROUND_CHECK_COOLDOWN_MS,
    now,
  };

  assert.equal(shouldRunForegroundFeedCheck(base), true);
  assert.equal(shouldRunForegroundFeedCheck({ ...base, isScreenFocused: false }), false);
  assert.equal(shouldRunForegroundFeedCheck({ ...base, isTabFocused: false }), false);
  assert.equal(shouldRunForegroundFeedCheck({ ...base, lastForegroundResumeAt: 0 }), false);
  assert.equal(shouldRunForegroundFeedCheck({ ...base, isResumeConsumed: true }), false);
  assert.equal(shouldRunForegroundFeedCheck({ ...base, isOnline: false }), false);
  assert.equal(shouldRunForegroundFeedCheck({ ...base, hasExistingData: false }), false);
  assert.equal(shouldRunForegroundFeedCheck({ ...base, isFetching: true }), false);
  assert.equal(shouldRunForegroundFeedCheck({ ...base, isChecking: true }), false);
});

test('shouldRunForegroundFeedCheck supports deferred tab check and skips already-fresh data', () => {
  const now = 1_000_000;
  const resumeAt = now - 10_000;
  const base = {
    trigger: 'tab-focus',
    isScreenFocused: true,
    isTabFocused: true,
    lastForegroundResumeAt: resumeAt,
    isResumeConsumed: false,
    isOnline: true,
    hasExistingData: true,
    isFetching: false,
    isChecking: false,
    lastDataUpdatedAt: now - FOREGROUND_CHECK_MIN_DATA_AGE_MS - 1,
    lastCheckAt: 0,
    now,
  };

  // Deferred check when user switches to a previously visited tab after foreground resume
  assert.equal(shouldRunForegroundFeedCheck(base), true);

  // Skip if the tab's data was already refreshed after the foreground resume (and < 2m old)
  assert.equal(
    shouldRunForegroundFeedCheck({
      ...base,
      lastDataUpdatedAt: resumeAt,
    }),
    false,
  );
  assert.equal(
    shouldRunForegroundFeedCheck({
      ...base,
      lastDataUpdatedAt: resumeAt + 2_000,
    }),
    false,
  );

  // Fresh data (< 30s old) should skip check
  assert.equal(
    shouldRunForegroundFeedCheck({
      ...base,
      lastDataUpdatedAt: now - FOREGROUND_CHECK_MIN_DATA_AGE_MS + 1,
    }),
    false,
  );

  // Recent check (< 30s ago) should skip check
  assert.equal(
    shouldRunForegroundFeedCheck({
      ...base,
      lastCheckAt: now - FOREGROUND_CHECK_COOLDOWN_MS + 1,
    }),
    false,
  );
});

test('shouldRunForegroundFeedCheck probes stale mounted tabs on in-app tab switch without backgrounding', () => {
  const now = 1_000_000;
  const base = {
    trigger: 'tab-focus',
    isScreenFocused: true,
    isTabFocused: true,
    lastForegroundResumeAt: 0,
    isResumeConsumed: true,
    isOnline: true,
    hasExistingData: true,
    isFetching: false,
    isChecking: false,
    lastDataUpdatedAt: now - TAB_SWITCH_STALE_CHECK_MS,
    lastCheckAt: 0,
    now,
  };

  // Switching back to a tab idle for >= 2m triggers check even without background resume
  assert.equal(shouldRunForegroundFeedCheck(base), true);

  // Under 2m without background resume does not trigger
  assert.equal(
    shouldRunForegroundFeedCheck({
      ...base,
      lastDataUpdatedAt: now - TAB_SWITCH_STALE_CHECK_MS + 1,
    }),
    false,
  );

  // Resume trigger alone does not trigger without an unconsumed background resume
  assert.equal(
    shouldRunForegroundFeedCheck({
      ...base,
      trigger: 'resume',
    }),
    false,
  );

  // Still respects 30s cooldown between checks
  assert.equal(
    shouldRunForegroundFeedCheck({
      ...base,
      lastCheckAt: now - FOREGROUND_CHECK_COOLDOWN_MS + 1,
    }),
    false,
  );
});

test('isPendingUpdateBufferFresh enforces 2-minute TTL on buffered updates', () => {
  const now = 1_000_000;
  assert.equal(isPendingUpdateBufferFresh(now - 1_000, now), true);
  assert.equal(isPendingUpdateBufferFresh(now - PENDING_UPDATE_BUFFER_TTL_MS + 1, now), true);
  assert.equal(isPendingUpdateBufferFresh(now - PENDING_UPDATE_BUFFER_TTL_MS, now), false);
  assert.equal(isPendingUpdateBufferFresh(0, now), false);
});

test('countNewTopics counts unique new visible topics and ignores existing or filtered ones', () => {
  const current = [makeTopic(10), makeTopic(9), makeTopic(8)];
  const incoming = [
    makeTopic(12, 'bob'),
    makeTopic(11, 'blockedUser'),
    makeTopic(12, 'bob'), // duplicate
    makeTopic(10, 'alice'),
    makeTopic(9, 'alice'),
  ];

  // Without visibility filter: 12 and 11 are new (duplicate 12 counted once)
  assert.equal(countNewTopics(current, incoming), 2);

  // With visibility filter excluding blockedUser: only 12 is counted
  assert.equal(
    countNewTopics(current, incoming, (topic) => topic.member?.username !== 'blockedUser'),
    1,
  );

  // No new items
  assert.equal(countNewTopics(current, [makeTopic(10), makeTopic(9)]), 0);

  // Empty lists
  assert.equal(countNewTopics([], incoming), 0);
  assert.equal(countNewTopics(current, []), 0);
});

test('countNewTopics excludes already-viewed topics without altering collectNewTopicIds', () => {
  const current = [makeTopic(10), makeTopic(9), makeTopic(8)];
  const incoming = [
    makeTopic(13, 'carol'),
    makeTopic(12, 'bob'),
    makeTopic(11, 'blockedUser'),
    makeTopic(10, 'alice'),
  ];
  const viewed = new Set([12]);
  const isVisible = (topic) => topic.member?.username !== 'blockedUser';
  const isExcluded = (topic) => viewed.has(topic.id);

  // 13 and 12 are visible new topics, but 12 is already viewed -> prompt count is 1
  assert.equal(countNewTopics(current, incoming, isVisible, isExcluded), 1);

  // If all visible new topics are already viewed -> prompt count is 0
  assert.equal(
    countNewTopics(current, incoming, isVisible, (topic) => topic.id === 12 || topic.id === 13),
    0,
  );

  // Without isVisible, isExcluded still works standalone
  assert.equal(countNewTopics(current, incoming, undefined, isExcluded), 2);
});

test('collectNewTopicIds returns unique new visible topic IDs in incoming order', () => {
  const current = [makeTopic(10), makeTopic(9), makeTopic(8)];
  const incoming = [
    makeTopic(13, 'carol'),
    makeTopic(12, 'bob'),
    makeTopic(11, 'blockedUser'),
    makeTopic(12, 'bob'), // duplicate
    makeTopic(10, 'alice'),
    makeTopic(9, 'alice'),
  ];

  assert.deepEqual(collectNewTopicIds(current, incoming), [13, 12, 11]);
  assert.deepEqual(
    collectNewTopicIds(current, incoming, (topic) => topic.member?.username !== 'blockedUser'),
    [13, 12],
  );
  assert.deepEqual(collectNewTopicIds(current, [makeTopic(10), makeTopic(9)]), []);
  assert.deepEqual(collectNewTopicIds([], incoming), []);
  assert.deepEqual(collectNewTopicIds(current, []), []);
});

test('formatPendingUpdateMessage formats update prompt copy', () => {
  assert.equal(formatPendingUpdateMessage(3), '有 3 条更新，点击刷新');
  assert.equal(formatPendingUpdateMessage(12), '有 12 条更新，点击刷新');
});

test('PendingUpdatePill auto-dismiss constants use 5s hold and 220ms enter/exit durations', () => {
  assert.equal(PENDING_UPDATE_AUTO_DISMISS_MS, 5_000);
  assert.equal(PENDING_UPDATE_ENTER_DURATION_MS, 220);
  assert.equal(PENDING_UPDATE_EXIT_DURATION_MS, 220);
});

test('schedulePendingUpdateAutoDismiss runs exit animation then invokes dismiss after hold + exit', async () => {
  const events = [];
  const startedAt = Date.now();

  await new Promise((resolve) => {
    schedulePendingUpdateAutoDismiss({
      holdDurationMs: 25,
      exitDurationMs: 20,
      onStartExit: () => {
        events.push({ kind: 'exit', elapsed: Date.now() - startedAt });
      },
      onCompleteDismiss: () => {
        events.push({ kind: 'dismiss', elapsed: Date.now() - startedAt });
        resolve();
      },
    });
  });

  assert.deepEqual(
    events.map((e) => e.kind),
    ['exit', 'dismiss'],
  );
  assert.ok(events[1].elapsed >= events[0].elapsed);
});

test('schedulePendingUpdateAutoDismiss cancellation resets timer before exit and during exit without calling dismiss', async () => {
  let exitCalls = 0;
  let dismissCalls = 0;

  // Cancel before hold expires (e.g. new update count arrived or user tapped refresh/close)
  const cancelBeforeExit = schedulePendingUpdateAutoDismiss({
    holdDurationMs: 25,
    exitDurationMs: 20,
    onStartExit: () => {
      exitCalls += 1;
    },
    onCompleteDismiss: () => {
      dismissCalls += 1;
    },
  });
  await new Promise((resolve) => setTimeout(resolve, 10));
  cancelBeforeExit();
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(exitCalls, 0);
  assert.equal(dismissCalls, 0);

  // Cancel mid-exit (e.g. new update count arrives while exit animation is running)
  let cancelDuringExit = () => {};
  cancelDuringExit = schedulePendingUpdateAutoDismiss({
    holdDurationMs: 15,
    exitDurationMs: 40,
    onStartExit: () => {
      exitCalls += 1;
      cancelDuringExit();
    },
    onCompleteDismiss: () => {
      dismissCalls += 1;
    },
  });
  await new Promise((resolve) => setTimeout(resolve, 75));
  assert.equal(exitCalls, 1);
  assert.equal(dismissCalls, 0);
});
