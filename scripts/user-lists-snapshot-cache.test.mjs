// Run with node --test scripts/user-lists-snapshot-cache.test.mjs (Node 24).
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { after, beforeEach, test } from 'node:test';
import { QueryClient } from '@tanstack/react-query';

const storageState = {
  data: new Map(),
  getCalls: 0,
  setCalls: 0,
  removeCalls: 0,
  pendingGet: null,
};

globalThis.__USER_LISTS_SNAPSHOT_TEST_STORAGE__ = storageState;

const stubs = {
  '@react-native-async-storage/async-storage': `
    export default {
      async getItem(key) {
        const s = globalThis.__USER_LISTS_SNAPSHOT_TEST_STORAGE__;
        s.getCalls += 1;
        if (s.pendingGet) {
          return s.pendingGet();
        }
        return s.data.has(key) ? s.data.get(key) : null;
      },
      async setItem(key, value) {
        const s = globalThis.__USER_LISTS_SNAPSHOT_TEST_STORAGE__;
        s.setCalls += 1;
        s.data.set(key, value);
      },
      async removeItem(key) {
        const s = globalThis.__USER_LISTS_SNAPSHOT_TEST_STORAGE__;
        s.removeCalls += 1;
        s.data.delete(key);
      },
    };
  `,
};

const hooks = registerHooks({
  resolve(name, context, next) {
    if (Object.hasOwn(stubs, name)) {
      return {
        shortCircuit: true,
        url: 'data:text/javascript,' + encodeURIComponent(stubs[name]),
      };
    }
    if (name.startsWith('@/')) {
      return {
        shortCircuit: true,
        url: new URL('../src/' + name.slice(2) + '.ts', import.meta.url).href,
      };
    }
    return next(name, context);
  },
});

const cache = await import('../src/utils/userListsSnapshotCache.ts');
const { v2exKeys } = await import('../src/api/queryKeys.ts');

const keyBuilders = {
  memberTopicsKey: (username) => v2exKeys.memberTopics(username),
  memberRepliesKey: (username) => v2exKeys.memberReplies(username),
  favoriteTopicsKey: v2exKeys.favoriteTopics(),
  favoriteNodesKey: v2exKeys.favoriteNodes(),
  notificationsKey: v2exKeys.notifications(),
};

function makeTopic(id, overrides = {}) {
  return {
    id,
    title: `Topic ${id}`,
    replies: id,
    created: 1_700_000_000 + id,
    member: { id: 100 + id, username: `user${id}`, avatar: `https://cdn.example/${id}.png` },
    node: { name: 'apple', title: 'Apple' },
    ...overrides,
  };
}

function makeMemberReply(id, overrides = {}) {
  return {
    id,
    topicId: 100,
    topicTitle: 'Test Topic',
    topicAuthor: 'op',
    nodeName: 'qna',
    nodeTitle: '问与答',
    content: `Reply content ${id}`,
    timeText: '1 小时前',
    ...overrides,
  };
}

function makeNotification(id, overrides = {}) {
  return {
    id,
    kind: 'reply',
    actorUsername: `actor${id}`,
    actorMemberId: id + 10,
    actorAvatar: `https://cdn.example/a${id}.png`,
    topicId: 500 + id,
    topicTitle: `Topic ${500 + id}`,
    summary: `replied to you`,
    payload: `payload ${id}`,
    created: 1_700_000_000 + id,
    rawText: `raw ${id}`,
    timeText: '刚刚',
    once: 'ephemeral-once-token',
    ...overrides,
  };
}

beforeEach(() => {
  storageState.data.clear();
  storageState.getCalls = 0;
  storageState.setCalls = 0;
  storageState.removeCalls = 0;
  storageState.pendingGet = null;
  cache.resetUserListsSnapshotCacheForTests();
});

after(() => {
  hooks.deregister();
});

test('USER_LISTS_SNAPSHOT_STORAGE_KEY avoids v2ex_ prefix', () => {
  assert.equal(cache.USER_LISTS_SNAPSHOT_STORAGE_KEY.startsWith('v2ex_'), false);
});

