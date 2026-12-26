// Run with node --test scripts/ios-app-updates.test.mjs (Node 24).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { after, beforeEach, test } from 'node:test';

const platformState = { OS: 'ios' };
const deviceState = { osVersion: '18.2' };
const storeProductState = { presentResult: true, presentError: null, lastAppId: null };
const updatesState = {
  isEnabled: true,
  checkResult: { isAvailable: false },
  fetchResult: { isNew: false },
};

globalThis.__IAU_PLATFORM__ = platformState;
globalThis.__IAU_DEVICE__ = deviceState;
globalThis.__IAU_STORE_PRODUCT__ = storeProductState;
globalThis.__IAU_UPDATES__ = updatesState;

const stubs = {
  'react-native': `
    export const Platform = globalThis.__IAU_PLATFORM__;
    export const Linking = { async openURL() {} };
  `,
  expo: `
    export function requireOptionalNativeModule(name) {
      if (name !== 'V2PalStoreProduct') return null;
      return {
        async presentStoreProduct(appId) {
          globalThis.__IAU_STORE_PRODUCT__.lastAppId = appId;
          if (globalThis.__IAU_STORE_PRODUCT__.presentError) {
            throw globalThis.__IAU_STORE_PRODUCT__.presentError;
          }
          return globalThis.__IAU_STORE_PRODUCT__.presentResult;
        },
      };
    }
  `,
  'expo-device': `
    export let osVersion = globalThis.__IAU_DEVICE__.osVersion;
    export function __syncDevice() {
      osVersion = globalThis.__IAU_DEVICE__.osVersion;
    }
  `,
  'expo-updates': `
    export let isEnabled = true;
    export let isEmbeddedLaunch = true;
    export let updateId = undefined;
    export async function checkForUpdateAsync() { return globalThis.__IAU_UPDATES__.checkResult; }
    export async function fetchUpdateAsync() { return globalThis.__IAU_UPDATES__.fetchResult; }
    export async function reloadAsync() {}
  `,
};

const hooks = registerHooks({
  resolve(name, context, next) {
    if (Object.hasOwn(stubs, name)) {
      return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(stubs[name]) };
    }
    if (name === '../../modules/v2pal-store-product') {
      return {
        shortCircuit: true,
        url: new URL('../modules/v2pal-store-product/index.ts', import.meta.url).href,
      };
    }
    if (name === './appUpdates') {
      return {
        shortCircuit: true,
        url: new URL('../src/services/appUpdates.ts', import.meta.url).href,
      };
    }
    return next(name, context);
  },
});

globalThis.__DEV__ = false;

const DeviceMock = await import('expo-device');
const {
  APP_STORE_APP_URL,
  APP_STORE_ID,
  APP_STORE_WEB_URL,
  checkAppStoreUpdate,
  checkIosAppUpdates,
  formatAppStoreReleaseNotes,
  isOsVersionCompatible,
  openAppStoreProductPage,
  parseAppStoreLookup,
} = await import('../src/services/iosAppUpdates.ts');

hooks.deregister();

function setDeviceOsVersion(version) {
  deviceState.osVersion = version;
  DeviceMock.__syncDevice();
}

beforeEach(() => {
  globalThis.__DEV__ = false;
  platformState.OS = 'ios';
  setDeviceOsVersion('18.2');
  storeProductState.presentResult = true;
  storeProductState.presentError = null;
  storeProductState.lastAppId = null;
});

after(() => {
  delete globalThis.__DEV__;
});

test('parseAppStoreLookup parses valid App Store lookup response and rejects invalid payloads', () => {
  assert.equal(parseAppStoreLookup(null), null);
  assert.equal(parseAppStoreLookup({ resultCount: 0, results: [] }), null);
  assert.equal(parseAppStoreLookup({ results: [{ version: 'invalid' }] }), null);

  const parsed = parseAppStoreLookup({
    resultCount: 1,
    results: [
      {
        version: '1.13.0',
        releaseNotes: '  新增 iOS 检查更新  ',
        trackViewUrl: 'https://apps.apple.com/cn/app/v2pal/id6843578318?uo=4',
        minimumOsVersion: '16.4',
      },
    ],
  });

  assert.deepEqual(parsed, {
    version: '1.13.0',
    releaseNotes: '新增 iOS 检查更新',
    webUrl: 'https://apps.apple.com/cn/app/v2pal/id6843578318?uo=4',
    minimumOsVersion: '16.4',
  });

  const minimal = parseAppStoreLookup({
    results: [{ version: 'v1.13.1', trackViewUrl: 'http://invalid.example.com' }],
  });
  assert.deepEqual(minimal, {
    version: '1.13.1',
    releaseNotes: '',
    webUrl: APP_STORE_WEB_URL,
    minimumOsVersion: null,
  });
});

