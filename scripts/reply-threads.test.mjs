// Run with node --test scripts/reply-threads.test.mjs (Node 24).
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { after, beforeEach, test } from 'node:test';

const stubs = {
  'react-native': 'export const NativeModules={}, Platform={OS:"ios"}, TurboModuleRegistry={};',
  'expo-file-system': `
    export const Paths = { cache: { uri: 'file:///cache' } };
    export class File {
      constructor(...parts) {
        this.uri = parts.map((p) => (typeof p === 'string' ? p : p?.uri || '')).join('/');
      }
      get exists() { return false; }
      async text() { return ''; }
      async write() {}
      delete() {}
    }
  `,
  '@/utils/allNodesCache': 'export async function loadAllNodesWithCache(fn) { return fn(); }',
  '@/utils/format':
    'export const normalizeAvatarUrl = (x) => (x && x.startsWith("//") ? "https:" + x : x);',
  '@/services/backgroundNotifications': 'export const recordSeenHotTopics = () => {};',
  '@/widgets/syncHotTopicsWidget':
    'export const syncHotTopicsToWidget = () => {}, syncLatestTopicsToWidget = () => {};',
  '@/widgets/syncNodeTopicsWidget': 'export const syncNodeTopicsToWidget = () => {};',
  '../../modules/v2pal-html-parser':
    `export const nativeStub = { result: null };
     export const parseTopicPageNative = () => nativeStub.result, parseWebTopicsNative = () => null;`,
  '../../modules/v2pal-cookie-store':
    'export const isCookieStoreNativeAvailable = () => false, getV2exAuthCookieSnapshotNative = async () => null, setV2exAuthCookieNative = async () => false;',
};

const hooks = registerHooks({
  resolve(name, context, next) {
    if (Object.hasOwn(stubs, name)) {
      return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(stubs[name]) };
    }
    if (name.startsWith('@/')) {
      return {
        shortCircuit: true,
        url: new URL('../src/' + name.slice(2) + '.ts', import.meta.url).href,
      };
    }
    return next(name, context);
  },
});

const { parseTopicRepliesHtml, parseReplyThreadSettingsHtml } =
  await import('../src/api/parsers.ts');
const { nativeStub } = await import('../../modules/v2pal-html-parser');
const { parseTopicPageAsync } = await import('../src/api/nativeHtmlParser.ts');
const { configureApiClient } = await import('../src/api/client.ts');
const { topics, settings } = await import('../src/api/api.ts');
const { invalidateTopicPageCache } = await import('../src/api/web.ts');
const { buildReplyTreeRows, findAncestorsToUnfold } =
  await import('../src/utils/replyTreeLayout.ts');
const { buildReplyLinesLayout } = await import('../src/utils/replyLinesLayout.ts');
const { buildNestedGroupsLayout } = await import('../src/utils/replyThreadMeta.ts');

hooks.deregister();

const originalFetch = globalThis.fetch;
const originalXhr = globalThis.XMLHttpRequest;
globalThis.__DEV__ = false;

beforeEach(() => {
  invalidateTopicPageCache();
  configureApiClient({ token: null, webSession: null });
});

after(() => {
  globalThis.fetch = originalFetch;
  if (originalXhr === undefined) {
    delete globalThis.XMLHttpRequest;
  } else {
    globalThis.XMLHttpRequest = originalXhr;
  }
  delete globalThis.__DEV__;
});

function wrapRepliesBox(styleClass, innerHtml, extraTail = '') {
  return `
    <div id="topic-replies">
      <div class="box reply-threads ${styleClass}">
        <div class="cell"><span class="gray">10 replies</span></div>
        ${innerHtml}
      </div>
      ${extraTail}
    </div>
    <form method="post" action="/t/100">
      <input type="hidden" name="once" value="998877" />
      <input type="hidden" id="reply_parent_id" name="reply_parent_id" value="" />
      <textarea id="reply_content" name="content"></textarea>
    </form>
  `;
}

