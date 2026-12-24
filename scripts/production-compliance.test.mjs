import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';

const require = createRequire(import.meta.url);
const withProductionCompliance = require('../plugins/withProductionCompliance.js');

const {
  applyAndroidDistributionChannelMetadata,
  applyProductionAndroidGradleProperties,
  applyProductionAndroidManifestCleanup,
} = withProductionCompliance;

test('production AAB build disables legacy packaging for 16 KB page alignment and targets arm64-v8a', () => {
  const properties = [
    { type: 'property', key: 'expo.useLegacyPackaging', value: 'true' },
    { type: 'property', key: 'android.minSdkVersion', value: '26' },
  ];

  applyProductionAndroidGradleProperties(properties, {
    production: true,
    apkBuild: false,
  });

  const legacyProp = properties.find((p) => p.key === 'expo.useLegacyPackaging');
  const archProp = properties.find((p) => p.key === 'reactNativeArchitectures');
  assert.equal(legacyProp?.value, 'false');
  assert.equal(archProp?.value, 'arm64-v8a');
});

test('production APK build keeps arm64-v8a and legacy packaging for compact direct APK', () => {
  const properties = [];

  applyProductionAndroidGradleProperties(properties, {
    production: true,
    apkBuild: true,
  });

  const legacyProp = properties.find((p) => p.key === 'expo.useLegacyPackaging');
  const archProp = properties.find((p) => p.key === 'reactNativeArchitectures');
  assert.equal(legacyProp?.value, 'true');
  assert.equal(archProp?.value, 'arm64-v8a');
});

test('non-production build leaves Android gradle properties untouched', () => {
  const properties = [{ type: 'property', key: 'android.minSdkVersion', value: '26' }];

  applyProductionAndroidGradleProperties(properties, {
    production: false,
    apkBuild: false,
  });

  assert.deepEqual(properties, [{ type: 'property', key: 'android.minSdkVersion', value: '26' }]);
});

test('production Android manifest cleanup strips SYSTEM_ALERT_WINDOW and exp+* schemes', () => {
  const manifest = {
    manifest: {
      $: {
        'xmlns:android': 'http://schemas.android.com/apk/res/android',
      },
      'uses-permission': [
        { $: { 'android:name': 'android.permission.INTERNET' } },
        { $: { 'android:name': 'android.permission.SYSTEM_ALERT_WINDOW' } },
      ],
      application: [
        {
          activity: [
            {
              $: { 'android:name': '.MainActivity' },
              'intent-filter': [
                {
                  data: [
                    { $: { 'android:scheme': 'v2pal' } },
                    { $: { 'android:scheme': 'exp+v2pal' } },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
  };

  applyProductionAndroidManifestCleanup(manifest, { production: true });

  assert.equal(manifest.manifest.$['xmlns:tools'], 'http://schemas.android.com/tools');

  const alertPerm = manifest.manifest['uses-permission'].find(
    (entry) => entry.$['android:name'] === 'android.permission.SYSTEM_ALERT_WINDOW',
  );
  assert.equal(alertPerm?.$['tools:node'], 'remove');

  const internetPerm = manifest.manifest['uses-permission'].find(
    (entry) => entry.$['android:name'] === 'android.permission.INTERNET',
  );
  assert.equal(internetPerm?.$['tools:node'], undefined);

  const schemes = manifest.manifest.application[0].activity[0]['intent-filter'][0].data.map(
    (d) => d.$['android:scheme'],
  );
  assert.deepEqual(schemes, ['v2pal']);
});

test('production Android manifest cleanup inserts SYSTEM_ALERT_WINDOW remove rule when absent', () => {
  const manifest = {
    manifest: {
      $: { 'xmlns:android': 'http://schemas.android.com/apk/res/android' },
      'uses-permission': [{ $: { 'android:name': 'android.permission.INTERNET' } }],
    },
  };

  applyProductionAndroidManifestCleanup(manifest, { production: true });

  const alertPerm = manifest.manifest['uses-permission'].find(
    (entry) => entry.$['android:name'] === 'android.permission.SYSTEM_ALERT_WINDOW',
  );
  assert.deepEqual(alertPerm, {
    $: {
      'android:name': 'android.permission.SYSTEM_ALERT_WINDOW',
      'tools:node': 'remove',
    },
  });
});

test('non-production build leaves Android manifest untouched', () => {
  const manifest = {
    manifest: {
      $: { 'xmlns:android': 'http://schemas.android.com/apk/res/android' },
      'uses-permission': [{ $: { 'android:name': 'android.permission.SYSTEM_ALERT_WINDOW' } }],
      application: [
        {
          activity: [
            {
              'intent-filter': [
                {
                  data: [
                    { $: { 'android:scheme': 'v2pal' } },
                    { $: { 'android:scheme': 'exp+v2pal' } },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
  };

  applyProductionAndroidManifestCleanup(manifest, { production: false });

  assert.equal(manifest.manifest['uses-permission'][0].$['tools:node'], undefined);
  assert.equal(manifest.manifest.application[0].activity[0]['intent-filter'][0].data.length, 2);
});

test('eas.json configures Google Play AAB on production and keeps APK on production-apk', () => {
  const easPath = path.resolve(import.meta.dirname, '..', 'eas.json');
  const eas = JSON.parse(fs.readFileSync(easPath, 'utf8'));

  assert.equal(eas.build.production.android.buildType, 'app-bundle');
  assert.equal(eas.build.production.env.EXPO_PRODUCTION_BUILD, '1');
  assert.equal(eas.build['production-apk'].android.buildType, 'apk');
  assert.equal(eas.build['production-apk'].env.EXPO_ANDROID_APK_BUILD, '1');
});

test('production Android manifest stamps distribution channel metadata for play and apk builds', () => {
  const playManifest = {
    manifest: {
      $: { 'xmlns:android': 'http://schemas.android.com/apk/res/android' },
      application: [{}],
    },
  };
  applyAndroidDistributionChannelMetadata(playManifest, {
    production: true,
    apkBuild: false,
  });
  assert.deepEqual(playManifest.manifest.application[0]['meta-data'], [
    {
      $: {
        'android:name': 'com.v2pal.distribution_channel',
        'android:value': 'play',
      },
    },
  ]);

  applyAndroidDistributionChannelMetadata(playManifest, {
    production: true,
    apkBuild: true,
  });
  assert.deepEqual(playManifest.manifest.application[0]['meta-data'], [
    {
      $: {
        'android:name': 'com.v2pal.distribution_channel',
        'android:value': 'apk',
      },
    },
  ]);

  const devManifest = {
    manifest: {
      $: { 'xmlns:android': 'http://schemas.android.com/apk/res/android' },
      application: [{}],
    },
  };
  applyAndroidDistributionChannelMetadata(devManifest, {
    production: false,
    apkBuild: true,
  });
  assert.equal(devManifest.manifest.application[0]['meta-data'], undefined);
});
