// Run with node --test scripts/hot-topic-notifications.test.mjs (Node 24).
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const {
  HOT_TOPIC_COOLDOWN_MINUTES,
  MAX_SEEN_HOT_TOPIC_IDS,
  evaluateHotTopicNotification,
  formatHotTopicCooldown,
  mergeSeenHotTopicIds,
  normalizeHotTopicCooldownMinutes,
  parseHotTopicCooldownMinutes,
  parseSeenHotTopicIds,
} = await import('../src/services/hotTopicNotifications.ts');

const {
  DEFAULT_QUIET_HOURS_SETTINGS,
  formatMinutesOfDay,
  formatQuietRange,
  isInQuietHours,
  parseQuietMinutes,
} = await import('../src/services/quietHours.ts');

const require = createRequire(import.meta.url);
const withWidgetLiveFetch = require('../plugins/withWidgetLiveFetch.js');

function makeTopic(id, overrides = {}) {
  return {
    id,
    title: `Topic ${id}`,
    replies: 10,
    created: 1_700_000_000,
    member: { id: id * 10, username: `user${id}` },
    node: { name: 'programmer', title: '程序员' },
    ...overrides,
  };
}

function localDate(hour, minute = 0) {
  return new Date(2026, 11, 13, hour, minute, 0, 0);
}

test('evaluateHotTopicNotification returns noop on empty topic lists', () => {
  const result = evaluateHotTopicNotification({
    topics: [],
    seenIds: [1, 2],
    now: localDate(14, 0),
    lastNotifiedAt: null,
    isForeground: false,
  });

  assert.deepEqual(result, { action: 'noop' });
});

test('evaluateHotTopicNotification seeds baseline without notifying when seenIds is null', () => {
  const result = evaluateHotTopicNotification({
    topics: [makeTopic(101), makeTopic(102)],
    seenIds: null,
    now: localDate(14, 0),
    lastNotifiedAt: null,
    isForeground: false,
  });

  assert.equal(result.action, 'seed_baseline');
  assert.deepEqual(result.nextSeenIds, [101, 102]);
});

test('evaluateHotTopicNotification formats single new hot topic and routes to topic detail', () => {
  const result = evaluateHotTopicNotification({
    topics: [
      makeTopic(101, { replies: 80 }),
      makeTopic(102, {
        title: 'Swift 6 并发实战心得',
        replies: 64,
        node: { name: 'ios', title: 'iOS' },
      }),
    ],
    seenIds: [101],
    now: localDate(14, 0),
    lastNotifiedAt: null,
    isForeground: false,
  });

  assert.equal(result.action, 'notify');
  assert.equal(result.newTopics.length, 1);
  assert.deepEqual(result.notification, {
    title: '正在热议 · iOS',
    body: 'Swift 6 并发实战心得（64 条回复）',
    route: '/topic/102',
  });
  assert.deepEqual(result.nextSeenIds, [101, 102]);
});

test('evaluateHotTopicNotification picks top new hot topic by replies and routes directly to topic detail', () => {
  const result = evaluateHotTopicNotification({
    topics: [
      makeTopic(101),
      makeTopic(102, { title: '话题 A', replies: 30 }),
      makeTopic(103, { title: '话题 B', replies: 120 }),
      makeTopic(104, { title: '话题 C', replies: 120 }),
    ],
    seenIds: [101],
    now: localDate(15, 30),
    lastNotifiedAt: null,
    isForeground: false,
  });

  assert.equal(result.action, 'notify');
  assert.deepEqual(
    result.newTopics.map((item) => item.id),
    [103, 104, 102],
  );
  assert.deepEqual(result.notification, {
    title: '正在热议 · 程序员',
    body: '话题 B（120 条回复）',
    route: '/topic/103',
  });
});