test('trimming deduplicates, caps length, preserves empty lists, and strips NotificationItem.once', () => {
  const topicsPage = cache.trimTopicPageForUserLists(
    {
      items: [makeTopic(1), makeTopic(1), makeTopic(2), { id: -1, title: 'bad' }],
      page: 3,
      hasMore: true,
      source: 'web',
    },
    1,
  );
  assert.equal(topicsPage?.page, 1);
  assert.equal(topicsPage?.hasMore, true);
  assert.equal(topicsPage?.items.length, 1);
  assert.equal(topicsPage?.items[0].id, 1);

  const emptyTopics = cache.trimTopicPageForUserLists(
    { items: [], page: 1, hasMore: false, source: 'web' },
    10,
  );
  assert.deepEqual(emptyTopics, { items: [], page: 1, hasMore: false, source: 'web' });

  const longReply = 'a'.repeat(cache.MAX_REPLY_CONTENT_CHARS + 50);
  const repliesPage = cache.trimMemberRepliesPageForSnapshot({
    items: [
      makeMemberReply('r1', { content: longReply }),
      makeMemberReply('r1'),
      makeMemberReply('r2'),
    ],
    isPrivate: true,
    page: 2,
    hasMore: false,
  });
  assert.equal(repliesPage?.page, 1);
  assert.equal(repliesPage?.isPrivate, true);
  assert.equal(repliesPage?.items.length, 2);
  assert.equal(repliesPage?.items[0].content.length, cache.MAX_REPLY_CONTENT_CHARS);

  const nodes = cache.trimFavoriteNodesForSnapshot([
    { name: 'Python', title: 'Python', topics: 10 },
    { name: 'python', title: 'Duplicate' },
    { name: 'swift', title: 'Swift' },
  ]);
  assert.deepEqual(nodes, [
    { name: 'Python', title: 'Python', topics: 10 },
    { name: 'swift', title: 'Swift' },
  ]);

  const longPayload = 'x'.repeat(cache.MAX_NOTIFICATION_PAYLOAD_CHARS + 30);
  const notificationsPage = cache.trimNotificationsPageForSnapshot({
    items: [
      makeNotification(1, { kind: 'reply', payload: longPayload, once: 'secret-once-1' }),
      makeNotification(1, { kind: 'reply' }),
      makeNotification(2, { kind: 'collect', targetKind: 'topic', once: 'secret-once-2' }),
      makeNotification(3, { kind: 'thank', targetKind: 'invalid' }),
    ],
    page: 4,
    hasMore: true,
    source: 'v2',
  });
  assert.equal(notificationsPage?.page, 1);
  assert.equal(notificationsPage?.source, 'v2');
  assert.equal(notificationsPage?.items.length, 3);
  assert.equal(notificationsPage?.items[0].payload?.length, cache.MAX_NOTIFICATION_PAYLOAD_CHARS);
  assert.equal('once' in (notificationsPage?.items[0] ?? {}), false);
  assert.equal(notificationsPage?.items[0].once, undefined);
  assert.equal(notificationsPage?.items[1].once, undefined);
  assert.equal(notificationsPage?.items[1].targetKind, 'topic');
  assert.equal('targetKind' in (notificationsPage?.items[2] ?? {}), false);
});

