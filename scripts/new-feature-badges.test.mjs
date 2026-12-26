import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

function transpileTs(relPath) {
  const source = readFileSync(new URL(`../src/${relPath}`, import.meta.url), 'utf8');
  return ts.transpileModule(source, {
    fileName: relPath,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
}

function loadStateModule() {
  const outputText = transpileTs('utils/newFeatureBadgesState.ts');
  const exportsObj = {};
  new Function('exports', outputText)(exportsObj);
  return exportsObj;
}

function loadStoreModule(
  initialDisk = null,
  {
    appVersion = '1.13.0',
    isDev = false,
    updatesEnabled = true,
    isEmbeddedLaunch = true,
  } = {},
) {
  const stateMod = loadStateModule();
  const storage = new Map();
  if (initialDisk !== null) {
    storage.set('v2ex_seen_new_features_v1', initialDisk);
  }

  let pendingGetResolver = null;
  let holdNextGet = false;

  const asyncStorageMock = {
    getItem: (key) => {
      if (holdNextGet) {
        holdNextGet = false;
        return new Promise((resolve) => {
          pendingGetResolver = () => resolve(storage.get(key) ?? null);
        });
      }
      return Promise.resolve(storage.get(key) ?? null);
    },
    setItem: (key, value) => {
      storage.set(key, value);
      return Promise.resolve();
    },
    removeItem: (key) => {
      storage.delete(key);
      return Promise.resolve();
    },
  };

  const capturedSnapshots = [];
  const reactMock = {
    useEffect: (fn) => fn(),
    useSyncExternalStore: (_sub, getSnap) => {
      const value = getSnap();
      capturedSnapshots.push(value);
      return value;
    },
  };

  const imports = {
    '@react-native-async-storage/async-storage': { __esModule: true, default: asyncStorageMock },
    'expo-constants': { __esModule: true, default: { expoConfig: { version: appVersion } } },
    'expo-updates': { isEnabled: updatesEnabled, isEmbeddedLaunch },
    react: reactMock,
    '@/store/storage': { STORAGE_KEYS: { SEEN_NEW_FEATURES: 'v2ex_seen_new_features_v1' } },
    '@/utils/newFeatureBadgesState': stateMod,
  };

  const outputText = transpileTs('utils/newFeatureBadges.ts');
  const exportsObj = {};
  const moduleObj = { exports: exportsObj };
  new Function('require', 'exports', 'module', '__DEV__', outputText)(
    (id) => imports[id] ?? {},
    exportsObj,
    moduleObj,
    isDev,
  );

  return {
    store: moduleObj.exports,
    stateMod,
    storage,
    capturedSnapshots,
    holdNextGet() {
      holdNextGet = true;
    },
    releaseGet() {
      if (pendingGetResolver) {
        const fn = pendingGetResolver;
        pendingGetResolver = null;
        fn();
      }
    },
  };
}

test('parseSeenNewFeatures handles null, invalid JSON, non-arrays, and trims blanks', () => {
  const { parseSeenNewFeatures, serializeSeenNewFeatures } = loadStateModule();

  assert.deepEqual([...parseSeenNewFeatures(null)], []);
  assert.deepEqual([...parseSeenNewFeatures('not-json')], []);
  assert.deepEqual([...parseSeenNewFeatures('{"a":1}')], []);
  assert.deepEqual(
    [...parseSeenNewFeatures(JSON.stringify(['settings.tab_bar', '', '  ', 123, 'settings.tab_bar']))],
    ['settings.tab_bar'],
  );

  const serialized = serializeSeenNewFeatures(new Set(['a', 'b']));
  assert.deepEqual([...parseSeenNewFeatures(serialized)], ['a', 'b']);
});

test('isNewFeatureBadgeVisible enforces hydration, targetVersion 1.13.0, non-OTA, and seen state', () => {
  const {
    NEW_FEATURE_IDS,
    isNewFeatureBadgeVisible,
    hasAnyVisibleNewFeatureBadge,
    markNewFeatureSeenInSet,
  } = loadStateModule();

  const seen = new Set();
  const both = [NEW_FEATURE_IDS.SETTINGS_HOME_HEADER_ACTIONS, NEW_FEATURE_IDS.SETTINGS_TAB_BAR];
  const v113Embedded = { appVersion: '1.13.0', isOtaUpdate: false };
  const v113Ota = { appVersion: '1.13.0', isOtaUpdate: true };
  const v112Embedded = { appVersion: '1.12.0', isOtaUpdate: false };
  const v114Embedded = { appVersion: '1.14.0', isOtaUpdate: false };

  // Hidden before hydration to prevent flicker for returning users
  assert.equal(
    isNewFeatureBadgeVisible(NEW_FEATURE_IDS.SETTINGS_HOME_HEADER_ACTIONS, seen, false, v113Embedded),
    false,
  );
  assert.equal(hasAnyVisibleNewFeatureBadge(both, seen, false, v113Embedded), false);

  // Visible only on embedded 1.13.0
  assert.equal(
    isNewFeatureBadgeVisible(NEW_FEATURE_IDS.SETTINGS_HOME_HEADER_ACTIONS, seen, true, v113Embedded),
    true,
  );
  assert.equal(
    isNewFeatureBadgeVisible(NEW_FEATURE_IDS.SETTINGS_TAB_BAR, seen, true, v113Embedded),
    true,
  );
  assert.equal(hasAnyVisibleNewFeatureBadge(both, seen, true, v113Embedded), true);

  // Hidden on OTA update of 1.13.0 and on any other version (1.12.0, 1.14.0)
  assert.equal(
    isNewFeatureBadgeVisible(NEW_FEATURE_IDS.SETTINGS_HOME_HEADER_ACTIONS, seen, true, v113Ota),
    false,
  );
  assert.equal(hasAnyVisibleNewFeatureBadge(both, seen, true, v113Ota), false);
  assert.equal(
    isNewFeatureBadgeVisible(NEW_FEATURE_IDS.SETTINGS_TAB_BAR, seen, true, v112Embedded),
    false,
  );
  assert.equal(
    isNewFeatureBadgeVisible(NEW_FEATURE_IDS.SETTINGS_TAB_BAR, seen, true, v114Embedded),
    false,
  );

  // Marking seen is idempotent and hides only that feature
  assert.equal(markNewFeatureSeenInSet(seen, NEW_FEATURE_IDS.SETTINGS_HOME_HEADER_ACTIONS), true);
  assert.equal(markNewFeatureSeenInSet(seen, NEW_FEATURE_IDS.SETTINGS_HOME_HEADER_ACTIONS), false);

  assert.equal(
    isNewFeatureBadgeVisible(NEW_FEATURE_IDS.SETTINGS_HOME_HEADER_ACTIONS, seen, true, v113Embedded),
    false,
  );
  assert.equal(
    isNewFeatureBadgeVisible(NEW_FEATURE_IDS.SETTINGS_TAB_BAR, seen, true, v113Embedded),
    true,
  );
  assert.equal(hasAnyVisibleNewFeatureBadge(both, seen, true, v113Embedded), true);

  assert.equal(markNewFeatureSeenInSet(seen, NEW_FEATURE_IDS.SETTINGS_TAB_BAR), true);
  assert.equal(hasAnyVisibleNewFeatureBadge(both, seen, true, v113Embedded), false);
});

test('newFeatureBadges store persists seen features and merges pre-hydration marks', async () => {
  const { store, storage, holdNextGet, releaseGet } = loadStoreModule(
    JSON.stringify(['settings.tab_bar']),
    { appVersion: '1.13.0', isDev: false, updatesEnabled: true, isEmbeddedLaunch: true },
  );

  // Hold AsyncStorage.getItem so markNewFeatureSeen happens before hydration completes
  holdNextGet();
  store.markNewFeatureSeen(store.NEW_FEATURE_IDS.SETTINGS_HOME_HEADER_ACTIONS);
  releaseGet();
  await store.hydrateNewFeatureBadges();

  const saved = JSON.parse(storage.get('v2ex_seen_new_features_v1') ?? '[]');
  assert.ok(saved.includes('settings.home_header_actions'));
  assert.ok(saved.includes('settings.tab_bar'));

  // Both badges should now be hidden
  assert.equal(store.useNewFeatureBadge(store.NEW_FEATURE_IDS.SETTINGS_HOME_HEADER_ACTIONS), false);
  assert.equal(store.useNewFeatureBadge(store.NEW_FEATURE_IDS.SETTINGS_TAB_BAR), false);

  // Resetting makes both visible again on 1.13.0 and clears storage
  await store.resetNewFeatureBadges();
  assert.equal(storage.has('v2ex_seen_new_features_v1'), false);
  assert.equal(store.useNewFeatureBadge(store.NEW_FEATURE_IDS.SETTINGS_HOME_HEADER_ACTIONS), true);
  assert.equal(store.useNewFeatureBadge(store.NEW_FEATURE_IDS.SETTINGS_TAB_BAR), true);
});

test('newFeatureBadges hides badges on OTA updates and non-target versions, with dev-only override', async () => {
  // 1.13.0 running an OTA update -> hidden even when unseen
  const otaRun = loadStoreModule(null, {
    appVersion: '1.13.0',
    isDev: false,
    updatesEnabled: true,
    isEmbeddedLaunch: false,
  });
  await otaRun.store.hydrateNewFeatureBadges();
  assert.equal(
    otaRun.store.useNewFeatureBadge(otaRun.store.NEW_FEATURE_IDS.SETTINGS_HOME_HEADER_ACTIONS),
    false,
  );
  // Production cannot enable dev override
  otaRun.store.setDevIgnoreNewFeatureVersionGate(true);
  assert.equal(
    otaRun.store.useNewFeatureBadge(otaRun.store.NEW_FEATURE_IDS.SETTINGS_HOME_HEADER_ACTIONS),
    false,
  );

  // 1.12.0 in dev -> hidden by default, visible when dev override is enabled
  const dev112 = loadStoreModule(null, {
    appVersion: '1.12.0',
    isDev: true,
    updatesEnabled: false,
    isEmbeddedLaunch: true,
  });
  await dev112.store.hydrateNewFeatureBadges();
  assert.equal(dev112.store.useNewFeatureBadge(dev112.store.NEW_FEATURE_IDS.SETTINGS_TAB_BAR), false);
  dev112.store.setDevIgnoreNewFeatureVersionGate(true);
  assert.equal(dev112.store.useNewFeatureBadge(dev112.store.NEW_FEATURE_IDS.SETTINGS_TAB_BAR), true);
});

test('useNewFeatureBadge returns boolean directly from useSyncExternalStore snapshot (React Compiler safe)', async () => {
  const { store, capturedSnapshots } = loadStoreModule(null, {
    appVersion: '1.13.0',
    isDev: false,
    updatesEnabled: true,
    isEmbeddedLaunch: true,
  });

  // Before hydration completes, snapshot is false
  assert.equal(store.useNewFeatureBadge(store.NEW_FEATURE_IDS.SETTINGS_TAB_BAR), false);
  assert.equal(capturedSnapshots.at(-1), false);

  await store.hydrateNewFeatureBadges();

  // After hydration, snapshot itself returns true (not a numeric version counter)
  assert.equal(store.useNewFeatureBadge(store.NEW_FEATURE_IDS.SETTINGS_TAB_BAR), true);
  assert.equal(capturedSnapshots.at(-1), true);
  assert.equal(
    store.useAnyNewFeatureBadge([
      store.NEW_FEATURE_IDS.SETTINGS_HOME_HEADER_ACTIONS,
      store.NEW_FEATURE_IDS.SETTINGS_TAB_BAR,
    ]),
    true,
  );
  assert.equal(capturedSnapshots.at(-1), true);
});

test('SettingsScreen wires new feature badges for home header actions and tab bar', () => {
  const settingsSource = readFileSync(
    new URL('../src/screens/SettingsScreen.tsx', import.meta.url),
    'utf8',
  );
  assert.match(settingsSource, /NEW_FEATURE_IDS\.SETTINGS_HOME_HEADER_ACTIONS/);
  assert.match(settingsSource, /NEW_FEATURE_IDS\.SETTINGS_TAB_BAR/);
  assert.match(settingsSource, /markNewFeatureSeen\(NEW_FEATURE_IDS\.SETTINGS_HOME_HEADER_ACTIONS\)/);
  assert.match(settingsSource, /markNewFeatureSeen\(NEW_FEATURE_IDS\.SETTINGS_TAB_BAR\)/);
  assert.match(settingsSource, /<NewFeatureBadge\s*\/>/);
});
