import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';

import {
  applyVersionUpdates,
  buildExecutionPlan,
  computeVersionPlan,
  extractGitHubRepoUrl,
  generateReleaseNotes,
  parseArgs,
  parseCommitSubject,
  resolveNextVersion,
  resolveOtaBranchName,
} from './release.mjs';
import {
  buildAltoolUploadCommand,
  parseEnvFile,
  resolveIosLocalUploadConfig,
} from './submit-ios-local.mjs';

const samplePackageJson = {
  name: 'v2pal',
  version: '1.11.0',
};

const sampleAppJson = {
  expo: {
    name: 'V2Pal',
    version: '1.11.0',
    ios: {
      buildNumber: '30',
    },
    android: {
      versionCode: 28,
    },
  },
};

test('resolveNextVersion handles patch, minor, major, explicit semver, and leading v', () => {
  assert.equal(resolveNextVersion('1.11.0', 'patch'), '1.11.1');
  assert.equal(resolveNextVersion('1.11.2', 'minor'), '1.12.0');
  assert.equal(resolveNextVersion('1.11.2', 'major'), '2.0.0');
  assert.equal(resolveNextVersion('1.11.0', '1.12.5'), '1.12.5');
  assert.equal(resolveNextVersion('1.11.0', 'v2.0.0'), '2.0.0');
  assert.throws(() => resolveNextVersion('1.11.0', 'invalid'), /无效的版本号/);
  assert.throws(() => resolveNextVersion('1.11.0', ''), /请提供版本参数/);
});

test('parseArgs parses flags, numeric overrides, and rejects unknown flags', () => {
  const opts = parseArgs([
    '--',
    'minor',
    '--dry-run',
    '--skip-ios',
    '--ios-build',
    '35',
    '--android-code',
    '31',
    '--notes-file',
    'notes.md',
  ]);

  assert.equal(opts.versionInput, 'minor');
  assert.equal(opts.dryRun, true);
  assert.equal(opts.skipIos, true);
  assert.equal(opts.iosBuild, 35);
  assert.equal(opts.androidCode, 31);
  assert.equal(opts.notesFile, 'notes.md');

  assert.throws(() => parseArgs(['--unknown-flag']), /未知参数/);
  assert.throws(() => parseArgs(['--ios-build', 'abc']), /--ios-build/);
  assert.throws(() => parseArgs(['patch', 'minor']), /重复指定了版本参数/);
});

test('resolveOtaBranchName maps minor/major releases to ota/vX.Y and patch releases to ota/vX.Y.Z', () => {
  assert.equal(resolveOtaBranchName('1.12.0'), 'ota/v1.12');
  assert.equal(resolveOtaBranchName('v2.0.0'), 'ota/v2.0');
  assert.equal(resolveOtaBranchName('1.12.1'), 'ota/v1.12.1');
  assert.throws(() => resolveOtaBranchName('invalid'), /无法推导 OTA 分支名/);
});

test('computeVersionPlan bumps version and both platform build numbers by default', () => {
  const options = parseArgs(['minor']);
  const plan = computeVersionPlan({
    packageJson: samplePackageJson,
    appJson: sampleAppJson,
    options,
  });

  assert.equal(plan.currentVersion, '1.11.0');
  assert.equal(plan.nextVersion, '1.12.0');
  assert.equal(plan.tagName, 'v1.12.0');
  assert.equal(plan.otaBranch, 'ota/v1.12');
  assert.equal(plan.nextIosBuild, 31);
  assert.equal(plan.nextAndroidCode, 29);
  assert.equal(plan.hasManifestChanges, true);
});

test('computeVersionPlan supports --bump-build-only and platform-specific skips', () => {
  const options = parseArgs(['--bump-build-only', '--skip-ios']);
  const plan = computeVersionPlan({
    packageJson: samplePackageJson,
    appJson: sampleAppJson,
    options,
  });

  assert.equal(plan.nextVersion, '1.11.0');
  assert.equal(plan.versionChanged, false);
  assert.equal(plan.nextIosBuild, 30);
  assert.equal(plan.nextAndroidCode, 29);
  assert.equal(plan.hasManifestChanges, true);
});