test('isOsVersionCompatible compares iOS versions safely', () => {
  assert.equal(isOsVersionCompatible('18.2', '16.4'), true);
  assert.equal(isOsVersionCompatible('16.4', '16.4'), true);
  assert.equal(isOsVersionCompatible('16.4.1', '16.4'), true);
  assert.equal(isOsVersionCompatible('16.3.1', '16.4'), false);
  assert.equal(isOsVersionCompatible('17.5', '18.0'), false);
  assert.equal(isOsVersionCompatible(null, '18.0'), true);
  assert.equal(isOsVersionCompatible('17.5', null), true);
});

test('formatAppStoreReleaseNotes normalizes blank lines and truncates long notes', () => {
  assert.equal(formatAppStoreReleaseNotes('   '), 'App Store 已发布新版本，是否前往更新？');
  assert.equal(formatAppStoreReleaseNotes('修复若干问题\r\n\r\n\r\n优化体验'), '修复若干问题\n\n优化体验');
  const longText = '更'.repeat(300);
  const formatted = formatAppStoreReleaseNotes(longText, 20);
  assert.equal(formatted.length, 20);
  assert.equal(formatted.endsWith('…'), true);
});

test('checkAppStoreUpdate handles available, up_to_date, review/TestFlight higher version, and incompatible OS', async () => {
  const available = await checkAppStoreUpdate('1.12.0', {
    currentOsVersion: '18.2',
    now: () => 1700000000000,
    fetchImpl: async (url) => {
      assert.match(String(url), /id=6843578318&country=cn&_t=1700000000000/);
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            resultCount: 1,
            results: [
              {
                version: '1.13.0',
                releaseNotes: '优化阅读体验',
                trackViewUrl: 'https://apps.apple.com/cn/app/v2pal/id6843578318',
                minimumOsVersion: '16.4',
              },
            ],
          };
        },
      };
    },
  });
  assert.deepEqual(available, {
    status: 'available',
    version: '1.13.0',
    releaseNotes: '优化阅读体验',
    storeUrl: APP_STORE_APP_URL,
    webUrl: 'https://apps.apple.com/cn/app/v2pal/id6843578318',
  });

  // Same version -> up_to_date
  const upToDate = await checkAppStoreUpdate('1.13.0', {
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      async json() {
        return { results: [{ version: '1.13.0', minimumOsVersion: '16.4' }] };
      },
    }),
  });
  assert.deepEqual(upToDate, { status: 'up_to_date' });

  // Local version higher than App Store (App Review / TestFlight) -> up_to_date
  const testFlight = await checkAppStoreUpdate('1.14.0', {
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      async json() {
        return { results: [{ version: '1.13.0', minimumOsVersion: '16.4' }] };
      },
    }),
  });
  assert.deepEqual(testFlight, { status: 'up_to_date' });

  // Newer version requires higher iOS version -> incompatible_os
  const incompatible = await checkAppStoreUpdate('1.12.0', {
    currentOsVersion: '16.5',
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      async json() {
        return { results: [{ version: '1.13.0', minimumOsVersion: '18.0' }] };
      },
    }),
  });
  assert.deepEqual(incompatible, {
    status: 'incompatible_os',
    version: '1.13.0',
    minimumOsVersion: '18.0',
  });
});

