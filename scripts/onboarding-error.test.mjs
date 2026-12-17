// Run with node --test scripts/onboarding-error.test.mjs (Node 24).
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { after, test } from 'node:test';

const prefStore = new Map();
globalThis.__OB_ERR_PREF__ = prefStore;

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
                throw new Error('storage error');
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
            export async function getPrefItem(k) { return globalThis.__OB_ERR_PREF__.get(k) ?? null; }
            export async function setPrefItem(k, v) { globalThis.__OB_ERR_PREF__.set(k, v); }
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

test('onboarding falls back conservatively when AsyncStorage fails', async () => {
  assert.deepEqual(await onboarding.captureStartupStorageSnapshot(), {
    onboardingCompleted: true,
    hasExistingAppData: false,
  });
});