function makeCellHtml({
  id,
  username,
  floor,
  contentHtml,
  extraAttrs = '',
  preContent = '',
  postContent = '',
  ago = '1h ago',
  thanks = 0,
}) {
  const thanksHtml = thanks > 0 ? `<span class="small fade">♥ ${thanks}</span>` : '';
  return `
    <div id="r_${id}" class="cell" data-reply-id="${id}" ${extraAttrs}>
      <table cellpadding="0" cellspacing="0" border="0" width="100%">
        <tr>
          <td width="48" valign="top" align="center">
            <img src="//cdn.v2ex.com/avatar/${id}.png" class="avatar" data-uid="${id}" />
          </td>
          <td width="10"></td>
          <td width="auto" valign="top" align="left">
            <div class="flex-one-row">
              <div class="flex-one-row gap10">
                <strong><a href="/member/${username}" class="dark">${username}</a></strong>
                <span class="ago" title="2026-12-13 12:00:00 +08:00">${ago}</span>
                ${thanksHtml}
              </div>
              <div class="flex-one-row gap10"><span class="no">${floor}</span></div>
            </div>
            <div class="sep5"></div>
            ${preContent}
            <div class="reply_content">${contentHtml}</div>
            ${postContent}
          </td>
        </tr>
      </table>
    </div>
  `;
}

test('legacy native reply pages recover tiers by reply ID without losing thread data', async (t) => {
  t.after(() => {
    nativeStub.result = null;
  });
  const badge = (tier) =>
    `<div class="badge pro pro-t${tier}">PRO</div><div class="badge pro-cap pro-t${tier}-cap"></div>`;
  const cell = (id, badges, body = 'hello') =>
    makeCellHtml({ id, username: 'user' + id, floor: id, contentHtml: body }).replace(
      '</strong>',
      `</strong><div class="badges">${badges}</div>`,
    );
  const html = wrapRepliesBox(
    'reply-threads-f',
    cell(11, '<div class="badge op">OP</div>' + badge(5)) +
      cell(12, '<div class="badge pro">PRO</div>', badge(6)) +
      cell(13, '<div class="badge mod">MOD</div>' + badge(2)) +
      cell(14, '') +
      cell(15, badge(6)),
  );
  const items = [15, 14, 13, 12, 11].map((id) => ({
    id,
    parentId: 9,
    content: 'native',
    created: 123,
    member: { username: 'user' + id, isPro: id === 14 ? undefined : true },
  }));
  nativeStub.result = {
    detail: null,
    replies: { items, page: 2, source: 'web', replyThreadStyle: 'lines' },
    actionState: { thankedReplyIds: [], replyThanksMap: {}, supplements: [] },
    blacklist: { blockedMemberIds: [], ignoredTopicIds: [] },
  };
  const { replies } = await parseTopicPageAsync(html, 12345, 2);
  assert.deepEqual(
    replies.items.map((r) => r.member.proTier),
    [6, undefined, 2, undefined, 5],
  );
  assert.equal(replies.items[1].member.isPro, undefined);
  assert.equal(replies.items[3].member.isPro, true);
  assert.ok(replies.items.every((r) => r.parentId === 9 && r.content === 'native'));
  assert.equal(replies.replyThreadStyle, 'lines');
  assert.equal((await parseTopicPageAsync(html, 12345, 2)).replies.items[0].member.proTier, 6);
});

