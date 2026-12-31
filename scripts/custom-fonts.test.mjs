import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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

function writeUint16BE(buf, offset, value) {
  buf[offset] = (value >> 8) & 0xff;
  buf[offset + 1] = value & 0xff;
}

function writeUint32BE(buf, offset, value) {
  buf[offset] = (value >>> 24) & 0xff;
  buf[offset + 1] = (value >>> 16) & 0xff;
  buf[offset + 2] = (value >>> 8) & 0xff;
  buf[offset + 3] = value & 0xff;
}

function encodeUtf16BE(str) {
  const out = new Uint8Array(str.length * 2);
  for (let i = 0; i < str.length; i += 1) {
    const code = str.charCodeAt(i);
    out[i * 2] = (code >> 8) & 0xff;
    out[i * 2 + 1] = code & 0xff;
  }
  return out;
}

function encodeAscii(str) {
  const out = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i += 1) {
    out[i] = str.charCodeAt(i) & 0xff;
  }
  return out;
}

function buildNameTable(records) {
  const headerSize = 6 + records.length * 12;
  const encodedStrings = records.map((rec) =>
    rec.platformId === 3 || rec.platformId === 0
      ? encodeUtf16BE(rec.value)
      : encodeAscii(rec.value),
  );
  const totalStringBytes = encodedStrings.reduce((acc, item) => acc + item.length, 0);
  const buf = new Uint8Array(headerSize + totalStringBytes);

  writeUint16BE(buf, 0, 0); // format 0
  writeUint16BE(buf, 2, records.length);
  writeUint16BE(buf, 4, headerSize);

  let strOffset = 0;
  for (let i = 0; i < records.length; i += 1) {
    const rec = records[i];
    const encoded = encodedStrings[i];
    const recBase = 6 + i * 12;
    writeUint16BE(buf, recBase, rec.platformId);
    writeUint16BE(buf, recBase + 2, rec.encodingId);
    writeUint16BE(buf, recBase + 4, rec.languageId);
    writeUint16BE(buf, recBase + 6, rec.nameId);
    writeUint16BE(buf, recBase + 8, encoded.length);
    writeUint16BE(buf, recBase + 10, strOffset);
    buf.set(encoded, headerSize + strOffset);
    strOffset += encoded.length;
  }

  return buf;
}

function buildSfntHeader(magicBytes, tables) {
  const buf = new Uint8Array(12 + tables.length * 16);
  buf.set(magicBytes, 0);
  writeUint16BE(buf, 4, tables.length);
  for (let i = 0; i < tables.length; i += 1) {
    const t = tables[i];
    const base = 12 + i * 16;
    buf.set(encodeAscii(t.tag), base);
    writeUint32BE(buf, base + 8, t.offset);
    writeUint32BE(buf, base + 12, t.length);
  }
  return buf;
}

test('detectFontFormat accepts TTF/OTF and rejects TTC, WOFF, WOFF2, and invalid files', () => {
  const parser = loadTsModule('src/utils/fontParser.ts');

  assert.deepEqual(parser.detectFontFormat(new Uint8Array([0x00, 0x01, 0x00, 0x00])), {
    ok: true,
    format: 'ttf',
  });
  assert.deepEqual(parser.detectFontFormat(encodeAscii('true')), {
    ok: true,
    format: 'ttf',
  });
  assert.deepEqual(parser.detectFontFormat(encodeAscii('OTTO')), {
    ok: true,
    format: 'otf',
  });

  const ttc = parser.detectFontFormat(encodeAscii('ttcf'));
  assert.equal(ttc.ok, false);
  assert.equal(ttc.reason, 'ttc');

  const woff = parser.detectFontFormat(encodeAscii('wOFF'));
  assert.equal(woff.ok, false);
  assert.equal(woff.reason, 'woff');

  const woff2 = parser.detectFontFormat(encodeAscii('wOF2'));
  assert.equal(woff2.ok, false);
  assert.equal(woff2.reason, 'woff2');

  const empty = parser.detectFontFormat(new Uint8Array([0x00, 0x01]));
  assert.equal(empty.ok, false);
  assert.equal(empty.reason, 'empty');

  const invalid = parser.detectFontFormat(encodeAscii('PK\x03\x04'));
  assert.equal(invalid.ok, false);
  assert.equal(invalid.reason, 'invalid');
});

test('parseSfntDirectory locates name table and detects variable font fvar table', () => {
  const parser = loadTsModule('src/utils/fontParser.ts');

  const staticHeader = buildSfntHeader(
    new Uint8Array([0x00, 0x01, 0x00, 0x00]),
    [
      { tag: 'head', offset: 128, length: 54 },
      { tag: 'name', offset: 256, length: 1024 },
    ],
  );
  const staticInfo = parser.parseSfntDirectory(staticHeader);
  assert.ok(staticInfo);
  assert.equal(staticInfo.numTables, 2);
  assert.equal(staticInfo.hasFvar, false);
  assert.deepEqual(staticInfo.nameTable, { tag: 'name', offset: 256, length: 1024 });

  const variableHeader = buildSfntHeader(encodeAscii('OTTO'), [
    { tag: 'name', offset: 512, length: 2048 },
    { tag: 'fvar', offset: 4096, length: 128 },
  ]);
  const variableInfo = parser.parseSfntDirectory(variableHeader);
  assert.ok(variableInfo);
  assert.equal(variableInfo.hasFvar, true);
  assert.deepEqual(variableInfo.nameTable, { tag: 'name', offset: 512, length: 2048 });
});