test('checkAppStoreUpdate falls back to global lookup when country lookup returns empty', async () => {
  const requestedUrls = [];
  const result = await checkAppStoreUpdate('1.12.0', {
    country: 'cn',
    currentOsVersion: '18.2',
    now: () => 42,
    fetchImpl: async (url) => {
      const urlStr = String(url);
      requestedUrls.push(urlStr);
      if (urlStr.includes('country=cn')) {
        return {
          ok: true,
          status: 200,
          async json() {
            return { resultCount: 0, results: [] };
          },
        };
      }
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            resultCount: 1,
            results: [{ version: '1.13.0', releaseNotes: 'Global release' }],
          };
        },
      };
    },
  });

  assert.equal(requestedUrls.length, 2);
  assert.match(requestedUrls[0], /country=cn/);
  assert.doesNotMatch(requestedUrls[1], /country=/);
  assert.equal(result.status, 'available');
  if (result.status === 'available') {
    assert.equal(result.version, '1.13.0');
  }
});

test('checkAppStoreUpdate handles HTTP error and network error with fallbackUrl', async () => {
  const httpErr = await checkAppStoreUpdate('1.12.0', {
    country: null,
    fetchImpl: async () => ({ ok: false, status: 503 }),
  });
  assert.equal(httpErr.status, 'error');
  if (httpErr.status === 'error') {
    assert.equal(httpErr.fallbackUrl, APP_STORE_WEB_URL);
    assert.match(httpErr.reason, /503/);
  }

  const netErr = await checkAppStoreUpdate('1.12.0', {
    country: null,
    fetchImpl: async () => {
      throw new Error('offline');
    },
  });
  assert.equal(netErr.status, 'error');
  if (netErr.status === 'error') {
    assert.equal(netErr.fallbackUrl, APP_STORE_WEB_URL);
  }
});

test('checkIosAppUpdates guards non-iOS platforms and triggers silent OTA without failing store check', async () => {
  platformState.OS = 'android';
  assert.equal((await checkIosAppUpdates('1.12.0')).status, 'unsupported');

  platformState.OS = 'ios';
  let silentOtaTriggered = false;
  const outcome = await checkIosAppUpdates('1.12.0', {
    triggerSilentOta: async () => {
      silentOtaTriggered = true;
      throw new Error('ota network error');
    },
    checkStore: async () => ({ status: 'up_to_date' }),
  });

  assert.equal(silentOtaTriggered, true);
  assert.deepEqual(outcome, { status: 'up_to_date' });
});

test('openAppStoreProductPage prefers native StoreKit sheet and falls back to itms-apps then web', async () => {
  // 1. Native StoreKit succeeds
  const nativeMode = await openAppStoreProductPage(APP_STORE_WEB_URL);
  assert.equal(nativeMode, 'in_app');
  assert.equal(storeProductState.lastAppId, APP_STORE_ID);

  // 2. Native unavailable/failed -> falls back to itms-apps://
  const openedUrls = [];
  const appStoreMode = await openAppStoreProductPage('https://apps.apple.com/cn/app/id6843578318', {
    presentNative: async () => false,
    openUrl: async (url) => {
      openedUrls.push(url);
    },
  });
  assert.equal(appStoreMode, 'app_store');
  assert.deepEqual(openedUrls, [APP_STORE_APP_URL]);

  // 3. itms-apps:// fails -> falls back to web URL
  const webOpened = [];
  const webMode = await openAppStoreProductPage('https://apps.apple.com/cn/app/id6843578318', {
    presentNative: async () => false,
    openUrl: async () => {
      throw new Error('cannot open itms-apps');
    },
    openWebFallback: async (url) => {
      webOpened.push(url);
    },
  });
  assert.equal(webMode, 'web');
  assert.deepEqual(webOpened, ['https://apps.apple.com/cn/app/id6843578318']);
});

test('SettingsAboutSection uses version row without refresh icon for iOS update check (Plan B)', () => {
  const source = readFileSync(
    new URL('../src/components/settings/SettingsAboutSection.tsx', import.meta.url),
    'utf8',
  );

  // Standalone "检查更新" row stays Android-only
  assert.match(source, /Platform\.OS === 'android'[\s\S]*?title="检查更新"/);
  assert.doesNotMatch(source, /Platform\.OS === 'android' \|\| Platform\.OS === 'ios'/);

  // Current version row handles iOS press without rendering a trailing refresh icon
  assert.match(source, /title="当前版本"[\s\S]*?onPress=\{Platform\.OS === 'ios'/);
  assert.doesNotMatch(source, /refresh-outline/);
});