test('parseTopicRepliesHtml detects off and strip (style a) modes accurately', () => {
  const offHtml = wrapRepliesBox(
    'reply-threads-off',
    makeCellHtml({ id: 1, username: 'alice', floor: 1, contentHtml: '<p>first</p>' }),
  );
  const offRes = parseTopicRepliesHtml(offHtml, 1);
  assert.equal(offRes.replyThreadStyle, 'off');
  assert.equal(offRes.replyParentFieldName, 'reply_parent_id');
  assert.equal(offRes.items.length, 1);
  assert.equal(offRes.items[0].floor, 1);

  const stripHtml = wrapRepliesBox(
    'reply-threads-a',
    makeCellHtml({
      id: 10,
      username: 'alice',
      floor: 1,
      contentHtml: '<p>hello world</p>',
    }) +
      makeCellHtml({
        id: 20,
        username: 'bob',
        floor: 2,
        preContent:
          '<a href="#r_10" class="reply-strip"><span class="reply-strip-who">alice #1</span><span class="reply-strip-text">hello world</span></a>',
        contentHtml: '<p>replying to alice</p>',
      }),
  );
  const stripRes = parseTopicRepliesHtml(stripHtml, 1);
  assert.equal(stripRes.replyThreadStyle, 'strip');
  assert.equal(stripRes.items[1].parentId, 10);
  assert.deepEqual(stripRes.items[1].replyStrip, {
    targetReplyId: 10,
    targetPage: undefined,
    who: 'alice',
    text: 'hello world',
    floor: 1,
  });
});

test('parseTopicRepliesHtml parses badge (style b) chips, answeredBy, and cross-page templates', () => {
  const html = wrapRepliesBox(
    'reply-threads-b',
    makeCellHtml({
      id: 101,
      username: 'alice',
      floor: 1,
      contentHtml: '<p>root msg</p>',
      postContent:
        '<div class="reply-answered">回复: <a href="#r_102" class="reply-chip" data-reply-preview="102">bob #2</a></div>',
    }) +
      makeCellHtml({
        id: 102,
        username: 'bob',
        floor: 2,
        preContent:
          '<a href="/t/100?p=1#r_99" class="reply-chip" data-reply-preview="99">↩ #0</a>',
        contentHtml: '<p>chip reply</p>',
      }),
    `
    <template id="reply-preview-99">
      <div class="reply-card-head">
        <img src="//cdn.v2ex.com/avatar/99.png" class="avatar" />
        <strong><a href="/member/carol">carol</a></strong>
        <span class="ago">3 小时前</span>
        <span class="reply-quote-no">#99</span>
      </div>
      <div class="reply_content"><div class="markdown_body"><p>跨页原文内容</p></div></div>
    </template>
    `,
  );

  const res = parseTopicRepliesHtml(html, 2);
  assert.equal(res.replyThreadStyle, 'badge');
  assert.equal(res.items[0].answeredBy?.[0].targetReplyId, 102);
  assert.equal(res.items[0].answeredBy?.[0].floor, 2);
  assert.equal(res.items[1].replyChip?.targetReplyId, 99);
  assert.equal(res.items[1].replyChip?.targetPage, 1);
  assert.equal(res.items[1].parentId, 99);
  assert.equal(res.replyPreviews?.[99]?.username, 'carol');
  assert.equal(res.replyPreviews?.[99]?.floor, 99);
  assert.equal(res.replyPreviews?.[99]?.content, '跨页原文内容');
});

