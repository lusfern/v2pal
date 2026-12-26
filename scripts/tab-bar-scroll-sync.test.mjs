// Run with node --test scripts/tab-bar-scroll-sync.test.mjs (Node 24).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { registerHooks } from 'node:module';
import { after, beforeEach, test } from 'node:test';

const platformState = {
  OS: 'ios',
  Version: '26.1',
};

let currentNativeModule = null;

const stubs = {
  'react-native': `
    export const Platform = {
      get OS() { return globalThis.__tabBarSyncTestPlatform.OS; },
      get Version() { return globalThis.__tabBarSyncTestPlatform.Version; },
    };
  `,
  expo: `
    export function requireOptionalNativeModule() {
      return new Proxy(
        {},
        {
          get(_target, prop) {
            return globalThis.__tabBarSyncTestGetNativeModule()?.[prop];
          },
        },
      );
    }
  `,
};

globalThis.__tabBarSyncTestPlatform = platformState;
globalThis.__tabBarSyncTestGetNativeModule = () => currentNativeModule;

const hooks = registerHooks({
  resolve(name, context, next) {
    if (Object.hasOwn(stubs, name)) {
      return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(stubs[name]) };
    }
    if (name === '../../modules/tab-bar-scroll-sync') {
      return {
        shortCircuit: true,
        url: new URL('../modules/tab-bar-scroll-sync/index.ts', import.meta.url).href,
      };
    }
    return next(name, context);
  },
});

const bridge = await import('../modules/tab-bar-scroll-sync/index.ts');
const syncUtil = await import('../src/utils/tabBarScrollSync.ts');
hooks.deregister();

const originalRAF = globalThis.requestAnimationFrame;
const originalCancelRAF = globalThis.cancelAnimationFrame;
const originalSetTimeout = globalThis.setTimeout;
const originalClearTimeout = globalThis.clearTimeout;

let nextTimerId = 1;
const activeFrames = new Map();
const activeTimers = new Map();

function resetFakeSchedulers() {
  activeFrames.clear();
  activeTimers.clear();
  nextTimerId = 1;
}

function flushAllFrames() {
  const entries = [...activeFrames.entries()];
  activeFrames.clear();
  for (const [, cb] of entries) {
    cb(0);
  }
}

function flushTimersUpTo(delayMs) {
  const entries = [...activeTimers.entries()]
    .filter(([, entry]) => entry.delay <= delayMs)
    .sort((a, b) => a[1].delay - b[1].delay || a[0] - b[0]);
  for (const [id, entry] of entries) {
    if (activeTimers.delete(id)) {
      entry.cb();
    }
  }
}

beforeEach(() => {
  platformState.OS = 'ios';
  platformState.Version = '26.1';
  currentNativeModule = null;
  resetFakeSchedulers();

  globalThis.requestAnimationFrame = (cb) => {
    const id = nextTimerId++;
    activeFrames.set(id, cb);
    return id;
  };
  globalThis.cancelAnimationFrame = (id) => {
    activeFrames.delete(id);
  };
  globalThis.setTimeout = (cb, delay = 0) => {
    const id = nextTimerId++;
    activeTimers.set(id, { cb, delay });
    return id;
  };
  globalThis.clearTimeout = (id) => {
    activeTimers.delete(id);
  };

  syncUtil.cancelPendingTabBarScrollSync();
});

after(() => {
  syncUtil.cancelPendingTabBarScrollSync();
  globalThis.requestAnimationFrame = originalRAF;
  globalThis.cancelAnimationFrame = originalCancelRAF;
  globalThis.setTimeout = originalSetTimeout;
  globalThis.clearTimeout = originalClearTimeout;
  delete globalThis.__tabBarSyncTestPlatform;
  delete globalThis.__tabBarSyncTestGetNativeModule;
});

test('supportsTabBarMinimize only enables on iOS 26+', () => {
  assert.equal(syncUtil.supportsTabBarMinimize('ios', '26.0'), true);
  assert.equal(syncUtil.supportsTabBarMinimize('ios', '26.1'), true);
  assert.equal(syncUtil.supportsTabBarMinimize('ios', 27), true);
  assert.equal(syncUtil.supportsTabBarMinimize('ios', '18.5'), false);
  assert.equal(syncUtil.supportsTabBarMinimize('android', 35), false);
  assert.equal(syncUtil.supportsTabBarMinimize('web', '26'), false);
});

