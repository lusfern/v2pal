// Run with node --test scripts/widget-android-registration.test.mjs (Node 24).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const ts = require('typescript');

const REPO_ROOT = path.resolve(import.meta.dirname, '..');

function loadAndroidWidgetModule(relPath, { createWidget }) {
  const fullPath = path.join(REPO_ROOT, relPath);
  const source = fs.readFileSync(fullPath, 'utf8');
  const { outputText } = ts.transpileModule(source, {
    fileName: fullPath,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.React,
      esModuleInterop: true,
    },
  });

  const typesSource = fs.readFileSync(path.join(REPO_ROOT, 'src/widgets/types.ts'), 'utf8');
  const typesTranspiled = ts.transpileModule(typesSource, {
    fileName: path.join(REPO_ROOT, 'src/widgets/types.ts'),
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  });
  const typesMod = { exports: {} };
  vm.runInNewContext(typesTranspiled.outputText, {
    module: typesMod,
    exports: typesMod.exports,
    require: () => ({}),
  });

  const noopComponent = () => null;
  const noopModifier = () => ({});
  const customRequire = (specifier) => {
    if (specifier === 'expo-widgets') {
      return { createWidget };
    }
    if (specifier === '@expo/ui/jetpack-compose') {
      return new Proxy({}, { get: () => noopComponent });
    }
    if (specifier === '@expo/ui/jetpack-compose/modifiers') {
      return new Proxy({}, { get: () => noopModifier });
    }
    if (specifier === './types') {
      return typesMod.exports;
    }
    if (specifier === 'react' || specifier === 'react/jsx-runtime') {
      return {
        createElement: () => null,
        Fragment: Symbol('Fragment'),
        jsx: () => null,
        jsxs: () => null,
      };
    }
    throw new Error(`Unexpected require(${specifier}) in ${relPath}`);
  };

  const mod = { exports: {} };
  vm.runInNewContext(outputText, {
    module: mod,
    exports: mod.exports,
    require: customRequire,
    __DEV__: false,
    console,
  });

  return { exports: mod.exports, types: typesMod.exports };
}

const ANDROID_WIDGET_CASES = [
  {
    file: 'src/widgets/HotTopicsWidget.android.tsx',
    exportName: 'HotTopicsWidget',
    expectedName: 'HotTopicsWidget',
    initialPropsKey: 'INITIAL_HOT_TOPICS_WIDGET_PROPS',
  },
  {
    file: 'src/widgets/HotTopicPosterWidget.android.tsx',
    exportName: 'HotTopicPosterWidget',
    expectedName: 'HotTopicPosterWidget',
    initialPropsKey: 'INITIAL_HOT_TOPIC_POSTER_WIDGET_PROPS',
  },
  {
    file: 'src/widgets/DailyCheckinWidget.android.tsx',
    exportName: 'DailyCheckinWidget',
    expectedName: 'DailyCheckinWidget',
    initialPropsKey: 'INITIAL_DAILY_CHECKIN_WIDGET_PROPS',
  },
  {
    file: 'src/widgets/NodeTopicsWidget.android.tsx',
    exportName: 'NodeTopicsWidget',
    expectedName: 'NodeTopicsWidget',
    initialPropsKey: 'INITIAL_NODE_TOPICS_WIDGET_PROPS',
  },
];

for (const widgetCase of ANDROID_WIDGET_CASES) {
  test(`${widgetCase.expectedName} registers layout and initialProps eagerly on Android module load`, () => {
    const createCalls = [];
    const reloadCalls = [];
    const snapshotCalls = [];

    const { exports: modExports, types } = loadAndroidWidgetModule(widgetCase.file, {
      createWidget(name, layout, initialProps) {
        createCalls.push({ name, layout, initialProps });
        return {
          reload() {
            reloadCalls.push(name);
          },
          updateSnapshot(props) {
            snapshotCalls.push(props);
          },
        };
      },
    });

    assert.equal(
      createCalls.length,
      1,
      `Expected ${widgetCase.file} to call createWidget immediately at module load so Android SharedPreferences has the layout before a widget is added to the home screen`,
    );
    assert.equal(createCalls[0].name, widgetCase.expectedName);
    assert.equal(typeof createCalls[0].layout, 'function');
    assert.deepEqual(createCalls[0].initialProps, types[widgetCase.initialPropsKey]);
    assert.equal(reloadCalls.length, 0, 'Module load registration should not trigger reload()');
    assert.equal(
      snapshotCalls.length,
      0,
      'Module load registration should not overwrite persisted props via updateSnapshot()',
    );

    const handle = modExports[widgetCase.exportName];
    handle.reload();
    assert.deepEqual(reloadCalls, [widgetCase.expectedName]);
    assert.equal(createCalls.length, 1, 'Subsequent calls should reuse the registered widget');
  });

  test(`${widgetCase.expectedName} survives initial createWidget failure and retries lazily`, () => {
    let attempts = 0;
    const reloadCalls = [];

    const { exports: modExports } = loadAndroidWidgetModule(widgetCase.file, {
      createWidget(name) {
        attempts += 1;
        if (attempts === 1) {
          throw new Error('transient native init error');
        }
        return {
          reload() {
            reloadCalls.push(name);
          },
          updateSnapshot() {},
        };
      },
    });

    assert.equal(attempts, 1);
    modExports[widgetCase.exportName].reload();
    assert.equal(attempts, 2);
    assert.deepEqual(reloadCalls, [widgetCase.expectedName]);
  });
}