test('parseTopicRepliesHtml parses nested (style c) groups and orphan groups without content bleed', () => {
  const parentCell = `
    <div id="r_201" class="cell" data-reply-id="201">
      <table cellpadding="0" cellspacing="0" border="0" width="100%">
        <tr>
          <td width="48"><img src="https://cdn.v2ex.com/p.png" class="avatar" /></td>
          <td>
            <strong><a href="/member/alice">alice</a></strong>
            <span class="ago">2h ago</span>
            <span class="no">1</span>
            <div class="reply_content"><div class="markdown_body"><p>父回复正文</p></div></div>
          </td>
        </tr>
      </table>
      <div class="reply-group">
        <div id="r_202" class="cell reply-group-item" data-reply-id="202" data-parent-id="201">
          <table><tr><td><img src="https://cdn.v2ex.com/c1.png" class="avatar" /></td><td>
            <strong><a href="/member/bob">bob</a></strong>
            <span class="ago">1h ago</span>
            <span class="no">5</span>
            <div class="reply_content"><p>子回复一</p></div>
          </td></tr></table>
        </div>
        <div id="r_203" class="cell reply-group-item" data-reply-id="203" data-parent-id="202">
          <table><tr><td><img src="https://cdn.v2ex.com/c2.png" class="avatar" /></td><td>
            <strong><a href="/member/carol">carol</a></strong>
            <span class="ago">30m ago</span>
            <span class="no">9</span>
            <div class="reply-to">回复 <a href="#r_202">bob #5</a></div>
            <div class="reply_content"><p>子回复二</p></div>
          </td></tr></table>
        </div>
      </div>
    </div>
    <div class="reply-group">
      <div id="r_204" class="cell reply-group-item" data-reply-id="204" data-parent-id="150">
        <table><tr><td><img src="https://cdn.v2ex.com/o1.png" class="avatar" /></td><td>
          <strong><a href="/member/dave">dave</a></strong>
          <span class="ago">10m ago</span>
          <span class="no">12</span>
          <div class="reply_content"><p>孤儿组回复</p></div>
        </td></tr></table>
      </div>
    </div>
  `;

  const res = parseTopicRepliesHtml(wrapRepliesBox('reply-threads-c', parentCell), 1);
  assert.equal(res.replyThreadStyle, 'nested');
  assert.equal(res.items.length, 4);
  assert.equal(res.items[0].content, '父回复正文');
  assert.equal(res.items[0].floor, 1);
  assert.equal(res.items[0].threadGroupRootId, undefined);
  assert.equal(res.items[1].threadGroupRootId, 201);
  assert.equal(res.items[1].floor, 5);
  assert.equal(res.items[2].threadGroupRootId, 201);
  assert.equal(res.items[2].replyToLabel?.targetReplyId, 202);
  assert.equal(res.items[2].replyToLabel?.floor, 5);
  assert.equal(res.items[3].threadGroupOrphan, true);
  assert.equal(res.items[3].floor, 12);

  const nestedLayout = buildNestedGroupsLayout(res.items);
  assert.equal(nestedLayout.rootsWithChildren.has(201), true);
  assert.equal(nestedLayout.groupByReplyId.get(202)?.position, 'first');
  assert.equal(nestedLayout.groupByReplyId.get(203)?.position, 'last');
  assert.equal(nestedLayout.groupByReplyId.get(204)?.position, 'single');
  assert.equal(nestedLayout.groupByReplyId.get(204)?.isOrphan, true);
});

test('parseTopicRepliesHtml parses tree (style d) and lines (style f) with reply-at stripping', () => {
  const treeHtml = wrapRepliesBox(
    'reply-threads-d',
    makeCellHtml({
      id: 301,
      username: 'alice',
      floor: 1,
      extraAttrs: 'data-depth="0"',
      contentHtml: '<p>Root</p>',
      postContent: '<button class="reply-tree-more">2 条回复</button>',
    }) +
      makeCellHtml({
        id: 302,
        username: 'bob',
        floor: 4,
        extraAttrs: 'data-depth="1" data-parent-id="301"',
        preContent: '<div class="reply-tree-join"></div>',
        contentHtml: '<span class="reply-at">@<a href="/member/alice">alice</a> </span>hello',
      }) +
      makeCellHtml({
        id: 303,
        username: 'carol',
        floor: 6,
        extraAttrs: 'data-depth="5" data-parent-id="302"',
        preContent: '<div class="reply-tree-join reply-tree-straight"></div>',
        contentHtml: '<span class="reply-at">@<a href="/member/bob">bob</a> </span>deep',
      }),
  );

  const treeRes = parseTopicRepliesHtml(treeHtml, 1);
  assert.equal(treeRes.replyThreadStyle, 'tree');
  assert.equal(treeRes.items[0].treeMoreLabel, '2 条回复');
  assert.equal(treeRes.items[1].threadDepth, 1);
  assert.equal(treeRes.items[1].floor, 4);
  assert.equal(treeRes.items[1].contentWithoutReplyAt, 'hello');
  assert.equal(treeRes.items[2].isTreeStraight, true);
  assert.equal(treeRes.items[2].contentWithoutReplyAt, 'deep');

  const linesHtml = wrapRepliesBox(
    'reply-threads-f',
    makeCellHtml({
      id: 401,
      username: 'alice',
      floor: 1,
      contentHtml: '<p>A</p>',
    }) +
      makeCellHtml({
        id: 402,
        username: 'bob',
        floor: 2,
        extraAttrs: 'data-parent-id="401"',
        contentHtml: '<span class="reply-at">@<a href="/member/alice">alice</a> </span>B',
      }) +
      makeCellHtml({
        id: 403,
        username: 'carol',
        floor: 3,
        extraAttrs: 'data-parent-id="90"',
        preContent:
          '<a href="/t/100?p=1#r_90" class="reply-strip"><span class="reply-strip-who">z #90</span><span class="reply-strip-text">prev page</span></a>',
        contentHtml: '<p>C</p>',
      }),
  );

  const linesRes = parseTopicRepliesHtml(linesHtml, 2);
  assert.equal(linesRes.replyThreadStyle, 'lines');
  assert.equal(linesRes.items[1].parentId, 401);
  assert.equal(linesRes.items[1].contentWithoutReplyAt, 'B');
  assert.equal(linesRes.items[2].replyStrip?.targetPage, 1);
});

