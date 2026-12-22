// Run with node --test scripts/parsers-edge-cases.test.mjs (Node 24).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

const stubs = {
  '@/utils/format':
    'export const normalizeAvatarUrl = (x) => (!x ? undefined : x.startsWith("//") ? "https:" + x : x);',
};

const hooks = registerHooks({
  resolve(name, context, next) {
    if (Object.hasOwn(stubs, name)) {
      return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(stubs[name]) };
    }
    if (name === '@/api') {
      return {
        shortCircuit: true,
        url: new URL('../src/api/parsers.ts', import.meta.url).href,
      };
    }
    if (name === '@/utils/imgurPreview') {
      return {
        shortCircuit: true,
        url: new URL('../src/utils/imgurPreview.ts', import.meta.url).href,
      };
    }
    if (name.startsWith('@/api/') || name.startsWith('@/components/rich-content/')) {
      return {
        shortCircuit: true,
        url: new URL('../src/' + name.slice(2) + '.ts', import.meta.url).href,
      };
    }
    return next(name, context);
  },
});

const {
  parseTopicRepliesHtml,
  parseReplyThreadSettingsHtml,
  parseAppendTopicFormHtml,
  parseTopicDetailHtml,
  parseWebTopicsHtml,
} = await import('../src/api/parsers.ts');
const { isImageUrl, prepareMarkdownSource, extractMarkdownImageUris } =
  await import('../src/components/rich-content/parser.ts');
const { parseV2exInternalLink } = await import('../src/components/rich-content/v2exLink.ts');
const { normalizeMember, normalizeTopic, normalizeReply } = await import('../src/api/normalizers.ts');
hooks.deregister();

test('API member, topic and reply share tier detection without interpreting pro as a tier', () => {
  for (const [fields, isPro, proTier] of [
    [{}, false],
    [{ pro: false }, false],
    [{ pro: 0, pro_tier: 0 }, false],
    [{ pro: true }, true],
    [{ pro: 5 }, true],
    [{ pro_tier: 2 }, true, 2],
    [{ pro: 1, pro_tier: 5 }, true, 5],
    [{ pro: true, pro_tier: 6 }, true, 6],
    [{ pro_tier: -1 }, false],
    [{ pro_tier: 2.5 }, false],
    [{ pro_tier: '5' }, false],
  ]) {
    const member = { username: 'alice', ...fields };
    for (const result of [
      normalizeMember(member),
      normalizeTopic({ member }).member,
      normalizeReply({ member }).member,
    ]) {
      assert.equal(result.isPro, isPro);
      assert.equal(result.proTier, proTier);
    }
  }
});

test('tiered badges stay scoped to the feed author, topic author and individual reply headers', () => {
  const fixture = (name) =>
    readFileSync(new URL('./html-parser-fixtures/' + name, import.meta.url), 'utf8');
  const feed = parseWebTopicsHtml(fixture('feed-tab-all.html'), 1);
  assert.equal(feed.items[0].member.proTier, 2);
  assert.equal(feed.items[0].isPinned, true);
  assert.equal(feed.items[1].member.isPro, undefined);
  assert.equal(feed.items[1].isPinned, undefined);

  const pinnedEdgeHtml = `
    <div class="cell item-pinned item from_10"><span class="item_title"><a href="/t/1">Pinned before item</a></span></div>
    <div class="cell item not-item-pinned"><span class="item_title"><a href="/t/2">Prefix mismatch</a></span></div>
    <div class="cell item item-pinned-extra"><span class="item_title"><a href="/t/3">Suffix mismatch</a></span></div>
    <div class="cell from_20 ITEM-PINNED"><span class="item_title"><a href="/t/4">Case insensitive</a></span></div>
  `;
  const edgeFeed = parseWebTopicsHtml(pinnedEdgeHtml, 1);
  assert.deepEqual(
    edgeFeed.items.map(({ id, isPinned }) => [id, isPinned]),
    [
      [1, true],
      [2, undefined],
      [3, undefined],
      [4, true],
    ],
  );
  const html = fixture('topic-thread-badge.html');
  assert.equal(parseTopicDetailHtml(html, 200002).member.proTier, 5);
  const replies = parseTopicRepliesHtml(html, 1).items;
  assert.equal(replies[0].member.isPro, true);
  assert.equal(replies[0].member.proTier, 6);
  assert.equal(replies[1].member.isPro, undefined);
});

