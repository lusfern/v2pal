import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import {
  DEFAULT_HOME_HEADER_ACTIONS,
  formatHomeHeaderActionsSummary,
  formatHomeHeaderUnreadBadge,
  getAvailableHomeHeaderActionOptions,
  HOME_HEADER_ACTION_OPTIONS,
  isDefaultHomeHeaderActions,
  MAX_HOME_HEADER_ACTIONS,
  normalizeHomeHeaderActions,
  parseHomeHeaderActions,
  reorderHomeHeaderActions,
  resolveVisibleHomeHeaderActions,
  serializeHomeHeaderActions,
  toggleHomeHeaderAction,
} from '../src/utils/homeHeaderActions.ts';

const ROOT = path.resolve(import.meta.dirname, '..');

test('HOME_HEADER_ACTION_OPTIONS exposes all supported actions without notification settings', () => {
  assert.equal(MAX_HOME_HEADER_ACTIONS, 3);
  assert.deepEqual(DEFAULT_HOME_HEADER_ACTIONS, ['create_topic']);
  assert.deepEqual(
    HOME_HEADER_ACTION_OPTIONS.map((item) => item.id),
    ['create_topic', 'settings', 'messages', 'search', 'me', 'history', 'proxy', 'ech', 'world'],
  );
  assert.deepEqual(
    HOME_HEADER_ACTION_OPTIONS.map((item) => item.label),
    ['发帖', '设置', '消息', '搜索', '我的', '浏览历史', '代理', 'ECH', 'V2EX World'],
  );
});

test('parseHomeHeaderActions handles defaults, empty hidden state, removed/invalid ids, deduplication, and limit', () => {
  assert.deepEqual(parseHomeHeaderActions(null), ['create_topic']);
  assert.deepEqual(parseHomeHeaderActions(undefined), ['create_topic']);
  assert.deepEqual(parseHomeHeaderActions(''), ['create_topic']);
  assert.deepEqual(parseHomeHeaderActions('not-json'), ['create_topic']);
  assert.deepEqual(parseHomeHeaderActions('{"a":1}'), ['create_topic']);

  // Explicit empty array hides all right-side actions
  assert.deepEqual(parseHomeHeaderActions('[]'), []);
  assert.deepEqual(parseHomeHeaderActions(serializeHomeHeaderActions([])), []);

  // Deduplicates, ignores unknown/removed ids (like notifications), and caps at MAX_HOME_HEADER_ACTIONS (3)
  assert.deepEqual(
    parseHomeHeaderActions(
      JSON.stringify(['notifications', 'unknown', 'search', 'search', 'ech', 'world', 'history']),
    ),
    ['search', 'ech', 'world'],
  );
  assert.deepEqual(normalizeHomeHeaderActions(['proxy', 'world', 'history', 'settings']), [
    'proxy',
    'world',
    'history',
  ]);
});

test('toggleHomeHeaderAction supports 0..3 actions, preserves order, and enforces max limit', () => {
  const addedSecond = toggleHomeHeaderAction(['create_topic'], 'world');
  assert.equal(addedSecond.reachedLimit, false);
  assert.deepEqual(addedSecond.next, ['create_topic', 'world']);

  const addedThird = toggleHomeHeaderAction(addedSecond.next, 'history');
  assert.equal(addedThird.reachedLimit, false);
  assert.deepEqual(addedThird.next, ['create_topic', 'world', 'history']);

  const blockedFourth = toggleHomeHeaderAction(addedThird.next, 'settings');
  assert.equal(blockedFourth.reachedLimit, true);
  assert.deepEqual(blockedFourth.next, ['create_topic', 'world', 'history']);

  const removedFirst = toggleHomeHeaderAction(addedThird.next, 'create_topic');
  assert.equal(removedFirst.reachedLimit, false);
  assert.deepEqual(removedFirst.next, ['world', 'history']);

  const removedSecond = toggleHomeHeaderAction(removedFirst.next, 'world');
  const clearedAll = toggleHomeHeaderAction(removedSecond.next, 'history');
  assert.equal(clearedAll.reachedLimit, false);
  assert.deepEqual(clearedAll.next, []);
});

test('formatHomeHeaderActionsSummary and isDefaultHomeHeaderActions format all states accurately', () => {
  assert.equal(formatHomeHeaderActionsSummary([]), '已隐藏');
  assert.equal(formatHomeHeaderActionsSummary(['create_topic']), '发帖');
  assert.equal(formatHomeHeaderActionsSummary(['proxy', 'ech']), '代理、ECH');
  assert.equal(formatHomeHeaderActionsSummary(['world', 'history']), 'V2EX World、浏览历史');

  assert.equal(isDefaultHomeHeaderActions(['create_topic']), true);
  assert.equal(isDefaultHomeHeaderActions(['create_topic', 'search']), false);
  assert.equal(isDefaultHomeHeaderActions([]), false);
});

