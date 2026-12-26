import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import ts from 'typescript';

const SRC_ROOT = path.resolve(import.meta.dirname, '../src');
const REPO_ROOT = path.resolve(import.meta.dirname, '..');

function walkTsFiles(dir) {
  const results = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkTsFiles(fullPath));
    } else if (/\.(ts|tsx)$/.test(entry.name) && !entry.name.endsWith('.d.ts')) {
      results.push(fullPath);
    }
  }
  return results.sort();
}

function parseSource(filePath) {
  const content = readFileSync(filePath, 'utf8');
  const scriptKind = filePath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  return ts.createSourceFile(filePath, content, ts.ScriptTarget.Latest, true, scriptKind);
}

function resolveModuleSpecifier(fromFile, specifier) {
  if (!specifier.startsWith('@/') && !specifier.startsWith('.')) {
    return null;
  }
  const base = specifier.startsWith('@/')
    ? path.join(SRC_ROOT, specifier.slice(2))
    : path.resolve(path.dirname(fromFile), specifier);

  const candidates = [
    base + '.ts',
    base + '.tsx',
    base + '.ios.ts',
    base + '.ios.tsx',
    path.join(base, 'index.ts'),
    path.join(base, 'index.tsx'),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return path.relative(REPO_ROOT, candidate);
    }
  }
  return null;
}

function collectValueImportSpecifiers(sourceFile) {
  const specifiers = [];
  for (const stmt of sourceFile.statements) {
    if (ts.isImportDeclaration(stmt) && ts.isStringLiteral(stmt.moduleSpecifier)) {
      const clause = stmt.importClause;
      if (clause?.isTypeOnly) continue;
      if (
        clause &&
        !clause.name &&
        clause.namedBindings &&
        ts.isNamedImports(clause.namedBindings) &&
        clause.namedBindings.elements.length > 0 &&
        clause.namedBindings.elements.every((el) => el.isTypeOnly)
      ) {
        continue;
      }
      specifiers.push(stmt.moduleSpecifier.text);
    } else if (ts.isExportDeclaration(stmt) && stmt.moduleSpecifier && ts.isStringLiteral(stmt.moduleSpecifier)) {
      if (stmt.isTypeOnly) continue;
      if (
        stmt.exportClause &&
        ts.isNamedExports(stmt.exportClause) &&
        stmt.exportClause.elements.length > 0 &&
        stmt.exportClause.elements.every((el) => el.isTypeOnly)
      ) {
        continue;
      }
      specifiers.push(stmt.moduleSpecifier.text);
    }
  }
  return specifiers;
}

function findStronglyConnectedComponents(graph) {
  let index = 0;
  const indices = new Map();
  const lowlink = new Map();
  const onStack = new Set();
  const stack = [];
  const sccs = [];

  function strongconnect(v) {
    indices.set(v, index);
    lowlink.set(v, index);
    index += 1;
    stack.push(v);
    onStack.add(v);

    for (const w of graph.get(v) ?? []) {
      if (!indices.has(w)) {
        strongconnect(w);
        lowlink.set(v, Math.min(lowlink.get(v), lowlink.get(w)));
      } else if (onStack.has(w)) {
        lowlink.set(v, Math.min(lowlink.get(v), indices.get(w)));
      }
    }

    if (lowlink.get(v) === indices.get(v)) {
      const scc = [];
      let w;
      do {
        w = stack.pop();
        onStack.delete(w);
        scc.push(w);
      } while (w !== v);
      if (scc.length > 1) {
        sccs.push(scc.sort());
      }
    }
  }

  for (const v of graph.keys()) {
    if (!indices.has(v)) {
      strongconnect(v);
    }
  }
  return sccs;
}

