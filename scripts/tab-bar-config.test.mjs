import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const ROOT = process.cwd();

function loadTsModule(relPath) {
  const fullPath = path.join(ROOT, relPath);
  const source = fs.readFileSync(fullPath, 'utf8');
  const transpiled = ts.transpileModule(source, {
    fileName: fullPath,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  });

  const module = { exports: {} };
  const fn = new Function('require', 'module', 'exports', transpiled.outputText);
  fn(require, module, module.exports);
  return module.exports;
}

const {
  DEFAULT_TAB_BAR_ITEMS,
  isFallbackTabPathname,
  MAX_TAB_BAR_ITEMS,
  formatTabBarItemsSummary,
  isDefaultTabBarItems,
  isSearchTabPositionLocked,
  normalizeTabBarItems,
  parseTabBarItems,
  reorderTabBarItems,
  resolveTabNavigationTarget,
  serializeTabBarItems,
  toggleTabBarItem,
} = loadTsModule('src/utils/tabBarConfig.ts');

test('default tab bar items match the 5 core tabs', () => {
  assert.deepEqual(DEFAULT_TAB_BAR_ITEMS, ['home', 'nodes', 'notifications', 'me', 'search']);
  assert.equal(MAX_TAB_BAR_ITEMS, 5);
  assert.equal(isDefaultTabBarItems(DEFAULT_TAB_BAR_ITEMS), true);
  assert.equal(formatTabBarItemsSummary(DEFAULT_TAB_BAR_ITEMS), '默认');
});

test('normalizeTabBarItems keeps home, deduplicates, filters invalid ids, and caps at 5', () => {
  assert.deepEqual(normalizeTabBarItems(null), ['home', 'nodes', 'notifications', 'me', 'search']);
  assert.deepEqual(normalizeTabBarItems([]), ['home']);
  assert.deepEqual(normalizeTabBarItems(['nodes', 'settings', 'nodes', 'unknown']), [
    'home',
    'nodes',
    'settings',
  ]);
  assert.deepEqual(
    normalizeTabBarItems(['nodes', 'notifications', 'me', 'search', 'settings', 'home']),
    ['nodes', 'notifications', 'me', 'search', 'home'],
  );
  assert.deepEqual(
    normalizeTabBarItems(['home', 'nodes', 'notifications', 'me', 'search', 'settings']),
    ['home', 'nodes', 'notifications', 'me', 'search'],
  );
});

test('pinSearchLast pins search to the end on iOS while allowing free order on Android', () => {
  assert.equal(isSearchTabPositionLocked('ios'), true);
  assert.equal(isSearchTabPositionLocked('android'), false);

  assert.deepEqual(
    normalizeTabBarItems(['search', 'home', 'settings'], { pinSearchLast: true }),
    ['home', 'settings', 'search'],
  );
  assert.deepEqual(
    normalizeTabBarItems(['search', 'home', 'settings'], { pinSearchLast: false }),
    ['search', 'home', 'settings'],
  );
});

test('parseTabBarItems and serializeTabBarItems round-trip valid values and handle malformed input', () => {
  assert.deepEqual(parseTabBarItems(null), ['home', 'nodes', 'notifications', 'me', 'search']);
  assert.deepEqual(parseTabBarItems(''), ['home', 'nodes', 'notifications', 'me', 'search']);
  assert.deepEqual(parseTabBarItems('{bad json'), [
    'home',
    'nodes',
    'notifications',
    'me',
    'search',
  ]);
  assert.deepEqual(parseTabBarItems('[]'), ['home']);

  const serialized = serializeTabBarItems(['home', 'settings', 'me']);
  assert.deepEqual(parseTabBarItems(serialized), ['home', 'settings', 'me']);
});