test('evaluateHotTopicNotification filters blocked users, memberIds, and hidden topics', () => {
  const moderation = {
    blockedUsers: new Set(['spammer']),
    blockedMemberIds: new Set([999]),
    hiddenTopicIds: new Set([203]),
  };

  const allBlocked = evaluateHotTopicNotification({
    topics: [
      makeTopic(101),
      makeTopic(201, { member: { id: 1, username: 'Spammer' } }),
      makeTopic(202, { member: { id: 999, username: 'other' } }),
      makeTopic(203, { member: { id: 2, username: 'clean' } }),
    ],
    seenIds: [101],
    moderation,
    now: localDate(16, 0),
    lastNotifiedAt: null,
    isForeground: false,
  });

  assert.equal(allBlocked.action, 'no_new_topics');
  assert.equal(allBlocked.changed, true);

  const partial = evaluateHotTopicNotification({
    topics: [
      makeTopic(101),
      makeTopic(201, { member: { id: 1, username: 'Spammer' } }),
      makeTopic(204, { title: '可见热帖', replies: 25 }),
    ],
    seenIds: [101],
    moderation,
    now: localDate(16, 0),
    lastNotifiedAt: null,
    isForeground: false,
  });

  assert.equal(partial.action, 'notify');
  assert.deepEqual(
    partial.newTopics.map((t) => t.id),
    [204],
  );
});

test('evaluateHotTopicNotification defers during default 3h cooldown and respects custom cooldownMinutes', () => {
  assert.equal(HOT_TOPIC_COOLDOWN_MINUTES, 180);
  const t0 = localDate(12, 0).getTime();

  const duringCooldown = evaluateHotTopicNotification({
    topics: [makeTopic(101), makeTopic(102, { replies: 40 })],
    seenIds: [101],
    now: new Date(t0 + (HOT_TOPIC_COOLDOWN_MINUTES - 1) * 60 * 1000),
    lastNotifiedAt: t0,
    isForeground: false,
  });
  assert.deepEqual(duringCooldown, { action: 'defer_cooldown' });

  const afterCooldown = evaluateHotTopicNotification({
    topics: [makeTopic(101), makeTopic(102, { replies: 40 }), makeTopic(103, { replies: 75 })],
    seenIds: [101],
    now: new Date(t0 + HOT_TOPIC_COOLDOWN_MINUTES * 60 * 1000),
    lastNotifiedAt: t0,
    isForeground: false,
  });
  assert.equal(afterCooldown.action, 'notify');
  assert.deepEqual(
    afterCooldown.newTopics.map((t) => t.id),
    [103, 102],
  );
  assert.equal(afterCooldown.notification.route, '/topic/103');
  assert.equal('homeTab' in afterCooldown.notification, false);

  // Custom 60-minute cooldown notifies after 60 minutes
  const customShort = evaluateHotTopicNotification({
    topics: [makeTopic(101), makeTopic(102, { replies: 40 })],
    seenIds: [101],
    now: new Date(t0 + 60 * 60 * 1000),
    lastNotifiedAt: t0,
    cooldownMinutes: 60,
    isForeground: false,
  });
  assert.equal(customShort.action, 'notify');

  // Custom 360-minute cooldown still defers at 180 minutes
  const customLong = evaluateHotTopicNotification({
    topics: [makeTopic(101), makeTopic(102, { replies: 40 })],
    seenIds: [101],
    now: new Date(t0 + 180 * 60 * 1000),
    lastNotifiedAt: t0,
    cooldownMinutes: 360,
    isForeground: false,
  });
  assert.deepEqual(customLong, { action: 'defer_cooldown' });
});

