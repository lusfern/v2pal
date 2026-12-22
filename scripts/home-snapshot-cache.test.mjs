// Run with node --test scripts/home-snapshot-cache.test.mjs (Node 24).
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

globalThis.__HOME_SNAPSHOT_TEST_STORAGE__ = storageState;

const stubs = {
  '@react-native-async-storage/async-storage': `
    export default {
      async getItem(key) {
        const s = globalThis.__HOME_SNAPSHOT_TEST_STORAGE__;
        s.getCalls += 1;
        if (s.pendingGet) {
          return s.pendingGet();
        }
        return s.data.has(key) ? s.data.get(key) : null;
      },
      async setItem(key, value) {
        const s = globalThis.__HOME_SNAPSHOT_TEST_STORAGE__;
        s.setCalls += 1;
        s.data.set(key, value);
      },
      async removeItem(key) {
        const s = globalThis.__HOME_SNAPSHOT_TEST_STORAGE__;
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

const cache = await import('../src/utils/homeSnapshotCache.ts');
const { v2exKeys } = await import('../src/api/queryKeys.ts');

const keyBuilders = {
  hotApiKey: v2exKeys.hotApi(),
  hotWebKey: (webUsername) => [...v2exKeys.hotWeb(), webUsername],
  feedKey: (feedKey, { hasToken, accountKey }, webUsername) => {
    const section =
      feedKey === 'all' ? 'all' : feedKey.startsWith('tab:') ? feedKey.slice(4) : null;
    return section
      ? [...v2exKeys.sectionTab(section), webUsername]
      : v2exKeys.feed(feedKey, hasToken, accountKey);
  },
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

beforeEach(() => {
  storageState.data.clear();
  storageState.getCalls = 0;
  storageState.setCalls = 0;
  storageState.removeCalls = 0;
  storageState.pendingGet = null;
  cache.resetHomeSnapshotCacheForTests();
});

after(() => {
  hooks.deregister();
});

test('HOME_SNAPSHOT_STORAGE_KEY avoids v2ex_ prefix so onboarding does not treat cache as existing app data', () => {
  assert.equal(cache.HOME_SNAPSHOT_STORAGE_KEY.startsWith('v2ex_'), false);
  assert.equal(cache.HOME_SNAPSHOT_STORAGE_KEY, 'v2pal_home_snapshot_v1');
});

test('trimTopicForSnapshot and trimPageForSnapshot sanitize HTML previews, drop contentRendered, dedupe, and cap count', () => {
  const longHtml = `<p>Hello &amp; <b>World</b>&#39;s&nbsp;test<br/>${'x'.repeat(400)}</p>`;
  const trimmed = cache.trimTopicForSnapshot(
    makeTopic(1, {
      contentRendered: longHtml,
      isPinned: true,
      member: { id: 5, username: 'alice', avatar: 'https://a/1.png', isPro: true, proTier: 5 },
    }),
  );

  assert.ok(trimmed);
  assert.equal('contentRendered' in trimmed, false);
  assert.equal(trimmed.content?.startsWith("Hello & World's test "), true);
  assert.equal(trimmed.content?.length, cache.MAX_PREVIEW_CHARS);
  assert.equal(trimmed.isPinned, true);
  assert.equal(trimmed.member?.isPro, true);
  assert.equal(trimmed.member?.proTier, 5);
  const unpinned = cache.trimTopicForSnapshot(makeTopic(2, { isPinned: false }));
  assert.equal('isPinned' in unpinned, false);

  assert.equal(cache.trimTopicForSnapshot(null), null);
  assert.equal(cache.trimTopicForSnapshot({ id: -1, title: 'bad' }), null);
  assert.equal(cache.trimTopicForSnapshot({ id: 2, title: '   ' }), null);

  const rawItems = [
    makeTopic(1),
    makeTopic(1), // duplicate
    { id: 0, title: 'invalid' },
    ...Array.from({ length: 40 }, (_, i) => makeTopic(i + 2)),
  ];
  const page = cache.trimPageForSnapshot(
    { items: rawItems, page: 3, hasMore: true, source: 'v2' },
    cache.MAX_FEED_SNAPSHOT_ITEMS,
  );

  assert.ok(page);
  assert.equal(page.page, 1);
  assert.equal(page.source, 'v2');
  assert.equal(page.hasMore, true);
  assert.equal(page.items.length, cache.MAX_FEED_SNAPSHOT_ITEMS);
  assert.equal(new Set(page.items.map((item) => item.id)).size, page.items.length);
});

