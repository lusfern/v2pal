// Run with node --test scripts/android-app-updates.test.mjs (Node 24).
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { after, beforeEach, test } from 'node:test';

const platformState = { OS: 'android' };
const nativeState = {
  installSourceInfo: {
    installingPackageName: null,
    buildChannel: 'apk',
  },
  playCheckResult: {
    available: false,
    downloaded: false,
    availableVersionCode: null,
    immediateAllowed: true,
    flexibleAllowed: true,
  },
  playCheckError: null,
  playStartResult: 'accepted',
};
const updatesState = {
  isEnabled: true,
  checkResult: { isAvailable: false },
  fetchResult: { isNew: false },
};

globalThis.__AAU_PLATFORM__ = platformState;
globalThis.__AAU_NATIVE__ = nativeState;
globalThis.__AAU_UPDATES__ = updatesState;

const stubs = {
  'react-native': 'export const Platform = globalThis.__AAU_PLATFORM__;',
  expo: `
    export function requireOptionalNativeModule(name) {
      if (name !== 'V2PalAndroidUpdate') return null;
      return {
        getInstallSourceInfo() {
          return globalThis.__AAU_NATIVE__.installSourceInfo;
        },
        async checkPlayUpdate() {
          if (globalThis.__AAU_NATIVE__.playCheckError) {
            throw globalThis.__AAU_NATIVE__.playCheckError;
          }
          return globalThis.__AAU_NATIVE__.playCheckResult;
        },
        async startPlayUpdate() {
          return globalThis.__AAU_NATIVE__.playStartResult;
        },
      };
    }
  `,
  'expo-updates': `
    export let isEnabled = true;
    export let isEmbeddedLaunch = true;
    export let updateId = undefined;
    export function __syncUpdates() {
      isEnabled = globalThis.__AAU_UPDATES__.isEnabled;
    }
    export async function checkForUpdateAsync() { return globalThis.__AAU_UPDATES__.checkResult; }
    export async function fetchUpdateAsync() { return globalThis.__AAU_UPDATES__.fetchResult; }
    export async function reloadAsync() {}
  `,
};

