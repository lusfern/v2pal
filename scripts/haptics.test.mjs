import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import ts from 'typescript';

const ROOT_DIR = path.resolve(new URL('..', import.meta.url).pathname);

function loadTsModule(relativePath, imports = {}) {
  const fullPath = path.join(ROOT_DIR, relativePath);
  const { outputText } = ts.transpileModule(readFileSync(fullPath, 'utf8'), {
    fileName: fullPath,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  });
  const mod = { exports: {} };
  const fn = new Function('require', 'exports', 'module', outputText);
  fn(
    (name) => {
      if (!(name in imports)) {
        throw new Error(`Unexpected require("${name}") in ${relativePath}`);
      }
      return imports[name];
    },
    mod.exports,
    mod,
  );
  return mod.exports;
}

function createFakeExpoHaptics() {
  const calls = [];
  return {
    calls,
    mod: {
      ImpactFeedbackStyle: { Light: 'light', Medium: 'medium', Heavy: 'heavy' },
      NotificationFeedbackType: { Success: 'success', Warning: 'warning', Error: 'error' },
      AndroidHaptics: { Context_Click: 'context-click', Gesture_Start: 'gesture-start' },
      async selectionAsync() {
        calls.push(['selectionAsync']);
      },
      async impactAsync(style) {
        calls.push(['impactAsync', style]);
      },
      async notificationAsync(type) {
        calls.push(['notificationAsync', type]);
      },
      async performAndroidHapticsAsync(type) {
        calls.push(['performAndroidHapticsAsync', type]);
      },
    },
  };
}

test('parseHapticsEnabled defaults to true and disables only on "0"', () => {
  const fake = createFakeExpoHaptics();
  const haptics = loadTsModule('src/utils/haptics.ts', { 'expo-haptics': fake.mod });

  assert.equal(haptics.parseHapticsEnabled(null), true);
  assert.equal(haptics.parseHapticsEnabled(undefined), true);
  assert.equal(haptics.parseHapticsEnabled(''), true);
  assert.equal(haptics.parseHapticsEnabled('1'), true);
  assert.equal(haptics.parseHapticsEnabled('0'), false);
});

test('haptics wrapper gates all expo-haptics methods on runtimeHapticsEnabled', async () => {
  const fake = createFakeExpoHaptics();
  const haptics = loadTsModule('src/utils/haptics.ts', { 'expo-haptics': fake.mod });

  assert.equal(haptics.getRuntimeHapticsEnabled(), true);

  await haptics.selectionAsync();
  await haptics.impactAsync(haptics.ImpactFeedbackStyle.Light);
  await haptics.notificationAsync(haptics.NotificationFeedbackType.Success);
  await haptics.performAndroidHapticsAsync(haptics.AndroidHaptics.Context_Click);

  assert.deepEqual(fake.calls, [
    ['selectionAsync'],
    ['impactAsync', 'light'],
    ['notificationAsync', 'success'],
    ['performAndroidHapticsAsync', 'context-click'],
  ]);

  fake.calls.length = 0;
  haptics.setRuntimeHapticsEnabled(false);
  assert.equal(haptics.getRuntimeHapticsEnabled(), false);

  await haptics.selectionAsync();
  await haptics.impactAsync(haptics.ImpactFeedbackStyle.Heavy);
  await haptics.notificationAsync(haptics.NotificationFeedbackType.Error);
  await haptics.performAndroidHapticsAsync(haptics.AndroidHaptics.Gesture_Start);

  assert.deepEqual(fake.calls, []);

  haptics.setRuntimeHapticsEnabled(true);
  await haptics.selectionAsync();
  assert.deepEqual(fake.calls, [['selectionAsync']]);
});