test('parseUserListsSnapshot validates version, TTL, future skew, corrupt JSON, and empty snapshots', () => {
  const now = 1_750_000_000_000;
  const valid = cache.buildUserListsSnapshot({
    scope: { accountKey: 'user:alice', username: 'alice', hasWebSession: true },
    notificationsPage: {
      items: [makeNotification(1)],
      page: 1,
      hasMore: false,
      source: 'web',
    },
    now,
  });
  assert.ok(valid);

  const raw = JSON.stringify(valid);
  assert.equal(cache.parseUserListsSnapshot(raw, now)?.accountKey, 'user:alice');

  // Within 30d TTL
  assert.ok(cache.parseUserListsSnapshot(raw, now + cache.USER_LISTS_SNAPSHOT_MAX_AGE_MS - 1));
  // Expired beyond 30d TTL
  assert.equal(
    cache.parseUserListsSnapshot(raw, now + cache.USER_LISTS_SNAPSHOT_MAX_AGE_MS + 1),
    null,
  );
  // Future clock skew beyond 5 minutes
  assert.equal(cache.parseUserListsSnapshot(raw, now - 6 * 60 * 1000), null);

  // Wrong version, guest scope, corrupt JSON, and all-empty sections
  assert.equal(cache.parseUserListsSnapshot(JSON.stringify({ ...valid, version: 2 }), now), null);
  assert.equal(
    cache.parseUserListsSnapshot(JSON.stringify({ ...valid, accountKey: 'guest' }), now),
    null,
  );
  assert.equal(cache.parseUserListsSnapshot('{broken json', now), null);
  assert.equal(
    cache.parseUserListsSnapshot(
      JSON.stringify({ version: 1, savedAt: now, accountKey: 'user:alice' }),
      now,
    ),
    null,
  );
});

test('buildUserListsSnapshot merges sections within same account and isolates across accounts/usernames', () => {
  const now = 1_750_000_000_000;
  assert.equal(
    cache.buildUserListsSnapshot({
      scope: { accountKey: 'guest', hasWebSession: false },
      notificationsPage: { items: [makeNotification(1)], page: 1, hasMore: false, source: 'web' },
      now,
    }),
    null,
  );

  const initial = cache.buildUserListsSnapshot({
    scope: { accountKey: 'user:alice', username: 'Alice', hasWebSession: true },
    memberTopicsPage: { items: [makeTopic(1)], page: 1, hasMore: false, source: 'web' },
    favoriteNodes: [{ name: 'apple', title: 'Apple' }],
    now,
  });
  assert.ok(initial);

  // Same account (case-insensitive username) updates notifications while keeping memberTopics & favoriteNodes
  const mergedSameAccount = cache.buildUserListsSnapshot({
    scope: { accountKey: 'user:alice', username: 'alice', hasWebSession: true },
    previous: initial,
    notificationsPage: {
      items: [makeNotification(2, { kind: 'thank' })],
      page: 1,
      hasMore: false,
      source: 'web',
    },
    now: now + 1000,
  });
  assert.equal(mergedSameAccount?.memberTopics?.items[0].id, 1);
  assert.equal(mergedSameAccount?.favoriteNodes?.[0].name, 'apple');
  assert.equal(mergedSameAccount?.notifications?.items[0].id, 2);

  // Different accountKey discards previous sections completely
  const differentAccount = cache.buildUserListsSnapshot({
    scope: { accountKey: 'user:bob', username: 'bob', hasWebSession: true },
    previous: mergedSameAccount,
    favoriteTopicsPage: { items: [makeTopic(99)], page: 1, hasMore: false, source: 'web' },
    now: now + 2000,
  });
  assert.equal(differentAccount?.memberTopics, undefined);
  assert.equal(differentAccount?.favoriteNodes, undefined);
  assert.equal(differentAccount?.notifications, undefined);
  assert.equal(differentAccount?.favoriteTopics?.items[0].id, 99);

  // Same accountKey but different username drops memberTopics/memberReplies
  const switchedUsername = cache.buildUserListsSnapshot({
    scope: { accountKey: 'user:alice', username: 'charlie', hasWebSession: true },
    previous: mergedSameAccount,
    memberRepliesPage: { items: [makeMemberReply('r9')], isPrivate: false, page: 1, hasMore: false },
    now: now + 3000,
  });
  assert.equal(switchedUsername?.memberTopics, undefined);
  assert.equal(switchedUsername?.memberReplies?.items[0].id, 'r9');
  assert.equal(switchedUsername?.favoriteNodes?.[0].name, 'apple');
});

