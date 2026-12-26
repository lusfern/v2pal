import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import {
  computeNativeFingerprint,
  ensureFreshNativeDir,
  writeNativeFingerprint,
} from './run-native.mjs';

function createFixtureProject() {
  const dir = mkdtempSync(join(tmpdir(), 'v2pal-run-native-'));
  mkdirSync(join(dir, 'plugins'), { recursive: true });
  mkdirSync(join(dir, 'modules/v2pal-ech/ios'), { recursive: true });
  mkdirSync(join(dir, 'modules/v2pal-ech/android'), { recursive: true });
  mkdirSync(join(dir, 'src'), { recursive: true });
  writeFileSync(join(dir, 'app.json'), JSON.stringify({ expo: { name: 'V2Pal', plugins: [] } }));
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({ version: '1.12.0', dependencies: { expo: '~58.1.1' } }),
  );
  writeFileSync(join(dir, 'plugins/withDemo.js'), 'module.exports = (c) => c;');
  writeFileSync(join(dir, 'modules/v2pal-ech/ios/Ech.swift'), '// ios');
  writeFileSync(join(dir, 'modules/v2pal-ech/android/Ech.kt'), '// android');
  writeFileSync(join(dir, 'src/index.ts'), 'export const x = 1;');
  return dir;
}

test('computeNativeFingerprint ignores JS src edits and opposite-platform native files', () => {
  const dir = createFixtureProject();
  try {
    const beforeIos = computeNativeFingerprint(dir, 'ios');
    writeFileSync(join(dir, 'src/index.ts'), 'export const x = 2;');
    writeFileSync(join(dir, 'modules/v2pal-ech/android/Ech.kt'), '// android changed');
    assert.equal(computeNativeFingerprint(dir, 'ios'), beforeIos);

    writeFileSync(join(dir, 'modules/v2pal-ech/ios/Ech.swift'), '// ios changed');
    assert.notEqual(computeNativeFingerprint(dir, 'ios'), beforeIos);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('ensureFreshNativeDir cleans unstamped, stale, and forced dirs while preserving up-to-date dirs', () => {
  const dir = createFixtureProject();
  try {
    // Missing ios/ -> no-op
    const missing = ensureFreshNativeDir(dir, 'ios');
    assert.equal(missing.cleaned, false);
    assert.equal(missing.reason, 'missing');

    // Unstamped ios/ -> cleaned
    mkdirSync(join(dir, 'ios'), { recursive: true });
    const unstamped = ensureFreshNativeDir(dir, 'ios');
    assert.equal(unstamped.cleaned, true);
    assert.equal(unstamped.reason, 'unstamped');
    assert.equal(existsSync(join(dir, 'ios')), false);

    // Re-created & stamped -> preserved
    mkdirSync(join(dir, 'ios'), { recursive: true });
    assert.equal(writeNativeFingerprint(dir, 'ios', unstamped.fingerprint), true);
    const upToDate = ensureFreshNativeDir(dir, 'ios');
    assert.equal(upToDate.cleaned, false);
    assert.equal(upToDate.reason, 'up-to-date');
    assert.equal(existsSync(join(dir, 'ios')), true);

    // Native dependency change -> cleaned as stale
    writeFileSync(
      join(dir, 'package.json'),
      JSON.stringify({
        version: '1.12.0',
        dependencies: { expo: '~58.1.1', 'expo-observe': '~58.1.2' },
      }),
    );
    const stale = ensureFreshNativeDir(dir, 'ios');
    assert.equal(stale.cleaned, true);
    assert.equal(stale.reason, 'stale');
    assert.equal(existsSync(join(dir, 'ios')), false);

    // Forced clean even when up-to-date
    mkdirSync(join(dir, 'ios'), { recursive: true });
    writeNativeFingerprint(dir, 'ios', stale.fingerprint);
    const forced = ensureFreshNativeDir(dir, 'ios', { forceClean: true });
    assert.equal(forced.cleaned, true);
    assert.equal(forced.reason, 'forced');
    assert.equal(existsSync(join(dir, 'ios')), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
