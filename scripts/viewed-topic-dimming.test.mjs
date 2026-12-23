import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import { createViewedTopicIdsStore } from '../src/store/browsingHistoryState.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');

function readRepoFile(relativePath) {
  return readFileSync(path.join(REPO_ROOT, relativePath), 'utf8');
}

test('createViewedTopicIdsStore only notifies subscribers whose viewed state actually changes', () => {
  const store = createViewedTopicIdsStore([{ id: 100, viewedAt: 1000 }]);

  assert.equal(store.isViewed(100), true);
  assert.equal(store.isViewed(200), false);
  assert.equal(store.isViewed(0), false);
  assert.equal(store.isViewed(-1), false);

  let topic100Notifications = 0;
  let topic200Notifications = 0;
  let topic300Notifications = 0;

  const unsub100 = store.subscribe(100, () => {
    topic100Notifications += 1;
  });
  const unsub200 = store.subscribe(200, () => {
    topic200Notifications += 1;
  });
  const unsub300 = store.subscribe(300, () => {
    topic300Notifications += 1;
  });

  // Viewing topic 200 should only notify topic 200, not 100 or 300.
  store.syncFromItems([
    { id: 200, viewedAt: 2000 },
    { id: 100, viewedAt: 1000 },
  ]);
  assert.equal(store.isViewed(200), true);
  assert.equal(topic100Notifications, 0);
  assert.equal(topic200Notifications, 1);
  assert.equal(topic300Notifications, 0);

  // Re-viewing an already viewed topic (updated timestamp / reordered) should notify nobody.
  store.syncFromItems([
    { id: 100, viewedAt: 3000 },
    { id: 200, viewedAt: 2000 },
  ]);
  assert.equal(topic100Notifications, 0);
  assert.equal(topic200Notifications, 1);
  assert.equal(topic300Notifications, 0);

  // Removing topic 100 should only notify topic 100.
  store.syncFromItems([{ id: 200, viewedAt: 2000 }]);
  assert.equal(store.isViewed(100), false);
  assert.equal(store.isViewed(200), true);
  assert.equal(topic100Notifications, 1);
  assert.equal(topic200Notifications, 1);
  assert.equal(topic300Notifications, 0);

  // Unsubscribing prevents further notifications on clear.
  unsub200();
  store.syncFromItems([]);
  assert.equal(store.isViewed(200), false);
  assert.equal(topic100Notifications, 1);
  assert.equal(topic200Notifications, 1);
  assert.equal(topic300Notifications, 0);

  unsub100();
  unsub300();
});

test('TopicCard and WeeklyHotTopicCard dim viewed topics via per-topic subscription', () => {
  const topicCardSource = readRepoFile('src/components/TopicCard.tsx');
  const weeklyHotCardSource = readRepoFile('src/components/WeeklyHotTopicCard.tsx');
  const providerSource = readRepoFile('src/store/BrowsingHistoryProvider.tsx');

  assert.match(
    providerSource,
    /useSyncExternalStore\(subscribe,\s*getSnapshot,\s*getSnapshot\)/,
    'useIsTopicViewed should use useSyncExternalStore for fine-grained subscriptions',
  );
  assert.match(
    topicCardSource,
    /const isViewed = useIsTopicViewed\(topic\.id,\s*dimWhenViewed\);/,
    'TopicCard should subscribe to per-topic viewed state',
  );
  assert.match(
    topicCardSource,
    /const isDimmed = isViewed && !selected;/,
    'TopicCard should keep selected split-pane topics undimmed',
  );
  assert.match(
    weeklyHotCardSource,
    /const isViewed = useIsTopicViewed\(topic\.id,\s*dimWhenViewed\);/,
    'WeeklyHotTopicCard should subscribe to per-topic viewed state',
  );
});

test('history lists and reading preview opt out of viewed dimming', () => {
  const historySource = readRepoFile(
    'src/app/(drawer)/(tabs)/(home,nodes,notifications,me,search)/history.tsx',
  );
  const meSource = readRepoFile('src/app/(drawer)/(tabs)/(me)/me.tsx');
  const memberProfileSource = readRepoFile('src/components/MemberProfileContent.tsx');
  const readingPreviewSource = readRepoFile('src/components/ReadingPreview.tsx');

  assert.match(historySource, /dimWhenViewed=\{false\}/);
  assert.match(meSource, /dimWhenViewed=\{false\}/);
  assert.match(memberProfileSource, /dimWhenViewed=\{false\}/);
  assert.match(readingPreviewSource, /dimWhenViewed=\{false\}/);
});