test('parseOpenTypeNameTable prefers Simplified Chinese typographic/family name over English', () => {
  const parser = loadTsModule('src/utils/fontParser.ts');

  const nameTable = buildNameTable([
    { platformId: 1, encodingId: 0, languageId: 0, nameId: 1, value: 'LXGW WenKai Mac' },
    { platformId: 3, encodingId: 1, languageId: 0x0409, nameId: 1, value: 'LXGW WenKai' },
    { platformId: 3, encodingId: 1, languageId: 0x0804, nameId: 1, value: '霞鹜文楷' },
  ]);
  assert.equal(parser.parseOpenTypeNameTable(nameTable), '霞鹜文楷');

  const englishOnly = buildNameTable([
    { platformId: 3, encodingId: 1, languageId: 0x0409, nameId: 16, value: 'Inter Variable' },
    { platformId: 3, encodingId: 1, languageId: 0x0409, nameId: 1, value: 'Inter' },
  ]);
  assert.equal(parser.parseOpenTypeNameTable(englishOnly), 'Inter Variable');
});

test('resolveFontDisplayName and validateFontDownloadUrl handle edge cases safely', () => {
  const parser = loadTsModule('src/utils/fontParser.ts');

  assert.equal(parser.resolveFontDisplayName('  思源宋体 \u0000 ', 'fallback.ttf'), '思源宋体');
  assert.equal(
    parser.resolveFontDisplayName(null, 'LXGW_WenKai-Regular.ttf'),
    'LXGW WenKai Regular',
  );
  assert.equal(parser.resolveFontDisplayName('', ''), '自定义字体');
  assert.equal(parser.buildCustomFontFamilyName('abc_1'), 'v2pal_user_font_abc_1');

  const okUrl = parser.validateFontDownloadUrl('  https://cdn.example.com/fonts/WenKai.ttf  ');
  assert.equal(okUrl.ok, true);
  assert.equal(okUrl.url, 'https://cdn.example.com/fonts/WenKai.ttf');
  assert.equal(okUrl.fileName, 'WenKai.ttf');

  assert.equal(parser.validateFontDownloadUrl('').ok, false);
  assert.equal(parser.validateFontDownloadUrl('file:///etc/passwd').ok, false);
  assert.equal(parser.validateFontDownloadUrl('not a url').ok, false);
});

test('getScaledTypography preserves default typography and handles static vs variable custom fonts', () => {
  const tokens = loadTsModule('src/theme/tokens.ts', {
    'react-native': {
      Platform: {
        select: (obj) => obj.ios ?? obj.default,
      },
    },
  });

  // Default path: zero overhead, exact reference equality and preserved fontWeight
  const defaultTypo = tokens.getScaledTypography(1, null);
  assert.equal(defaultTypo, tokens.typography);
  assert.equal(defaultTypo.postTitle.fontFamily, undefined);
  assert.equal(defaultTypo.postTitle.fontWeight, '600');

  // Static single-weight custom font: injects fontFamily, strips fontWeight, keeps monospace code
  const staticTypo = tokens.getScaledTypography(1.12, {
    familyName: 'v2pal_user_font_static1',
    isVariable: false,
  });
  assert.equal(staticTypo.body.fontFamily, 'v2pal_user_font_static1');
  assert.equal(staticTypo.postTitle.fontFamily, 'v2pal_user_font_static1');
  assert.equal(staticTypo.postTitle.fontWeight, undefined);
  assert.equal(staticTypo.code.fontFamily, 'Menlo');

  // Variable custom font: injects fontFamily and retains fontWeight
  const variableTypo = tokens.getScaledTypography(1.12, {
    familyName: 'v2pal_user_font_var1',
    isVariable: true,
  });
  assert.equal(variableTypo.body.fontFamily, 'v2pal_user_font_var1');
  assert.equal(variableTypo.postTitle.fontFamily, 'v2pal_user_font_var1');
  assert.equal(variableTypo.postTitle.fontWeight, '600');
  assert.equal(variableTypo.code.fontFamily, 'Menlo');

  // Cache returns distinct objects for different font configurations at the same scale
  assert.notEqual(staticTypo, variableTypo);
  assert.equal(
    tokens.getScaledTypography(1.12, {
      familyName: 'v2pal_user_font_static1',
      isVariable: false,
    }),
    staticTypo,
  );
});