test('parseTopicRepliesHtml parses quote (style e/g) without leaking quoted header metadata', () => {
  const quoteHtml = wrapRepliesBox(
    'reply-threads-g',
    makeCellHtml({
      id: 503,
      username: 'carol',
      floor: 18,
      ago: '5m ago',
      thanks: 3,
      preContent: `
        <div class="reply-quote">
          <div class="reply-quote-head">
            <strong><a href="/member/bob">bob</a></strong>
            <a href="#r_502" class="reply-quote-no">#12</a>
            <span class="reply-quote-time">20m ago</span>
          </div>
          <details class="reply-quote-up">
            <summary>更早引用</summary>
            <div class="reply-quote">
              <div class="reply-quote-head">
                <strong><a href="/member/alice">alice</a></strong>
                <a href="#r_501" class="reply-quote-no">#3</a>
                <span class="reply-quote-time">1h ago</span>
              </div>
              <div class="reply-quote-text"><p>最早的观点</p></div>
            </div>
          </details>
          <div class="reply-quote-text"><p>中间回复内容</p></div>
        </div>
      `,
      contentHtml: '<p>最终回应</p>',
    }),
  );

  const res = parseTopicRepliesHtml(quoteHtml, 1);
  assert.equal(res.replyThreadStyle, 'quote');
  assert.equal(res.items.length, 1);
  const item = res.items[0];
  assert.equal(item.member.username, 'carol');
  assert.equal(item.floor, 18);
  assert.equal(item.thanks, 3);
  assert.equal(item.parentId, 502);
  assert.equal(item.replyQuote?.username, 'bob');
  assert.equal(item.replyQuote?.floor, 12);
  assert.equal(item.replyQuote?.content, '中间回复内容');
  assert.equal(item.replyQuote?.collapsedParent?.username, 'alice');
  assert.equal(item.replyQuote?.collapsedParent?.floor, 3);
  assert.equal(item.replyQuote?.collapsedParent?.content, '最早的观点');

  // V2EX 线上实际 DOM 形态：.reply-quote-head 使用 <a class="dark" href="#r_...">username</a>，无 /member/ 与 <strong>
  const darkAnchorQuoteHtml = wrapRepliesBox(
    'reply-threads-e',
    makeCellHtml({
      id: 605,
      username: 'dave',
      floor: 22,
      preContent: `
        <blockquote class="reply-quote">
          <span class="reply-quote-head">
            <span class="reply-quote-mark">“</span>
            <a href="#r_601" class="dark">erin_v2</a>
            <span class="reply-quote-no">#19</span>
            <span class="reply-quote-time">10m ago</span>
          </span>
          <div class="reply-quote-text"><p>a.dark 引用文本</p></div>
        </blockquote>
      `,
      contentHtml: '<p>收到</p>',
    }),
    `
    <template id="reply-preview-601">
      <div class="reply-card-head">
        <a href="#r_601" class="dark">erin_v2</a>
        <span class="reply-quote-no">#19</span>
      </div>
      <div class="reply_content"><p>预览正文</p></div>
    </template>
    `,
  );
  const darkRes = parseTopicRepliesHtml(darkAnchorQuoteHtml, 1);
  assert.equal(darkRes.replyThreadStyle, 'quote');
  assert.equal(darkRes.items[0].member.username, 'dave');
  assert.equal(darkRes.items[0].parentId, 601);
  assert.equal(darkRes.items[0].replyQuote?.username, 'erin_v2');
  assert.equal(darkRes.items[0].replyQuote?.floor, 19);
  assert.equal(darkRes.items[0].replyQuote?.content, 'a.dark 引用文本');
  assert.equal(darkRes.replyPreviews?.[601]?.username, 'erin_v2');
});

