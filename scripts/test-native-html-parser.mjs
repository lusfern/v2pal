import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const ts = require('typescript');

const ROOT = process.cwd();
const FIXTURES_DIR = path.join(ROOT, 'scripts', 'html-parser-fixtures');
const RUNNER_BIN = '/tmp/v2pal-html-parser-runner';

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

function buildTopicFlat100Html() {
  const replies = [];
  for (let i = 1; i <= 100; i += 1) {
    const id = 20000 + i;
    const uid = 1000 + (i % 17);
    const isPro = i % 5 === 0 ? '<span class="badge pro">PRO</span>' : '';
    const thanked = i % 4 === 0 ? ' thanked' : '';
    const thanksSpan = i % 3 === 0 ? `<span class="small fade">♥ ${1 + (i % 7)}</span>` : '';
    const replyAt =
      i % 2 === 0
        ? `<span class="reply-at">@<a href="/member/user${uid}">user${uid}</a></span> `
        : '';
    const imgHtml =
      i % 10 === 0 ? `<br><img src="https://i.imgur.com/sample${i}.png" alt="pic">` : '';
    replies.push(`
    <div id="r_${id}" class="cell from_${uid}">
      <table cellpadding="0" cellspacing="0" border="0" width="100%"><tr>
        <td width="48" valign="top"><img src="//cdn.v2ex.com/avatar/u${uid}.png" class="avatar" /></td>
        <td width="auto" valign="top">
          <div class="fr">
            <span class="ago" title="2026-12-13 10:${String(i % 60).padStart(2, '0')}:00 +08:00">${i} 分钟前</span>
            <span class="thank_area${thanked}">已感谢</span>
            <span class="no">${i}</span>
          </div>
          <strong><a href="/member/user${uid}">user${uid}</a></strong> ${isPro} ${thanksSpan}
          <div class="reply_content">${replyAt}第 ${i} 楼测试回复内容 &amp; 代码 <code>x &lt; ${i}</code>${imgHtml}</div>
        </td>
      </tr></table>
    </div>`);
  }

  return `<!DOCTYPE html>
<html>
<head>
  <title>100 Replies Benchmark</title>
  <link rel="canonical" href="https://www.v2ex.com/t/1100001">
</head>
<body>
<script>
var blocked = [101, 202];
var ignored_topics = [999, 888];
</script>
<div class="header">
  <div class="fr"><a href="/member/opuser"><img src="//cdn.v2ex.com/avatar/op.png" class="avatar" /></a></div>
  <a href="/go/programmer">程序员</a>
  <h1>百楼长帖原生解析基准测试 &amp; 边界验证</h1>
  <small class="gray">
    <a href="/member/opuser">opuser</a>
    <span class="badge pro">PRO</span> ·
    <span title="2026-12-13 09:00:00 +08:00">3 小时前</span>
  </small>
</div>
<div class="cell">
  <div class="topic_content"><div class="markdown_body"><p>第一段主题正文</p><p>第二段包含图片：<img src="https://i.imgur.com/topic.png" /></p></div></div>
</div>
<div class="subtle">
  <span class="fade">第 1 条附言 · 2026-12-13 09:30:00 +08:00</span>
  <div class="topic_content">第一条附言补充说明</div>
</div>
<div class="subtle">
  <span class="fade">第 2 条附言 · 2 小时前</span>
  <div class="topic_content">第二条附言相对时间</div>
</div>
<div class="topic_buttons">
  <a href="/unfavorite/topic/1100001?once=55123" class="tb">取消收藏</a>
  <div id="topic_thank" class="topic_thanked">感谢已发送</div>
  <a href="/append/topic/1100001" class="tb">添加附言</a>
</div>
<div class="box">
  <div class="cell"><span class="gray">128 条回复</span></div>
  <input type="hidden" id="reply_parent_id" name="parent_reply_id" value="">
  <div class="reply-threads reply-threads-off">
    ${replies.join('\n')}
  </div>
  <div class="cell">
    <a href="/t/1100001?p=2">2</a>
    <input type="number" class="page_input" max="3" value="1">
  </div>
</div>
</body>
</html>`;
}

// Write topic-flat-100.html so it is preserved alongside the other fixtures
fs.writeFileSync(path.join(FIXTURES_DIR, 'topic-flat-100.html'), buildTopicFlat100Html(), 'utf8');

