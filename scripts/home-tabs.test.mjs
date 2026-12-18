import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

const compiled = new Map();
function load(file, imports = {}) {
  if (!compiled.has(file)) {
    const { outputText } = ts.transpileModule(
      readFileSync(new URL('../src/' + file, import.meta.url), 'utf8'),
      {
        fileName: file,
        compilerOptions: {
          jsx: ts.JsxEmit.ReactJSX,
          module: ts.ModuleKind.CommonJS,
          target: ts.ScriptTarget.ES2022,
          esModuleInterop: true,
        },
      },
    );
    compiled.set(file, new Function('require', 'exports', outputText));
  }
  const result = {};
  compiled.get(file)((name) => {
    assert.ok(name in imports, `Missing stub for ${name}`);
    return imports[name];
  }, result);
  return result;
}

const config = load('api/config.ts');

const reactStub = {
  __esModule: true,
  default: {},
  createContext: (value) => ({ Provider: value }),
  useCallback: (fn) => fn,
  useContext: (ctx) => ctx.Provider,
  useEffect: () => {},
  useMemo: (fn) => fn(),
  useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
};

const homeTabsModule = load('store/HomeTabsProvider.tsx', {
  react: reactStub,
  'react/jsx-runtime': { jsx: (t, p) => p?.value },
  '@/api': config,
  '@/store/AuthProvider': {
    useAuth: () => ({ accountKey: 'guest', isHydrated: true }),
  },
  '@/store/cloudEvents': {
    useCloudRevision: () => 0,
  },
  '@/store/storage': {
    getScopedPrefItem: async () => null,
    saveHomeTabs: async () => {},
    STORAGE_KEYS: {
      HOME_TABS: 'v2ex_home_tabs',
      HOME_DEFAULT_TAB: 'v2ex_home_default_tab',
    },
  },
});

const {
  AUTHENTICATED_HOME_FEED_TABS,
  FOLLOWING_FEED_TAB,
  HOME_FEED_TABS,
  V2EX_SECTION_TABS,
  getDefaultHomeTabs,
} = config;
const { resolveHomeTabs } = homeTabsModule;

test('useHasVisitedScreen remembers focus without waiting for an effect and isolates accounts', () => {
  let focused = false;
  let visitedKey;
  const { useHasVisitedScreen } = load('hooks/useHasVisitedScreen.ts', {
    'expo-router': { useIsFocused: () => focused },
    react: {
      ...reactStub,
      useState(initial) {
        if (visitedKey === undefined) [visitedKey] = reactStub.useState(initial);
        const setVisitedKey = (next) => {
          visitedKey = next;
        };
        return [visitedKey, setVisitedKey];
      },
    },
  });

  assert.equal(useHasVisitedScreen('alice').hasVisited, false);
  focused = true;
  assert.equal(useHasVisitedScreen('alice').hasVisited, true);
  focused = false;
  assert.equal(useHasVisitedScreen('alice').hasVisited, true);
  assert.equal(useHasVisitedScreen('bob').hasVisited, false);
  focused = true;
  assert.equal(useHasVisitedScreen('bob').hasVisited, true);
  focused = false;
  assert.equal(useHasVisitedScreen('bob').hasVisited, true);
});

test('getDefaultHomeTabs keeps guest tabs unchanged and appends 关注 at the end for logged-in accounts', () => {
  for (const guestKey of ['guest', null, undefined, '']) {
    const guestTabs = getDefaultHomeTabs(guestKey);
    assert.deepEqual(guestTabs, HOME_FEED_TABS);
    assert.equal(
      guestTabs.some((tab) => tab.key === FOLLOWING_FEED_TAB.key),
      false,
    );
  }

  const userTabs = getDefaultHomeTabs('user:alice');
  assert.deepEqual(userTabs, AUTHENTICATED_HOME_FEED_TABS);
  assert.equal(userTabs.length, HOME_FEED_TABS.length + 1);
  assert.deepEqual(userTabs.at(-1), FOLLOWING_FEED_TAB);
  assert.equal(userTabs.at(-1)?.key, 'tab:members');
  assert.equal(userTabs.at(-1)?.label, '关注');
});

test('resolveHomeTabs returns account-specific defaults when no saved tabs exist or JSON is invalid', () => {
  const guestResolved = resolveHomeTabs(null, 'guest');
  assert.equal(
    guestResolved.some((tab) => tab.key === FOLLOWING_FEED_TAB.key),
    false,
  );

  const userResolved = resolveHomeTabs(null, 'user:alice');
  assert.deepEqual(userResolved.at(-1), FOLLOWING_FEED_TAB);

  const invalidGuest = resolveHomeTabs('not-valid-json', 'guest');
  assert.deepEqual(invalidGuest, HOME_FEED_TABS);

  const invalidUser = resolveHomeTabs('[]', 'user:alice');
  assert.deepEqual(invalidUser, AUTHENTICATED_HOME_FEED_TABS);
});

test('logged-in user removing 关注 persists removal and returns 关注 to available section tabs', () => {
  const initialUserTabs = resolveHomeTabs(null, 'user:alice');
  const afterRemove = initialUserTabs.filter((tab) => tab.key !== FOLLOWING_FEED_TAB.key);

  assert.equal(
    afterRemove.some((tab) => tab.key === FOLLOWING_FEED_TAB.key),
    false,
  );

  const persisted = resolveHomeTabs(JSON.stringify(afterRemove), 'user:alice');
  assert.equal(
    persisted.some((tab) => tab.key === FOLLOWING_FEED_TAB.key),
    false,
  );
  assert.deepEqual(
    persisted.map((tab) => tab.key),
    afterRemove.map((tab) => tab.key),
  );

  const selectedKeys = new Set(persisted.map((tab) => tab.key));
  const availableSections = V2EX_SECTION_TABS.filter((tab) => !selectedKeys.has(tab.key));
  assert.ok(availableSections.some((tab) => tab.key === FOLLOWING_FEED_TAB.key));
});
