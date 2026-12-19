import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { Children } from 'react';
import * as jsx from 'react/jsx-runtime';
import ts from 'typescript';

const require = createRequire(import.meta.url);

test('Metro exposes developer routes and tools only in development', () => {
  const config = require.resolve('../metro.config.js');
  const { NODE_ENV, EXPO_PRODUCTION_BUILD } = process.env;
  try {
    for (const [mode, productionFlag, excluded] of [
      ['development', '0', false],
      ['production', '0', true],
      ['development', '1', true],
    ]) {
      process.env.NODE_ENV = mode;
      process.env.EXPO_PRODUCTION_BUILD = productionFlag;
      delete require.cache[config];
      const patterns = require(config).resolver.blockList;
      const blocked = (path) => patterns.some((pattern) => pattern.test(path));
      assert.equal(blocked('/project/src/app/developer/index.tsx'), excluded);
      assert.equal(blocked('C:\\project\\src\\app\\developer\\pro-badges.tsx'), excluded);
      assert.equal(blocked('/project/src/dev/DeveloperScreen.tsx'), excluded);
      assert.equal(blocked('/project/src/app/appearance.tsx'), false);
      assert.equal(blocked('/project/src/components/ProBadge.tsx'), false);
    }
  } finally {
    delete require.cache[config];
    if (NODE_ENV === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = NODE_ENV;
    if (EXPO_PRODUCTION_BUILD === undefined) delete process.env.EXPO_PRODUCTION_BUILD;
    else process.env.EXPO_PRODUCTION_BUILD = EXPO_PRODUCTION_BUILD;
  }
});

function load(file, dev, stubs) {
  const { outputText } = ts.transpileModule(
    readFileSync(new URL('../src/' + file, import.meta.url), 'utf8'),
    {
      fileName: file,
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.ReactJSX,
        target: ts.ScriptTarget.ES2022,
      },
    },
  );
  const imports = {
    'react/jsx-runtime': jsx,
    'react-native': {
      View: 'View',
      Pressable: 'Pressable',
      Text: 'Text',
      StyleSheet: { create: (s) => s },
    },
    '@/theme/tokens': { spacing: {}, radius: {}, typography: {}, lightColors: {}, darkColors: {} },
    '@/theme/ThemeProvider': { useAppTheme: () => ({ colors: {}, typography: {} }) },
    '@/components/ProBadge': { ProBadge: 'ProBadge' },
    '@/dev/DeveloperScreen': { DeveloperScreen: 'DeveloperScreen' },
    ...stubs,
  };
  const result = {};
  new Function('require', 'exports', '__DEV__', outputText)((id) => imports[id] ?? {}, result, dev);
  return result;
}

function elements(node) {
  if (!node?.props) return [];
  return [node, ...Children.toArray(node.props.children).flatMap(elements)];
}

test('drawer limits developer entry to dev, closes before navigation, and links to the preview', () => {
  const actions = [];
  const stubs = {
    react: { useRef: () => ({}), useState: (initial) => [initial], useEffect() {} },
    'expo-router': {
      router: {
        push: (route) => actions.push(route),
        canGoBack: () => true,
        back: () => actions.push('back'),
        replace: (route) => actions.push(['replace', route]),
      },
    },
    '@/components/HeaderToolbar': { HeaderToolbar: 'Toolbar' },
    'expo-router/drawer': {
      getDrawerStatusFromState: () => 'open',
      DrawerContentScrollView: 'Scroll',
    },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) },
    '@/api': {
      useCurrentMember: () => ({}),
      useMyBalance: () => ({}),
      useDailyCheckinStatus: () => ({}),
      useDailyCheckin: () => ({}),
    },
    '@/store/AuthProvider': { useAuth: () => ({ isAuthenticated: false }) },
    '@/store/UploadedImagesProvider': { useUploadedImages: () => ({ items: [] }) },
    '@/utils/memberProfilePolicy': { matchMemberForUsername: () => undefined },
    '@/components/settings/SettingsSectionUi': {
      SettingsSection: 'Section',
      SettingsNavRow: 'Row',
    },
  };
  for (const dev of [false, true]) {
    const { AppDrawerContent } = load('components/AppDrawerContent.tsx', dev, stubs);
    const rows = elements(
      AppDrawerContent({ navigation: { closeDrawer: () => actions.push('close') } }),
    );
    assert.ok(rows.some((row) => row.props.label === '设置'));
    const entry = rows.find((row) => row.props.label === '开发者选项');
    assert.equal(Boolean(entry), dev);
    entry?.props.onPress();
  }
  const screen = load('app/developer/index.tsx', true, stubs).default;
  const menu = elements(screen());
  const row = menu.find((item) => item.props.title === 'PRO 徽章预览');
  row.props.onPress();
  assert.deepEqual(actions, ['close', '/developer', '/developer/pro-badges']);
  const back = menu.find((item) => item.type === 'Toolbar').props.items[0].onPress;
  back();
  assert.equal(actions.at(-1), 'back');
  stubs['expo-router'].router.canGoBack = () => false;
  back();
  assert.deepEqual(actions.at(-1), ['replace', '/']);
});

test('badge preview compares all seven tiers and switches only the sample reply', () => {
  let selected;
  const preview = load('app/developer/pro-badges.tsx', true, {
    react: {
      useState: (initial) => [
        selected ?? initial,
        (tier) => {
          selected = tier;
        },
      ],
    },
    '@/components/ReplyItem': { ReplyItem: 'ReplyItem' },
  }).default;
  const render = () => elements(preview());
  const badges = render().filter((node) => node.type === 'ProBadge');
  for (const colorScheme of ['light', 'dark']) {
    assert.deepEqual(
      badges.filter((b) => b.props.colorScheme === colorScheme).map((b) => b.props.tier),
      [1, 2, 3, 4, 5, 6, 7],
    );
  }
  const sample = () => render().find((node) => node.type === 'ReplyItem').props.reply.member;
  assert.equal(sample().proTier, 5);
  for (const tier of [1, 7]) {
    const choices = render().filter((node) => node.props.accessibilityRole === 'radio');
    choices[tier - 1].props.onPress();
    assert.equal(sample().proTier, tier);
    assert.equal(sample().isPro, true);
    assert.equal(render().filter((node) => node.props.accessibilityState?.checked).length, 1);
  }
});
