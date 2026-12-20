import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import ts from 'typescript';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const SRC_ROOT = path.join(REPO_ROOT, 'src');

function readRepoFile(relativePath) {
  return readFileSync(path.join(REPO_ROOT, relativePath), 'utf8');
}

function walkTsFiles(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkTsFiles(fullPath, out);
    } else if (/\.(ts|tsx)$/.test(entry.name) && !entry.name.endsWith('.d.ts')) {
      out.push(fullPath);
    }
  }
  return out;
}

test('ActionMenuHost is Android-only, renders scrollable options, cancel button, and onRequestClose', () => {
  const defaultHost = readRepoFile('src/components/ActionMenuHost.tsx');
  assert.match(defaultHost, /return null;/, 'non-Android ActionMenuHost should be a no-op');

  const androidHost = readRepoFile('src/components/ActionMenuHost.android.tsx');
  assert.match(androidHost, /registerActionMenuPresenter\(/);
  assert.match(androidHost, /<Modal transparent animationType="fade" onRequestClose=\{close\}>/);
  assert.match(androidHost, /<ScrollView/);
  assert.match(androidHost, /accessibilityLabel="取消"/);
  assert.match(androidHost, />\s*取消\s*<\/Text>/);

  const rootLayout = readRepoFile('src/app/_layout.tsx');
  assert.match(
    rootLayout,
    /Platform\.OS === 'android' \? <ActionMenuHost \/> : null/,
    'RootLayout should mount ActionMenuHost only on Android',
  );
});

test('showActionMenu delegates to Android presenter when registered and preserves iOS ActionSheetIOS', () => {
  const source = readRepoFile('src/utils/moderationActions.ts');
  assert.match(
    source,
    /if \(Platform\.OS === 'ios'\) \{[\s\S]*?ActionSheetIOS\.showActionSheetWithOptions/,
    'iOS must continue using ActionSheetIOS',
  );
  assert.match(
    source,
    /if \(Platform\.OS === 'android' && androidActionMenuPresenter\) \{\s*androidActionMenuPresenter\(\{ title, message, options \}\);\s*return;\s*\}/,
    'Android showActionMenu should delegate to registered modal presenter',
  );
  assert.match(
    source,
    /\{ cancelable: true \}/,
    'Fallback Alert.alert should allow dismissing on Android',
  );
});

test('no Android-reachable Alert.alert passes more than 3 literal buttons (Android AlertDialog limit)', () => {
  const violations = [];

  for (const file of walkTsFiles(SRC_ROOT)) {
    const rel = path.relative(REPO_ROOT, file);
    if (rel.endsWith('.ios.ts') || rel.endsWith('.ios.tsx')) continue;
    if (rel === 'src/utils/moderationActions.ts') continue;

    const code = readFileSync(file, 'utf8');
    if (!code.includes('Alert.alert')) continue;

    const sf = ts.createSourceFile(
      file,
      code,
      ts.ScriptTarget.Latest,
      true,
      file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
    );

    function visit(node) {
      if (ts.isCallExpression(node) && node.expression.getText(sf) === 'Alert.alert') {
        const buttonsArg = node.arguments[2];
        if (buttonsArg && ts.isArrayLiteralExpression(buttonsArg)) {
          const hasSpread = buttonsArg.elements.some((el) => ts.isSpreadElement(el));
          if (hasSpread || buttonsArg.elements.length > 3) {
            const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
            violations.push(`${rel}:${line} (${buttonsArg.elements.length} buttons)`);
          }
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(sf);
  }

  assert.deepEqual(
    violations,
    [],
    `Found Alert.alert calls that exceed Android's 3-button limit: ${violations.join(', ')}`,
  );
});
