import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import ts from 'typescript';

const ROOT_DIR = path.resolve(new URL('..', import.meta.url).pathname);

function loadTsModule(relativePath) {
  const fullPath = path.join(ROOT_DIR, relativePath);
  const { outputText } = ts.transpileModule(readFileSync(fullPath, 'utf8'), {
    fileName: fullPath,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  });
  const mod = { exports: {} };
  const fn = new Function('require', 'exports', 'module', outputText);
  fn(
    (name) => {
      throw new Error(`Unexpected require("${name}") in ${relativePath}`);
    },
    mod.exports,
    mod,
  );
  return mod.exports;
}

test('searchFocusEvent queues pending focus before mount and delivers live events after mount', () => {
  const bus = loadTsModule('src/utils/searchFocusEvent.ts');
  let count = 0;

  // Emitted before SearchScreen mounts (first tap on Search tab)
  bus.emitSearchFocusRequest();

  const unsubscribe = bus.subscribeSearchFocusRequest(() => {
    count += 1;
  });
  assert.equal(count, 1);

  // Subsequent taps deliver immediately
  bus.emitSearchFocusRequest();
  assert.equal(count, 2);

  // Unsubscribe stops delivery
  unsubscribe();
  bus.emitSearchFocusRequest();
  assert.equal(count, 2);

  // A new subscriber picks up the queued request once
  let secondCount = 0;
  const unsubscribeSecond = bus.subscribeSearchFocusRequest(() => {
    secondCount += 1;
  });
  assert.equal(secondCount, 1);
  unsubscribeSecond();
});

test('shouldManualFocusSearchBar enables manual focus on Android and iOS < 26 only', () => {
  const { shouldManualFocusSearchBar } = loadTsModule('src/utils/searchFocusEvent.ts');

  assert.equal(shouldManualFocusSearchBar('android', 34), true);
  assert.equal(shouldManualFocusSearchBar('android', undefined), true);
  assert.equal(shouldManualFocusSearchBar('ios', '16.4'), true);
  assert.equal(shouldManualFocusSearchBar('ios', '17.6.1'), true);
  assert.equal(shouldManualFocusSearchBar('ios', '18.5'), true);
  assert.equal(shouldManualFocusSearchBar('ios', 18), true);
  assert.equal(shouldManualFocusSearchBar('ios', '26.0'), false);
  assert.equal(shouldManualFocusSearchBar('ios', '26.1'), false);
  assert.equal(shouldManualFocusSearchBar('ios', 26), false);
  assert.equal(shouldManualFocusSearchBar('ios', 27), false);
  assert.equal(shouldManualFocusSearchBar('ios', undefined), false);
  assert.equal(shouldManualFocusSearchBar('web', '18.0'), false);
});

test('Android and legacy iOS search entry points trigger search focus while keeping iOS 26+ untouched', () => {
  const tabsLayoutSrc = readFileSync(
    path.join(ROOT_DIR, 'src/app/(drawer)/(tabs)/_layout.tsx'),
    'utf8',
  );
  const splitTabBarSrc = readFileSync(
    path.join(ROOT_DIR, 'src/components/SplitTabBar.android.tsx'),
    'utf8',
  );
  const tabBarNavigationSrc = readFileSync(
    path.join(ROOT_DIR, 'src/utils/tabBarNavigation.ts'),
    'utf8',
  );
  const searchScreenSrc = readFileSync(
    path.join(ROOT_DIR, 'src/screens/SearchScreen.tsx'),
    'utf8',
  );

  // NativeTabs binds tabPress listener via shouldManualFocusSearchBar (Android & iOS < 26)
  assert.match(
    tabsLayoutSrc,
    /SHOULD_MANUAL_FOCUS_SEARCH = shouldManualFocusSearchBar\(Platform\.OS, Platform\.Version\)/,
  );
  assert.match(
    tabsLayoutSrc,
    /name="\(search\)"[\s\S]*?SHOULD_MANUAL_FOCUS_SEARCH[\s\S]*?tabPress:[\s\S]*?emitSearchFocusRequest\(\)/,
  );

  // Android SplitTabBar also emits search focus request when tapping search
  assert.match(splitTabBarSrc, /if \(key === 'search'\)[\s\S]*?emitSearchFocusRequest\(\)/);

  // Programmatic search entry (e.g. header action) emits search focus on Android & iOS < 26
  assert.match(
    tabBarNavigationSrc,
    /target === 'search' && shouldManualFocusSearchBar\(Platform\.OS, Platform\.Version\)[\s\S]*?emitSearchFocusRequest\(\)/,
  );

  // SearchScreen uses shouldManualFocusSearchBar and retries once on iOS < 26 until onFocus fires
  assert.match(
    searchScreenSrc,
    /SHOULD_MANUAL_FOCUS_SEARCH = shouldManualFocusSearchBar\(Platform\.OS, Platform\.Version\)/,
  );
  assert.match(searchScreenSrc, /autoFocus=\{Platform\.OS === 'android'\}/);
  assert.match(searchScreenSrc, /subscribeSearchFocusRequest/);
  assert.match(searchScreenSrc, /searchBarRef\.current\?\.focus\(\)/);
  assert.match(searchScreenSrc, /onFocus=\{/);
});