test('seedUserListsSnapshotToQueryClient seeds with stale updatedAt=1 and enforces scope & non-overwrite guards', () => {
  const now = Date.now();
  const snapshot = cache.buildUserListsSnapshot({
    scope: { accountKey: 'user:alice', username: 'Alice', hasWebSession: true },
    memberTopicsPage: { items: [makeTopic(10)], page: 1, hasMore: true, source: 'web' },
    memberRepliesPage: { items: [makeMemberReply('r1')], isPrivate: false, page: 1, hasMore: false },
    favoriteTopicsPage: { items: [makeTopic(20)], page: 1, hasMore: false, source: 'web' },
    favoriteNodes: [{ name: 'macos', title: 'macOS' }],
    notificationsPage: {
      items: [makeNotification(30, { kind: 'collect' })],
      page: 1,
      hasMore: false,
      source: 'web',
    },
    now,
  });
  assert.ok(snapshot);

  // Wrong accountKey seeds nothing
  const qcWrongAccount = new QueryClient();
  const resWrong = cache.seedUserListsSnapshotToQueryClient(
    qcWrongAccount,
    snapshot,
    { accountKey: 'user:bob', username: 'bob', hasWebSession: true },
    keyBuilders,
  );
  assert.deepEqual(resWrong, {
    seededMember: false,
    seededMemberTopics: false,
    seededMemberReplies: false,
    seededFavoriteTopics: false,
    seededFavoriteNodes: false,
    seededNotifications: false,
  });

  // Token-only (hasWebSession=false): skips favoriteTopics & favoriteNodes, seeds member & notifications
  const qcTokenOnly = new QueryClient();
  const resTokenOnly = cache.seedUserListsSnapshotToQueryClient(
    qcTokenOnly,
    snapshot,
    { accountKey: 'user:alice', username: 'alice', hasWebSession: false },
    keyBuilders,
  );
  assert.deepEqual(resTokenOnly, {
    seededMember: false,
    seededMemberTopics: true,
    seededMemberReplies: true,
    seededFavoriteTopics: false,
    seededFavoriteNodes: false,
    seededNotifications: true,
  });
  assert.equal(
    qcTokenOnly.getQueryState(keyBuilders.memberTopicsKey('alice'))?.dataUpdatedAt,
    cache.USER_LISTS_STALE_UPDATED_AT,
  );
  assert.equal(qcTokenOnly.getQueryData(keyBuilders.favoriteTopicsKey), undefined);
  assert.equal(qcTokenOnly.getQueryData(keyBuilders.favoriteNodesKey), undefined);

  // Full web session: seeds all 5, but never overwrites existing in-memory query data
  const qcFull = new QueryClient();
  qcFull.setQueryData(keyBuilders.notificationsKey, {
    pages: [{ items: [makeNotification(999)], page: 1, hasMore: false, source: 'web' }],
    pageParams: [1],
  });
  const resFull = cache.seedUserListsSnapshotToQueryClient(
    qcFull,
    snapshot,
    { accountKey: 'user:alice', username: 'alice', hasWebSession: true },
    keyBuilders,
  );
  assert.deepEqual(resFull, {
    seededMember: false,
    seededMemberTopics: true,
    seededMemberReplies: true,
    seededFavoriteTopics: true,
    seededFavoriteNodes: true,
    seededNotifications: false,
  });
  assert.equal(
    qcFull.getQueryData(keyBuilders.notificationsKey).pages[0].items[0].id,
    999,
  );
  assert.equal(
    qcFull.getQueryState(keyBuilders.favoriteNodesKey)?.dataUpdatedAt,
    cache.USER_LISTS_STALE_UPDATED_AT,
  );
});

