import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');

function readRepoFile(relativePath) {
  return readFileSync(path.join(REPO_ROOT, relativePath), 'utf8');
}

const hooks = registerHooks({
  resolve(name, context, next) {
    if (name === 'expo-router') {
      return {
        shortCircuit: true,
        url: 'data:text/javascript,' + encodeURIComponent('export function useNavigation() { return {}; }'),
      };
    }
    return next(name, context);
  },
});

const { scheduleTransitionSettled } = await import('../src/hooks/useTransitionSettled.ts');
hooks.deregister();

test('scheduleTransitionSettled settles on open transitionEnd and ignores closing transitionEnd', async () => {
  const listeners = new Set();
  let unsubscribed = false;
  const navigation = {
    addListener(event, cb) {
      assert.equal(event, 'transitionEnd');
      listeners.add(cb);
      return () => {
        unsubscribed = true;
        listeners.delete(cb);
      };
    },
  };

  let settledCount = 0;
  const cleanup = scheduleTransitionSettled({
    navigation,
    fallbackDelayMs: 500,
    onSettled: () => {
      settledCount += 1;
    },
  });

  // closing: true should be ignored
  for (const cb of listeners) cb({ data: { closing: true } });
  assert.equal(settledCount, 0);

  // closing: false should settle immediately (no rAF in Node)
  for (const cb of listeners) cb({ data: { closing: false } });
  assert.equal(settledCount, 1);

  // duplicate events must not double-fire
  for (const cb of listeners) cb({ data: { closing: false } });
  assert.equal(settledCount, 1);

  cleanup();
  assert.equal(unsubscribed, true);
});

test('scheduleTransitionSettled falls back to timer when transitionEnd never fires and respects extraDelayMs', async () => {
  let settledCount = 0;
  const cleanup = scheduleTransitionSettled({
    navigation: {},
    fallbackDelayMs: 20,
    extraDelayMs: 25,
    onSettled: () => {
      settledCount += 1;
    },
  });

  await delay(30);
  assert.equal(settledCount, 0, 'should wait for extraDelayMs after fallback triggers');

  await delay(35);
  assert.equal(settledCount, 1);
  cleanup();
});

test('scheduleTransitionSettled cleanup prevents pending callbacks from firing', async () => {
  let settledCount = 0;
  const cleanup = scheduleTransitionSettled({
    navigation: {},
    fallbackDelayMs: 20,
    onSettled: () => {
      settledCount += 1;
    },
  });

  cleanup();
  await delay(40);
  assert.equal(settledCount, 0);
});

test('appearance screen defers iOS SwiftUIColorPicker mount until after transition with fixed slot placeholder', () => {
  const source = readRepoFile('src/app/appearance.tsx');

  assert.match(
    source,
    /const showNativeColorPicker = useTransitionSettled\(\{\s*enabled: Platform\.OS === 'ios',\s*extraDelayMs: NATIVE_COLOR_PICKER_STAGGER_DELAY_MS,\s*\}\);/,
    'SwiftUIColorPicker should wait for transitionEnd with a stagger delay on iOS',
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

test('AppIconPicker avoids synchronous native require/IPC on initial render and defers refresh until settled', () => {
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
    /return scheduleTransitionSettled\(\{\s*navigation,\s*onSettled: \(\) => refreshIcon\(\),\s*\}\);/,
    'AppIconPicker should defer native module lookup and getAppIconName() until after transition',
  );
  assert.match(
    source,
    /await mod\.setAlternateAppIcon\(name\);\s*setCachedCurrentIconName\(name\);/,
    'AppIconPicker should update cachedCurrentIconName after switching icons',
  );
});

test('PersonalizationScreen defers Skia AmbientBrandGlow mount until modal transition settles', () => {
  const screenSource = readRepoFile('src/components/PersonalizationScreen.tsx');
  const motionSource = readRepoFile('src/components/OnboardingMotion.tsx');

  assert.match(
    screenSource,
    /<AmbientBrandGlow\s+brandColor=\{colors\.brand\}\s+isDark=\{colors\.isDark\}\s+deferMount\s*\/>/,
    'PersonalizationScreen should pass deferMount to AmbientBrandGlow',
  );
  assert.match(
    motionSource,
    /const transitionSettled = useTransitionSettled\(\{ enabled: deferMount \}\);\s*if \(deferMount && !transitionSettled\) \{\s*return null;\s*\}/,
    'AmbientBrandGlow should avoid mounting Skia Canvas until transition settles when deferMount is true',
  );
  assert.match(
    motionSource,
    /const AMBIENT_DRIFT_START_DELAY_MS = \d+;/,
    'AmbientBrandGlow should define a startup delay constant for the drift loop',
  );
  assert.match(
    motionSource,
    /const timerId = setTimeout\(\(\) => \{\s*drift\.value = withRepeat\(/,
    'AmbientBrandGlow should delay starting the Skia drift loop animation',
  );
  assert.match(
    motionSource,
    /return \(\) => \{\s*clearTimeout\(timerId\);\s*cancelAnimation\(drift\);\s*\};/,
    'AmbientBrandGlow should clear the startup timer and cancel drift animation on cleanup',
  );
});

test('appearance screen renders a compact current-icon row that opens native formSheet /app-icon', () => {
  const appearanceSource = readRepoFile('src/app/appearance.tsx');
  const layoutSource = readRepoFile('src/app/_layout.tsx');

  assert.doesNotMatch(
    appearanceSource,
    /<AppIconPicker\s*\/>/,
    'appearance screen should not inline the full 4-icon grid directly',
  );
  assert.match(
    appearanceSource,
    /useCurrentAppIcon\(\)/,
    'appearance screen should subscribe to the current app icon thumbnail',
  );
  assert.match(
    appearanceSource,
    /router\.push\('\/app-icon'\)/,
    'tapping the app icon row should open /app-icon',
  );
  assert.match(
    layoutSource,
    /name="app-icon"[\s\S]*?presentation:\s*'formSheet'[\s\S]*?sheetAllowedDetents:\s*\[0\.32\]/,
    'iOS /app-icon route should present as a compact native formSheet',
  );
});