test('toast helpers respect runtimeHapticsEnabled', () => {
  const fake = createFakeExpoHaptics();
  const haptics = loadTsModule('src/utils/haptics.ts', { 'expo-haptics': fake.mod });
  const toastCalls = [];
  const toast = loadTsModule('src/utils/toast.ts', {
    burnt: {
      toast(options) {
        toastCalls.push(options);
      },
    },
    '@/utils/haptics': haptics,
  });

  haptics.setRuntimeHapticsEnabled(true);
  toast.toastSuccess('已保存');
  toast.toastSuccess('已复制', { iosIcon: 'doc.on.doc' });
  toast.toastError('保存失败');
  toast.toastInfo('提示');

  assert.deepEqual(
    toastCalls.map((c) => c.haptic),
    ['success', 'success', 'error', 'none'],
  );

  toastCalls.length = 0;
  haptics.setRuntimeHapticsEnabled(false);
  toast.toastSuccess('已保存');
  toast.toastSuccess('已复制', { iosIcon: 'doc.on.doc' });
  toast.toastError('保存失败');
  toast.toastInfo('提示');

  assert.deepEqual(
    toastCalls.map((c) => c.haptic),
    ['none', 'none', 'none', 'none'],
  );
});

test('no source file outside src/utils/haptics.ts imports expo-haptics directly', () => {
  const srcDir = path.join(ROOT_DIR, 'src');
  const offenders = [];

  function walk(dir) {
    for (const entry of readdirSync(dir)) {
      const full = path.join(dir, entry);
      const stat = statSync(full);
      if (stat.isDirectory()) {
        walk(full);
      } else if (/\.(ts|tsx|js|jsx)$/.test(entry)) {
        const rel = path.relative(ROOT_DIR, full).replace(/\\/g, '/');
        if (rel === 'src/utils/haptics.ts') continue;
        const content = readFileSync(full, 'utf8');
        if (/from\s+['"]expo-haptics['"]/.test(content)) {
          offenders.push(rel);
        }
      }
    }
  }

  walk(srcDir);
  assert.deepEqual(offenders, []);
});

test('haptics preference is wired into storage, ThemeProvider, iCloud sync, and Settings UI', () => {
  const storageSrc = readFileSync(path.join(ROOT_DIR, 'src/store/storage.ts'), 'utf8');
  const themeSrc = readFileSync(path.join(ROOT_DIR, 'src/theme/ThemeProvider.tsx'), 'utf8');
  const syncSrc = readFileSync(path.join(ROOT_DIR, 'src/services/cloud/sync.ios.ts'), 'utf8');
  const homeSettingsSrc = readFileSync(path.join(ROOT_DIR, 'src/app/home-settings.tsx'), 'utf8');
  const featuresSettingsSrc = readFileSync(
    path.join(ROOT_DIR, 'src/components/settings/SettingsFeaturesSection.tsx'),
    'utf8',
  );

  assert.match(storageSrc, /HAPTICS_ENABLED:\s*'v2ex_haptics_enabled_v1'/);
  assert.match(themeSrc, /STORAGE_KEYS\.HAPTICS_ENABLED/);
  assert.match(themeSrc, /setRuntimeHapticsEnabled/);
  assert.match(syncSrc, /K\.HAPTICS_ENABLED/);
  assert.match(homeSettingsSrc, /震动反馈/);
  assert.match(homeSettingsSrc, /setHapticsEnabled/);
  assert.doesNotMatch(featuresSettingsSrc, /震动反馈/);
});

test('topic list cards trigger selection haptic when opening a topic without duplicating in search', () => {
  const topicCardSrc = readFileSync(path.join(ROOT_DIR, 'src/components/TopicCard.tsx'), 'utf8');
  const weeklyCardSrc = readFileSync(
    path.join(ROOT_DIR, 'src/components/WeeklyHotTopicCard.tsx'),
    'utf8',
  );
  const searchSrc = readFileSync(
    path.join(ROOT_DIR, 'src/app/(drawer)/(tabs)/(search)/search.tsx'),
    'utf8',
  );

  assert.match(
    topicCardSrc,
    /onPress=\{\(\) => \{\s*if \(isDrawerGestureBlockingTap\(\)\) return;\s*void Haptics\.selectionAsync\(\);\s*onPress\(topic\);\s*\}\}/,
  );
  assert.match(
    weeklyCardSrc,
    /const handleOpenTopic = \(\) => \{\s*if \(isDrawerGestureBlockingTap\(\)\) return;\s*void Haptics\.selectionAsync\(\);\s*onPress\(topic\);\s*\};/,
  );
  assert.match(searchSrc, /<TopicCard\s+topic=\{item\}\s+onPress=\{openTopic\}/);
});
