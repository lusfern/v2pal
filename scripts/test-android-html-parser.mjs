import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const ts = require('typescript');

const ROOT = process.cwd();
const FIXTURES_DIR = path.join(ROOT, 'scripts', 'html-parser-fixtures');
const OUT_DIR = '/tmp/v2pal-android-parser-out';

function loadTsModule(filePath, mocks = {}, cache = new Map()) {
  const resolved = path.resolve(filePath);
  if (cache.has(resolved)) return cache.get(resolved).exports;
  const source = fs.readFileSync(resolved, 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  });
  const mod = { exports: {} };
  cache.set(resolved, mod);
  const fn = new Function('exports', 'require', 'module', '__filename', '__dirname', outputText);
  fn(
    mod.exports,
    (id) => {
      if (id in mocks) return mocks[id];
      if (id.startsWith('@/')) {
        return loadTsModule(path.join(ROOT, 'src', `${id.slice(2)}.ts`), mocks, cache);
      }
      return require(id);
    },
    mod,
    resolved,
    path.dirname(resolved),
  );
  return mod.exports;
}

const formatMod = loadTsModule(path.join(ROOT, 'src/utils/format.ts'));
const parsersMod = loadTsModule(path.join(ROOT, 'src/api/parsers.ts'), {
  '@/utils/format': formatMod,
});

