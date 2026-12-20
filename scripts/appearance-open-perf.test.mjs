import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');

function readRepoFile(relativePath) {
  return readFileSync(path.join(REPO_ROOT, relativePath), 'utf8');
}

test('appearance screen defers iOS SwiftUIColorPicker mount with fixed slot placeholder', () => {
  const source = readRepoFile('src/app/appearance.tsx');

  assert.match(
    source,
    /const \[showNativeColorPicker, setShowNativeColorPicker\] = useState\(false\);/,
    'SwiftUIColorPicker should start unmounted on the first frame',
  );
  assert.match(
    source,
    /requestAnimationFrame\(\(\) => \{\s*timerId = setTimeout\(\(\) => \{[\s\S]*?setShowNativeColorPicker\(true\);/,
    'SwiftUIColorPicker mount should be scheduled after transition via rAF + setTimeout',
  );
  assert.match(
    source,
    /cancelAnimationFrame\(rafId\);[\s\S]*?clearTimeout\(timerId\);/,
    'deferred ColorPicker mount effect must clean up rAF and timer on unmount',
  );
  assert.match(
    source,
    /<View style=\{styles\.colorPickerSlot\}>\s*\{showNativeColorPicker \? \(\s*<SwiftUIHost/,
    'SwiftUIHost should be wrapped in a fixed-size slot to prevent horizontal layout shift',
  );
  assert.match(
    source,
    /colorPickerSlot:\s*\{[\s\S]*?width:\s*\d+,[\s\S]*?height:\s*\d+,/,
    'colorPickerSlot should define explicit width and height',
  );
});

test('AppIconPicker avoids synchronous native require/IPC on initial render and caches icon state', () => {
  const source = readRepoFile('src/components/app-icon-picker.tsx');

  assert.doesNotMatch(
    source,
    /useState(?:<[^>]+>)?\(\(\) => getAppIconsModule\(\)\)/,
    'AppIconPicker must not synchronously require expo-alternate-app-icons during initial render',
  );
  assert.doesNotMatch(
    source,
    /useState(?:<[^>]+>)?\(\(\) => readInitialAppIconState\(/,
    'AppIconPicker must not synchronously call getAppIconName() during initial render',
  );
  assert.match(
    source,
    /let hasCachedCurrentIcon = false;\s*let cachedCurrentIconName: string \| null \| undefined;/,
    'AppIconPicker should keep module-level cache for the last read icon name',
  );
  assert.match(
    source,
    /requestAnimationFrame\(\(\) => \{\s*timerId = setTimeout\(\(\) => \{\s*if \(cancelled\) return;\s*refreshIcon\(\);/,
    'AppIconPicker should defer native module lookup and getAppIconName() until after transition',
  );
  assert.match(
    source,
    /await mod\.setAlternateAppIcon\(name\);\s*setCachedCurrentIconName\(name\);/,
    'AppIconPicker should update cachedCurrentIconName after switching icons',
  );
});

test('AmbientBrandGlow delays drift repeat animation until after modal transition', () => {
  const source = readRepoFile('src/components/OnboardingMotion.tsx');

  assert.match(
    source,
    /const AMBIENT_DRIFT_START_DELAY_MS = \d+;/,
    'AmbientBrandGlow should define a startup delay constant for the drift loop',
  );
  assert.match(
    source,
    /const timerId = setTimeout\(\(\) => \{\s*drift\.value = withRepeat\(/,
    'AmbientBrandGlow should delay starting the Skia drift loop animation',
  );
  assert.match(
    source,
    /return \(\) => \{\s*clearTimeout\(timerId\);\s*cancelAnimation\(drift\);\s*\};/,
    'AmbientBrandGlow should clear the startup timer and cancel drift animation on cleanup',
  );
});
