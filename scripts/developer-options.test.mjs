import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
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
      Alert: { alert() {} },
      Platform: { OS: 'ios' },
      Switch: 'Switch',
      View: 'View',
      Pressable: 'Pressable',
      Text: 'Text',
      StyleSheet: { create: (s) => s },
    },
    '@/theme/tokens': { spacing: {}, radius: {}, typography: {}, lightColors: {}, darkColors: {} },
    '@/theme/ThemeProvider': { useAppTheme: () => ({ colors: {}, typography: {} }) },
    '@/components/ProBadge': { ProBadge: 'ProBadge' },
    '@/dev/DeveloperScreen': { DeveloperScreen: 'DeveloperScreen' },
    '@/dev/useDevFloatingVisible': {
      useDevFloatingVisible: () => ({ visible: true, setVisible() {} }),
    },
    '@/utils/newFeatureBadges': {
      resetNewFeatureBadges: () => Promise.resolve(),
      setDevIgnoreNewFeatureVersionGate() {},
      useDevIgnoreNewFeatureVersionGate: () => false,
    },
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
    react: {
      useRef: () => ({}),
      useState: (initial) => [initial],
      useEffect() {},
      useSyncExternalStore: (_subscribe, getSnapshot) => getSnapshot(),
    },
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
      useMemberProfileMeta: () => ({}),
      useMyBalance: () => ({}),
      useDailyCheckinStatus: () => ({}),
      useDailyCheckin: () => ({}),
    },
    '@/store/AuthProvider': { useAuth: () => ({ isAuthenticated: false }) },
    '@/store/UploadedImagesProvider': { useUploadedImages: () => ({ items: [] }) },
    '@/utils/memberProfilePolicy': { matchMemberForUsername: () => undefined },
    '@/services/world/state': {
      getWorldMode: () => 'closed',
      openWorld: () => {},
      subscribeWorldMode: () => () => {},
    },
    '@/services/androidAppUpdates': {
      shouldShowGooglePlayBetaEntry: () => false,
    },
    '@/components/settings/SettingsSectionUi': {
      SettingsSection: 'Section',
      SettingsDivider: 'Divider',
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

test('developer options exposes dev-only web session cookie debug actions', async () => {
  const alerts = [];
  const toasts = [];
  const copied = [];
  let clearCount = 0;
  const setCookieCalls = [];
  const keychainFaultCalls = [];
  const floatingToggleCalls = [];
  let hydrateCount = 0;

  const screen = load('app/developer/index.tsx', true, {
    react: { useState: (initial) => [initial, () => {}] },
    'expo-clipboard': {
      setStringAsync: async (value) => {
        copied.push(value);
      },
    },
    'react-native': {
      Alert: {
        alert: (title, message, buttons) => alerts.push({ title, message, buttons }),
      },
      Platform: { OS: 'ios' },
      Switch: 'Switch',
      View: 'View',
      Pressable: 'Pressable',
      Text: 'Text',
      StyleSheet: { create: (s) => s },
    },
    '@/dev/useDevFloatingVisible': {
      useDevFloatingVisible: () => ({
        visible: true,
        setVisible: (next) => floatingToggleCalls.push(next),
      }),
    },
    'expo-router': { router: { push() {}, canGoBack: () => true, back() {}, replace() {} } },
    '@/components/HeaderToolbar': { HeaderToolbar: 'Toolbar' },
    '@/components/settings/SettingsSectionUi': {
      SettingsSection: 'Section',
      SettingsDivider: 'Divider',
      SettingsNavRow: 'Row',
    },
    '@/store/AuthProvider': {
      useAuth: () => ({
        webSession: { username: 'alice', cookie: 'A2="keychain-tok"', loggedInAt: 1 },
        webSessionExpired: false,
      }),
    },
    '@/api/client': {
      clearNativeCookies: async () => {
        clearCount += 1;
      },
      getWebSession: () => ({ username: 'alice', cookie: 'A2="ok"', loggedInAt: 1 }),
    },
    '@/services/backgroundSession': {
      hydrateBackgroundSession: async () => {
        hydrateCount += 1;
        return {
          token: null,
          webSession: { username: 'alice', cookie: 'A2="ok"', loggedInAt: 1 },
          accountKey: 'user:alice',
          webSessionReadFailed: true,
        };
      },
    },
    '@/store/storage': {
      STORAGE_KEYS: { WEB_SESSION: 'v2ex_web_session' },
      setDevKeychainReadFailureKeys: (keys) => {
        keychainFaultCalls.push(keys);
      },
    },
    '@/utils/webSessionDiagnostics': {
      collectWebSessionDiagnostics: async () => ({
        displayText: '版本：v1.9.0 (ios)\n账号：alice\nKeychain A2 备份：有',
        copyText: '版本：v1.9.0 (ios)\n账号：a***e\nKeychain A2 备份：有',
      }),
    },
    '@/utils/toast': {
      toastInfo: (title, msg) => toasts.push({ kind: 'info', title, msg }),
      toastSuccess: (title, opts) => toasts.push({ kind: 'success', title, opts }),
      toastError: (title, msg) => toasts.push({ kind: 'error', title, msg }),
    },
    '../../../modules/v2pal-cookie-store': {
      isCookieStoreNativeAvailable: () => true,
      setV2exAuthCookieNative: async (cookie) => {
        setCookieCalls.push(cookie);
        return true;
      },
    },
  }).default;

  const rows = elements(screen()).filter((item) => item.type === 'Row');
  const floatingRow = rows.find((item) => item.props.title === '开发调试悬浮窗');
  const inspectRow = rows.find((item) => item.props.title === '查看 Cookie / 会话状态');
  const clearRow = rows.find((item) => item.props.title === '模拟后台丢失原生 Cookie');
  const corruptRow = rows.find((item) => item.props.title === '模拟原生残留失效 A2');
  const keychainRow = rows.find((item) => item.props.title === '模拟后台 Keychain 读取失败');
  assert.ok(floatingRow);
  assert.equal(floatingRow.props.trailing?.type, 'Switch');
  assert.equal(floatingRow.props.trailing?.props?.value, true);
  floatingRow.props.trailing.props.onValueChange(false);
  floatingRow.props.trailing.props.onValueChange(true);
  assert.deepEqual(floatingToggleCalls, [false, true]);
  assert.ok(inspectRow);
  assert.ok(clearRow);
  assert.ok(corruptRow);
  assert.ok(keychainRow);

  await inspectRow.props.onPress();
  assert.equal(alerts.length, 1);
  assert.match(alerts[0].message, /账号：alice/);
  assert.match(alerts[0].message, /Keychain A2 备份：有/);
  assert.doesNotMatch(alerts[0].message, /keychain-tok/);
  const copyBtn = alerts[0].buttons.find((btn) => btn.text === '复制诊断信息');
  assert.ok(copyBtn);
  copyBtn.onPress();
  await Promise.resolve();
  assert.deepEqual(copied, ['版本：v1.9.0 (ios)\n账号：a***e\nKeychain A2 备份：有']);

  await clearRow.props.onPress();
  assert.equal(clearCount, 1);
  assert.equal(toasts.at(-1)?.kind, 'info');

  await corruptRow.props.onPress();
  assert.deepEqual(setCookieCalls, ['A2="dev_corrupted_a2_token"']);
  assert.equal(toasts.at(-1)?.kind, 'success');

  await keychainRow.props.onPress();
  assert.equal(hydrateCount, 1);
  assert.deepEqual(keychainFaultCalls, [['v2ex_web_session'], null]);
  assert.equal(toasts.at(-1)?.kind, 'info');
  assert.match(toasts.at(-1)?.title ?? '', /已安全兜底/);
});

test('webSessionDiagnostics masks username in copyText and never exposes raw A2 value', async () => {
  const { maskUsername, collectWebSessionDiagnostics } = load(
    'utils/webSessionDiagnostics.ts',
    false,
    {
      'expo-constants': {
        __esModule: true,
        default: { expoConfig: { version: '1.9.0' } },
        expoConfig: { version: '1.9.0' },
      },
      'react-native': { Platform: { OS: 'ios' } },
      '@/api/client': {
        isStoredCookieOnlyFallbackActive: () => false,
        isWebSessionExpired: () => false,
      },
      '@/api/cookieParser': {
        extractA2CookiePair: (raw) => (raw?.includes('A2=') ? 'A2="masked"' : null),
        extractA2OCookiePair: (raw) => (raw?.includes('A2O=') ? 'A2O="masked"' : null),
      },
      '@/services/appUpdates': {
        getCurrentUpdateLabel: () => 'abc123',
      },
      '../../modules/v2pal-cookie-store': {
        isCookieStoreNativeAvailable: () => true,
        getV2exAuthCookieSnapshotNative: async () => ({
          hasA2: true,
          a2Count: 1,
          a2Cookie: 'A2="super-secret-native-a2"',
          domain: '.v2ex.com',
          isSessionOnly: false,
          cookieNames: ['A2', 'PB3_SESSION'],
        }),
      },
    },
  );

  assert.equal(maskUsername(''), '未登录');
  assert.equal(maskUsername('a'), '*');
  assert.equal(maskUsername('ab'), 'a*');
  assert.equal(maskUsername('alice'), 'a***e');

  const diag = await collectWebSessionDiagnostics({
    webSession: { username: 'alice', cookie: 'A2="super-secret-keychain-a2"', loggedInAt: 1 },
    webSessionExpired: false,
  });

  assert.match(diag.displayText, /版本：v1\.9\.0 \(abc123\) \(ios\)/);
  assert.match(diag.displayText, /账号：alice/);
  assert.match(diag.displayText, /Keychain A2 备份：有/);
  assert.match(diag.displayText, /原生 A2：有（1 条）/);
  assert.match(diag.copyText, /账号：a\*\*\*e/);
  assert.doesNotMatch(diag.displayText, /super-secret/);
  assert.doesNotMatch(diag.copyText, /super-secret/);
});

test('all production-reachable @/dev/* requires are inside positive __DEV__ branches for Babel DCE', () => {
  const srcRoot = path.resolve(import.meta.dirname, '..', 'src');
  const files = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      const rel = path.relative(srcRoot, fullPath).replace(/\\/g, '/');
      if (entry.isDirectory()) {
        if (rel === 'dev' || rel === 'app/developer') continue;
        walk(fullPath);
      } else if (/\.(?:ts|tsx|js|jsx)$/.test(entry.name)) {
        files.push({ fullPath, rel });
      }
    }
  };
  walk(srcRoot);

  const isPositiveDevCondition = (expr) => {
    if (ts.isParenthesizedExpression(expr)) return isPositiveDevCondition(expr.expression);
    if (ts.isIdentifier(expr) && expr.text === '__DEV__') return true;
    if (
      ts.isBinaryExpression(expr) &&
      expr.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken
    ) {
      return isPositiveDevCondition(expr.left) || isPositiveDevCondition(expr.right);
    }
    return false;
  };

  const isInsidePositiveDevBranch = (node) => {
    let curr = node;
    while (curr.parent) {
      const parent = curr.parent;
      if (
        ts.isIfStatement(parent) &&
        parent.thenStatement === curr &&
        isPositiveDevCondition(parent.expression)
      ) {
        return true;
      }
      if (
        ts.isConditionalExpression(parent) &&
        parent.whenTrue === curr &&
        isPositiveDevCondition(parent.condition)
      ) {
        return true;
      }
      curr = parent;
    }
    return false;
  };

  const violations = [];
  for (const { fullPath, rel } of files) {
    const content = readFileSync(fullPath, 'utf8');
    if (!content.includes('@/dev/')) continue;
    const sf = ts.createSourceFile(fullPath, content, ts.ScriptTarget.Latest, true);
    const visit = (node) => {
      if (
        ts.isCallExpression(node) &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === 'require' &&
        node.arguments.length === 1 &&
        ts.isStringLiteral(node.arguments[0]) &&
        node.arguments[0].text.startsWith('@/dev/')
      ) {
        if (!isInsidePositiveDevBranch(node)) {
          const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
          violations.push(`${rel}:${line + 1} require('${node.arguments[0].text}')`);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }

  assert.deepEqual(violations, []);
});