function isTranslucentColorLiteral(value) {
  const normalized = value.trim().toLowerCase();
  if (normalized === 'transparent') return true;

  const rgbaMatch = normalized.match(/^rgba\(\s*[^,]+,\s*[^,]+,\s*[^,]+,\s*([^)]+)\)$/);
  if (rgbaMatch) {
    const alpha = Number.parseFloat(rgbaMatch[1]);
    return Number.isFinite(alpha) && alpha < 1;
  }

  const hslaMatch = normalized.match(/^hsla\(\s*[^,]+,\s*[^,]+,\s*[^,]+,\s*([^)]+)\)$/);
  if (hslaMatch) {
    const alpha = Number.parseFloat(hslaMatch[1]);
    return Number.isFinite(alpha) && alpha < 1;
  }

  if (/^#[0-9a-f]{4}$/.test(normalized)) {
    return normalized[4] !== 'f';
  }
  if (/^#[0-9a-f]{8}$/.test(normalized)) {
    return normalized.slice(7, 9) !== 'ff';
  }
  return false;
}

function hasPositiveNumericLiteral(node) {
  let found = false;
  function visit(n) {
    if (found) return;
    if (ts.isNumericLiteral(n) && Number(n.text) > 0) {
      found = true;
      return;
    }
    ts.forEachChild(n, visit);
  }
  visit(node);
  return found;
}

function isPositiveShadowOpacity(initializer) {
  if (ts.isNumericLiteral(initializer)) {
    return Number(initializer.text) > 0;
  }
  if (ts.isCallExpression(initializer) && ts.isIdentifier(initializer.expression)) {
    const fnName = initializer.expression.text;
    if (fnName === 'withSpring' || fnName === 'withTiming') {
      return initializer.arguments.length > 0 && hasPositiveNumericLiteral(initializer.arguments[0]);
    }
  }
  return false;
}

test('src/ has no circular value-import cycles', () => {
  const files = walkTsFiles(SRC_ROOT);
  const graph = new Map();

  for (const file of files) {
    const rel = path.relative(REPO_ROOT, file);
    const sourceFile = parseSource(file);
    const deps = new Set();
    for (const specifier of collectValueImportSpecifiers(sourceFile)) {
      const resolved = resolveModuleSpecifier(file, specifier);
      if (resolved && resolved !== rel) {
        deps.add(resolved);
      }
    }
    graph.set(rel, [...deps]);
  }

  const sccs = findStronglyConnectedComponents(graph);
  assert.equal(
    sccs.length,
    0,
    `Expected no circular value-import cycles, found ${sccs.length}:\n${sccs
      .map((scc) => `  - ${scc.join(', ')}`)
      .join('\n')}`,
  );
});

test('src/ Reanimated hooks do not pass dependency arrays on native', () => {
  const hookDepIndex = new Map([
    ['useAnimatedStyle', 1],
    ['useDerivedValue', 1],
    ['useAnimatedScrollHandler', 1],
    ['useAnimatedProps', 1],
    ['useHandler', 1],
    ['useAnimatedReaction', 2],
  ]);

  const violations = [];

  for (const file of walkTsFiles(SRC_ROOT)) {
    const rel = path.relative(REPO_ROOT, file);
    const sourceFile = parseSource(file);

    function visit(node) {
      if (ts.isCallExpression(node)) {
        let calleeName = null;
        if (ts.isIdentifier(node.expression)) {
          calleeName = node.expression.text;
        } else if (ts.isPropertyAccessExpression(node.expression)) {
          calleeName = node.expression.name.text;
        }
        if (calleeName && hookDepIndex.has(calleeName)) {
          const depIdx = hookDepIndex.get(calleeName);
          if (node.arguments.length > depIdx) {
            const depArg = node.arguments[depIdx];
            const isUndefined = ts.isIdentifier(depArg) && depArg.text === 'undefined';
            if (!isUndefined) {
              const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
              violations.push(`${rel}:${line + 1} (${calleeName})`);
            }
          }
        }
      }
      ts.forEachChild(node, visit);
    }

    visit(sourceFile);
  }

  assert.deepEqual(violations, [], `Found Reanimated dependency arrays:\n${violations.join('\n')}`);
});