const hooks = registerHooks({
  resolve(name, context, next) {
    if (Object.hasOwn(stubs, name)) {
      return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(stubs[name]) };
    }
    if (name === '../../modules/v2pal-android-update') {
      return {
        shortCircuit: true,
        url: new URL('../modules/v2pal-android-update/index.ts', import.meta.url).href,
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

const UpdatesMock = await import('expo-updates');
const {
  GITHUB_RELEASES_PAGE_URL,
  GOOGLE_PLAY_INSTALLER_PACKAGE,
  GOOGLE_PLAY_WEB_URL,
  checkAndroidAppUpdates,
  checkGitHubReleaseUpdate,
  checkGooglePlayUpdate,
  compareSemverVersions,
  formatGitHubReleaseNotes,
  parseGitHubLatestRelease,
  resolveAndroidDistributionChannel,
  shouldShowGooglePlayBetaEntry,
  startGooglePlayUpdate,
} = await import('../src/services/androidAppUpdates.ts');

hooks.deregister();

function syncUpdatesMock(patch) {
  Object.assign(updatesState, patch);
  UpdatesMock.__syncUpdates();
}

beforeEach(() => {
  globalThis.__DEV__ = false;
  platformState.OS = 'android';
  nativeState.installSourceInfo = {
    installingPackageName: null,
    buildChannel: 'apk',
  };
  nativeState.playCheckResult = {
    available: false,
    downloaded: false,
    availableVersionCode: null,
    immediateAllowed: true,
    flexibleAllowed: true,
  };
  nativeState.playCheckError = null;
  nativeState.playStartResult = 'accepted';
  syncUpdatesMock({
    isEnabled: true,
    checkResult: { isAvailable: false },
    fetchResult: { isNew: false },
  });
});

after(() => {
  delete globalThis.__DEV__;
});

test('resolveAndroidDistributionChannel prioritizes runtime Play installer over build channel', () => {
  assert.equal(resolveAndroidDistributionChannel(null), 'unknown');
  assert.equal(
    resolveAndroidDistributionChannel({
      installingPackageName: GOOGLE_PLAY_INSTALLER_PACKAGE,
      buildChannel: 'apk',
    }),
    'play',
  );
  assert.equal(
    resolveAndroidDistributionChannel({
      installingPackageName: 'com.google.android.packageinstaller',
      buildChannel: 'apk',
    }),
    'github',
  );
  assert.equal(
    resolveAndroidDistributionChannel({
      installingPackageName: null,
      buildChannel: 'play',
    }),
    'play',
  );
  assert.equal(
    resolveAndroidDistributionChannel({
      installingPackageName: null,
      buildChannel: null,
    }),
    'github',
  );
});

test('shouldShowGooglePlayBetaEntry hides entry on iOS and Google Play installs, shows on Android APK/unknown', () => {
  platformState.OS = 'ios';
  assert.equal(shouldShowGooglePlayBetaEntry({ installingPackageName: null, buildChannel: 'apk' }), false);

  platformState.OS = 'android';
  assert.equal(
    shouldShowGooglePlayBetaEntry({
      installingPackageName: GOOGLE_PLAY_INSTALLER_PACKAGE,
      buildChannel: 'apk',
    }),
    false,
  );
  assert.equal(
    shouldShowGooglePlayBetaEntry({
      installingPackageName: null,
      buildChannel: 'play',
    }),
    false,
  );
  assert.equal(
    shouldShowGooglePlayBetaEntry({
      installingPackageName: 'com.google.android.packageinstaller',
      buildChannel: 'apk',
    }),
    true,
  );
  assert.equal(shouldShowGooglePlayBetaEntry(null), true);

  // Default reads from native install source info
  nativeState.installSourceInfo = {
    installingPackageName: GOOGLE_PLAY_INSTALLER_PACKAGE,
    buildChannel: 'play',
  };
  assert.equal(shouldShowGooglePlayBetaEntry(), false);

  nativeState.installSourceInfo = {
    installingPackageName: null,
    buildChannel: 'apk',
  };
  assert.equal(shouldShowGooglePlayBetaEntry(), true);
});

test('compareSemverVersions compares major, minor, patch, and prerelease correctly', () => {
  assert.equal(compareSemverVersions('v1.13.0', '1.12.0'), 1);
  assert.equal(compareSemverVersions('1.12.1', '1.12.0'), 1);
  assert.equal(compareSemverVersions('1.12.0', 'v1.12.0'), 0);
  assert.equal(compareSemverVersions('1.11.9', '1.12.0'), -1);
  assert.equal(compareSemverVersions('1.12.0', '1.12.0-beta.1'), 1);
  assert.equal(compareSemverVersions('1.12.0-beta.1', '1.12.0'), -1);
  assert.equal(compareSemverVersions('1.12.0+29', '1.12.0'), 0);
});

test('parseGitHubLatestRelease extracts APK asset download URL and ignores drafts/prereleases', () => {
  assert.equal(parseGitHubLatestRelease({ tag_name: 'v1.13.0', draft: true }), null);
  assert.equal(parseGitHubLatestRelease({ tag_name: 'v1.13.0-rc.1', prerelease: true }), null);

  const parsed = parseGitHubLatestRelease({
    tag_name: 'v1.13.0',
    html_url: 'https://github.com/lusfern/v2pal/releases/tag/v1.13.0',
    body: '## 更新内容\n- **新增** 支持自动检测更新',
    assets: [
      {
        name: 'checksums.txt',
        browser_download_url: 'https://example.com/checksums.txt',
      },
      {
        name: 'v2pal-v1.13.0-arm64.apk',
        browser_download_url: 'https://example.com/v2pal-v1.13.0-arm64.apk',
      },
    ],
  });

  assert.deepEqual(parsed, {
    version: '1.13.0',
    releaseUrl: 'https://github.com/lusfern/v2pal/releases/tag/v1.13.0',
    downloadUrl: 'https://example.com/v2pal-v1.13.0-arm64.apk',
    notes: '## 更新内容\n- **新增** 支持自动检测更新',
  });

  const withoutApk = parseGitHubLatestRelease({
    tag_name: 'v1.13.0',
    html_url: 'https://github.com/lusfern/v2pal/releases/tag/v1.13.0',
    body: '',
    assets: [],
  });
  assert.equal(withoutApk?.downloadUrl, 'https://github.com/lusfern/v2pal/releases/tag/v1.13.0');
  assert.equal(formatGitHubReleaseNotes(''), 'GitHub Releases 已发布新版本，是否前往下载安装？');
});

test('checkGitHubReleaseUpdate handles available, up_to_date, HTTP error, and network error', async () => {
  const availableResult = await checkGitHubReleaseUpdate('1.12.0', async () => ({
    ok: true,
    status: 200,
    async json() {
      return {
        tag_name: 'v1.13.0',
        html_url: 'https://github.com/lusfern/v2pal/releases/tag/v1.13.0',
        body: 'Bug fixes',
        assets: [
          {
            name: 'v2pal-v1.13.0.apk',
            browser_download_url: 'https://example.com/v2pal-v1.13.0.apk',
          },
        ],
      };
    },
  }));
  assert.equal(availableResult.status, 'available');
  if (availableResult.status === 'available' && availableResult.channel === 'github') {
    assert.equal(availableResult.version, '1.13.0');
    assert.equal(availableResult.downloadUrl, 'https://example.com/v2pal-v1.13.0.apk');
  }

  const upToDateResult = await checkGitHubReleaseUpdate('1.13.0', async () => ({
    ok: true,
    status: 200,
    async json() {
      return {
        tag_name: 'v1.13.0',
        html_url: 'https://github.com/lusfern/v2pal/releases/tag/v1.13.0',
        body: '',
        assets: [],
      };
    },
  }));
  assert.deepEqual(upToDateResult, { status: 'up_to_date', channel: 'github' });

  const rateLimited = await checkGitHubReleaseUpdate('1.12.0', async () => ({
    ok: false,
    status: 403,
  }));
  assert.equal(rateLimited.status, 'error');

  const networkError = await checkGitHubReleaseUpdate('1.12.0', async () => {
    throw new Error('network down');
  });
  assert.equal(networkError.status, 'error');
});

test('checkGooglePlayUpdate and startGooglePlayUpdate bridge native module', async () => {
  nativeState.playCheckResult = {
    available: true,
    downloaded: false,
    availableVersionCode: 32,
    immediateAllowed: true,
    flexibleAllowed: true,
  };
  assert.deepEqual(await checkGooglePlayUpdate(), {
    status: 'available',
    channel: 'play',
    downloaded: false,
    availableVersionCode: 32,
  });

  nativeState.playCheckResult = {
    available: false,
    downloaded: false,
    availableVersionCode: null,
    immediateAllowed: false,
    flexibleAllowed: false,
  };
  assert.deepEqual(await checkGooglePlayUpdate(), { status: 'up_to_date', channel: 'play' });

  nativeState.playCheckError = new Error('Play Services unavailable');
  assert.equal((await checkGooglePlayUpdate()).status, 'error');

  assert.equal(await startGooglePlayUpdate(), 'accepted');
});

test('checkAndroidAppUpdates routes APK installs to GitHub + OTA and prioritizes native update', async () => {
  const nativeAndOta = await checkAndroidAppUpdates('1.12.0', {
    getInstallSourceInfo: () => ({
      installingPackageName: 'com.google.android.packageinstaller',
      buildChannel: 'apk',
    }),
    checkGitHub: async () => ({
      status: 'available',
      channel: 'github',
      version: '1.13.0',
      releaseUrl: 'https://github.com/lusfern/v2pal/releases/tag/v1.13.0',
      downloadUrl: 'https://example.com/v2pal-v1.13.0.apk',
      notes: 'New features',
    }),
    checkOta: async () => ({ status: 'downloaded' }),
  });

  assert.equal(nativeAndOta.status, 'github_update_available');
  if (nativeAndOta.status === 'github_update_available') {
    assert.equal(nativeAndOta.version, '1.13.0');
    assert.equal(nativeAndOta.otaDownloaded, true);
  }

  // Native up-to-date, OTA downloaded -> returns ota_downloaded
  const otaOnly = await checkAndroidAppUpdates('1.12.0', {
    getInstallSourceInfo: () => ({ installingPackageName: null, buildChannel: 'apk' }),
    checkGitHub: async () => ({ status: 'up_to_date', channel: 'github' }),
    checkOta: async () => ({ status: 'downloaded' }),
  });
  assert.deepEqual(otaOnly, {
    status: 'ota_downloaded',
    channel: 'github',
    nativeCheckFailed: false,
  });

  // GitHub unreachable, OTA downloaded -> still succeeds with OTA
  const githubFailOtaOk = await checkAndroidAppUpdates('1.12.0', {
    getInstallSourceInfo: () => ({ installingPackageName: null, buildChannel: 'apk' }),
    checkGitHub: async () => ({
      status: 'error',
      channel: 'github',
      reason: '连接 GitHub 超时',
    }),
    checkOta: async () => ({ status: 'downloaded' }),
  });
  assert.deepEqual(githubFailOtaOk, {
    status: 'ota_downloaded',
    channel: 'github',
    nativeCheckFailed: true,
  });

  // GitHub unreachable, OTA up-to-date -> returns native_check_failed with GitHub fallback URL
  const githubFailOtaUpToDate = await checkAndroidAppUpdates('1.12.0', {
    getInstallSourceInfo: () => ({ installingPackageName: null, buildChannel: 'apk' }),
    checkGitHub: async () => ({
      status: 'error',
      channel: 'github',
      reason: '连接 GitHub 超时',
    }),
    checkOta: async () => ({ status: 'up_to_date' }),
  });
  assert.deepEqual(githubFailOtaUpToDate, {
    status: 'native_check_failed',
    channel: 'github',
    reason: '连接 GitHub 超时',
    fallbackUrl: GITHUB_RELEASES_PAGE_URL,
  });
});

test('checkAndroidAppUpdates routes Play installs to Google Play + OTA', async () => {
  let githubCalled = false;
  const playAvailable = await checkAndroidAppUpdates('1.12.0', {
    getInstallSourceInfo: () => ({
      installingPackageName: GOOGLE_PLAY_INSTALLER_PACKAGE,
      buildChannel: 'play',
    }),
    checkGitHub: async () => {
      githubCalled = true;
      return { status: 'up_to_date', channel: 'github' };
    },
    checkPlay: async () => ({
      status: 'available',
      channel: 'play',
      downloaded: false,
      availableVersionCode: 35,
    }),
    checkOta: async () => ({ status: 'up_to_date' }),
  });

  assert.equal(githubCalled, false);
  assert.deepEqual(playAvailable, {
    status: 'play_update_available',
    downloaded: false,
    availableVersionCode: 35,
    otaDownloaded: false,
  });

  const playFailed = await checkAndroidAppUpdates('1.12.0', {
    getInstallSourceInfo: () => ({
      installingPackageName: GOOGLE_PLAY_INSTALLER_PACKAGE,
      buildChannel: 'play',
    }),
    checkPlay: async () => ({
      status: 'error',
      channel: 'play',
      reason: '无法连接 Google Play 检查新版本',
    }),
    checkOta: async () => ({ status: 'up_to_date' }),
  });
  assert.deepEqual(playFailed, {
    status: 'native_check_failed',
    channel: 'play',
    reason: '无法连接 Google Play 检查新版本',
    fallbackUrl: GOOGLE_PLAY_WEB_URL,
  });
});

test('checkAndroidAppUpdates degrades to OTA-only on older native builds without module', async () => {
  let githubCalled = false;
  let playCalled = false;
  const fallbackOta = await checkAndroidAppUpdates('1.12.0', {
    getInstallSourceInfo: () => null,
    checkGitHub: async () => {
      githubCalled = true;
      return { status: 'up_to_date', channel: 'github' };
    },
    checkPlay: async () => {
      playCalled = true;
      return { status: 'up_to_date', channel: 'play' };
    },
    checkOta: async () => ({ status: 'up_to_date' }),
  });

  assert.equal(githubCalled, false);
  assert.equal(playCalled, false);
  assert.deepEqual(fallbackOta, { status: 'up_to_date', channel: 'unknown' });
});

test('checkAndroidAppUpdates rejects non-Android and dev builds', async () => {
  platformState.OS = 'ios';
  assert.equal((await checkAndroidAppUpdates('1.12.0')).status, 'unsupported');

  platformState.OS = 'android';
  globalThis.__DEV__ = true;
  assert.equal((await checkAndroidAppUpdates('1.12.0')).status, 'unsupported');
});
