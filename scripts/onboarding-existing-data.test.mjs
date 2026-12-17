// Run with node --test scripts/onboarding-existing-data.test.mjs (Node 24).
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { after, test } from 'node:test';

const prefStore = new Map();
globalThis.__OB_E_PREF__ = prefStore;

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
                return ['v2ex_theme_mode'];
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
            export async function getPrefItem(k) { return globalThis.__OB_E_PREF__.get(k) ?? null; }
            export async function setPrefItem(k, v) { globalThis.__OB_E_PREF__.set(k, v); }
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

test('onboarding treats existing v2ex_* AsyncStorage keys as upgrading user and persists completion flag', async () => {
  assert.equal(
    await onboarding.shouldShowStartupOnboarding({
      isAuthenticated: false,
      hasSavedAccounts: false,
    }),
    false,
  );
  assert.equal(prefStore.get('v2ex_onboarding_completed_v1'), '1');
});