test('src/ shadow styles do not pair shadowOpacity > 0 with a translucent backgroundColor', () => {
  const violations = [];

  for (const file of walkTsFiles(SRC_ROOT)) {
    const rel = path.relative(REPO_ROOT, file);
    const sourceFile = parseSource(file);

    function visit(node) {
      if (ts.isObjectLiteralExpression(node)) {
        let shadowProp = null;
        let bgValue = null;

        for (const prop of node.properties) {
          if (!ts.isPropertyAssignment(prop)) continue;
          const name = ts.isIdentifier(prop.name)
            ? prop.name.text
            : ts.isStringLiteral(prop.name)
              ? prop.name.text
              : null;
          if (name === 'shadowOpacity' && isPositiveShadowOpacity(prop.initializer)) {
            shadowProp = prop;
          } else if (name === 'backgroundColor' && ts.isStringLiteralLike(prop.initializer)) {
            bgValue = prop.initializer.text;
          }
        }

        if (shadowProp && bgValue !== null && isTranslucentColorLiteral(bgValue)) {
          const { line } = sourceFile.getLineAndCharacterOfPosition(shadowProp.getStart(sourceFile));
          violations.push(`${rel}:${line + 1} (backgroundColor: ${bgValue})`);
        }
      }
      ts.forEachChild(node, visit);
    }

    visit(sourceFile);
  }

  assert.deepEqual(
    violations,
    [],
    `Found shadowed styles with translucent backgroundColor:\n${violations.join('\n')}`,
  );
});

