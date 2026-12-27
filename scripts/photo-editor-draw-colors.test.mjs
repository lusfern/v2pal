// Run with node --test scripts/photo-editor-draw-colors.test.mjs (Node 24).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';

const EXPECTED_DRAW_COLORS = [
  '#FF3B30', // red
  '#FF9500', // orange
  '#FFCC00', // yellow
  '#34C759', // green
  '#00C7BE', // teal
  '#4F8EF7', // blue
  '#AF52DE', // purple
  '#000000', // black
  '#FFFFFF', // white
];

const modalSource = fs.readFileSync(
  new URL('../src/components/PhotoEditorModal.tsx', import.meta.url),
  'utf8',
);
const drawToolSource = fs.readFileSync(
  new URL(
    '../node_modules/@dahab-tech/react-native-media-editor/build/photo/tools/DrawTool.js',
    import.meta.url,
  ),
  'utf8',
);
const photoEditorSource = fs.readFileSync(
  new URL(
    '../node_modules/@dahab-tech/react-native-media-editor/build/photo/PhotoEditor.js',
    import.meta.url,
  ),
  'utf8',
);
const photoEditorDts = fs.readFileSync(
  new URL(
    '../node_modules/@dahab-tech/react-native-media-editor/build/photo/PhotoEditor.d.ts',
    import.meta.url,
  ),
  'utf8',
);
const patchSource = fs.readFileSync(
  new URL('../patches/@dahab-tech__react-native-media-editor@0.3.2.patch', import.meta.url),
  'utf8',
);

test('PhotoEditorModal defines exact 9 draw colors in red-first order and passes them to PhotoEditor', () => {
  const match = modalSource.match(/export const PHOTO_EDITOR_DRAW_COLORS = \[([\s\S]*?)\] as const;/);
  assert.ok(match, 'PHOTO_EDITOR_DRAW_COLORS should be exported from PhotoEditorModal.tsx');

  const colors = [...match[1].matchAll(/'(#[0-9A-Fa-f]{6})'/g)].map((m) => m[1]);
  assert.deepEqual(colors, EXPECTED_DRAW_COLORS);
  assert.equal(colors[0], '#FF3B30', 'red should be the first/default draw color');
  assert.match(modalSource, /drawColors=\{PHOTO_EDITOR_DRAW_COLORS\}/);
});

test('patched PhotoEditor wires drawColors to default drawSettings and DrawTool', () => {
  assert.match(photoEditorDts, /drawColors\?: readonly string\[\];/);
  assert.match(photoEditorSource, /function PhotoEditorScreen\(\{[^}]*\bdrawColors\b/);
  assert.match(
    photoEditorSource,
    /useState\(\(\) => createDefaultDrawSettings\(drawColors\?\.\[0\]\)\)/,
  );
  assert.match(photoEditorSource, /<DrawTool\b[^>]*drawColors=\{drawColors\}/);
});

test('patched DrawTool supports custom drawColors palette, wider spacing, and initial color fallback', () => {
  assert.match(drawToolSource, /export function createDefaultDrawSettings\(initialColor\)/);
  assert.match(drawToolSource, /color: initialColor \?\? DRAW_DEFAULT_COLOR/);
  assert.match(
    drawToolSource,
    /const palette = drawColors && drawColors\.length > 0 \? drawColors : DEFAULT_TEXT_COLORS;/,
  );
  assert.match(drawToolSource, /gap: theme\.spacing\.sm,\s*alignItems: 'center',\s*justifyContent: 'space-between'/);
  assert.match(drawToolSource, /\{palette\.map\(\(color\) => \{/);
  assert.doesNotMatch(drawToolSource, /\{DEFAULT_TEXT_COLORS\.map\(/);
});

test('pnpm patch file persists drawColors changes for media-editor', () => {
  assert.match(patchSource, /drawColors\?: readonly string\[\];/);
  assert.match(patchSource, /createDefaultDrawSettings\(drawColors\?\.\[0\]\)/);
  assert.match(
    patchSource,
    /const palette = drawColors && drawColors\.length > 0 \? drawColors : DEFAULT_TEXT_COLORS;/,
  );
});

test('patched PhotoEditor shrinks canvas region above active tool panel with default margin', () => {
  assert.match(
    photoEditorSource,
    /const canvasBottomInset = activeTool != null \? \(panelHidden \? stripHeight : panelHeight\) : 0;/,
  );
  assert.match(
    photoEditorSource,
    /const canvasEdgeInset = inCropMode \? 0 : theme\.spacing\.md;/,
  );
  assert.match(
    photoEditorSource,
    /top: canvasEdgeInset,\s*left: canvasEdgeInset,\s*right: canvasEdgeInset,\s*bottom: canvasBottomInset \+ canvasEdgeInset/,
  );
  assert.match(
    photoEditorSource,
    /canvasSize\.width > 0 && canvasSize\.height > 0 && cropLayoutReady/,
  );
  assert.match(
    patchSource,
    /const canvasBottomInset = activeTool != null \? \(panelHidden \? stripHeight : panelHeight\) : 0;/,
  );
  assert.match(
    patchSource,
    /const canvasEdgeInset = inCropMode \? 0 : theme\.spacing\.md;/,
  );
});