test('parseHomeSnapshot validates version, TTL, future skew, and required payloads', () => {
  const now = 1_750_000_000_000;
  const validSnapshot = {
    version: 1,
    savedAt: now - 1_000,
    accountKey: 'guest',
    hasToken: false,
    defaultTabKey: 'tab:all',
    feed: {
      feedKey: 'tab:all',
      page: { items: [makeTopic(10)], page: 1, hasMore: false, source: 'web' },
    },
    hotApi: { items: [makeTopic(20)], page: 1, hasMore: false, source: 'v1' },
  };

  assert.ok(cache.parseHomeSnapshot(JSON.stringify(validSnapshot), now));
  assert.equal(cache.parseHomeSnapshot('not-json', now), null);
  assert.equal(
    cache.parseHomeSnapshot(JSON.stringify({ ...validSnapshot, version: 2 }), now),
    null,
  );
  assert.equal(
    cache.parseHomeSnapshot(
      JSON.stringify({
        ...validSnapshot,
        savedAt: now - cache.HOME_SNAPSHOT_MAX_AGE_MS - 1,
      }),
      now,
    ),
    null,
  );
  assert.equal(
    cache.parseHomeSnapshot(
      JSON.stringify({
        ...validSnapshot,
        savedAt: now + 10 * 60 * 1000,
      }),
      now,
    ),
    null,
  );
  assert.equal(
    cache.parseHomeSnapshot(
      JSON.stringify({
        version: 1,
        savedAt: now,
        accountKey: 'guest',
        hasToken: false,
        defaultTabKey: 'tab:all',
      }),
      now,
    ),
    null,
  );
});

test('buildHomeSnapshot keeps feed+hotApi for standard tabs and hotApi+hotWeb for hot tab', () => {
  const feedPage = { items: [makeTopic(1)], page: 1, hasMore: true, source: 'web' };
  const hotApiPage = { items: [makeTopic(2)], page: 1, hasMore: false, source: 'v1' };
  const hotWebPage = { items: [makeTopic(3)], page: 1, hasMore: false, source: 'web' };

  const standard = cache.buildHomeSnapshot({
    scope: { accountKey: 'user:alice', hasToken: true, webUsername: 'alice' },
    defaultTabKey: 'tab:all',
    feedPage,
    hotApiPage,
    hotWebPage,
    now: 12345,
  });
  assert.ok(standard);
  assert.equal(standard.feed?.feedKey, 'tab:all');
  assert.equal(standard.hotApi?.items[0].id, 2);
  assert.equal(standard.hotWeb, undefined);

  const hot = cache.buildHomeSnapshot({
    scope: { accountKey: 'user:alice', hasToken: true, webUsername: 'alice' },
    defaultTabKey: 'hot',
    feedPage,
    hotApiPage,
    hotWebPage,
    now: 12345,
  });
  assert.ok(hot);
  assert.equal(hot.feed, undefined);
  assert.equal(hot.hotApi?.items[0].id, 2);
  assert.equal(hot.hotWeb?.items[0].id, 3);
});