test('isNodesListScrollMounted mirrors LegendList mount state including disk cache warmup transition', () => {
  // Unfocused / loading with no data -> LegendList not mounted
  assert.equal(
    syncUtil.isNodesListScrollMounted({
      isFavoritesCategory: false,
      hasWebSession: false,
      isFavoritesLoading: true,
      enrichedFavoriteCount: 0,
      hasFavoritesError: false,
      isNodesLoading: true,
      allNodesCount: 0,
      hasNodesError: false,
    }),
    false,
  );

  // Disk-cache warmup populates allNodesCount while unfocused, then focus flips on:
  // previously hadVisibleNodesRef flipped early while unfocused; now canSync transitions false -> true on focus.
  const canSyncWhileUnfocused = (isFocused, hasVisited, allNodesCount) => {
    const isNodesLoading = !hasVisited || allNodesCount === 0;
    return (
      isFocused &&
      syncUtil.isNodesListScrollMounted({
        isFavoritesCategory: false,
        hasWebSession: false,
        isFavoritesLoading: false,
        enrichedFavoriteCount: 0,
        hasFavoritesError: false,
        isNodesLoading,
        allNodesCount,
        hasNodesError: false,
      })
    );
  };
  assert.equal(canSyncWhileUnfocused(false, false, 300), false);
  assert.equal(canSyncWhileUnfocused(true, true, 300), true);

  // Loaded empty list still mounts LegendList (ListEmptyComponent)
  assert.equal(
    syncUtil.isNodesListScrollMounted({
      isFavoritesCategory: false,
      hasWebSession: false,
      isFavoritesLoading: false,
      enrichedFavoriteCount: 0,
      hasFavoritesError: false,
      isNodesLoading: false,
      allNodesCount: 0,
      hasNodesError: false,
    }),
    true,
  );

  // Nodes error with empty list renders EmptyState outside LegendList
  assert.equal(
    syncUtil.isNodesListScrollMounted({
      isFavoritesCategory: false,
      hasWebSession: false,
      isFavoritesLoading: false,
      enrichedFavoriteCount: 0,
      hasFavoritesError: false,
      isNodesLoading: false,
      allNodesCount: 0,
      hasNodesError: true,
    }),
    false,
  );

  // Favorites branch checks auth, loading, and errors before LegendList mounts
  assert.equal(
    syncUtil.isNodesListScrollMounted({
      isFavoritesCategory: true,
      hasWebSession: false,
      isFavoritesLoading: false,
      enrichedFavoriteCount: 0,
      hasFavoritesError: false,
      isNodesLoading: false,
      allNodesCount: 100,
      hasNodesError: false,
    }),
    false,
  );
  assert.equal(
    syncUtil.isNodesListScrollMounted({
      isFavoritesCategory: true,
      hasWebSession: true,
      isFavoritesLoading: true,
      enrichedFavoriteCount: 0,
      hasFavoritesError: false,
      isNodesLoading: false,
      allNodesCount: 100,
      hasNodesError: false,
    }),
    false,
  );
  assert.equal(
    syncUtil.isNodesListScrollMounted({
      isFavoritesCategory: true,
      hasWebSession: true,
      isFavoritesLoading: false,
      enrichedFavoriteCount: 0,
      hasFavoritesError: true,
      isNodesLoading: false,
      allNodesCount: 100,
      hasNodesError: false,
    }),
    false,
  );
  assert.equal(
    syncUtil.isNodesListScrollMounted({
      isFavoritesCategory: true,
      hasWebSession: true,
      isFavoritesLoading: false,
      enrichedFavoriteCount: 5,
      hasFavoritesError: false,
      isNodesLoading: false,
      allNodesCount: 100,
      hasNodesError: false,
    }),
    true,
  );
});

test('scheduleTabBarScrollSync schedules force on rAF and 180ms, passive on 400ms, and deduplicates bursts', () => {
  const calls = [];
  currentNativeModule = {
    syncActiveScrollView: () => calls.push('sync'),
    forceSyncActiveScrollView: () => calls.push('force'),
  };

  syncUtil.scheduleTabBarScrollSync();
  // Rapid second call should cancel the earlier rAF and timers
  syncUtil.scheduleTabBarScrollSync();

  assert.equal(activeFrames.size, 1);
  assert.equal(activeTimers.size, 2);

  flushAllFrames();
  assert.deepEqual(calls, ['force']);

  flushTimersUpTo(180);
  assert.deepEqual(calls, ['force', 'force']);

  flushTimersUpTo(400);
  assert.deepEqual(calls, ['force', 'force', 'sync']);
});