test('legacy PRO stays plain and decorative caps or reply content cannot confer membership', () => {
  const parse = (badge) =>
    parseTopicRepliesHtml(
      `<div id="r_12" class="cell"><strong><a href="/member/alice">alice</a></strong>${badge}
      <div class="reply_content"><div class="badge pro pro-t6">PRO</div></div></div>`,
      1,
    ).items[0].member;
  for (const badge of [
    '<span class="badge pro">PRO</span>',
    '<span>PRO</span>',
    '<div class="badge-pro"></div>',
  ]) {
    assert.equal(parse(badge).isPro, true);
    assert.equal(parse(badge).proTier, undefined);
  }
  assert.equal(parse('<div class="badge pro-cap pro-t5-cap"></div>').isPro, undefined);
  assert.equal(parse('<div class="pro-t2 pro badge">PRO</div>').proTier, 2);
});

test('replies parser handles quote username fallbacks, cross-page & nested quotes, and settings radio fallbacks', () => {
  // Exercise extractQuotedUsername (dark link, strong, fallback anchor, plain text), crossPageParent, direct nested .reply-quote, replyLineTo
  const replyHtml = `
    <div id="r_5001" class="cell">
      <table><tr><td>
        <a href="/member/alice" class="dark">alice</a>
        <a class="reply-line-to" href="/t/10?p=2#r_4000">#1</a>
        <div class="reply-quote">
          <a class="reply-quote-up" href="/t/10?p=2#r_4000">查看上文</a>
          <div class="reply-quote">
            <div class="reply-quote-head"><strong>BobStrong</strong></div>
            <div class="reply-quote-text">nested text</div>
          </div>
          <div class="reply-quote-head"><a class="dark">DarkQuoted</a></div>
          <div class="reply-quote-text">outer quote</div>
        </div>
        <div class="reply_content">Reply A</div>
      </td></tr></table>
    </div>
    <div id="r_5002" class="cell">
      <table><tr><td>
        <a href="/member/bob" class="dark">bob</a>
        <div class="reply-quote">
          <div class="reply-quote-head"><span class="reply-quote-mark">“</span><a href="/u/carol%20c"></a><a class="reply-quote-no">#1</a><a href="/x">FallbackAnchor</a></div>
          <div class="reply-quote-text">anchor quoted</div>
        </div>
        <div class="reply_content">Reply B</div>
      </td></tr></table>
    </div>
    <div id="r_5003" class="cell">
      <table><tr><td>
        <a href="/member/dave" class="dark">dave</a>
        <div class="reply-quote">
          <div class="reply-quote-head"><span class="reply-quote-mark">“</span>PlainHead</div>
          <div class="reply-quote-text">plain quoted</div>
        </div>
        <div class="reply_content">Reply C</div>
      </td></tr></table>
    </div>
    <div id="r_5004" class="cell">
      <table><tr><td>
        <a href="/member/eve" class="dark">eve</a>
        <div class="reply-quote">
          <div class="reply-quote-head"><a class="reply-quote-no">#2</a><a href="/x">OnlyFallbackAnchor</a></div>
          <div class="reply-quote-text">only anchor</div>
        </div>
        <div class="reply_content">Reply D</div>
      </td></tr></table>
    </div>
  `;
  const parsed = parseTopicRepliesHtml(replyHtml, 1);
  assert.equal(parsed.items.length, 4);
  assert.equal(parsed.items[0].replyQuote?.username, 'DarkQuoted');
  assert.equal(parsed.items[0].replyQuote?.crossPageParent?.replyId, 4000);
  assert.equal(parsed.items[0].replyQuote?.crossPageParent?.page, 2);
  assert.equal(parsed.items[0].replyQuote?.collapsedParent?.username, 'BobStrong');
  assert.equal(parsed.items[0].replyLineTo?.targetReplyId, 4000);
  assert.equal(parsed.items[1].replyQuote?.username, 'carol c');
  assert.equal(parsed.items[2].replyQuote?.username, 'PlainHead');
  assert.equal(parsed.items[3].replyQuote?.username, 'OnlyFallbackAnchor');

  // Radio fallback without .rt-pick labels + textarea + select options + disabled fields + external form action
  const settingsHtml = `
    <form action="https://www.v2ex.com/settings/custom">
      <input type="radio" name="reply_thread_style" value="">
      <input type="radio" name="reply_thread_style" value="classic" checked>
      <input type="radio" name="reply_thread_style" value="引用条">
      <input type="radio" name="reply_thread_style" value="角标">
      <input type="radio" name="reply_thread_style" value="楼中楼">
      <input type="radio" name="reply_thread_style" value="树形">
      <input type="radio" name="reply_thread_style" value="对话连线">
      <input type="radio" name="reply_thread_style" value="引用原文">
      <input type="submit" name="btn" value="Save">
      <input type="checkbox" name="opt_off" value="1">
      <input type="checkbox" name="opt_on" checked>
      <textarea name="bio">hello &amp; world</textarea>
      <select name="tz">
        <option value="utc">UTC</option>
        <option value="bj" selected>Beijing</option>
      </select>
      <select name="fallback_sel">
        <option value="first_v">First</option>
      </select>
    </form>
    <a href="/signout?once=77711">登出</a>
  `;
  const settings = parseReplyThreadSettingsHtml(settingsHtml);
  assert.ok(settings);
  assert.equal(settings.formAction, '/settings/custom');
  assert.equal(settings.options.length, 7);
  assert.ok(settings.baseFields.some(([k, v]) => k === 'tz' && v === 'bj'));
  assert.ok(settings.baseFields.some(([k, v]) => k === 'fallback_sel' && v === 'first_v'));
  assert.ok(settings.baseFields.some(([k, v]) => k === 'once' && v === '77711'));
  assert.equal(parseReplyThreadSettingsHtml('<form></form>'), null);
});