test('toggleTabBarItem enforces locked home tab and 5-item cap', () => {
  const locked = toggleTabBarItem(['home', 'nodes'], 'home');
  assert.equal(locked.blockedByLock, true);
  assert.equal(locked.reachedLimit, false);
  assert.deepEqual(locked.next, ['home', 'nodes']);

  const capped = toggleTabBarItem(DEFAULT_TAB_BAR_ITEMS, 'settings');
  assert.equal(capped.reachedLimit, true);
  assert.equal(capped.blockedByLock, false);
  assert.deepEqual(capped.next, ['home', 'nodes', 'notifications', 'me', 'search']);

  const hidden = toggleTabBarItem(DEFAULT_TAB_BAR_ITEMS, 'search');
  assert.equal(hidden.reachedLimit, false);
  assert.deepEqual(hidden.next, ['home', 'nodes', 'notifications', 'me']);

  const addedSettings = toggleTabBarItem(hidden.next, 'settings');
  assert.equal(addedSettings.reachedLimit, false);
  assert.deepEqual(addedSettings.next, ['home', 'nodes', 'notifications', 'me', 'settings']);
  assert.equal(formatTabBarItemsSummary(addedSettings.next), '首页、节点、消息、我的、设置');
});

test('reorderTabBarItems sorts by drag target slots and respects pinSearchLast', () => {
  assert.deepEqual(
    reorderTabBarItems(['home', 'nodes', 'settings'], {
      home: 2,
      nodes: 0,
      settings: 1,
    }),
    ['nodes', 'settings', 'home'],
  );
  assert.deepEqual(
    reorderTabBarItems(
      ['home', 'nodes', 'search'],
      { home: 1, nodes: 2, search: 0 },
      { pinSearchLast: true },
    ),
    ['home', 'nodes', 'search'],
  );
});

test('resolveTabNavigationTarget navigates to visible tabs and pushes fallback routes when hidden', () => {
  const visibleTabs = ['home', 'settings'];

  assert.deepEqual(resolveTabNavigationTarget('home', visibleTabs), {
    action: 'navigate',
    href: '/',
  });
  assert.deepEqual(resolveTabNavigationTarget('settings', visibleTabs), {
    action: 'navigate',
    href: '/settings-tab',
  });
  assert.deepEqual(resolveTabNavigationTarget('nodes', visibleTabs), {
    action: 'push',
    href: '/tab-nodes',
  });
  assert.deepEqual(resolveTabNavigationTarget('notifications', visibleTabs), {
    action: 'push',
    href: '/tab-notifications',
  });
  assert.deepEqual(resolveTabNavigationTarget('me', visibleTabs), {
    action: 'push',
    href: '/tab-me',
  });
  assert.deepEqual(resolveTabNavigationTarget('search', visibleTabs), {
    action: 'push',
    href: '/tab-search',
  });

  assert.deepEqual(resolveTabNavigationTarget('settings', DEFAULT_TAB_BAR_ITEMS), {
    action: 'push',
    href: '/settings',
  });
  assert.deepEqual(resolveTabNavigationTarget('notifications', DEFAULT_TAB_BAR_ITEMS), {
    action: 'navigate',
    href: '/notifications',
  });
});

