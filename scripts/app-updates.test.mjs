// Run with node --test scripts/app-updates.test.mjs (Node 24).
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { after, beforeEach, test } from 'node:test';

const platformState = { OS: 'ios' };
const updatesState = {
  isEnabled: true,
  isEmbeddedLaunch: true,
  updateId: undefined,
  checkResult: { isAvailable: false },
  fetchResult: { isNew: false },
  reloadCalls: 0,
};

globalThis.__AU_PLATFORM__ = platformState;
globalThis.__AU_UPDATES__ = updatesState;

const stubs = {
  'react-native': 'export const Platform = globalThis.__AU_PLATFORM__;',
  'expo-updates': `
    export let isEnabled = true;
    export let isEmbeddedLaunch = true;
    export let updateId = undefined;
    export function __syncUpdates() {
      isEnabled = globalThis.__AU_UPDATES__.isEnabled;
      isEmbeddedLaunch = globalThis.__AU_UPDATES__.isEmbeddedLaunch;
      updateId = globalThis.__AU_UPDATES__.updateId;
    }
    export async function checkForUpdateAsync() { return globalThis.__AU_UPDATES__.checkResult; }
    export async function fetchUpdateAsync() { return globalThis.__AU_UPDATES__.fetchResult; }
    export async function reloadAsync() { globalThis.__AU_UPDATES__.reloadCalls += 1; }
  `,
};

const hooks = registerHooks({
  resolve(name, context, next) {
    if (Object.hasOwn(stubs, name)) {
      return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(stubs[name]) };
    }
    return next(name, context);
  },
});

globalThis.__DEV__ = false;

const UpdatesMock = await import('expo-updates');
const {
  OTA_AUTO_RELOAD_MIN_BACKGROUND_MS,
  OTA_FOREGROUND_CHECK_COOLDOWN_MS,
  acquireOtaReloadBlocker,
  checkAndFetchOtaUpdate,
  checkAndFetchSilentOtaUpdate,
  getCurrentUpdateLabel,
  isHomeRootSegments,
  isOtaAutoReloadBlocked,
  reloadToApplyUpdate,
  shouldAutoReloadOtaUpdate,
  shouldRunSilentOtaCheck,
} = await import('../src/services/appUpdates.ts');

hooks.deregister();

function syncUpdatesMock(patch) {
  Object.assign(updatesState, patch);
  UpdatesMock.__syncUpdates();
}

beforeEach(() => {
  globalThis.__DEV__ = false;
  platformState.OS = 'ios';
  syncUpdatesMock({
    isEnabled: true,
    isEmbeddedLaunch: true,
    updateId: undefined,
    checkResult: { isAvailable: false },
    fetchResult: { isNew: false },
    reloadCalls: 0,
  });
});

after(() => {
  delete globalThis.__DEV__;
});

test('isHomeRootSegments only matches the Home tab root route', () => {
  assert.equal(isHomeRootSegments(['(drawer)', '(tabs)', '(home)']), true);
  assert.equal(isHomeRootSegments(['(drawer)', '(tabs)', '(home)', 'index']), true);

  assert.equal(isHomeRootSegments(['(drawer)', '(tabs)', '(home)', 'settings']), false);
  assert.equal(isHomeRootSegments(['(drawer)', '(tabs)', '(nodes)']), false);
  assert.equal(isHomeRootSegments(['(drawer)', '(tabs)', '(me)']), false);
  assert.equal(isHomeRootSegments(['topic', '12345']), false);
  assert.equal(isHomeRootSegments(['create-topic']), false);
  assert.equal(isHomeRootSegments(['append-topic']), false);
  assert.equal(isHomeRootSegments(['web-signin']), false);
  assert.equal(isHomeRootSegments([]), false);
});

test('shouldAutoReloadOtaUpdate requires pending update, >= 2h background, home root, and no blocker', () => {
  const base = {
    isUpdatePending: true,
    backgroundDurationMs: OTA_AUTO_RELOAD_MIN_BACKGROUND_MS,
    segments: ['(drawer)', '(tabs)', '(home)', 'index'],
    isReloadBlocked: false,
    isRestarting: false,
    hasTriggeredReload: false,
  };

  assert.equal(shouldAutoReloadOtaUpdate(base), true);
  assert.equal(
    shouldAutoReloadOtaUpdate({
      ...base,
      backgroundDurationMs: OTA_AUTO_RELOAD_MIN_BACKGROUND_MS - 1,
    }),
    false,
  );
  assert.equal(shouldAutoReloadOtaUpdate({ ...base, isUpdatePending: false }), false);
  assert.equal(shouldAutoReloadOtaUpdate({ ...base, isReloadBlocked: true }), false);
  assert.equal(shouldAutoReloadOtaUpdate({ ...base, isRestarting: true }), false);
  assert.equal(shouldAutoReloadOtaUpdate({ ...base, hasTriggeredReload: true }), false);
  assert.equal(shouldAutoReloadOtaUpdate({ ...base, segments: ['topic', '42'] }), false);
  assert.equal(shouldAutoReloadOtaUpdate({ ...base, segments: ['append-topic'] }), false);
});

