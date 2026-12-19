import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Children } from 'react';
import * as jsx from 'react/jsx-runtime';
import ts from 'typescript';

const file = new URL('../src/components/ProBadge.tsx', import.meta.url);
const { outputText } = ts.transpileModule(readFileSync(file, 'utf8'), {
  fileName: file.pathname,
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
});

const style = (element) => Object.assign({}, ...element.props.style);

for (const isDark of [false, true]) {
  test(`ProBadge distinguishes tiers and keeps the plain fallback (dark=${isDark})`, () => {
    const imports = {
      'react/jsx-runtime': jsx,
      'react-native': { View: 'View', Text: 'Text', StyleSheet: { create: (s) => s } },
      '@react-native-vector-icons/ionicons': { default: 'Icon' },
      '@/theme/ThemeProvider': { useAppTheme: () => ({ colors: { isDark, brand: '#FF4500' } }) },
      '@/theme/tokens': { radius: { soft: 4 } },
    };
    const badge = {};
    new Function('require', 'exports', outputText)((id) => imports[id], badge);
    const plain = badge.ProBadge({});
    const [label, cap] = Children.toArray(plain.props.children);
    assert.equal(cap, undefined);
    assert.equal(style(label).backgroundColor, isDark ? '#263445' : '#323a45');
    assert.equal(style(label).borderColor, isDark ? '#4f6782' : '#323a45');
    assert.equal(style(label.props.children).color, isDark ? '#d9e5f5' : '#ffffff');
    for (const tier of [0, 1, 99]) {
      assert.deepEqual(badge.ProBadge({ tier }).props, plain.props);
    }
    for (const [tier, icon, light, dark] of [
      [2, 'chevron-up', ['#b36232', '#f6decb'], ['#de8a57', '#fde8d7']],
      [3, 'layers', ['#8796a8', '#edf2f7'], ['#cbd5e1', '#f8fafc']],
      [4, 'star', ['#cf9218', '#fde68a'], ['#f4c244', '#fef08a']],
      [5, 'sparkles', ['#c76b83', '#fce0e9'], ['#f092ac', '#fff0f5']],
      [6, 'diamond', ['#4b5fd6', '#eaefff'], ['#818cf8', '#eef2ff']],
      [7, 'prism', ['#94a3b8', '#f8fafc'], ['#94a3b8', '#f8fafc']],
    ]) {
      const { props } = badge.ProBadge({ tier });
      const [label, cap] = Children.toArray(props.children);
      const [border, foreground] = isDark ? dark : light;
      assert.equal(style(label).borderColor, border);
      const opposite = badge.ProBadge({ tier, colorScheme: isDark ? 'light' : 'dark' });
      const [otherLabel] = Children.toArray(opposite.props.children);
      assert.equal(style(otherLabel).borderColor, (isDark ? light : dark)[0]);
      assert.equal(style(cap).borderColor, tier === 7 ? '#cbd5e1' : border);
      assert.match(style(label).backgroundImage, /^linear-gradient/);
      assert.match(style(cap).backgroundImage, /^linear-gradient/);
      assert.equal(label.props.children.props.children, 'PRO');
      assert.equal(style(label.props.children).color, foreground);
      assert.equal(cap.props.children.props.name, icon);
      assert.equal(cap.props.children.props.color, foreground);
      assert.ok(props.accessibilityLabel.includes(`${tier} 级`));
    }
  });
}