console.log('Compiling Swift libxml2 test runner...');
execFileSync(
  'swiftc',
  [
    '-O',
    '-module-cache-path',
    '/tmp/clang-module-cache',
    '-lxml2',
    path.join(ROOT, 'modules/v2pal-html-parser/ios/Models.swift'),
    path.join(ROOT, 'modules/v2pal-html-parser/ios/HtmlDomHelper.swift'),
    path.join(ROOT, 'modules/v2pal-html-parser/ios/TopicPageParser.swift'),
    path.join(ROOT, 'modules/v2pal-html-parser/ios/WebTopicsParser.swift'),
    path.join(ROOT, 'scripts/swift-html-parser-runner.swift'),
    '-o',
    RUNNER_BIN,
  ],
  { stdio: 'inherit' },
);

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
  const swiftRaw = execFileSync(
    RUNNER_BIN,
    ['topic', filePath, String(fx.topicId), String(fx.page)],
    {
      encoding: 'utf8',
    },
  );
  const swiftOut = JSON.parse(swiftRaw);

  const diffs = [];
  compareValues(swiftOut, jsOut, fx.file, diffs);
  if (diffs.length > 0) {
    console.error(`PARITY FAILED for ${fx.file}:\n` + diffs.slice(0, 15).join('\n'));
    process.exit(1);
  }
  console.log(
    `PASS [topic] ${fx.file} (replies=${swiftOut.replies.items.length}, style=${swiftOut.replies.replyThreadStyle ?? 'none'})`,
  );
}

// Feed fixture
{
  const filePath = path.join(FIXTURES_DIR, 'feed-tab-all.html');
  const html = fs.readFileSync(filePath, 'utf8');
  const jsOut = stripUndefined(parsersMod.parseWebTopicsHtml(html, 1));
  const swiftRaw = execFileSync(RUNNER_BIN, ['topics', filePath, '1', '', ''], {
    encoding: 'utf8',
  });
  const swiftOut = JSON.parse(swiftRaw);
  const diffs = [];
  compareValues(swiftOut, jsOut, 'feed-tab-all.html', diffs);
  if (diffs.length > 0) {
    console.error(`PARITY FAILED for feed-tab-all.html:\n` + diffs.slice(0, 15).join('\n'));
    process.exit(1);
  }
  console.log(
    `PASS [topics] feed-tab-all.html (items=${swiftOut.items.length}, hasMore=${swiftOut.hasMore})`,
  );
}

// Benchmark 100-reply topic (JS vs Swift libxml2)
{
  const benchFile = path.join(FIXTURES_DIR, 'topic-flat-100.html');
  const html = fs.readFileSync(benchFile, 'utf8');
  const ITERS = 30;

  // Warmup
  parseTopicJs(html, 1100001, 1);

  const t0 = performance.now();
  for (let i = 0; i < ITERS; i += 1) {
    // Bust the 2-entry exact-string cache on every iteration so we measure cold parsing
    const variant = `${html}<!--${i}-->`;
    parseTopicJs(variant, 1100001, 1);
  }
  const jsMs = (performance.now() - t0) / ITERS;

  const benchRes = execFileSync(RUNNER_BIN, ['topic', benchFile, '1100001', '1', String(ITERS)], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  // stderr printed by runner isn't returned when stdio pipe isn't captured via spawnSync; re-measure via spawnSync or parse
  void benchRes;
  const { spawnSync } = require('node:child_process');
  const run = spawnSync(RUNNER_BIN, ['topic', benchFile, '1100001', '1', String(ITERS)], {
    encoding: 'utf8',
  });
  assert.equal(run.status, 0);
  const swiftMatch = run.stderr.match(/BENCH_SWIFT_MS=([\d.]+)/);
  const swiftMs = swiftMatch ? Number(swiftMatch[1]) : NaN;
  console.log(`\nBenchmark (topic-flat-100.html, 100 replies, ${ITERS} iters):`);
  console.log(`  JS (V8 on desktop): ${jsMs.toFixed(2)} ms/op`);
  console.log(`  Swift (libxml2):    ${swiftMs.toFixed(2)} ms/op (runs off JS thread)`);
}
