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

  // An unfocused background SearchScreen returning `false` must NOT swallow a pending
  // request meant for a newly pushed `/tab-search` screen mounting afterwards
  let backgroundPendingId = null;
  let pushedFocusCount = 0;
  const unsubBackground = bus.subscribeSearchFocusRequest((requestId) => {
    backgroundPendingId = requestId;
    return false;
  });
  bus.emitSearchFocusRequest();
  assert.notEqual(backgroundPendingId, null);

  const unsubPushed = bus.subscribeSearchFocusRequest(() => {
    pushedFocusCount += 1;
    return true;
  });
  assert.equal(pushedFocusCount, 1);
  // Background screen cannot re-consume the request already claimed by `/tab-search`
  assert.equal(bus.consumePendingSearchFocusRequest(backgroundPendingId), false);
  unsubPushed();
  unsubBackground();
});

test('search focus version and placement helpers handle Android, iOS < 26.1, iOS 26.1+, and /tab-search push', () => {
  const {
    supportsNativeSearchTabAutoFocus,
    shouldManualFocusSearchBar,
    shouldFocusSearchOnOpenTarget,
    shouldUseInlineIosSearchBar,
  } = loadTsModule('src/utils/searchFocusEvent.ts');

  assert.equal(supportsNativeSearchTabAutoFocus('ios', '18.5'), false);
  assert.equal(supportsNativeSearchTabAutoFocus('ios', '26.0'), false);
  assert.equal(supportsNativeSearchTabAutoFocus('ios', '26.1'), true);
  assert.equal(supportsNativeSearchTabAutoFocus('ios', '26.4'), true);
  assert.equal(supportsNativeSearchTabAutoFocus('ios', '27.0'), true);
  assert.equal(supportsNativeSearchTabAutoFocus('android', 34), false);

  assert.equal(shouldManualFocusSearchBar('android', 34), true);
  assert.equal(shouldManualFocusSearchBar('android', undefined), true);
  assert.equal(shouldManualFocusSearchBar('ios', '16.4'), true);
  assert.equal(shouldManualFocusSearchBar('ios', '17.6.1'), true);
  assert.equal(shouldManualFocusSearchBar('ios', '18.5'), true);
  assert.equal(shouldManualFocusSearchBar('ios', '26.0'), true);
  assert.equal(shouldManualFocusSearchBar('ios', '26.1'), false);
  assert.equal(shouldManualFocusSearchBar('ios', '27.0'), false);
  assert.equal(shouldManualFocusSearchBar('web', '18.0'), false);

  // Programmatic `openTabTarget('search')` (e.g. header search button) always requests focus
  // for both `push` (`/tab-search`) and `navigate` (`/search`, even on iOS 26.1+ where
  // programmatic `selectedTab` assignment doesn't trigger user-tap `UISearchTab` activation)
  assert.equal(shouldFocusSearchOnOpenTarget('push', 'ios', '26.1'), true);
  assert.equal(shouldFocusSearchOnOpenTarget('push', 'ios', '18.5'), true);
  assert.equal(shouldFocusSearchOnOpenTarget('push', 'android', 34), true);
  assert.equal(shouldFocusSearchOnOpenTarget('navigate', 'ios', '26.1'), true);
  assert.equal(shouldFocusSearchOnOpenTarget('navigate', 'ios', '26.0'), true);
  assert.equal(shouldFocusSearchOnOpenTarget('navigate', 'ios', '18.5'), true);
  assert.equal(shouldFocusSearchOnOpenTarget('navigate', 'android', 34), true);
  assert.equal(shouldFocusSearchOnOpenTarget('navigate', 'web', ''), false);

  // Persistent inline iOS search bar is used on pushed `/tab-search` (so the search field is
  // permanently visible from frame 0 on every push) and on iOS < 26.1, while iOS 26.1+ `(search)`
  // tab preserves native Liquid Glass Stack.SearchBar
  assert.equal(
    shouldUseInlineIosSearchBar({
      os: 'ios',
      version: '26.2',
      isFallbackPushScreen: false,
    }),
    false,
  );
  assert.equal(
    shouldUseInlineIosSearchBar({
      os: 'ios',
      version: '26.2',
      isFallbackPushScreen: true,
    }),
    true,
  );
  assert.equal(
    shouldUseInlineIosSearchBar({
      os: 'ios',
      version: '26.0',
      isFallbackPushScreen: false,
    }),
    true,
  );
  assert.equal(
    shouldUseInlineIosSearchBar({
      os: 'ios',
      version: '18.5',
      isFallbackPushScreen: false,
    }),
    true,
  );
  assert.equal(
    shouldUseInlineIosSearchBar({
      os: 'android',
      version: 34,
      isFallbackPushScreen: true,
    }),
    false,
  );
});