test('seedHomeSnapshotToQueryClient enforces account/scope isolation, sets stale updatedAt=1, and preserves existing data', () => {
  const client = new QueryClient();
  const baseScope = { accountKey: 'user:alice', hasToken: true, webUsername: 'alice' };

  // 1. Seeds tab:all + hotApi with updatedAt = 1
  const allSnapshot = cache.buildHomeSnapshot({
    scope: baseScope,
    defaultTabKey: 'tab:all',
    feedPage: { items: [makeTopic(11)], page: 1, hasMore: false, source: 'web' },
    hotApiPage: { items: [makeTopic(12)], page: 1, hasMore: false, source: 'v1' },
    now: Date.now(),
  });
  assert.ok(allSnapshot);

  const res1 = cache.seedHomeSnapshotToQueryClient(client, allSnapshot, baseScope, keyBuilders);
  assert.deepEqual(res1, { seededFeed: true, seededHotApi: true, seededHotWeb: false });

  const allKey = keyBuilders.feedKey('tab:all', baseScope, 'alice');
  assert.equal(client.getQueryState(allKey)?.dataUpdatedAt, cache.SNAPSHOT_STALE_UPDATED_AT);
  assert.equal(
    client.getQueryState(keyBuilders.hotApiKey)?.dataUpdatedAt,
    cache.SNAPSHOT_STALE_UPDATED_AT,
  );
  assert.equal(client.getQueryData(allKey)?.pages[0].items[0].id, 11);

  // 2. Does not overwrite fresh existing data in QueryClient
  const client2 = new QueryClient();
  const freshHot = { items: [makeTopic(999)], page: 1, hasMore: false, source: 'v1' };
  client2.setQueryData(keyBuilders.hotApiKey, freshHot, { updatedAt: 500_000 });
  const res2 = cache.seedHomeSnapshotToQueryClient(client2, allSnapshot, baseScope, keyBuilders);
  assert.deepEqual(res2, { seededFeed: true, seededHotApi: false, seededHotWeb: false });
  assert.equal(client2.getQueryData(keyBuilders.hotApiKey)?.items[0].id, 999);

  // 3. Rejects mismatched accountKey
  const client3 = new QueryClient();
  const res3 = cache.seedHomeSnapshotToQueryClient(
    client3,
    allSnapshot,
    { accountKey: 'guest', hasToken: false },
    keyBuilders,
  );
  assert.deepEqual(res3, { seededFeed: false, seededHotApi: false, seededHotWeb: false });

  // 4. Rejects mismatched hasToken for latest/node:*, while allowing tab:all when webUsername matches
  const latestSnapshot = cache.buildHomeSnapshot({
    scope: { accountKey: 'user:alice', hasToken: true, webUsername: 'alice' },
    defaultTabKey: 'latest',
    feedPage: { items: [makeTopic(21)], page: 1, hasMore: true, source: 'v2' },
    now: Date.now(),
  });
  assert.ok(latestSnapshot);
  const client4 = new QueryClient();
  const res4 = cache.seedHomeSnapshotToQueryClient(
    client4,
    latestSnapshot,
    { accountKey: 'user:alice', hasToken: false, webUsername: 'alice' },
    keyBuilders,
  );
  assert.deepEqual(res4, { seededFeed: false, seededHotApi: false, seededHotWeb: false });

  const client5 = new QueryClient();
  const res5 = cache.seedHomeSnapshotToQueryClient(
    client5,
    allSnapshot,
    { accountKey: 'user:alice', hasToken: false, webUsername: 'alice' },
    keyBuilders,
  );
  assert.deepEqual(res5, { seededFeed: true, seededHotApi: true, seededHotWeb: false });

  // 5. Rejects tab:members when webUsername is missing or mismatched
  const membersSnapshot = cache.buildHomeSnapshot({
    scope: { accountKey: 'user:alice', hasToken: false, webUsername: 'alice' },
    defaultTabKey: 'tab:members',
    feedPage: { items: [makeTopic(31)], page: 1, hasMore: false, source: 'web' },
    now: Date.now(),
  });
  assert.ok(membersSnapshot);
  const client6 = new QueryClient();
  const res6 = cache.seedHomeSnapshotToQueryClient(
    client6,
    membersSnapshot,
    { accountKey: 'user:alice', hasToken: false, webUsername: undefined },
    keyBuilders,
  );
  assert.deepEqual(res6, { seededFeed: false, seededHotApi: false, seededHotWeb: false });
});

