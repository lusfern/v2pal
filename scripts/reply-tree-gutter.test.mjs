import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Children } from 'react';
import * as jsx from 'react/jsx-runtime';
import ts from 'typescript';

import { buildReplyTreeRows } from '../src/utils/replyTreeLayout.ts';

const file = new URL('../src/components/ReplyTreeGutter.tsx', import.meta.url);
const { outputText } = ts.transpileModule(readFileSync(file, 'utf8'), {
  fileName: file.pathname,
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
});
const imports = {
  'react/jsx-runtime': jsx,
  'react-native': { Pressable: 'Pressable', View: 'View', StyleSheet: { create: (s) => s } },
};
const gutter = {};
new Function('require', 'exports', outputText)((id) => imports[id], gutter);

const replies = [0, 1, 2, 3, 2, 1].map((threadDepth, i) => ({ id: i + 1, threadDepth }));
const row = buildReplyTreeRows(replies, new Set())[2];
const style = (element) => Object.assign({}, ...element.props.style);
const brand = '#3366DD';

for (const isDark of [false, true]) {
  test(`tree gutter distinguishes branches and highlights only the pressed target (dark=${isDark})`, () => {
    for (const indentStep of [18, 22]) {
      const folded = [];
      const tree = gutter.ReplyTreeGutter({
        row,
        baseLeft: 16,
        indentStep,
        avatarSize: 20,
        avatarGap: 8,
        topPadding: 8,
        avatarCenterY: 18,
        colors: { isDark, brand },
        knobBgColor: isDark ? '#272729' : '#FFFFFF',
        onToggleFold: (id) => folded.push(id),
      });
      const [ancestor, parent, current] = Children.toArray(tree.props.children);
      const guide = style(ancestor.props.children({ pressed: false }));
      const [line, curve] = parent.props.children({ pressed: false }).props.children.map(style);
      const [, knob] = current.props.children({ pressed: false }).props.children.map(style);
      assert.equal(guide.backgroundColor, isDark ? '#50565E' : '#CDD2D8');
      assert.equal(line.backgroundColor, isDark ? '#737B85' : '#A8AFB8');
      assert.equal(curve.borderColor, line.backgroundColor);
      assert.equal(knob.borderColor, isDark ? '#929BA6' : '#878E98');
      assert.equal(knob.width, 14);
      assert.equal(knob.left + knob.width / 2, style(current).width / 2);
      assert.equal(style(parent).left + curve.left, 16 + indentStep + 10);

      assert.equal(style(ancestor.props.children({ pressed: true })).backgroundColor, brand);
      for (const target of [parent, current]) {
        const [stroke, detail] = target.props.children({ pressed: true }).props.children.map(style);
        assert.equal(stroke.backgroundColor, brand);
        assert.equal(detail.borderColor, brand);
      }
      for (const target of [ancestor, parent, current]) target.props.onPress();
      assert.deepEqual(folded, [1, 2, 3]);
    }
  });
}