test('rich-content parser and v2exLink handle emojis, tables, quotes, lists, LRU eviction, and URL variants', () => {
  // isImageUrl with query param & malformed URL
  assert.equal(isImageUrl('https://cdn.example.com/img?format=webp'), true);
  assert.equal(isImageUrl('https://cdn.example.com/img?fm=avif'), true);
  assert.equal(isImageUrl('not a url/pic.png'), true);
  assert.equal(isImageUrl('https://example.com/page'), false);

  // Likely inline emojis, redundant image links, GFM tables, nested blockquotes, lists + indented continuations
  const md = [
    '| col1 | col2 |',
    '| --- | --- |',
    '| a | b |',
    '',
    '> https://www.v2ex.com/static/img/icon.png hello',
    '> https://i.imgur.com/promo1.png',
    '> text https://i.imgur.com/promo2.png tail',
    '',
    '- item 1 https://img.shields.io/badge/v-1-blue.svg',
    '  continued https://i.imgur.com/listImg.png more',
    '  plain indented line',
    '',
    '[![alt](https://i.imgur.com/abc.png)](https://imgur.com/abc)',
    '[![alt2](https://i.imgur.com/def.png)](https://github.com/org/repo)',
    'https://bad.url/(abc)).',
    'Check /go/python and /t/123456 and foo/t/123456/bar',
  ].join('\n');

  const prepared = prepareMarkdownSource(md);
  assert.match(prepared, /\| col1 \| col2 \|/);
  assert.match(prepared, /\[\/go\/python\]\(https:\/\/www\.v2ex\.com\/go\/python\)/);
  assert.match(prepared, /\[\/t\/123456\]\(<https:\/\/www\.v2ex\.com\/t\/123456>\)/);
  assert.match(prepared, /\[!\[alt2\]/);

  // Missing image appended from contentRendered
  const withMissingImg = prepareMarkdownSource(
    'Some text',
    '<p>Some text</p><img src="//cdn.example.com/extra.png">',
  );
  assert.match(withMissingImg, /https:\/\/cdn\.example\.com\/extra\.png/);

  // Empty input cache
  assert.equal(prepareMarkdownSource('', ''), '');
  assert.deepEqual(extractMarkdownImageUris(''), []);
  assert.equal(extractMarkdownImageUris(prepared).length >= 3, true);
  // Cache hit
  assert.equal(extractMarkdownImageUris(prepared).length >= 3, true);

  // Trigger LRU eviction (> 300 entries)
  for (let i = 0; i < 305; i += 1) {
    prepareMarkdownSource(`unique entry ${i}`);
    extractMarkdownImageUris(`![i](https://example.com/${i}.png)`);
  }

  // parseV2exInternalLink edge cases
  assert.equal(parseV2exInternalLink(''), null);
  assert.equal(parseV2exInternalLink('<>'), null);
  assert.deepEqual(parseV2exInternalLink('</t/42?p=2#r_99>'), {
    type: 'topic',
    topicId: '42',
    replyId: 99,
    page: 2,
  });
  assert.deepEqual(parseV2exInternalLink('//v2ex.co/go/apple'), { type: 'node', name: 'apple' });
  assert.deepEqual(parseV2exInternalLink('v2ex.com/u/alice'), { type: 'member', username: 'alice' });
  assert.equal(parseV2exInternalLink('https://evil.com/t/42'), null);
  assert.equal(parseV2exInternalLink('/go/%E0%A4%A'), null);
  assert.equal(parseV2exInternalLink('/member/%E0%A4%A'), null);

  // parseAppendTopicFormHtml edge cases
  const noForm = parseAppendTopicFormHtml('<div>no append form</div>', 10);
  assert.equal(noForm.hasForm, false);
});