test('getAvailableHomeHeaderActionOptions and resolveVisibleHomeHeaderActions respect auth and native capabilities', () => {
  const nativeDisabled = getAvailableHomeHeaderActionOptions({
    echAvailable: false,
    proxyAvailable: false,
  });
  assert.equal(
    nativeDisabled.some((item) => item.id === 'ech' || item.id === 'proxy'),
    false,
  );
  assert.equal(
    nativeDisabled.some((item) => item.id === 'world' && item.label === 'V2EX World'),
    true,
  );

  const loggedOut = resolveVisibleHomeHeaderActions(['create_topic', 'proxy'], {
    isAuthenticated: false,
    echAvailable: true,
    proxyAvailable: true,
  });
  assert.deepEqual(
    loggedOut.map((item) => item.id),
    ['proxy'],
  );

  const withoutEch = resolveVisibleHomeHeaderActions(['ech', 'history'], {
    isAuthenticated: true,
    echAvailable: false,
    proxyAvailable: true,
  });
  assert.deepEqual(
    withoutEch.map((item) => item.id),
    ['history'],
  );

  const loggedInAll = resolveVisibleHomeHeaderActions(['create_topic', 'world'], {
    isAuthenticated: true,
    echAvailable: true,
    proxyAvailable: true,
  });
  assert.deepEqual(
    loggedInAll.map((item) => item.id),
    ['create_topic', 'world'],
  );
});

test('reorderHomeHeaderActions sorts selected actions by drag target slots', () => {
  assert.deepEqual(
    reorderHomeHeaderActions(['create_topic', 'search', 'world'], {
      create_topic: 2,
      search: 0,
      world: 1,
    }),
    ['search', 'world', 'create_topic'],
  );
  assert.deepEqual(
    reorderHomeHeaderActions(['proxy', 'ech'], {
      proxy: 1,
      ech: 0,
    }),
    ['ech', 'proxy'],
  );
});

test('home header actions preference is wired into storage, ThemeProvider, iCloud sync, settings, and modal route', () => {
  const storageSrc = fs.readFileSync(path.join(ROOT, 'src/store/storage.ts'), 'utf8');
  const themeSrc = fs.readFileSync(path.join(ROOT, 'src/theme/ThemeProvider.tsx'), 'utf8');
  const cloudSyncSrc = fs.readFileSync(path.join(ROOT, 'src/services/cloud/sync.ios.ts'), 'utf8');
  const rootLayoutSrc = fs.readFileSync(path.join(ROOT, 'src/app/_layout.tsx'), 'utf8');
  const settingsSrc = fs.readFileSync(
    path.join(ROOT, 'src/screens/SettingsScreen.tsx'),
    'utf8',
  );
  const editActionsSrc = fs.readFileSync(path.join(ROOT, 'src/app/edit-home-actions.tsx'), 'utf8');
  const homeFeedSrc = fs.readFileSync(path.join(ROOT, 'src/components/HomeFeedContent.tsx'), 'utf8');

  assert.match(storageSrc, /HOME_HEADER_ACTIONS:\s*'v2ex_home_header_actions_v1'/);
  assert.match(themeSrc, /STORAGE_KEYS\.HOME_HEADER_ACTIONS/);
  assert.match(cloudSyncSrc, /K\.HOME_HEADER_ACTIONS/);
  assert.match(rootLayoutSrc, /name="edit-home-actions"/);
  assert.match(settingsSrc, /title="阅读与排版"[\s\S]*title="右上角按钮"/);
  assert.match(settingsSrc, /router\.push\('\/edit-home-actions'\)/);
  assert.match(editActionsSrc, /Gesture\.Pan\(\)/);
  assert.match(editActionsSrc, /reorderHomeHeaderActions/);
  assert.match(editActionsSrc, /accessibilityLabel="首页右上角按钮预览"/);
  assert.match(homeFeedSrc, /resolveVisibleHomeHeaderActions/);
  assert.match(homeFeedSrc, /formatHomeHeaderUnreadBadge/);
  assert.match(homeFeedSrc, /action\.id === 'messages' \? messagesUnreadBadge : null/);
  assert.match(homeFeedSrc, /openWorld\(\)/);
  assert.match(homeFeedSrc, /router\.push\('\/settings\/proxy'\)/);
  assert.match(homeFeedSrc, /router\.push\('\/settings\/ech'\)/);
  assert.match(homeFeedSrc, /router\.push\('\/history'\)/);
});

test('formatHomeHeaderUnreadBadge formats positive counts, caps at 99+, and hides zero/invalid', () => {
  assert.equal(formatHomeHeaderUnreadBadge(0), null);
  assert.equal(formatHomeHeaderUnreadBadge(-3), null);
  assert.equal(formatHomeHeaderUnreadBadge(Number.NaN), null);
  assert.equal(formatHomeHeaderUnreadBadge(1), '1');
  assert.equal(formatHomeHeaderUnreadBadge(42), '42');
  assert.equal(formatHomeHeaderUnreadBadge(99), '99');
  assert.equal(formatHomeHeaderUnreadBadge(100), '99+');
  assert.equal(formatHomeHeaderUnreadBadge(999), '99+');
});