test('buildReplyTreeRows handles folding, nested folds, and findAncestorsToUnfold', () => {
  const treeReplies = [
    { id: 1, content: 'r1', created: 1, member: { username: 'a' }, threadDepth: 0 },
    { id: 2, content: 'r2', created: 2, member: { username: 'b' }, threadDepth: 1 },
    { id: 3, content: 'r3', created: 3, member: { username: 'c' }, threadDepth: 2 },
    { id: 4, content: 'r4', created: 4, member: { username: 'd' }, threadDepth: 1 },
    { id: 5, content: 'r5', created: 5, member: { username: 'e' }, threadDepth: 0 },
  ];

  // Collapse inner node 2 and outer node 1: only 1 and 5 visible
  const collapsedBoth = new Set([1, 2]);
  const rows1 = buildReplyTreeRows(treeReplies, collapsedBoth, 5);
  assert.deepEqual(
    rows1.map((r) => r.reply.id),
    [1, 5],
  );
  assert.equal(rows1[0].descendantCount, 3);
  assert.equal(rows1[0].isFolded, true);
  assert.equal(rows1[1].hasTopDivider, true);

  // Unfold outer node 1 while keeping node 2 folded: 3 stays hidden, 4 visible
  const rows2 = buildReplyTreeRows(treeReplies, new Set([2]), 5);
  assert.deepEqual(
    rows2.map((r) => r.reply.id),
    [1, 2, 4, 5],
  );
  assert.equal(rows2[1].isFolded, true);
  assert.equal(rows2[1].parentContinuesBelow, true);
  assert.equal(rows2[2].parentContinuesBelow, false);

  // Jumping to hidden reply 3 unfolds [1, 2] in outermost-first order
  assert.deepEqual(findAncestorsToUnfold(treeReplies, 3, collapsedBoth), [1, 2]);
});