test('computeVersionPlan keeps build numbers unchanged when re-uploading same version', () => {
  const options = parseArgs(['1.11.0', '--no-build', '--skip-git']);
  const plan = computeVersionPlan({
    packageJson: samplePackageJson,
    appJson: sampleAppJson,
    options,
  });

  assert.equal(plan.nextVersion, '1.11.0');
  assert.equal(plan.nextIosBuild, 30);
  assert.equal(plan.nextAndroidCode, 28);
  assert.equal(plan.hasManifestChanges, false);
});

test('computeVersionPlan throws when package.json and app.json versions diverge', () => {
  assert.throws(
    () =>
      computeVersionPlan({
        packageJson: { version: '1.11.0' },
        appJson: { expo: { version: '1.10.0', ios: { buildNumber: '30' }, android: { versionCode: 28 } } },
        options: parseArgs(['patch']),
      }),
    /版本号不一致/,
  );
});

test('applyVersionUpdates updates package.json and app.json with string ios.buildNumber and numeric android.versionCode', () => {
  const plan = computeVersionPlan({
    packageJson: samplePackageJson,
    appJson: sampleAppJson,
    options: parseArgs(['patch']),
  });

  const updated = applyVersionUpdates({
    packageJsonText: JSON.stringify(samplePackageJson, null, 2),
    appJsonText: JSON.stringify(sampleAppJson, null, 2),
    plan,
  });

  const nextPkg = JSON.parse(updated.packageJsonText);
  const nextApp = JSON.parse(updated.appJsonText);

  assert.equal(nextPkg.version, '1.11.1');
  assert.equal(nextApp.expo.version, '1.11.1');
  assert.equal(nextApp.expo.ios.buildNumber, '31');
  assert.equal(typeof nextApp.expo.ios.buildNumber, 'string');
  assert.equal(nextApp.expo.android.versionCode, 29);
  assert.equal(typeof nextApp.expo.android.versionCode, 'number');
  assert.ok(updated.packageJsonText.endsWith('\n'));
  assert.ok(updated.appJsonText.endsWith('\n'));
});

test('extractGitHubRepoUrl normalizes HTTPS and SSH GitHub remotes', () => {
  assert.equal(
    extractGitHubRepoUrl('https://github.com/lusfern/v2pal.git'),
    'https://github.com/lusfern/v2pal',
  );
  assert.equal(
    extractGitHubRepoUrl('git@github.com:lusfern/v2pal.git'),
    'https://github.com/lusfern/v2pal',
  );
  assert.equal(extractGitHubRepoUrl('https://example.com/foo/bar.git'), null);
});