test('Android and legacy iOS search entry points trigger search focus while keeping iOS 26.1+ tab untouched', () => {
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
  const androidHeaderSrc = readFileSync(
    path.join(ROOT_DIR, 'src/components/SearchHeaderBar.android.tsx'),
    'utf8',
  );
  const defaultHeaderSrc = readFileSync(
    path.join(ROOT_DIR, 'src/components/SearchHeaderBar.tsx'),
    'utf8',
  );
  const tabStackLayoutSrc = readFileSync(
    path.join(ROOT_DIR, 'src/components/TabStackLayout.tsx'),
    'utf8',
  );

  // NativeTabs binds tabPress listener via shouldManualFocusSearchBar (Android & iOS < 26.1)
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

  // Programmatic search entry (e.g. header action) uses shouldFocusSearchOnOpenTarget
  // so pushing `/tab-search` focuses even on iOS 26.1+ when bottom search tab is hidden
  assert.match(
    tabBarNavigationSrc,
    /target === 'search' &&[\s\S]*?shouldFocusSearchOnOpenTarget\(resolved\.action, Platform\.OS, Platform\.Version\)[\s\S]*?emitSearchFocusRequest\(\)/,
  );

  const tabSearchRouteSrc = readFileSync(
    path.join(
      ROOT_DIR,
      'src/app/(drawer)/(tabs)/(home,nodes,notifications,me,search,settings)/tab-search.tsx',
    ),
    'utf8',
  );
  const searchTabRouteSrc = readFileSync(
    path.join(ROOT_DIR, 'src/app/(drawer)/(tabs)/(search)/search.tsx'),
    'utf8',
  );

  // Explicit mode="tab" vs mode="push" splits tab vs pushed fallback lifecycle without useSegments()
  assert.match(searchTabRouteSrc, /<SearchScreen mode="tab" \/>/);
  assert.match(tabSearchRouteSrc, /<SearchScreen mode="push" \/>/);
  assert.doesNotMatch(searchScreenSrc, /useSegments/);

  // SearchScreen uses Android-isolated compact SearchHeaderBar (eliminating AppCompat Toolbar's
  // 72dp startWithNavigation gap next to the back button) while keeping iOS Stack.SearchBar intact
  assert.match(defaultHeaderSrc, /return null;/);
  assert.match(androidHeaderSrc, /rowWithBack[\s\S]*?gap: 2/);
  assert.match(
    tabStackLayoutSrc,
    /name="tab-search"[\s\S]*?Platform\.OS === 'android' \? \{ headerShown: false \} : null/,
  );

  // iOS renders a permanently visible inline TextInput search bar on `/tab-search` and iOS < 26.1,
  // serves search history synchronously from memory cache, staggers push keyboard focus past frame 0,
  // and skips scheduleTabBarScrollSync when pushed
  assert.match(searchScreenSrc, /shouldUseInlineIosSearchBar\(/);
  assert.match(searchScreenSrc, /getCachedSearchHistory\(accountKey\)/);
  assert.match(searchScreenSrc, /PUSH_INITIAL_FOCUS_DELAY_MS = 64/);
  assert.match(searchScreenSrc, /if \(isFallbackPushScreen \|\| !isFocused\) return;/);
  assert.match(searchScreenSrc, /subscribeSearchFocusRequest/);
  assert.match(searchScreenSrc, /requestAnimationFrame\(/);
  assert.match(searchScreenSrc, /inlineSearchInputRef\.current\?\.focus\(\)/);
  assert.match(searchScreenSrc, /searchBarRef\.current\?\.focus\(\)/);
  assert.match(searchScreenSrc, /onFocus=\{handleSearchBarFocus\}/);
  assert.match(searchScreenSrc, /Keyboard\.addListener\('keyboardDidShow'/);
  assert.doesNotMatch(searchScreenSrc, /['"]keyboardWillShow['"]/);
});

test('searchHistoryCache parses, deduplicates, caches synchronously in memory, and isolates accounts', () => {
  const fullPath = path.join(ROOT_DIR, 'src/utils/searchHistoryCache.ts');
  const { outputText } = ts.transpileModule(readFileSync(fullPath, 'utf8'), {
    fileName: fullPath,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  });
  const fakeStorage = new Map();
  const mod = { exports: {} };
  const fn = new Function('require', 'exports', 'module', outputText);
  fn(
    (name) => {
      if (name === '@/store/storage') {
        return {
          STORAGE_KEYS: { SEARCH_HISTORY: 'v2ex_search_history' },
          getScopedPrefItem: async (k, scope) => fakeStorage.get(`${k}::${scope}`) ?? null,
          setScopedPrefItem: async (k, scope, val) => {
            fakeStorage.set(`${k}::${scope}`, val);
          },
        };
      }
      throw new Error(`Unexpected require("${name}")`);
    },
    mod.exports,
    mod,
  );
  const cache = mod.exports;

  assert.deepEqual(cache.parseSearchHistoryRaw('[" react ", "expo", "react", "", 42]'), [
    'react',
    'expo',
  ]);
  assert.deepEqual(cache.parseSearchHistoryRaw('invalid-json'), []);
  assert.equal(cache.getCachedSearchHistory('alice'), null);

  cache.persistSearchHistory('alice', ['  v2ex ', 'swift']);
  assert.deepEqual(cache.getCachedSearchHistory('alice'), ['v2ex', 'swift']);
  assert.equal(cache.getCachedSearchHistory('bob'), null);
});