test('buildReplyLinesLayout matches V2EX drawReplyLines 6-color LRU and 5-lane eviction', () => {
  const replies = [
    // 6 concurrent conversations starting in rows 0..5, resuming in rows 6..11
    { id: 1, content: '', created: 1, member: { username: 'u' } },
    { id: 2, content: '', created: 2, member: { username: 'u' } },
    { id: 3, content: '', created: 3, member: { username: 'u' } },
    { id: 4, content: '', created: 4, member: { username: 'u' } },
    { id: 5, content: '', created: 5, member: { username: 'u' } },
    { id: 6, content: '', created: 6, member: { username: 'u' } },
    { id: 7, content: '', created: 7, member: { username: 'u' }, parentId: 1 },
    { id: 8, content: '', created: 8, member: { username: 'u' }, parentId: 2 },
    { id: 9, content: '', created: 9, member: { username: 'u' }, parentId: 3 },
    { id: 10, content: '', created: 10, member: { username: 'u' }, parentId: 4 },
    { id: 11, content: '', created: 11, member: { username: 'u' }, parentId: 5 },
    { id: 12, content: '', created: 12, member: { username: 'u' }, parentId: 6 },
    // Cross-page orphan reply -> isUnlined
    { id: 13, content: '', created: 13, member: { username: 'u' }, parentId: 999 },
    // Standalone reply -> no lane
    { id: 14, content: '', created: 14, member: { username: 'u' } },
  ];

  const layout = buildReplyLinesLayout(replies, 5);
  assert.equal(layout.totalLanes, 5);
  // Row 4 (conv 5, next station at 11) had the farthest next reply when row 5 (conv 6) needed a lane, so row 4 gets cutBelow
  assert.equal(layout.rows[4].cutBelow, true);
  assert.equal(layout.rows[10].cutAbove, true);
  // 6 distinct conversations get 6 distinct color indices (0..5)
  const colors = new Set(layout.rows.slice(0, 6).map((r) => r.colorIndex));
  assert.equal(colors.size, 6);
  // Cross-page parent -> isUnlined
  assert.equal(layout.rows[12].isUnlined, true);
  assert.equal(layout.rows[13].stationLane, undefined);
});

test('parseReplyThreadSettingsHtml parses .rt-picker and preserves existing form fields', () => {
  const settingsHtml = `
    <form method="post" action="/settings">
      <input type="hidden" name="once" value="556677" />
      <input type="text" name="website" value="https://example.com" />
      <textarea name="bio">Keep my bio intact</textarea>
      <select name="timezone">
        <option value="UTC">UTC</option>
        <option value="Asia/Shanghai" selected="selected">Asia/Shanghai</option>
      </select>
      <input type="checkbox" name="show_quick_top" value="1" checked />
      <input type="checkbox" name="unchecked_flag" value="1" />
      <div class="rt-picker">
        <label class="rt-pick"><input type="radio" name="reply_thread_style" value="off" /><span class="rt-pick-name">经典平铺</span></label>
        <label class="rt-pick"><input type="radio" name="reply_thread_style" value="a" /><span class="rt-pick-name">引用条</span></label>
        <label class="rt-pick"><input type="radio" name="reply_thread_style" value="b" /><span class="rt-pick-name">角标 + 悬浮预览</span></label>
        <label class="rt-pick"><input type="radio" name="reply_thread_style" value="c" checked /><span class="rt-pick-name">楼中楼</span></label>
        <label class="rt-pick"><input type="radio" name="reply_thread_style" value="d" /><span class="rt-pick-name">树形缩进</span></label>
        <label class="rt-pick"><input type="radio" name="reply_thread_style" value="f" /><span class="rt-pick-name">对话连线</span></label>
        <label class="rt-pick"><input type="radio" name="reply_thread_style" value="g" /><span class="rt-pick-name">引用楼层</span></label>
      </div>
      <input type="submit" value="保存设置" />
    </form>
  `;

  const parsed = parseReplyThreadSettingsHtml(settingsHtml);
  assert(parsed);
  assert.equal(parsed.fieldName, 'reply_thread_style');
  assert.equal(parsed.currentStyle, 'nested');
  assert.equal(parsed.options.length, 7);
  assert.equal(parsed.baseFields.length, 5);
  assert.deepEqual(Object.fromEntries(parsed.baseFields), {
    once: '556677',
    website: 'https://example.com',
    bio: 'Keep my bio intact',
    show_quick_top: '1',
    timezone: 'Asia/Shanghai',
  });
});