test('persistence lifecycle: preload deduplication, signature skip, and clearUserListsSnapshot cancellation', async () => {
  const now = Date.now();
  const snapshot1 = cache.buildUserListsSnapshot({
    scope: { accountKey: 'user:alice', username: 'alice', hasWebSession: true },
    favoriteNodes: [{ name: 'apple', title: 'Apple' }],
    now,
  });
  assert.ok(snapshot1);

  storageState.data.set(cache.USER_LISTS_SNAPSHOT_STORAGE_KEY, JSON.stringify(snapshot1));

  // Concurrent preload shares single AsyncStorage.getItem call
  const [loadedA, loadedB] = await Promise.all([
    cache.preloadUserListsSnapshot(),
    cache.preloadUserListsSnapshot(),
  ]);
  assert.equal(storageState.getCalls, 1);
  assert.equal(loadedA?.favoriteNodes?.[0].name, 'apple');
  assert.equal(loadedB?.favoriteNodes?.[0].name, 'apple');
  assert.equal(cache.getPreloadedUserListsSnapshot().loaded, true);

  // Schedule & flush writes snapshot
  const snapshot2 = cache.buildUserListsSnapshot({
    scope: { accountKey: 'user:alice', username: 'alice', hasWebSession: true },
    favoriteNodes: [{ name: 'ios', title: 'iOS' }],
    now: now + 10_000,
  });
  assert.ok(snapshot2);
  cache.scheduleUserListsSnapshotSave(snapshot2, 5_000);
  await cache.flushUserListsSnapshotSave();
  assert.equal(storageState.setCalls, 1);

  // Identical payload within SAVE_TOUCH_INTERVAL_MS skips redundant AsyncStorage write
  const snapshot2Same = cache.buildUserListsSnapshot({
    scope: { accountKey: 'user:alice', username: 'alice', hasWebSession: true },
    favoriteNodes: [{ name: 'ios', title: 'iOS' }],
    now: now + 20_000,
  });
  assert.ok(snapshot2Same);
  cache.scheduleUserListsSnapshotSave(snapshot2Same, 5_000);
  await cache.flushUserListsSnapshotSave();
  assert.equal(storageState.setCalls, 1);

  // clearUserListsSnapshot cancels pending save and removes disk entry
  const snapshot3 = cache.buildUserListsSnapshot({
    scope: { accountKey: 'user:alice', username: 'alice', hasWebSession: true },
    favoriteNodes: [{ name: 'macos', title: 'macOS' }],
    now: now + 30_000,
  });
  assert.ok(snapshot3);
  cache.scheduleUserListsSnapshotSave(snapshot3, 5_000);
  await cache.clearUserListsSnapshot();
  await cache.flushUserListsSnapshotSave();
  assert.equal(storageState.setCalls, 1);
  assert.equal(storageState.removeCalls, 1);
  assert.equal(storageState.data.has(cache.USER_LISTS_SNAPSHOT_STORAGE_KEY), false);

  // In-flight preload invalidated by clearUserListsSnapshot
  cache.resetUserListsSnapshotCacheForTests();
  let resolveSlowGet;
  storageState.pendingGet = () =>
    new Promise((resolve) => {
      resolveSlowGet = resolve;
    });
  const inFlightPreload = cache.preloadUserListsSnapshot();
  await cache.clearUserListsSnapshot();
  resolveSlowGet(JSON.stringify(snapshot1));
  const afterClear = await inFlightPreload;
  assert.equal(afterClear, null);
  assert.equal(cache.getPreloadedUserListsSnapshot().snapshot, null);
});