test('persistence lifecycle: preload deduplication, signature skip, and clearHomeSnapshot cancellation', async () => {
  const now = Date.now();
  const snapshot1 = cache.buildHomeSnapshot({
    scope: { accountKey: 'guest', hasToken: false },
    defaultTabKey: 'tab:all',
    feedPage: { items: [makeTopic(101)], page: 1, hasMore: false, source: 'web' },
    now,
  });
  assert.ok(snapshot1);

  storageState.data.set(cache.HOME_SNAPSHOT_STORAGE_KEY, JSON.stringify(snapshot1));

  // Concurrent preload shares single AsyncStorage.getItem call
  const [loadedA, loadedB] = await Promise.all([
    cache.preloadHomeSnapshot(),
    cache.preloadHomeSnapshot(),
  ]);
  assert.equal(storageState.getCalls, 1);
  assert.equal(loadedA?.feed?.page.items[0].id, 101);
  assert.equal(loadedB?.feed?.page.items[0].id, 101);
  assert.equal(cache.getPreloadedHomeSnapshot().loaded, true);

  // Schedule & flush writes snapshot
  const snapshot2 = cache.buildHomeSnapshot({
    scope: { accountKey: 'guest', hasToken: false },
    defaultTabKey: 'tab:all',
    feedPage: { items: [makeTopic(202)], page: 1, hasMore: false, source: 'web' },
    now: now + 10_000,
  });
  assert.ok(snapshot2);
  cache.scheduleHomeSnapshotSave(snapshot2, 5_000);
  await cache.flushHomeSnapshotSave();
  assert.equal(storageState.setCalls, 1);

  // Identical payload within SAVE_TOUCH_INTERVAL_MS skips redundant AsyncStorage write
  const snapshot2SameContent = cache.buildHomeSnapshot({
    scope: { accountKey: 'guest', hasToken: false },
    defaultTabKey: 'tab:all',
    feedPage: { items: [makeTopic(202)], page: 1, hasMore: false, source: 'web' },
    now: now + 20_000,
  });
  assert.ok(snapshot2SameContent);
  cache.scheduleHomeSnapshotSave(snapshot2SameContent, 5_000);
  await cache.flushHomeSnapshotSave();
  assert.equal(storageState.setCalls, 1);

  // clearHomeSnapshot cancels pending save and discards in-flight preload
  const snapshot3 = cache.buildHomeSnapshot({
    scope: { accountKey: 'guest', hasToken: false },
    defaultTabKey: 'tab:all',
    feedPage: { items: [makeTopic(303)], page: 1, hasMore: false, source: 'web' },
    now: now + 30_000,
  });
  assert.ok(snapshot3);
  cache.scheduleHomeSnapshotSave(snapshot3, 5_000);
  await cache.clearHomeSnapshot();
  await cache.flushHomeSnapshotSave();
  assert.equal(storageState.setCalls, 1);
  assert.equal(storageState.removeCalls, 1);
  assert.equal(storageState.data.has(cache.HOME_SNAPSHOT_STORAGE_KEY), false);

  // In-flight preload invalidated by clearHomeSnapshot
  cache.resetHomeSnapshotCacheForTests();
  let resolveSlowGet;
  storageState.pendingGet = () =>
    new Promise((resolve) => {
      resolveSlowGet = resolve;
    });
  const inFlightPreload = cache.preloadHomeSnapshot();
  await cache.clearHomeSnapshot();
  resolveSlowGet(JSON.stringify(snapshot1));
  const afterClear = await inFlightPreload;
  assert.equal(afterClear, null);
  assert.equal(cache.getPreloadedHomeSnapshot().snapshot, null);
});

test('trimTopicForSnapshot preserves ready imageUrl/thumbhash and drops orphaned thumbhash', () => {
  const ready = cache.trimTopicForSnapshot(
    makeTopic(901, {
      imageUrl: 'https://v2ex-hot-image.wowlusitong.workers.dev/images/901',
      imageStatus: 'ready',
      thumbhash: '  LAkOE4JAh2h8iHh4Q7AFVGg=  ',
    }),
  );
  assert.equal(ready?.imageUrl, 'https://v2ex-hot-image.wowlusitong.workers.dev/images/901');
  assert.equal(ready?.imageStatus, 'ready');
  assert.equal(ready?.thumbhash, 'LAkOE4JAh2h8iHh4Q7AFVGg=');

  const pending = cache.trimTopicForSnapshot(
    makeTopic(902, {
      imageUrl: 'https://v2ex-hot-image.wowlusitong.workers.dev/images/902',
      imageStatus: 'pending',
      thumbhash: 'LAkOE4JAh2h8iHh4Q7AFVGg=',
    }),
  );
  assert.equal(pending?.imageUrl, undefined);
  assert.equal(pending?.imageStatus, 'pending');
  assert.equal(pending?.thumbhash, undefined);

  const noImage = cache.trimTopicForSnapshot(
    makeTopic(903, {
      thumbhash: 'LAkOE4JAh2h8iHh4Q7AFVGg=',
    }),
  );
  assert.equal(noImage?.thumbhash, undefined);
});