function collectStackScreenNames(filePath) {
  const sourceFile = parseSource(filePath);
  const names = [];

  function visit(node) {
    if (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) {
      const tag = node.tagName;
      const isStackScreen =
        ts.isPropertyAccessExpression(tag) &&
        ts.isIdentifier(tag.expression) &&
        tag.expression.text === 'Stack' &&
        tag.name.text === 'Screen';
      if (isStackScreen) {
        for (const prop of node.attributes.properties) {
          if (!ts.isJsxAttribute(prop) || prop.name.text !== 'name' || !prop.initializer) continue;
          if (ts.isStringLiteral(prop.initializer)) {
            names.push(prop.initializer.text);
          } else if (
            ts.isJsxExpression(prop.initializer) &&
            prop.initializer.expression &&
            ts.isStringLiteralLike(prop.initializer.expression)
          ) {
            names.push(prop.initializer.expression.text);
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return names;
}

test('Stack.Screen names in TabStackLayout and RootLayout match existing route files', () => {
  const sharedGroupDir = path.join(
    SRC_ROOT,
    'app',
    '(drawer)',
    '(tabs)',
    '(home,nodes,notifications,me,search,settings)',
  );
  const sharedRoutes = new Set(
    walkTsFiles(sharedGroupDir)
      .map((file) =>
        path
          .relative(sharedGroupDir, file)
          .split(path.sep)
          .join('/')
          .replace(/(?:\.(?:ios|android))?\.(?:ts|tsx)$/, ''),
      )
      .filter((route) => route !== '_layout'),
  );

  const tabStackLayoutPath = path.join(SRC_ROOT, 'components', 'TabStackLayout.tsx');
  const declaredTabScreens = collectStackScreenNames(tabStackLayoutPath);
  const missingTabScreens = declaredTabScreens.filter((name) => !sharedRoutes.has(name));
  assert.deepEqual(
    missingTabScreens,
    [],
    `TabStackLayout declares Stack.Screen names missing from shared route group: ${missingTabScreens.join(', ')}`,
  );

  const appDir = path.join(SRC_ROOT, 'app');
  const rootChildren = new Set();
  for (const entry of readdirSync(appDir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      rootChildren.add(entry.name);
      const subDir = path.join(appDir, entry.name);
      const hasSubLayout = readdirSync(subDir).some((file) =>
        /^_layout(?:\.(?:ios|android|native))?\.(?:ts|tsx)$/.test(file),
      );
      if (!hasSubLayout) {
        for (const file of walkTsFiles(subDir)) {
          rootChildren.add(
            path
              .relative(appDir, file)
              .split(path.sep)
              .join('/')
              .replace(/(?:\.(?:ios|android|native))?\.(?:ts|tsx)$/, ''),
          );
        }
      }
    } else if (/\.(ts|tsx)$/.test(entry.name) && !entry.name.endsWith('.d.ts')) {
      rootChildren.add(entry.name.replace(/(?:\.(?:ios|android|native))?\.(?:ts|tsx)$/, ''));
    }
  }

  const rootLayoutPath = path.join(appDir, '_layout.tsx');
  const declaredRootScreens = collectStackScreenNames(rootLayoutPath);
  const missingRootScreens = declaredRootScreens.filter((name) => !rootChildren.has(name));
  assert.deepEqual(
    missingRootScreens,
    [],
    `RootLayout declares Stack.Screen names missing from src/app: ${missingRootScreens.join(', ')}`,
  );
});

test('useHeaderlessScreenOptions never calls navigation.getState() during render and syncs via effect', async () => {
  const hookPath = path.join(SRC_ROOT, 'hooks', 'useHeaderlessScreenOptions.ts');
  const { outputText } = ts.transpileModule(readFileSync(hookPath, 'utf8'), {
    fileName: hookPath,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  });

  let isRendering = false;
  let renderTimeGetStateCalls = 0;
  let currentRoutes = [{ key: 'home' }, { key: 'topic' }];
  let stateValue = false;
  let hasState = false;
  const setStateCalls = [];
  const effects = [];
  const listeners = new Map();

  const navigation = {
    getState() {
      if (isRendering) {
        renderTimeGetStateCalls += 1;
      }
      return { routes: currentRoutes };
    },
    isFocused() {
      return currentRoutes.length <= 1;
    },
    addListener(event, cb) {
      listeners.set(event, cb);
      return () => {
        if (listeners.get(event) === cb) {
          listeners.delete(event);
        }
      };
    },
  };

  const mocks = {
    'expo-router': {
      Stack: { Screen: () => null },
      useNavigation: () => navigation,
    },
    react: {
      useState(initial) {
        if (!hasState) {
          stateValue = typeof initial === 'function' ? initial() : initial;
          hasState = true;
        }
        const setState = (next) => {
          stateValue = typeof next === 'function' ? next(stateValue) : next;
          setStateCalls.push(stateValue);
        };
        return [stateValue, setState];
      },
      useEffect(fn) {
        effects.push(fn);
      },
      useMemo(fn) {
        return fn();
      },
    },
    'react-native': {
      Platform: { OS: 'ios' },
    },
  };

  const mod = { exports: {} };
  const fn = new Function('require', 'module', 'exports', outputText);
  fn((id) => {
    assert.ok(id in mocks, `Unexpected require in useHeaderlessScreenOptions: ${id}`);
    return mocks[id];
  }, mod, mod.exports);

  const { useHeaderlessScreenOptions } = mod.exports;

  isRendering = true;
  const initialOptions = useHeaderlessScreenOptions('首页', true);
  isRendering = false;

  assert.equal(
    renderTimeGetStateCalls,
    0,
    `Expected 0 navigation.getState() calls during render, got ${renderTimeGetStateCalls}`,
  );
  assert.equal(initialOptions.headerShown, false);

  const cleanups = effects.map((effect) => effect()).filter((c) => typeof c === 'function');
  await new Promise((resolve) => queueMicrotask(resolve));
  assert.deepEqual(setStateCalls, [true]);

  isRendering = true;
  const pushedOptions = useHeaderlessScreenOptions('首页', true);
  isRendering = false;
  assert.equal(pushedOptions.headerShown, true);
  assert.equal(pushedOptions.headerTransparent, true);

  currentRoutes = [{ key: 'home' }];
  listeners.get('transitionEnd')?.({ data: { closing: false } });
  assert.equal(stateValue, false);

  isRendering = true;
  const settledOptions = useHeaderlessScreenOptions('首页', true);
  isRendering = false;
  assert.equal(settledOptions.headerShown, false);

  for (const cleanup of cleanups) cleanup();
});
