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

test('Android search tab press triggers search focus while keeping iOS untouched', () => {
  const tabsLayoutSrc = readFileSync(
    path.join(ROOT_DIR, 'src/app/(drawer)/(tabs)/_layout.tsx'),
    'utf8',
  );
  const splitTabBarSrc = readFileSync(
    path.join(ROOT_DIR, 'src/components/SplitTabBar.android.tsx'),
    'utf8',
  );
  const searchScreenSrc = readFileSync(
    path.join(ROOT_DIR, 'src/app/(drawer)/(tabs)/(search)/search.tsx'),
    'utf8',
  );

  // NativeTabs binds tabPress listener only on Android
  assert.match(
    tabsLayoutSrc,
    /name="\(search\)"[\s\S]*?Platform\.OS === 'android'[\s\S]*?tabPress:[\s\S]*?emitSearchFocusRequest\(\)/,
  );

  // Android SplitTabBar also emits search focus request when tapping search
  assert.match(splitTabBarSrc, /if \(key === 'search'\)[\s\S]*?emitSearchFocusRequest\(\)/);

  // SearchScreen enables autoFocus only on Android and guards focus effect to Android
  assert.match(searchScreenSrc, /autoFocus=\{Platform\.OS === 'android'\}/);
  assert.match(searchScreenSrc, /subscribeSearchFocusRequest/);
  assert.match(searchScreenSrc, /searchBarRef\.current\?\.focus\(\)/);
});
