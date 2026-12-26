import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const readText = (relPath) => readFileSync(new URL('../' + relPath, import.meta.url), 'utf8');
const readJson = (relPath) => JSON.parse(readText(relPath));

test('app.json and eas.json configure Expo Observe and production symbol uploads', () => {
  const appConfig = readJson('app.json');
  assert.ok(appConfig.expo?.extra?.eas?.projectId, 'extra.eas.projectId should be present');
  const plugins = appConfig.expo?.plugins ?? [];
  const hasObservePlugin = plugins.some(
    (entry) => entry === 'expo-observe' || (Array.isArray(entry) && entry[0] === 'expo-observe'),
  );
  assert.equal(hasObservePlugin, true, 'expo-observe plugin should be registered in app.json');

  const easConfig = readJson('eas.json');
  assert.equal(easConfig.build?.production?.uploadSourceMaps, true);
  assert.equal(easConfig.build?.production?.ios?.uploadDebugSymbols, true);
  assert.equal(easConfig.build?.production?.android?.uploadDebugSymbols, true);
});

test('root layout configures Observe Expo Router integration and wraps app in ObserveRoot', () => {
  const layoutSource = readText('src/app/_layout.tsx');
  assert.match(layoutSource, /Observe\.configure\s*\(/);
  assert.match(layoutSource, /'expo-router'\s*:\s*\{/);
  assert.match(layoutSource, /filteredParams\s*:\s*\[[^\]]*'username'[^\]]*\]/);
  assert.match(layoutSource, /<ObserveRoot\s+errorBoundaryFallback=/);
  assert.doesNotMatch(
    layoutSource,
    /dispatchInDebug\s*:\s*true/,
    'dispatchInDebug: true should not remain enabled in committed code',
  );
});

test('entry screens instrument markInteractive via useObserve', () => {
  const entryScreens = [
    'src/screens/HomeScreen.tsx',
    'src/screens/HomeScreen.android.tsx',
    'src/app/onboarding.tsx',
    'src/app/web-signin.tsx',
    'src/app/(drawer)/(tabs)/(home,nodes,notifications,me,search,settings)/topic/[id].tsx',
    'src/app/(drawer)/(tabs)/(home,nodes,notifications,me,search,settings)/node/[name].tsx',
    'src/app/(drawer)/(tabs)/(home,nodes,notifications,me,search,settings)/member/[username].tsx',
  ];
  for (const screenPath of entryScreens) {
    const source = readText(screenPath);
    assert.match(source, /useObserve\(\)/, `${screenPath} should call useObserve()`);
    assert.match(source, /markInteractive\(\)/, `${screenPath} should call markInteractive()`);
  }
});

test('ObserveErrorFallback hides splash screen so startup crashes never deadlock on black screen', () => {
  const fallbackSource = readText('src/components/ObserveErrorFallback.tsx');
  assert.match(fallbackSource, /SplashScreen\.hideAsync\(\)/);
});