test('hot topic cooldown helpers validate 30..1440 integer bounds and format labels', () => {
  assert.equal(normalizeHotTopicCooldownMinutes(30), 30);
  assert.equal(normalizeHotTopicCooldownMinutes(180), 180);
  assert.equal(normalizeHotTopicCooldownMinutes(1440), 1440);
  assert.equal(normalizeHotTopicCooldownMinutes(29), 180);
  assert.equal(normalizeHotTopicCooldownMinutes(1441), 180);
  assert.equal(normalizeHotTopicCooldownMinutes(60.5), 180);
  assert.equal(normalizeHotTopicCooldownMinutes('abc', 120), 120);

  assert.equal(parseHotTopicCooldownMinutes('360'), 360);
  assert.equal(parseHotTopicCooldownMinutes(null), 180);
  assert.equal(parseHotTopicCooldownMinutes('0'), 180);

  assert.equal(formatHotTopicCooldown(60), '1 小时');
  assert.equal(formatHotTopicCooldown(180), '3 小时');
  assert.equal(formatHotTopicCooldown(1440), '24 小时');
  assert.equal(formatHotTopicCooldown(90), '90 分钟');
});

test('evaluateHotTopicNotification defers when global inQuietHours is true', () => {
  const deferred = evaluateHotTopicNotification({
    topics: [makeTopic(101), makeTopic(102)],
    seenIds: [101],
    now: localDate(23, 30),
    lastNotifiedAt: null,
    inQuietHours: true,
    isForeground: false,
  });
  assert.deepEqual(deferred, { action: 'defer_quiet_hours' });

  const bypassed = evaluateHotTopicNotification({
    topics: [makeTopic(101), makeTopic(102)],
    seenIds: [101],
    now: localDate(23, 30),
    lastNotifiedAt: null,
    inQuietHours: true,
    isForeground: false,
    ignoreRateLimits: true,
  });
  assert.equal(bypassed.action, 'notify');
});

test('isInQuietHours respects default overnight, custom overnight, same-day, equal, and disabled', () => {
  for (const [hour, minute] of [
    [23, 0],
    [0, 30],
    [7, 59],
  ]) {
    assert.equal(
      isInQuietHours(localDate(hour, minute), DEFAULT_QUIET_HOURS_SETTINGS),
      true,
      `Expected ${hour}:${minute} to be in quiet hours`,
    );
  }

  for (const [hour, minute] of [
    [8, 0],
    [22, 59],
  ]) {
    assert.equal(
      isInQuietHours(localDate(hour, minute), DEFAULT_QUIET_HOURS_SETTINGS),
      false,
      `Expected ${hour}:${minute} to be outside quiet hours`,
    );
  }

  assert.equal(
    isInQuietHours(localDate(2, 0), { ...DEFAULT_QUIET_HOURS_SETTINGS, enabled: false }),
    false,
  );

  // Custom overnight: 22:30 -> 07:30
  const overnight = {
    enabled: true,
    startMinutes: 22 * 60 + 30,
    endMinutes: 7 * 60 + 30,
  };
  assert.equal(isInQuietHours(localDate(22, 29), overnight), false);
  assert.equal(isInQuietHours(localDate(22, 30), overnight), true);
  assert.equal(isInQuietHours(localDate(7, 29), overnight), true);
  assert.equal(isInQuietHours(localDate(7, 30), overnight), false);

  // Custom same-day: 12:00 -> 14:30
  const sameDay = {
    enabled: true,
    startMinutes: 12 * 60,
    endMinutes: 14 * 60 + 30,
  };
  assert.equal(isInQuietHours(localDate(11, 59), sameDay), false);
  assert.equal(isInQuietHours(localDate(12, 0), sameDay), true);
  assert.equal(isInQuietHours(localDate(14, 29), sameDay), true);
  assert.equal(isInQuietHours(localDate(14, 30), sameDay), false);

  // Equal start and end times (10:00 -> 10:00) do not silence 24h
  assert.equal(
    isInQuietHours(localDate(10, 0), {
      enabled: true,
      startMinutes: 10 * 60,
      endMinutes: 10 * 60,
    }),
    false,
  );
});

