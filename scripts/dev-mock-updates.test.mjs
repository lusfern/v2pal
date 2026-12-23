import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import {
  DEFAULT_DEV_FLOATING_VISIBLE,
  DEV_FLOATING_VISIBLE_STORAGE_KEY,
  getDevFloatingVisible,
  hydrateDevFloatingVisible,
  parseDevFloatingVisible,
  resetDevFloatingVisibilityForTests,
  serializeDevFloatingVisible,
  setDevFloatingVisible,
  subscribeDevFloatingVisible,
} from '../src/dev/devFloatingVisibility.ts';
import {
  buildMockIncomingReplies,
  buildMockIncomingTopics,
} from '../src/dev/mockUpdatePayloads.ts';

function collectSourceFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectSourceFiles(full, out);
    } else if (/\.[cm]?[jt]sx?$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

function makeTopic(id) {
  return {
    id,
    title: `Topic ${id}`,
    replies: 5,
    created: 1700000000 + id,
    member: { username: `user_${id}`, avatar: 'https://example.com/a.png' },
    node: { name: 'share', title: '分享发现' },
  };
}

function makeReply(id, floor) {
  return {
    id,
    floor,
    content: `Reply ${id}`,
    created: 1700000000 + id,
    member: { username: `replier_${id}`, avatar: 'https://example.com/r.png' },
  };
}

test('buildMockIncomingTopics creates unique negative IDs and preserves sample node/avatar', () => {
  const current = [makeTopic(100), makeTopic(99)];
  const firstBatch = buildMockIncomingTopics(current, 3, 1700005000);
  const secondBatch = buildMockIncomingTopics([...firstBatch, ...current], 2, 1700005100);

  assert.equal(firstBatch.length, 3);
  assert.equal(secondBatch.length, 2);

  const allIds = [...firstBatch, ...secondBatch].map((item) => item.id);
  assert.equal(new Set(allIds).size, 5);
  assert.ok(allIds.every((id) => id < 0));
  assert.deepEqual(firstBatch[0].node, { name: 'share', title: '分享发现' });
  assert.equal(firstBatch[0].member?.avatar, 'https://example.com/a.png');
  assert.ok(firstBatch[0].created > firstBatch[1].created);
  assert.deepEqual(buildMockIncomingTopics(current, 0), []);
});

test('buildMockIncomingReplies increments floors monotonically with unique negative IDs', () => {
  const existing = [makeReply(10, 1), makeReply(12, 5)];
  const batch = buildMockIncomingReplies(existing, 2, 1700006000);

  assert.equal(batch.length, 2);
  assert.deepEqual(
    batch.map((item) => item.floor),
    [6, 7],
  );
  assert.ok(batch.every((item) => item.id < 0));
  assert.notEqual(batch[0].id, batch[1].id);
  assert.ok(batch[0].created < batch[1].created);
  assert.equal(batch[0].member.avatar, 'https://example.com/r.png');
  assert.deepEqual(buildMockIncomingReplies(existing, 0), []);
});

test('production source files never statically import @/dev/* (blocked by metro.config.js in release/OTA builds)', () => {
  const srcRoot = path.resolve(import.meta.dirname, '..', 'src');
  const devDir = path.join(srcRoot, 'dev') + path.sep;
  const developerAppDir = path.join(srcRoot, 'app', 'developer') + path.sep;
  const staticDevImportRe = /^\s*import\s+(?!type\b)[\s\S]*?\sfrom\s+['"]@\/dev\//m;

  const offenders = [];
  for (const file of collectSourceFiles(srcRoot)) {
    if (file.startsWith(devDir) || file.startsWith(developerAppDir)) continue;
    const content = fs.readFileSync(file, 'utf8');
    if (staticDevImportRe.test(content)) {
      offenders.push(path.relative(srcRoot, file));
    }
  }

  assert.deepEqual(
    offenders,
    [],
    `Found static @/dev/* imports in production files (must use conditional require inside if (__DEV__)): ${offenders.join(', ')}`,
  );
});

test('parseDevFloatingVisible handles stored booleans and falls back to default true', () => {
  assert.equal(DEFAULT_DEV_FLOATING_VISIBLE, true);
  assert.equal(parseDevFloatingVisible('0'), false);
  assert.equal(parseDevFloatingVisible('false'), false);
  assert.equal(parseDevFloatingVisible('1'), true);
  assert.equal(parseDevFloatingVisible('true'), true);
  assert.equal(parseDevFloatingVisible(null), true);
  assert.equal(parseDevFloatingVisible(undefined), true);
  assert.equal(parseDevFloatingVisible('invalid'), true);
  assert.equal(serializeDevFloatingVisible(true), '1');
  assert.equal(serializeDevFloatingVisible(false), '0');
});

test('dev floating visibility hydrates from storage, notifies subscribers, and persists toggles', async () => {
  const store = new Map([[DEV_FLOATING_VISIBLE_STORAGE_KEY, '0']]);
  resetDevFloatingVisibilityForTests({
    async getItem(key) {
      return store.get(key) ?? null;
    },
    async setItem(key, value) {
      store.set(key, value);
    },
  });

  const events = [];
  const unsubscribe = subscribeDevFloatingVisible((visible) => events.push(visible));

  assert.equal(getDevFloatingVisible(), true);
  const hydrated = await hydrateDevFloatingVisible();
  assert.equal(hydrated, false);
  assert.equal(getDevFloatingVisible(), false);
  assert.deepEqual(events, [false]);

  await setDevFloatingVisible(false);
  assert.deepEqual(events, [false]);

  await setDevFloatingVisible(true);
  assert.equal(getDevFloatingVisible(), true);
  assert.equal(store.get(DEV_FLOATING_VISIBLE_STORAGE_KEY), '1');
  assert.deepEqual(events, [false, true]);

  unsubscribe();
  await setDevFloatingVisible(false);
  assert.deepEqual(events, [false, true]);
  assert.equal(store.get(DEV_FLOATING_VISIBLE_STORAGE_KEY), '0');
  resetDevFloatingVisibilityForTests();
});

test('explicit setDevFloatingVisible wins over an in-flight hydrate read', async () => {
  let resolveRead;
  const store = new Map();
  resetDevFloatingVisibilityForTests({
    getItem() {
      return new Promise((resolve) => {
        resolveRead = resolve;
      });
    },
    async setItem(key, value) {
      store.set(key, value);
    },
  });

  const hydratePromise = hydrateDevFloatingVisible();
  await setDevFloatingVisible(false);
  resolveRead('1');
  const hydrated = await hydratePromise;

  assert.equal(hydrated, false);
  assert.equal(getDevFloatingVisible(), false);
  assert.equal(store.get(DEV_FLOATING_VISIBLE_STORAGE_KEY), '0');
  resetDevFloatingVisibilityForTests();
});

test('DevFloatingHost (iOS/Android) and DeveloperOptionsScreen wire useDevFloatingVisible toggle', () => {
  const root = path.resolve(import.meta.dirname, '..');
  for (const rel of [
    'src/dev/DevFloatingHost.ios.tsx',
    'src/dev/DevFloatingHost.android.tsx',
    'src/app/developer/index.tsx',
  ]) {
    const content = fs.readFileSync(path.join(root, rel), 'utf8');
    assert.match(content, /useDevFloatingVisible/, `${rel} should use useDevFloatingVisible`);
  }
});

test('DevFloatingHost (iOS/Android) exposes clear cache option without clearing image cache', () => {
  const root = path.resolve(import.meta.dirname, '..');
  for (const rel of ['src/dev/DevFloatingHost.ios.tsx', 'src/dev/DevFloatingHost.android.tsx']) {
    const content = fs.readFileSync(path.join(root, rel), 'utf8');
    assert.match(content, /useQueryClient/, `${rel} should read QueryClient`);
    assert.match(content, /clearQueryCache/, `${rel} should call clearQueryCache`);
    assert.match(content, /clearOtherCache/, `${rel} should call clearOtherCache`);
    assert.doesNotMatch(
      content,
      /clearAllCaches|clearImageCache/,
      `${rel} should not clear image cache`,
    );
    assert.match(content, /清空缓存/, `${rel} should render a clear cache menu option`);
  }
});