test('member profile and balance snapshot persistence, seeding, and isolated balance store', async () => {
  const now = Date.now();
  const fullKeyBuilders = {
    ...keyBuilders,
    meKey: v2exKeys.me(),
  };

  // Rejects stub member with id=0 and invalid balance
  assert.equal(cache.trimMemberForSnapshot({ id: 0, username: 'alice' }), null);
  assert.equal(cache.trimBalanceForSnapshot({ gold: -1, silver: 0, bronze: 0 }), null);

  // Strips unreadNotifications when persisting balance and caps long tagline/bio
  const trimmedBalance = cache.trimBalanceForSnapshot({
    gold: 1,
    silver: 23,
    bronze: 45,
    unreadNotifications: 7,
  });
  assert.deepEqual(trimmedBalance, {
    gold: 1,
    silver: 23,
    bronze: 45,
    unreadNotifications: 0,
  });

  const snapshot = cache.buildUserListsSnapshot({
    scope: { accountKey: 'user:alice', username: 'Alice', hasWebSession: true },
    member: {
      id: 12345,
      username: 'Alice',
      avatar: 'https://cdn.v2ex.com/avatar/alice_large.png',
      tagline: 'T'.repeat(cache.MAX_MEMBER_TAGLINE_CHARS + 20),
      bio: 'B'.repeat(cache.MAX_MEMBER_BIO_CHARS + 20),
      isPro: true,
      proTier: 4,
    },
    balance: {
      diamond: 1.25,
      gold: 2,
      silver: 18,
      bronze: 60,
      unreadNotifications: 5,
    },
    now,
  });
  assert.ok(snapshot);
  assert.equal(snapshot.member?.id, 12345);
  assert.equal(snapshot.member?.isPro, true);
  assert.equal(snapshot.member?.proTier, 4);
  assert.equal(snapshot.member?.tagline?.length, cache.MAX_MEMBER_TAGLINE_CHARS);
  assert.equal(snapshot.member?.bio?.length, cache.MAX_MEMBER_BIO_CHARS);
  assert.deepEqual(snapshot.balance, {
    diamond: 1.25,
    gold: 2,
    silver: 18,
    bronze: 60,
    unreadNotifications: 0,
  });

  // Round-trips through JSON parse and rejects cross-account tampered member
  const parsed = cache.parseUserListsSnapshot(JSON.stringify(snapshot), now);
  assert.equal(parsed?.member?.username, 'Alice');
  assert.deepEqual(parsed?.balance, snapshot.balance);

  const tampered = cache.parseUserListsSnapshot(
    JSON.stringify({
      ...snapshot,
      accountKey: 'user:bob',
      username: 'bob',
    }),
    now,
  );
  assert.equal(tampered?.member, undefined);

  // Seeds v2exKeys.me() with stale updatedAt=1 without seeding v2exKeys.balance() into QueryClient
  const qc = new QueryClient();
  const outcome = cache.seedUserListsSnapshotToQueryClient(
    qc,
    snapshot,
    { accountKey: 'user:alice', username: 'alice', hasWebSession: true },
    fullKeyBuilders,
  );
  assert.equal(outcome.seededMember, true);
  assert.equal(qc.getQueryData(v2exKeys.me())?.id, 12345);
  assert.equal(
    qc.getQueryState(v2exKeys.me())?.dataUpdatedAt,
    cache.USER_LISTS_STALE_UPDATED_AT,
  );
  assert.equal(qc.getQueryData(v2exKeys.balance()), undefined);

  // Exposes referentially stable cached balance via subscribeUserListsSnapshot / getCachedSnapshotBalance
  let notifications = 0;
  const unsub = cache.subscribeUserListsSnapshot(() => {
    notifications += 1;
  });
  cache.scheduleUserListsSnapshotSave(snapshot, 5_000);
  assert.equal(notifications, 1);

  const b1 = cache.getCachedSnapshotBalance('user:alice', true);
  const b2 = cache.getCachedSnapshotBalance('user:alice', true);
  assert.equal(b1, b2);
  assert.deepEqual(b1, { diamond: 1.25, gold: 2, silver: 18, bronze: 60, unreadNotifications: 0 });
  assert.equal(cache.getCachedSnapshotBalance('user:alice', false), null);
  assert.equal(cache.getCachedSnapshotBalance('user:bob', true), null);

  // Token-only snapshot update drops balance while preserving member for same username
  const tokenOnlyNext = cache.buildUserListsSnapshot({
    scope: { accountKey: 'user:alice', username: 'alice', hasWebSession: false },
    previous: snapshot,
    now: now + 1_000,
  });
  assert.equal(tokenOnlyNext?.member?.id, 12345);
  assert.equal(tokenOnlyNext?.balance, undefined);

  await cache.clearUserListsSnapshot();
  assert.equal(notifications, 2);
  assert.equal(cache.getCachedSnapshotBalance('user:alice', true), null);
  unsub();
});
