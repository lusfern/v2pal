import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { test } from 'node:test';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');

function readRepoFile(relativePath) {
  return readFileSync(path.join(REPO_ROOT, relativePath), 'utf8');
}

test('FeedTabPanel isolates foreground feed check re-renders and stabilizes list props', () => {
  const source = readRepoFile('src/components/FeedTabPanel.tsx');

  assert.match(
    source,
    /const FeedPendingUpdateHost = React\.memo\(/,
    'FeedTabPanel should isolate useForegroundFeedCheck into a memoized FeedPendingUpdateHost',
  );
  assert.match(
    source,
    /export const FeedTabPanel = React\.memo\(/,
    'FeedTabPanel should be wrapped with React.memo',
  );

  const mainPanelMatch = source.match(
    /export const FeedTabPanel = React\.memo\([\s\S]*$/,
  );
  assert.ok(mainPanelMatch, 'FeedTabPanel body should exist');
  assert.doesNotMatch(
    mainPanelMatch[0],
    /\buseForegroundFeedCheck\(/,
    'FeedTabPanel main component must not directly subscribe to useForegroundFeedCheck/useIsTabFocused',
  );
  assert.match(
    source,
    /keyExtractor=\{topicKeyExtractor\}/,
    'TabLegendList should use a stable module-level keyExtractor',
  );
  assert.match(
    source,
    /renderItem=\{renderTopicItem\}/,
    'TabLegendList should use a memoized renderItem callback',
  );
  assert.match(
    source,
    /onEndReached=\{handleEndReached\}/,
    'TabLegendList should use a memoized onEndReached callback',
  );
});

test('HotTopicsHeader memoizes carousel cards and dots and avoids 500ms polling intervals', () => {
  const source = readRepoFile('src/components/HotTopicsHeader.tsx');

  assert.match(
    source,
    /const HotTopicCard = React\.memo\(/,
    'HotTopicCard should be wrapped with React.memo',
  );
  assert.match(
    source,
    /const PaginationDot = React\.memo\(/,
    'PaginationDot should be wrapped with React.memo',
  );
  assert.doesNotMatch(
    source,
    /\bsetInterval\(/,
    'HotTopicsHeader should schedule single-shot setTimeout instead of polling with setInterval',
  );
});

test('Drawer defers cold-start mount and scopes balance subscription to open state', () => {
  const drawerLayoutSource = readRepoFile('src/app/(drawer)/_layout.tsx');
  const drawerContentSource = readRepoFile('src/components/AppDrawerContent.tsx');

  assert.match(
    drawerLayoutSource,
    /const DeferredDrawerContent = React\.memo\(/,
    'DrawerLayout should defer initial heavy drawer mount',
  );
  assert.match(
    drawerLayoutSource,
    /drawerContent=\{renderDrawerContent\}/,
    'DrawerLayout should pass a memoized drawerContent callback',
  );
  assert.match(
    drawerContentSource,
    /useMyBalance\(isDrawerOpen\)/,
    'AppDrawerContent should only subscribe to balance polling while open',
  );
});

test('ModerationProvider isolates isSyncingRemote into a separate context', () => {
  const providerSource = readRepoFile('src/store/ModerationProvider.tsx');
  const screenSource = readRepoFile(
    'src/app/(drawer)/(tabs)/(home,nodes,notifications,me,search,settings)/moderation.tsx',
  );

  assert.match(
    providerSource,
    /const ModerationSyncStatusContext = createContext<boolean>\(false\);/,
    'ModerationProvider should isolate isSyncingRemote in ModerationSyncStatusContext',
  );
  assert.match(
    providerSource,
    /export function useModerationSyncStatus\(\)/,
    'ModerationProvider should export useModerationSyncStatus',
  );
  assert.match(
    screenSource,
    /useModerationSyncStatus\(\)/,
    'ModerationScreen should read isSyncingRemote from useModerationSyncStatus',
  );
});

test('HomeTabsProvider batch-reads tabs and default tab in one scoped multiGet', () => {
  const source = readRepoFile('src/store/HomeTabsProvider.tsx');

  assert.match(
    source,
    /getScopedPrefItems\(\s*\[STORAGE_KEYS\.HOME_TABS,\s*STORAGE_KEYS\.HOME_DEFAULT_TAB\],\s*accountKey,?\s*\)/,
    'HomeTabsProvider should batch-read HOME_TABS and HOME_DEFAULT_TAB via getScopedPrefItems',
  );
});

test('getScopedPrefItems performs a single multiGet with guest legacy fallback and user isolation', async () => {
  const mockStore = new Map([
    ['v2ex_home_tabs::guest', '["guest-tabs"]'],
    ['v2ex_home_default_tab', 'legacy-default'],
    ['v2ex_home_tabs', '["legacy-tabs"]'],
    ['v2ex_home_tabs::user:alice', '["alice-tabs"]'],
  ]);
  const multiGetCalls = [];

  registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === '@react-native-async-storage/async-storage') {
        return { shortCircuit: true, url: 'mock://async-storage' };
      }
      if (specifier === 'expo-secure-store') {
        return { shortCircuit: true, url: 'mock://secure-store' };
      }
      if (specifier === 'react-native') {
        return { shortCircuit: true, url: 'mock://react-native' };
      }
      if (specifier === './cloudEvents') {
        return { shortCircuit: true, url: 'mock://cloud-events' };
      }
      return nextResolve(specifier, context);
    },
    load(url, context, nextLoad) {
      if (url === 'mock://async-storage') {
        return {
          shortCircuit: true,
          format: 'module',
          source: `
            export default {
              async multiGet(keys) {
                globalThis.__mockMultiGetCalls.push(keys);
                return keys.map((k) => [k, globalThis.__mockStore.get(k) ?? null]);
              },
              async getItem(k) {
                return globalThis.__mockStore.get(k) ?? null;
              },
            };
          `,
        };
      }
      if (url === 'mock://secure-store') {
        return {
          shortCircuit: true,
          format: 'module',
          source: `export async function getItemAsync() { return null; } export async function setItemAsync() {} export async function deleteItemAsync() {}`,
        };
      }
      if (url === 'mock://react-native') {
        return {
          shortCircuit: true,
          format: 'module',
          source: `export const Platform = { OS: 'ios' };`,
        };
      }
      if (url === 'mock://cloud-events') {
        return {
          shortCircuit: true,
          format: 'module',
          source: `export const cloudEvents = {};`,
        };
      }
      return nextLoad(url, context);
    },
  });

  globalThis.__mockStore = mockStore;
  globalThis.__mockMultiGetCalls = multiGetCalls;

  const { getScopedPrefItems, STORAGE_KEYS } = await import('../src/store/storage.ts');

  const guestPrefs = await getScopedPrefItems(
    [STORAGE_KEYS.HOME_TABS, STORAGE_KEYS.HOME_DEFAULT_TAB],
    'guest',
  );
  assert.equal(multiGetCalls.length, 1);
  assert.equal(guestPrefs.get(STORAGE_KEYS.HOME_TABS), '["guest-tabs"]');
  assert.equal(guestPrefs.get(STORAGE_KEYS.HOME_DEFAULT_TAB), 'legacy-default');

  const alicePrefs = await getScopedPrefItems(
    [STORAGE_KEYS.HOME_TABS, STORAGE_KEYS.HOME_DEFAULT_TAB],
    'user:alice',
  );
  assert.equal(multiGetCalls.length, 2);
  assert.equal(alicePrefs.get(STORAGE_KEYS.HOME_TABS), '["alice-tabs"]');
  assert.equal(
    alicePrefs.get(STORAGE_KEYS.HOME_DEFAULT_TAB),
    null,
    'non-guest account must not fall back to legacy unscoped key',
  );

  const emptyPrefs = await getScopedPrefItems([], 'guest');
  assert.equal(emptyPrefs.size, 0);
  assert.equal(multiGetCalls.length, 2);
});
