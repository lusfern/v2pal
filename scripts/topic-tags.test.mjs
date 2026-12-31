// Run with node --test scripts/topic-tags.test.mjs (Node 24).
import assert from 'node:assert/strict';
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
    if (
      name.startsWith('@/api/') ||
      name.startsWith('@/components/') ||
      name.startsWith('@/utils/')
    ) {
      return {
        shortCircuit: true,
        url: new URL('../src/' + name.slice(2) + '.ts', import.meta.url).href,
      };
    }
    return next(name, context);
  },
});

const { parseTopicTagsFromHtml, parseTopicDetailHtml, parseWebTopicsHtml } =
  await import('../src/api/parsers.ts');
const { parseV2exInternalLink } = await import('../src/components/rich-content/v2exLink.ts');
const { resolveV2exDeepLink } = await import('../src/utils/v2exDeepLink.ts');
const { resolveTopicTags } = await import('../src/components/topicDetail/replyListUtils.ts');
hooks.deregister();

test('parseTopicTagsFromHtml extracts tags from replies header with icon markup', () => {
  const html = `
    <div id="Main">
      <div class="box">
        <div class="header"><h1>Apple 礼品卡</h1></div>
        <div class="cell"><a href="/tag/outside" class="tag">OutsideTag</a></div>
      </div>
      <div id="topic-replies">
        <div class="box reply-threads reply-threads-off">
          <div class="cell">
            <div class="fr" style="margin: -3px -5px 0px 0px;">
              <a href="/tag/Apple" class="tag"><li class="fa fa-tag"></li> Apple</a>
              <a class="tag" href="/tag/%E7%A4%BC%E5%93%81%E5%8D%A1"><li class="fa fa-tag"></li> 礼品卡</a>
              <a href="/tag/扣款" class="tag"><li class="fa fa-tag"></li> 扣款</a>
              <a href="/tag/Apple" class="tag"><li class="fa fa-tag"></li> Apple</a>
            </div>
            <span class="gray">24 replies</span>
          </div>
          <div id="r_18412168" class="cell" data-reply-id="18412168">
            <div class="reply_content">
              <a href="/tag/FakeReplyTag" class="tag">FakeReplyTag</a>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;

  assert.deepEqual(parseTopicTagsFromHtml(html), ['Apple', '礼品卡', '扣款']);
});

test('parseTopicTagsFromHtml extracts tags from 0-reply topic box', () => {
  const html = `
    <div id="topic-replies">
      <div id="no-comments-yet">No Comments Yet</div>
      <div class="sep20"></div>
      <div class="box">
        <div class="inner flex-one-row gap10">
          <div style="flex: 1">
            <i class='fa fa-tags fade'></i>
            <a href="/tag/益智游戏" class="tag">益智游戏</a>
            <a href="/tag/慢木思维馆" class="tag">慢木思维馆</a>
            <a href="/tag/C%2B%2B" class="tag"></a>
          </div>
        </div>
      </div>
    </div>
  `;

  assert.deepEqual(parseTopicTagsFromHtml(html), ['益智游戏', '慢木思维馆', 'C++']);
});

test('parseTopicTagsFromHtml returns empty array when no topic-replies or no tags exist', () => {
  assert.deepEqual(parseTopicTagsFromHtml(''), []);
  assert.deepEqual(
    parseTopicTagsFromHtml('<div class="box"><a href="/tag/Sidebar" class="tag">Sidebar</a></div>'),
    [],
  );
  assert.deepEqual(
    parseTopicTagsFromHtml('<div id="topic-replies"><div class="cell">No tags</div></div>'),
    [],
  );
});

test('parseTopicDetailHtml attaches parsed tags to TopicDetail', () => {
  const html = `
    <link rel="canonical" href="https://www.v2ex.com/t/1266682" />
    <div class="box">
      <div class="header">
        <a href="/go/apple">Apple</a>
        <h1>最近有大佬在美国 Apple 官网买过礼品卡么</h1>
        <small class="gray"><a href="/member/opooooos">opooooos</a> · <span title="2026-12-30 13:11:18 +08:00">1 day ago</span></small>
      </div>
      <div class="cell"><div class="topic_content">正文内容</div></div>
    </div>
    <div id="topic-replies">
      <div class="box">
        <div class="cell">
          <div class="fr">
            <a href="/tag/Apple" class="tag"><li class="fa fa-tag"></li> Apple</a>
            <a href="/tag/礼品卡" class="tag"><li class="fa fa-tag"></li> 礼品卡</a>
          </div>
          <span class="gray">24 条回复</span>
        </div>
      </div>
    </div>
  `;

  const detail = parseTopicDetailHtml(html, 1266682);
  assert.ok(detail);
  assert.deepEqual(detail.tags, ['Apple', '礼品卡']);
});

test('parseWebTopicsHtml parses /tag/:name topic list structure cleanly', () => {
  const tagPageHtml = `
    <div class="box">
      <div class="header flex-one-row"><span><a href="/">V2EX</a> <span class="chevron">&nbsp;›&nbsp;</span> Apple</span></div>
      <div class="cell item">
        <table><tr>
          <td><a href="/member/opooooos"><img src="https://cdn.v2ex.com/avatar/1.png" class="avatar" /></a></td>
          <td>
            <span class="item_title"><a href="/t/1266682#reply24" class="topic-link">Apple 礼品卡讨论</a></span>
            <span class="topic_info">
              <a class="node" href="/go/apple">Apple</a> •
              <strong><a href="/member/opooooos">opooooos</a></strong> •
              <span title="2026-12-30 13:11:18 +08:00">1 day ago</span> •
              Lastly replied by <strong><a href="/member/GreatLiXin">GreatLiXin</a></strong>
            </span>
          </td>
          <td><a href="/t/1266682#reply24" class="count_livid">24</a></td>
        </tr></table>
      </div>
    </div>
  `;

  const parsed = parseWebTopicsHtml(tagPageHtml, 1);
  assert.equal(parsed.items.length, 1);
  assert.equal(parsed.items[0].id, 1266682);
  assert.equal(parsed.items[0].title, 'Apple 礼品卡讨论');
  assert.equal(parsed.items[0].replies, 24);
  assert.equal(parsed.items[0].node?.name, 'apple');
  assert.equal(parsed.items[0].node?.title, 'Apple');
  assert.equal(parsed.items[0].member?.username, 'opooooos');
  assert.equal(parsed.hasMore, false);
});

test('parseV2exInternalLink and resolveV2exDeepLink support /tag/:name URLs', () => {
  assert.deepEqual(parseV2exInternalLink('/tag/Apple'), { type: 'tag', name: 'Apple' });
  assert.deepEqual(parseV2exInternalLink('https://v2ex.com/tag/%E7%A4%BC%E5%93%81%E5%8D%A1'), {
    type: 'tag',
    name: '礼品卡',
  });
  assert.deepEqual(resolveV2exDeepLink('https://www.v2ex.com/tag/Apple'), {
    kind: 'route',
    route: '/tag/Apple',
  });
  assert.deepEqual(resolveV2exDeepLink('https://v2ex.com/tag/%E7%A4%BC%E5%93%81%E5%8D%A1'), {
    kind: 'route',
    route: '/tag/%E7%A4%BC%E5%93%81%E5%8D%A1',
  });
});

test('resolveTopicTags prefers actionState tags, then topic tags, then fallback tags', () => {
  assert.deepEqual(resolveTopicTags(['A'], ['B'], ['C']), ['B']);
  assert.deepEqual(resolveTopicTags(['A'], [], ['C']), ['A']);
  assert.deepEqual(resolveTopicTags(undefined, undefined, ['C']), ['C']);
  assert.equal(resolveTopicTags([], [], []), undefined);
});