test('syncTabBarScrollView falls back to syncActiveScrollView when forceSyncActiveScrollView is absent', () => {
  const calls = [];
  currentNativeModule = {
    syncActiveScrollView: () => calls.push('sync'),
  };

  bridge.syncTabBarScrollView({ force: true });
  assert.deepEqual(calls, ['sync']);
});

test('scheduleTabBarScrollSync is a no-op on Android and iOS < 26', () => {
  const calls = [];
  currentNativeModule = {
    syncActiveScrollView: () => calls.push('sync'),
    forceSyncActiveScrollView: () => calls.push('force'),
  };

  platformState.OS = 'android';
  platformState.Version = 35;
  syncUtil.scheduleTabBarScrollSync();
  assert.equal(activeFrames.size, 0);
  assert.equal(activeTimers.size, 0);

  platformState.OS = 'ios';
  platformState.Version = '18.5';
  syncUtil.scheduleTabBarScrollSync();
  assert.equal(activeFrames.size, 0);
  assert.equal(activeTimers.size, 0);
  assert.deepEqual(calls, []);
});

test('TabBarScrollSyncModule.swift resolves UITab, clears previous tab, resets on rebind, and requires isScrollEnabled', () => {
  const swiftSource = fs.readFileSync(
    new URL('../modules/tab-bar-scroll-sync/ios/TabBarScrollSyncModule.swift', import.meta.url),
    'utf8',
  );

  assert.match(swiftSource, /RNSTabBarController/);
  assert.match(swiftSource, /HostingController/);
  assert.match(swiftSource, /tabBarController\.selectedTab\?\.viewController/);
  assert.match(swiftSource, /tabBarController\.selectedViewController/);
  assert.match(swiftSource, /previousTabVC\.setContentScrollView\(nil,\s*for:\s*\.bottom\)/);
  assert.match(swiftSource, /previousScreenVC\.setContentScrollView\(nil,\s*for:\s*\.bottom\)/);
  assert.match(swiftSource, /viewController\.contentScrollView\(for:\s*\.bottom\)\s*===\s*scrollView/);
  assert.match(swiftSource, /viewController\.setContentScrollView\(nil,\s*for:\s*\.bottom\)/);
  assert.match(
    swiftSource,
    /targetScrollView\.isTracking\s*\|\|\s*targetScrollView\.isDragging\s*\|\|\s*targetScrollView\.isDecelerating/,
  );
  assert.match(swiftSource, /scrollView\.isScrollEnabled/);
  assert.match(swiftSource, /Function\("forceSyncActiveScrollView"\)/);
});

test('TabBarScrollSyncModule.swift ignores detached RNSTabBarController orphans and resets state on controller swap', () => {
  const swiftSource = fs.readFileSync(
    new URL('../modules/tab-bar-scroll-sync/ios/TabBarScrollSyncModule.swift', import.meta.url),
    'utf8',
  );
  const tabsLayoutSource = fs.readFileSync(
    new URL('../src/app/(drawer)/(tabs)/_layout.tsx', import.meta.url),
    'utf8',
  );

  assert.match(swiftSource, /lastSyncedTabBarController:\s*UITabBarController\?/);
  assert.match(swiftSource, /lastSyncedTabBarController\s*!==\s*tabBarController/);
  assert.match(
    swiftSource,
    /controllers\.last\(where:\s*\{\s*isRNSTabBarController\(\$0\)\s*&&\s*isVisibleInWindow\(\$0,\s*window:\s*window\)/,
  );
  assert.match(swiftSource, /view\.window\s*===\s*window\s*&&\s*!view\.isHidden\s*&&\s*view\.alpha\s*>\s*0\.01/);
  assert.match(tabsLayoutSource, /const tabBarSignature = tabBarItems\.join\(','\)/);
  assert.match(tabsLayoutSource, /\[isTabsActive,\s*isTabBarHidden,\s*routeSignature,\s*tabBarSignature\]/);
});
