// Run with node --test scripts/onboarding-completed.test.mjs (Node 24).
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { after, test } from 'node:test';

const asyncKeysState = { getAllKeysCalls: 0 };
const prefStore = new Map([['v2ex_onboarding_completed_v1', '1']]);

globalThis.__OB_C_ASYNC__ = asyncKeysState;
globalThis.__OB_C_PREF__ = prefStore;

const hooks = registerHooks({
  resolve(name, context, next) {
    if (name === '@react-native-async-storage/async-storage') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent(`
            export default {
              async getAllKeys() {
                globalThis.__OB_C_ASYNC__.getAllKeysCalls += 1;
                return [];
              },
            };
          `),
      };
    }
    if (name === '@/store/storage') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent(`
            export const STORAGE_KEYS = { ONBOARDING_COMPLETED: 'v2ex_onboarding_completed_v1' };
            export async function getPrefItem(k) { return globalThis.__OB_C_PREF__.get(k) ?? null; }
            export async function setPrefItem(k, v) { globalThis.__OB_C_PREF__.set(k, v); }
          `),
      };
    }
    return next(name, context);
  },
});

const onboarding = await import('../src/services/onboarding.ts');

after(() => {
  hooks.deregister();
});

test('onboarding captureStartupStorageSnapshot short-circuits when already completed', async () => {
  const [snap1, snap2] = await Promise.all([
    onboarding.captureStartupStorageSnapshot(),
    onboarding.captureStartupStorageSnapshot(),
  ]);

  assert.deepEqual(snap1, { onboardingCompleted: true, hasExistingAppData: true });
  assert.strictEqual(snap1, snap2);
  assert.equal(asyncKeysState.getAllKeysCalls, 0);
  assert.equal(
    await onboarding.shouldShowStartupOnboarding({
      isAuthenticated: false,
      hasSavedAccounts: false,
    }),
    false,
  );
});