test('parseQuietMinutes, formatMinutesOfDay, and formatQuietRange handle edge cases', () => {
  assert.equal(parseQuietMinutes('1350', 1380), 1350);
  assert.equal(parseQuietMinutes('0', 480), 0);
  assert.equal(parseQuietMinutes('1439', 480), 1439);
  assert.equal(parseQuietMinutes('1440', 480), 480);
  assert.equal(parseQuietMinutes('-1', 480), 480);
  assert.equal(parseQuietMinutes('abc', 480), 480);
  assert.equal(parseQuietMinutes(null, 480), 480);

  assert.equal(formatMinutesOfDay(0), '00:00');
  assert.equal(formatMinutesOfDay(485), '08:05');
  assert.equal(formatMinutesOfDay(1380), '23:00');

  assert.equal(formatQuietRange(23 * 60, 8 * 60), '23:00 - 次日 08:00');
  assert.equal(formatQuietRange(12 * 60, 14 * 60 + 30), '12:00 - 14:30');
});

test('evaluateHotTopicNotification silently absorbs new IDs in foreground', () => {
  const absorbed = evaluateHotTopicNotification({
    topics: [makeTopic(101), makeTopic(102)],
    seenIds: [101],
    now: localDate(14, 0),
    lastNotifiedAt: null,
    isForeground: true,
  });

  assert.equal(absorbed.action, 'absorb_foreground');
  assert.equal(absorbed.changed, true);
  assert.deepEqual(absorbed.nextSeenIds, [101, 102]);

  const unchanged = evaluateHotTopicNotification({
    topics: [makeTopic(101), makeTopic(102)],
    seenIds: [101, 102],
    now: localDate(14, 1),
    lastNotifiedAt: null,
    isForeground: true,
  });

  assert.equal(unchanged.action, 'absorb_foreground');
  assert.equal(unchanged.changed, false);
});

test('mergeSeenHotTopicIds deduplicates, refreshes recency, and caps at MAX_SEEN_HOT_TOPIC_IDS', () => {
  const existing = Array.from({ length: MAX_SEEN_HOT_TOPIC_IDS }, (_, i) => i + 1);
  const merged = mergeSeenHotTopicIds(existing, [2, 200, 201, 200]);

  assert.equal(merged.length, MAX_SEEN_HOT_TOPIC_IDS);
  assert.deepEqual(merged.slice(-3), [2, 200, 201]);
  assert.equal(merged.includes(1), false);
  assert.equal(merged.includes(3), false);
  assert.equal(merged.includes(4), true);
});

test('parseSeenHotTopicIds sanitizes malformed inputs', () => {
  assert.equal(parseSeenHotTopicIds(null), null);
  assert.equal(parseSeenHotTopicIds('not-json'), null);
  assert.deepEqual(parseSeenHotTopicIds('[1, -5, "x", 2, 1, 3]'), [1, 2, 3]);
});

test('withWidgetLiveFetch patches shared hot-topics App Group cache into both iOS widgets', () => {
  const stubSource = `
    .configurationDisplayName("Test")
    .description("Desc")
    .supportedFamilies([.systemMedium])
    .contentMarginsDisabled()
  `;

  const hotSwift = withWidgetLiveFetch.patchHotTopicsWidgetSwift(stubSource);
  assert.match(hotSwift, /__v2pal_shared_hot_topics_v1/);
  assert.match(hotSwift, /loadSharedHotTopics/);
  assert.match(hotSwift, /saveSharedHotTopics/);
  assert.match(hotSwift, /fetchHotTopicsWithSharedCache/);

  const posterSwift = withWidgetLiveFetch.patchHotTopicPosterWidgetSwift(stubSource);
  assert.match(posterSwift, /__v2pal_shared_hot_topics_v1/);
  assert.match(posterSwift, /loadSharedHotTopics/);
  assert.match(posterSwift, /saveSharedHotTopics/);
  assert.match(posterSwift, /__expo_widgets_HotTopicsWidget_timeline/);
});