test('shouldRunSilentOtaCheck enforces 30m cooldown and skips when busy or already pending', () => {
  const now = 1_700_000_000_000;

  assert.equal(
    shouldRunSilentOtaCheck({
      now,
      lastCheckAt: 0,
      isUpdatePending: false,
      isBusy: false,
    }),
    true,
  );
  assert.equal(
    shouldRunSilentOtaCheck({
      now,
      lastCheckAt: now - OTA_FOREGROUND_CHECK_COOLDOWN_MS,
      isUpdatePending: false,
      isBusy: false,
    }),
    true,
  );
  assert.equal(
    shouldRunSilentOtaCheck({
      now,
      lastCheckAt: now - OTA_FOREGROUND_CHECK_COOLDOWN_MS + 1,
      isUpdatePending: false,
      isBusy: false,
    }),
    false,
  );
  assert.equal(
    shouldRunSilentOtaCheck({
      now,
      lastCheckAt: now - OTA_FOREGROUND_CHECK_COOLDOWN_MS,
      isUpdatePending: true,
      isBusy: false,
    }),
    false,
  );
  assert.equal(
    shouldRunSilentOtaCheck({
      now,
      lastCheckAt: now - OTA_FOREGROUND_CHECK_COOLDOWN_MS,
      isUpdatePending: false,
      isBusy: true,
    }),
    false,
  );
});

test('acquireOtaReloadBlocker tracks active blockers with idempotent release', () => {
  assert.equal(isOtaAutoReloadBlocked(), false);

  const releaseA = acquireOtaReloadBlocker();
  assert.equal(isOtaAutoReloadBlocked(), true);

  const releaseB = acquireOtaReloadBlocker();
  assert.equal(isOtaAutoReloadBlocked(), true);

  releaseA();
  releaseA();
  assert.equal(isOtaAutoReloadBlocked(), true);

  releaseB();
  assert.equal(isOtaAutoReloadBlocked(), false);
});

test('getCurrentUpdateLabel, checkAndFetchSilentOtaUpdate, checkAndFetchOtaUpdate, and reloadToApplyUpdate work across modes', async () => {
  // getCurrentUpdateLabel
  globalThis.__DEV__ = true;
  assert.equal(getCurrentUpdateLabel(), null);
  globalThis.__DEV__ = false;

  syncUpdatesMock({ isEnabled: false });
  assert.equal(getCurrentUpdateLabel(), null);

  syncUpdatesMock({ isEnabled: true, isEmbeddedLaunch: true, updateId: 'abcdef123456' });
  assert.equal(getCurrentUpdateLabel(), null);

  syncUpdatesMock({ isEmbeddedLaunch: false, updateId: 'abcdef123456' });
  platformState.OS = 'ios';
  assert.equal(getCurrentUpdateLabel(), 'abcdef1');
  platformState.OS = 'android';
  assert.equal(getCurrentUpdateLabel(), '补丁 abcdef1');

  // checkAndFetchSilentOtaUpdate
  platformState.OS = 'web';
  assert.equal(await checkAndFetchSilentOtaUpdate(), false);
  platformState.OS = 'ios';
  globalThis.__DEV__ = true;
  assert.equal(await checkAndFetchSilentOtaUpdate(), false);
  globalThis.__DEV__ = false;
  syncUpdatesMock({ isEnabled: false });
  assert.equal(await checkAndFetchSilentOtaUpdate(), false);

  syncUpdatesMock({ isEnabled: true, checkResult: { isAvailable: false } });
  assert.equal(await checkAndFetchSilentOtaUpdate(), false);

  syncUpdatesMock({ checkResult: { isAvailable: true }, fetchResult: { isNew: true } });
  assert.equal(await checkAndFetchSilentOtaUpdate(), true);
  syncUpdatesMock({ fetchResult: { isNew: false } });
  assert.equal(await checkAndFetchSilentOtaUpdate(), false);

  // checkAndFetchOtaUpdate
  platformState.OS = 'ios';
  assert.equal((await checkAndFetchOtaUpdate()).status, 'unsupported');

  platformState.OS = 'android';
  globalThis.__DEV__ = true;
  assert.equal((await checkAndFetchOtaUpdate()).status, 'unsupported');
  globalThis.__DEV__ = false;

  syncUpdatesMock({ isEnabled: false });
  assert.equal((await checkAndFetchOtaUpdate()).status, 'unsupported');

  syncUpdatesMock({ isEnabled: true, checkResult: { isAvailable: false } });
  assert.deepEqual(await checkAndFetchOtaUpdate(), { status: 'up_to_date' });

  syncUpdatesMock({ checkResult: { isAvailable: true }, fetchResult: { isNew: true } });
  assert.deepEqual(await checkAndFetchOtaUpdate(), { status: 'downloaded' });

  syncUpdatesMock({ fetchResult: { isNew: false } });
  assert.deepEqual(await checkAndFetchOtaUpdate(), { status: 'up_to_date' });

  // reloadToApplyUpdate
  await reloadToApplyUpdate();
  assert.equal(updatesState.reloadCalls, 1);
});