test('routing prioritizes Web HTML under webSession, falls back on Cloudflare 403, and submits parentReplyId', async () => {
  const requests = [];
  let xhrResponder;

  globalThis.XMLHttpRequest = class {
    open(method, url) {
      this.method = method;
      this.url = url;
      this.headers = {};
    }
    setRequestHeader(k, v) {
      this.headers[k] = v;
    }
    getResponseHeader() {
      return 'text/html';
    }
    send(body) {
      requests.push({ method: this.method, path: new URL(this.url).pathname, body });
      const res = xhrResponder(this.method, new URL(this.url).pathname, body);
      this.status = res.status;
      this.responseText = res.body;
      this.responseURL = this.url;
      this.onload();
    }
  };

  // Hybrid mode (both token + webSession): Web HTML wins
  configureApiClient({ token: 'tok-123', webSession: { username: 'tester' } });
  xhrResponder = () => ({
    status: 200,
    body: wrapRepliesBox(
      'reply-threads-f',
      makeCellHtml({ id: 71, username: 'u1', floor: 1, contentHtml: '<p>web reply</p>' }),
    ),
  });
  globalThis.fetch = async () => {
    throw new Error('Should not call v2 API when webSession succeeds');
  };

  const webResult = await topics.replies(42, 1);
  assert.equal(webResult.source, 'web');
  assert.equal(webResult.replyThreadStyle, 'lines');
  assert.equal(requests[0].path, '/t/42');

  // Cloudflare 403 on Web HTML -> falls back to V2 Token API
  invalidateTopicPageCache();
  xhrResponder = () => ({
    status: 403,
    body: '<title>Just a moment...</title><div class="cf-browser-verification"></div>',
  });
  globalThis.fetch = async (url) => {
    requests.push({ method: 'GET', path: new URL(url).pathname });
    return Response.json({
      success: true,
      result: [{ id: 88, content: 'from v2', created: 100, member: { username: 'v2user' } }],
    });
  };

  const fallbackRes = await topics.replies(42, 1);
  assert.equal(fallbackRes.source, 'v2');
  assert.equal(fallbackRes.items[0].id, 88);

  // Posting reply with parentReplyId includes dynamic field from topic HTML
  requests.length = 0;
  xhrResponder = (method, path) => {
    if (method === 'GET' && path === '/t/42') {
      return {
        status: 200,
        body:
          '<a href="/signout">Sign Out</a>' +
          wrapRepliesBox(
            'reply-threads-c',
            makeCellHtml({ id: 71, username: 'u1', floor: 1, contentHtml: '<p>root</p>' }),
          ),
      };
    }
    if (method === 'POST' && path === '/t/42') {
      return {
        status: 200,
        body:
          '<a href="/signout">Sign Out</a>' +
          wrapRepliesBox(
            'reply-threads-c',
            makeCellHtml({ id: 72, username: 'tester', floor: 2, contentHtml: '<p>child</p>' }),
          ),
      };
    }
    return { status: 404, body: '' };
  };

  const posted = await topics.reply(42, 'child', { parentReplyId: 71 });
  assert.equal(posted.id, 72);
  const postReq = requests.find((r) => r.method === 'POST' && r.path === '/t/42');
  assert(postReq);
  assert(postReq.body.includes('reply_parent_id=71'));
  assert(postReq.body.includes('once=998877'));

  // Syncing settings preserves unrelated form fields
  requests.length = 0;
  xhrResponder = (method) => ({
    status: 200,
    body:
      '<a href="/signout">Sign Out</a>' +
      `<form method="post" action="/settings">
        <input type="hidden" name="once" value="112233" />
        <input type="text" name="website" value="https://v2.dev" />
        <div class="rt-picker">
          <label class="rt-pick"><input type="radio" name="reply_thread_style" value="off" ${method === 'GET' ? 'checked' : ''} /><span class="rt-pick-name">经典平铺</span></label>
          <label class="rt-pick"><input type="radio" name="reply_thread_style" value="d" ${method === 'POST' ? 'checked' : ''} /><span class="rt-pick-name">树形缩进</span></label>
        </div>
      </form>`,
  });
  const nextStyle = await settings.setReplyThreadStyle('tree');
  assert.equal(nextStyle, 'tree');
  const settingsPost = requests.find((r) => r.method === 'POST' && r.path === '/settings');
  assert(settingsPost);
  assert(settingsPost.body.includes('website=https%3A%2F%2Fv2.dev'));
  assert(settingsPost.body.includes('reply_thread_style=d'));
});
