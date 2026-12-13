// Run with node --test scripts/app-updates.test.mjs (Node 24).
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { after, test } from 'node:test';

const stubs = {
  'react-native': 'export const Platform = { OS: "ios" };',
  'expo-updates':
    'export const isEnabled = true, isEmbeddedLaunch = true, updateId = undefined; export async function checkForUpdateAsync() { return { isAvailable: false }; } export async function fetchUpdateAsync() { return { isNew: false }; } export async function reloadAsync() {}',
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

const {
  OTA_AUTO_RELOAD_MIN_BACKGROUND_MS,
  OTA_FOREGROUND_CHECK_COOLDOWN_MS,
  acquireOtaReloadBlocker,
  isHomeRootSegments,
  isOtaAutoReloadBlocked,
  shouldAutoReloadOtaUpdate,
  shouldRunSilentOtaCheck,
} = await import('../src/services/appUpdates.ts');

hooks.deregister();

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