test('tab bar customization is wired across storage, ThemeProvider, iCloud sync, tabs, split bar, and routes', () => {
  const storageSrc = fs.readFileSync(path.join(ROOT, 'src/store/storage.ts'), 'utf8');
  const themeSrc = fs.readFileSync(path.join(ROOT, 'src/theme/ThemeProvider.tsx'), 'utf8');
  const cloudSyncSrc = fs.readFileSync(path.join(ROOT, 'src/services/cloud/sync.ios.ts'), 'utf8');
  const rootLayoutSrc = fs.readFileSync(path.join(ROOT, 'src/app/_layout.tsx'), 'utf8');
  const tabsLayoutSrc = fs.readFileSync(
    path.join(ROOT, 'src/app/(drawer)/(tabs)/_layout.tsx'),
    'utf8',
  );
  const drawerLayoutSrc = fs.readFileSync(path.join(ROOT, 'src/app/(drawer)/_layout.tsx'), 'utf8');
  const splitBarSrc = fs.readFileSync(
    path.join(ROOT, 'src/components/SplitTabBar.android.tsx'),
    'utf8',
  );
  const settingsSrc = fs.readFileSync(path.join(ROOT, 'src/screens/SettingsScreen.tsx'), 'utf8');
  const editTabBarSrc = fs.readFileSync(path.join(ROOT, 'src/app/edit-tab-bar.tsx'), 'utf8');
  const notificationHandlerSrc = fs.readFileSync(
    path.join(ROOT, 'src/services/notifications/useNotificationResponseHandler.ts'),
    'utf8',
  );

  assert.match(storageSrc, /TAB_BAR_ITEMS:\s*'v2ex_tab_bar_items_v1'/);
  assert.match(themeSrc, /STORAGE_KEYS\.TAB_BAR_ITEMS/);
  assert.match(themeSrc, /setRuntimeTabBarItems/);
  assert.match(cloudSyncSrc, /K\.TAB_BAR_ITEMS/);
  assert.match(rootLayoutSrc, /name="edit-tab-bar"/);
  assert.match(tabsLayoutSrc, /tabBarItems\.map\(renderTrigger\)/);
  assert.match(tabsLayoutSrc, /'settings-tab'/);
  assert.match(drawerLayoutSrc, /'\/settings-tab'/);
  assert.match(splitBarSrc, /tabBarItems\.map/);
  assert.match(settingsSrc, /title="底部导航栏"/);
  assert.match(settingsSrc, /router\.push\('\/edit-tab-bar'\)/);
  assert.match(editTabBarSrc, /accessibilityLabel="底部导航栏预览"/);
  assert.match(notificationHandlerSrc, /openTabTarget\('notifications'\)/);
  assert.match(tabsLayoutSrc, /unstable_settings\s*=\s*\{\s*anchor:\s*'\(home\)'/);
});

test('foreground notification sync recognizes both (notifications) tab and /tab-notifications fallback route, and fallback push skips duplicate self-pushes', () => {
  const fgSyncSrc = fs.readFileSync(
    path.join(ROOT, 'src/hooks/useForegroundNotificationSync.ts'),
    'utf8',
  );
  const navSrc = fs.readFileSync(path.join(ROOT, 'src/utils/tabBarNavigation.ts'), 'utf8');
  const rootLayoutSrc = fs.readFileSync(path.join(ROOT, 'src/app/_layout.tsx'), 'utf8');

  assert.match(fgSyncSrc, /segments\[3\]\s*===\s*'tab-notifications'/);
  assert.match(navSrc, /shouldSkipFallbackPush\(resolved\.href,\s*runtimeCurrentPathname\)/);
  assert.match(
    navSrc,
    /isFallbackTabPathname\(runtimeCurrentPathname\)\s*&&\s*router\.canGoBack\(\)[\s\S]*?router\.back\(\)/,
  );
  assert.match(rootLayoutSrc, /setRuntimeCurrentPathname\(pathname\)/);
});

test('isFallbackTabPathname matches only pushed fallback tab routes (ignoring trailing slashes)', () => {
  assert.equal(isFallbackTabPathname('/tab-nodes'), true);
  assert.equal(isFallbackTabPathname('/tab-notifications'), true);
  assert.equal(isFallbackTabPathname('/tab-me'), true);
  assert.equal(isFallbackTabPathname('/tab-search'), true);
  assert.equal(isFallbackTabPathname('/settings'), true);
  assert.equal(isFallbackTabPathname('/tab-search/'), true);

  assert.equal(isFallbackTabPathname('/'), false);
  assert.equal(isFallbackTabPathname('/nodes'), false);
  assert.equal(isFallbackTabPathname('/notifications'), false);
  assert.equal(isFallbackTabPathname('/me'), false);
  assert.equal(isFallbackTabPathname('/search'), false);
  assert.equal(isFallbackTabPathname('/settings-tab'), false);
  assert.equal(isFallbackTabPathname('/topic/123'), false);
  assert.equal(isFallbackTabPathname(null), false);
  assert.equal(isFallbackTabPathname(''), false);
});