function parseTopicJs(html, topicId, page) {
  const blacklist = parsersMod.parseWebBlacklistFromHtml(html);
  const detail = parsersMod.parseTopicDetailHtml(html, topicId);
  const replies = parsersMod.parseTopicRepliesHtml(html, page);
  const supplements = detail?.supplements ?? parsersMod.parseTopicSupplementsHtml(html);

  const once = parsersMod.parseOnceFromHtml(html);
  const isCollected = /\/unfavorite\/topic\/\d+/i.test(html);
  const topicThankBlock =
    html.match(/<div[^>]+id=["']topic_thank["'][^>]*>([\s\S]*?)<\/div>/i)?.[1] ?? '';
  const isThanked =
    /class=["'][^"']*\btopic_thanked\b[^"']*["']/i.test(html) ||
    /(?:感谢已发送|thanked)/i.test(topicThankBlock);
  const thankedReplyIds = [];
  const replyThanksMap = {};
  for (const reply of replies.items) {
    if (reply.thanked) thankedReplyIds.push(reply.id);
    if (typeof reply.thanks === 'number' && reply.thanks > 0) {
      replyThanksMap[String(reply.id)] = reply.thanks;
    }
  }

  return {
    detail,
    replies,
    actionState: {
      once,
      isCollected,
      isThanked,
      thankedReplyIds,
      replyThanksMap,
      supplements,
      canAppend: parsersMod.parseCanAppendFromTopicHtml(html, topicId),
    },
    blacklist,
  };
}

function stripUndefined(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function normalizeRenderedEquivalence(html) {
  if (!html) return '';
  return parsersMod.stripHtml(html);
}

function compareValues(actual, expected, pathLabel, diffs) {
  if (
    pathLabel.endsWith('.contentRendered') ||
    pathLabel.endsWith('.content_rendered') ||
    pathLabel.endsWith('.contentRenderedWithoutReplyAt')
  ) {
    const aText = normalizeRenderedEquivalence(actual);
    const eText = normalizeRenderedEquivalence(expected);
    if (aText !== eText) {
      diffs.push(
        `${pathLabel} rendered text mismatch:\n  native: ${JSON.stringify(aText)}\n  js:     ${JSON.stringify(eText)}`,
      );
    }
    return;
  }

  if (Array.isArray(expected)) {
    if (!Array.isArray(actual)) {
      diffs.push(`${pathLabel}: expected array, got ${typeof actual}`);
      return;
    }
    if (actual.length !== expected.length) {
      diffs.push(`${pathLabel}.length: ${actual.length} !== ${expected.length}`);
      return;
    }
    for (let i = 0; i < expected.length; i += 1) {
      compareValues(actual[i], expected[i], `${pathLabel}[${i}]`, diffs);
    }
    return;
  }

  if (expected && typeof expected === 'object') {
    if (!actual || typeof actual !== 'object') {
      diffs.push(`${pathLabel}: expected object, got ${actual}`);
      return;
    }
    const keys = new Set([...Object.keys(actual), ...Object.keys(expected)]);
    for (const k of keys) {
      compareValues(actual[k], expected[k], `${pathLabel}.${k}`, diffs);
    }
    return;
  }

  if (actual !== expected) {
    diffs.push(`${pathLabel}: ${JSON.stringify(actual)} !== ${JSON.stringify(expected)}`);
  }
}

fs.rmSync(OUT_DIR, { recursive: true, force: true });
fs.mkdirSync(OUT_DIR, { recursive: true });

const ITERS = 30;
console.log('Running Android Gradle Kotlin/Jsoup unit tests & fixture runner...');
execFileSync(
  path.join(ROOT, 'android/gradlew'),
  [
    '-p',
    path.join(ROOT, 'android'),
    ':v2pal-html-parser:testDebugUnitTest',
    '--rerun-tasks',
    `-Dv2pal.fixturesDir=${FIXTURES_DIR}`,
    `-Dv2pal.outDir=${OUT_DIR}`,
    `-Dv2pal.benchIters=${ITERS}`,
  ],
  { stdio: 'inherit' },
);

const topicFixtures = [
  { file: 'topic-flat-100.html', topicId: 1100001, page: 1 },
  { file: 'topic-thread-strip.html', topicId: 200001, page: 1 },
  { file: 'topic-thread-badge.html', topicId: 200002, page: 1 },
  { file: 'topic-thread-nested.html', topicId: 200003, page: 1 },
  { file: 'topic-thread-tree.html', topicId: 200004, page: 1 },
  { file: 'topic-thread-lines.html', topicId: 200005, page: 1 },
  { file: 'topic-thread-quote.html', topicId: 200006, page: 1 },
];

for (const fx of topicFixtures) {
  const filePath = path.join(FIXTURES_DIR, fx.file);
  const html = fs.readFileSync(filePath, 'utf8');
  const jsOut = stripUndefined(parseTopicJs(html, fx.topicId, fx.page));
  const kotlinOut = JSON.parse(fs.readFileSync(path.join(OUT_DIR, `${fx.file}.json`), 'utf8'));

  const diffs = [];
  compareValues(kotlinOut, jsOut, fx.file, diffs);
  if (diffs.length > 0) {
    console.error(`PARITY FAILED for ${fx.file}:\n` + diffs.slice(0, 15).join('\n'));
    process.exit(1);
  }
  console.log(
    `PASS [topic] ${fx.file} (replies=${kotlinOut.replies.items.length}, style=${kotlinOut.replies.replyThreadStyle ?? 'none'})`,
  );
}

{
  const filePath = path.join(FIXTURES_DIR, 'feed-tab-all.html');
  const html = fs.readFileSync(filePath, 'utf8');
  const jsOut = stripUndefined(parsersMod.parseWebTopicsHtml(html, 1));
  const kotlinOut = JSON.parse(
    fs.readFileSync(path.join(OUT_DIR, 'feed-tab-all.html.json'), 'utf8'),
  );

  const diffs = [];
  compareValues(kotlinOut, jsOut, 'feed-tab-all.html', diffs);
  if (diffs.length > 0) {
    console.error(`PARITY FAILED for feed-tab-all.html:\n` + diffs.slice(0, 15).join('\n'));
    process.exit(1);
  }
  console.log(
    `PASS [topics] feed-tab-all.html (items=${kotlinOut.items.length}, hasMore=${kotlinOut.hasMore})`,
  );
}

{
  const benchFile = path.join(FIXTURES_DIR, 'topic-flat-100.html');
  const html = fs.readFileSync(benchFile, 'utf8');

  parseTopicJs(html, 1100001, 1);

  const t0 = performance.now();
  for (let i = 0; i < ITERS; i += 1) {
    const variant = `${html}<!--${i}-->`;
    parseTopicJs(variant, 1100001, 1);
  }
  const jsMs = (performance.now() - t0) / ITERS;

  const benchText = fs.readFileSync(path.join(OUT_DIR, 'bench.txt'), 'utf8');
  const kotlinMatch = benchText.match(/BENCH_KOTLIN_MS=([\d.]+)/);
  const kotlinMs = kotlinMatch ? Number(kotlinMatch[1]) : NaN;
  assert.ok(Number.isFinite(kotlinMs), 'Missing BENCH_KOTLIN_MS output');

  console.log(`\nBenchmark (topic-flat-100.html, 100 replies, ${ITERS} iters):`);
  console.log(`  JS (V8 on desktop): ${jsMs.toFixed(2)} ms/op`);
  console.log(`  Kotlin (Jsoup JVM): ${kotlinMs.toFixed(2)} ms/op (runs off JS thread)`);
}