test('parseCommitSubject and generateReleaseNotes group commits and filter release noise', () => {
  assert.equal(parseCommitSubject('chore: release v1.11.0'), null);
  assert.equal(parseCommitSubject('chore: bump Android versionCode to 28'), null);
  assert.equal(parseCommitSubject('Merge branch main into feat'), null);

  const notes = generateReleaseNotes({
    version: '1.12.0',
    previousTag: 'v1.11.0',
    repoUrl: 'https://github.com/lusfern/v2pal',
    commits: [
      { hash: '811f82e000', subject: 'feat(ech): migrate Android ECH transport to shared Rust core' },
      { hash: 'cd33184000', subject: 'fix(android): pre-register widget layouts on startup' },
      { hash: 'c76f856000', subject: 'chore: bump Android versionCode to 28' },
      { hash: '7644940000', subject: 'chore: release v1.11.0' },
      { hash: 'dc17541000', subject: 'style(home): show highlighted pin beside node' },
    ],
  });

  assert.match(notes, /## V2Pal v1\.12\.0/);
  assert.match(notes, /### 新功能\n\n- \*\*ech\*\*: migrate Android ECH transport to shared Rust core \(`811f82e`\)/);
  assert.match(notes, /### 问题修复\n\n- \*\*android\*\*: pre-register widget layouts on startup \(`cd33184`\)/);
  assert.match(notes, /### 体验与重构\n\n- \*\*home\*\*: show highlighted pin beside node \(`dc17541`\)/);
  assert.doesNotMatch(notes, /bump Android versionCode/);
  assert.doesNotMatch(notes, /release v1\.11\.0/);
  assert.match(notes, /\*\*Full Changelog\*\*: https:\/\/github\.com\/lusfern\/v2pal\/compare\/v1\.11\.0\.\.\.v1\.12\.0/);
});

test('buildExecutionPlan resolves artifact paths and channel upload readiness', () => {
  const options = parseArgs(['minor']);
  const plan = computeVersionPlan({
    packageJson: samplePackageJson,
    appJson: sampleAppJson,
    options,
  });

  const execPlan = buildExecutionPlan({
    rootDir: '/repo',
    plan,
    options,
    easJson: { submit: { production: { android: { track: 'internal' } } } },
    hasPlayKeyFile: false,
    iosUploadConfig: { ready: true, mode: 'apiKey', label: '本地 altool (API Key)' },
  });

  assert.equal(execPlan.artifacts.releaseDir, path.join('/repo', 'releases', 'v1.12.0'));
  assert.equal(execPlan.artifacts.iosIpa, path.join('/repo', 'releases', 'v1.12.0', 'build-v1.12.0-ios.ipa'));
  assert.equal(execPlan.artifacts.androidAab, path.join('/repo', 'releases', 'v1.12.0', 'build-v1.12.0-play.aab'));
  assert.equal(execPlan.artifacts.androidApk, path.join('/repo', 'releases', 'v1.12.0', 'build-v1.12.0-android.apk'));
  assert.equal(execPlan.checks.runCloudkit, true);
  assert.equal(execPlan.git.otaBranch, true);
  assert.equal(execPlan.uploads.github, true);
  assert.equal(execPlan.uploads.ios, true);
  assert.equal(execPlan.uploads.iosSubmitReady, true);
  assert.equal(execPlan.uploads.iosSubmitLabel, '本地 altool (API Key)');
  assert.equal(execPlan.uploads.android, true);
  assert.equal(execPlan.uploads.playSubmitReady, false);

  const bumpOnlyOptions = parseArgs(['--bump-build-only']);
  const bumpOnlyPlan = computeVersionPlan({
    packageJson: samplePackageJson,
    appJson: sampleAppJson,
    options: bumpOnlyOptions,
  });
  const bumpOnlyExecPlan = buildExecutionPlan({
    rootDir: '/repo',
    plan: bumpOnlyPlan,
    options: bumpOnlyOptions,
    easJson: {},
    hasPlayKeyFile: false,
  });
  assert.equal(bumpOnlyExecPlan.git.otaBranch, false);

  const skipGitOptions = parseArgs(['patch', '--skip-git']);
  const skipGitPlan = computeVersionPlan({
    packageJson: samplePackageJson,
    appJson: sampleAppJson,
    options: skipGitOptions,
  });
  assert.equal(skipGitPlan.otaBranch, 'ota/v1.11.1');
  const skipGitExecPlan = buildExecutionPlan({
    rootDir: '/repo',
    plan: skipGitPlan,
    options: skipGitOptions,
    easJson: {},
    hasPlayKeyFile: false,
  });
  assert.equal(skipGitExecPlan.git.otaBranch, false);
});

test('parseEnvFile parses quotes, exports, and inline comments safely', () => {
  const parsed = parseEnvFile(`
    # comment
    export ASC_API_KEY_ID="ABC1234567"
    ASC_API_ISSUER_ID='11111111-2222-3333-4444-555555555555'
    APPLE_ID=dev@example.com # inline comment
  `);

  assert.equal(parsed.ASC_API_KEY_ID, 'ABC1234567');
  assert.equal(parsed.ASC_API_ISSUER_ID, '11111111-2222-3333-4444-555555555555');
  assert.equal(parsed.APPLE_ID, 'dev@example.com');
});

test('resolveIosLocalUploadConfig and buildAltoolUploadCommand support API Key, Apple ID, and missing credentials', () => {
  const apiKeyCfg = resolveIosLocalUploadConfig({
    env: {},
    envLocalText: [
      'ASC_API_KEY_ID=KEY1234567',
      'ASC_API_ISSUER_ID=00000000-0000-0000-0000-000000000000',
      'ASC_API_KEY_PATH=~/keys/AuthKey_KEY1234567.p8',
    ].join('\n'),
    homeDir: '/Users/tester',
    fileExists: (p) => p === '/Users/tester/keys/AuthKey_KEY1234567.p8',
  });
  assert.equal(apiKeyCfg.ready, true);
  assert.equal(apiKeyCfg.mode, 'apiKey');
  assert.equal(apiKeyCfg.extraEnv.API_PRIVATE_KEYS_DIR, '/Users/tester/keys');

  const apiKeyCmd = buildAltoolUploadCommand({
    ipaPath: '/repo/releases/v1.12.0/build-v1.12.0-ios.ipa',
    config: apiKeyCfg,
  });
  assert.equal(apiKeyCmd.cmd, 'xcrun');
  assert.deepEqual(apiKeyCmd.args, [
    'altool',
    '--upload-app',
    '--type',
    'ios',
    '--file',
    '/repo/releases/v1.12.0/build-v1.12.0-ios.ipa',
    '--apiKey',
    'KEY1234567',
    '--apiIssuer',
    '00000000-0000-0000-0000-000000000000',
  ]);
  assert.equal(apiKeyCmd.env.API_PRIVATE_KEYS_DIR, '/Users/tester/keys');
  assert.doesNotMatch(apiKeyCmd.display, /KEY1234567/);

  const appleIdCfg = resolveIosLocalUploadConfig({
    env: {},
    envLocalText: [
      'APPLE_ID=dev@example.com',
      'APPLE_APP_SPECIFIC_PASSWORD=@keychain:AC_PASSWORD',
    ].join('\n'),
  });
  assert.equal(appleIdCfg.ready, true);
  assert.equal(appleIdCfg.mode, 'appleId');
  const appleIdCmd = buildAltoolUploadCommand({
    ipaPath: '/repo/build.ipa',
    config: appleIdCfg,
  });
  assert.deepEqual(appleIdCmd.args, [
    'altool',
    '--upload-app',
    '--type',
    'ios',
    '--file',
    '/repo/build.ipa',
    '-u',
    'dev@example.com',
    '-p',
    '@keychain:AC_PASSWORD',
  ]);
  assert.doesNotMatch(appleIdCmd.display, /dev@example\.com/);

  const missingCfg = resolveIosLocalUploadConfig({ env: {}, envLocalText: '' });
  assert.equal(missingCfg.ready, false);
  assert.equal(missingCfg.mode, 'missing');
  assert.throws(
    () => buildAltoolUploadCommand({ ipaPath: '/repo/build.ipa', config: missingCfg }),
    /未检测到本地 iOS 上传凭据/,
  );

  const missingKeyFileCfg = resolveIosLocalUploadConfig({
    env: {},
    envLocalText: [
      'ASC_API_KEY_ID=KEY1234567',
      'ASC_API_ISSUER_ID=00000000-0000-0000-0000-000000000000',
      'ASC_API_KEY_PATH=/nonexistent/AuthKey_KEY1234567.p8',
    ].join('\n'),
    fileExists: () => false,
  });
  assert.equal(missingKeyFileCfg.ready, false);
  assert.equal(missingKeyFileCfg.mode, 'invalid');
});
