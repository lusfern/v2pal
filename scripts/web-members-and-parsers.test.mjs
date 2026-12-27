// Run with node --test scripts/web-members-and-parsers.test.mjs (Node 24).
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { after, beforeEach, test } from 'node:test';

const platformState = { OS: 'ios' };
const stubs = {
  'react-native': `
    export const Platform = globalThis.__WM_PLATFORM__;
    export const AppState = { currentState: 'active', addEventListener: () => ({ remove() {} }) };
    export const TurboModuleRegistry = { get: () => null };
    export const NativeModules = { Networking: { clearCookies: (cb) => cb(true) } };
  `,
  '@/utils/format':
    'export const normalizeAvatarUrl = (url) => (!url ? undefined : url.startsWith("//") ? "https:" + url : url);',
  '@/widgets/syncHotTopicsWidget':
    'export const syncHotTopicsToWidget=()=>{}, syncLatestTopicsToWidget=()=>{};',
  '@/widgets/syncNodeTopicsWidget': 'export const syncNodeTopicsToWidget=()=>{};',
  '../../modules/v2pal-html-parser':
    'export const parseTopicPageNative = () => null, parseWebTopicsNative = () => null;',
  '../../modules/v2pal-cookie-store':
    'export const isCookieStoreNativeAvailable = () => false, getV2exAuthCookieSnapshotNative = async () => null, setV2exAuthCookieNative = async () => false;',
};

globalThis.__WM_PLATFORM__ = platformState;
globalThis.__DEV__ = false;

const hooks = registerHooks({
  resolve(name, context, next) {
    if (Object.hasOwn(stubs, name)) {
      return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(stubs[name]) };
    }
    if (name.startsWith('@/api/')) {
      return {
        shortCircuit: true,
        url: new URL('../src/' + name.slice(2) + '.ts', import.meta.url).href,
      };
    }
    return next(name, context);
  },
});

const { configureApiClient } = await import('../src/api/client.ts');
const { web } = await import('../src/api/web.ts');
const {
  detectNotificationKind,
  parseBalanceFromHtml,
  parseMemberBalanceFromHtml,
  parseMemberDauRankFromHtml,
  parseNotification,
  parseWebNotificationsHtml,
  parseUnreadNotificationsFromHtml,
  parseMemberRepliesHtml,
  parseMyNodesHtml,
} = await import('../src/api/parsers.ts');
hooks.deregister();

const originalFetch = globalThis.fetch;
const originalXhr = globalThis.XMLHttpRequest;
const requests = [];
const responses = [];

function createMockXhrClass() {
  return class MockXMLHttpRequest {
    headers = {};
    status = 200;
    responseURL = '';
    responseText = '';
    timeout = 0;
    withCredentials = false;
    onload = null;
    onerror = null;
    ontimeout = null;
    onabort = null;
    _method = 'GET';
    _url = '';
    _resHeaders = new Headers();

    open(method, url) {
      this._method = method;
      this._url = url;
    }
    setRequestHeader(key, value) {
      this.headers[key] = value;
    }
    getResponseHeader(name) {
      return this._resHeaders.get(name);
    }
    abort() {
      this.onabort?.();
    }
    async send(body) {
      requests.push([new URL(this._url).pathname + new URL(this._url).search, { method: this._method, body }]);
      const entry = responses.shift();
      assert(entry, `Unexpected XHR request: ${this._url}`);
      const resolved = typeof entry === 'function' ? await entry(this) : entry;
      if (resolved instanceof Error) {
        this.onerror?.();
        return;
      }
      this.status = resolved.status;
      this.responseURL = resolved.url || this._url;
      this._resHeaders = resolved.headers;
      this.responseText = await resolved.text();
      this.onload?.();
    }
  };
}

beforeEach(() => {
  platformState.OS = 'ios';
  requests.length = 0;
  responses.length = 0;
  configureApiClient({
    token: null,
    webSession: { username: 'me', once: '10001' },
    webSessionExpired: false,
  });
  globalThis.fetch = async (url, init) => {
    requests.push([url, init]);
    const entry = responses.shift();
    assert(entry, `Unexpected fetch request: ${url}`);
    const resolved = typeof entry === 'function' ? await entry(init) : entry;
    if (resolved instanceof Error) throw resolved;
    return resolved;
  };
  globalThis.XMLHttpRequest = createMockXhrClass();
});

after(() => {
  globalThis.fetch = originalFetch;
  globalThis.XMLHttpRequest = originalXhr;
});

test('notification parsers cover detectNotificationKind, parseNotification, parseWebNotificationsHtml, and unread count', () => {
  assert.equal(detectNotificationKind('alice 感谢了你的回复'), 'thank');
  assert.equal(detectNotificationKind('bob thanked you'), 'thank');
  assert.equal(detectNotificationKind('carol 收藏了你发布的主题'), 'collect');
  assert.equal(detectNotificationKind('dave favorited your topic'), 'collect');
  assert.equal(detectNotificationKind('eve 在回复中提到了你'), 'mention');
  assert.equal(detectNotificationKind('frank mentioned you'), 'mention');
  assert.equal(detectNotificationKind('grace 回复了你的主题'), 'reply');
  assert.equal(detectNotificationKind('henry replied to you'), 'reply');
  assert.equal(detectNotificationKind('system notice'), 'other');

  const n1 = parseNotification({
    id: 1,
    member_id: 42,
    text: '<a href="/member/alice">alice</a> 回复了 <a href="/t/999#reply1">Topic &amp; Title</a>',
    payload: '&lt;hello&gt;',
    created: 1700000000,
    member: { username: 'alice', avatar: '//cdn/a.png' },
  });
  assert.equal(n1.kind, 'reply');
  assert.equal(n1.actorUsername, 'alice');
  assert.equal(n1.actorAvatar, 'https://cdn/a.png');
  assert.equal(n1.topicId, 999);
  assert.equal(n1.topicTitle, 'Topic & Title');
  assert.equal(n1.payload, '<hello>');

  const n2 = parseNotification({
    id: 2,
    member_id: 43,
    text: '<span>unknown event</span>',
    payload_rendered: '<p>rendered body</p>',
    created: 1700000001,
  });
  assert.equal(n2.actorUsername, 'V2EX 用户');
  assert.equal(n2.payload, 'rendered body');
  assert.equal(n2.topicId, undefined);

  const webHtml = `
    <div id="n_101" class="cell">
      <table><tr>
        <td><a href="/member/bob"><img src="//cdn/bob.png" class="avatar"></a></td>
        <td>
          <span class="fade"><a href="/member/bob">bob</a> 收藏了你发布的主题 <a href="/t/500">Hello World</a></span>
          <span class="snow">10 分钟前</span>
          <div class="payload">nice post</div></td>
          <a onclick="deleteNotification(101, '9001')">删除</a>
        </td>
      </tr></table>
    </div>
    <div id="n_101" class="cell">duplicate</div>
    <div id="n_102" class="cell">
      <table><tr>
        <td><img class="avatar" src="//cdn/carol.png"></td>
        <td><span class="fade"><a href="/member/carol">carol</a> 提到了你</span></td>
      </tr></table>
    </div>
    <input class="page_input" max="3" />
  `;
  const parsedWeb = parseWebNotificationsHtml(webHtml, 1);
  assert.equal(parsedWeb.items.length, 2);
  assert.equal(parsedWeb.hasMore, true);
  assert.equal(parsedWeb.items[0].kind, 'collect');
  assert.equal(parsedWeb.items[0].once, '9001');
  assert.equal(parsedWeb.items[0].timeText, '10 分钟前');
  assert.equal(parsedWeb.items[1].actorAvatar, 'https://cdn/carol.png');

  assert.equal(parseUnreadNotificationsFromHtml('<div>no link</div>'), undefined);
  assert.equal(parseUnreadNotificationsFromHtml('<a href="/notifications">5 条未读提醒</a>'), 5);
  assert.equal(parseUnreadNotificationsFromHtml('<a href="/notifications">暂无未读</a>'), 0);
});

test('notification parsers handle real V2EX HTML without span.fade and avoid kind misclassification from titles/payloads', () => {
  const realV2exHtml = `
    <div id="n_201" class="cell">
      <table cellpadding="0" cellspacing="0" border="0" width="100%">
        <tr>
          <td width="32" align="left" valign="top"><a href="/member/SerendotyCoisini"><img src="//cdn/s.png" class="avatar" /></a></td>
          <td valign="middle">
            <a href="/member/SerendotyCoisini"><strong>SerendotyCoisini</strong></a> 收藏了你发布的主题 &rsaquo; <a href="/t/100001">免费开源的 V2EX 客户端上架了</a>
            &nbsp; <span class="snow">2 天前</span> &nbsp; <a href="#;" onclick="deleteNotification(201, 7771)" class="node">删除</a>
          </td>
        </tr>
      </table>
    </div>
    <div id="n_202" class="cell">
      <table cellpadding="0" cellspacing="0" border="0" width="100%">
        <tr>
          <td width="32" align="left" valign="top"><a href="/member/Retas"><img src="//cdn/r.png" class="avatar" /></a></td>
          <td valign="middle">
            <a href="/member/Retas"><strong>Retas</strong></a> 感谢了你在主题 &rsaquo; <a href="/t/100002">🎉 V2Pal 发布 v1.8.1，支持 phantom 登录</a> 里的回复
            &nbsp; <span class="snow">1 天前</span> &nbsp; <a href="#;" onclick="deleteNotification(202, 7772)" class="node">删除</a>
            <div class="sep5"></div>
            <div class="payload">@Retas 好建议，会在阅读与排版里面加个是否只显示标题的配置。</div>
          </td>
        </tr>
      </table>
    </div>
    <div id="n_203" class="cell">
      <table cellpadding="0" cellspacing="0" border="0" width="100%">
        <tr>
          <td width="32" align="left" valign="top"><a href="/member/alice"><img src="//cdn/a.png" class="avatar" /></a></td>
          <td valign="middle">
            <a href="/member/alice"><strong>alice</strong></a> 感谢了你发布的主题 &rsaquo; <a href="/t/100003">我的分享帖子</a>
            &nbsp; <span class="snow">2 天前</span> &nbsp; <a href="#;" onclick="deleteNotification(203, 7773)" class="node">删除</a>
          </td>
        </tr>
      </table>
    </div>
    <div id="n_204" class="cell">
      <table cellpadding="0" cellspacing="0" border="0" width="100%">
        <tr>
          <td width="32" align="left" valign="top"><a href="/member/Retas"><img src="//cdn/r.png" class="avatar" /></a></td>
          <td valign="middle">
            <a href="/member/Retas"><strong>Retas</strong></a> 在 <a href="/t/100002#reply5">🎉 V2Pal 发布 v1.8.1，支持 phantom 登录</a> 里回复了你
            &nbsp; <span class="snow">1 天前</span> &nbsp; <a href="#;" onclick="deleteNotification(204, 7774)" class="node">删除</a>
            <div class="sep5"></div>
            <div class="payload">感谢分享，性能很赞。顺便推荐看看 <a href="/t/999999">其他主题</a></div>
          </td>
        </tr>
      </table>
    </div>
    <div id="n_205" class="cell">
      <table cellpadding="0" cellspacing="0" border="0" width="100%">
        <tr>
          <td width="32" align="left" valign="top"><a href="/member/bob"><img src="//cdn/b.png" class="avatar" /></a></td>
          <td valign="middle">
            <span class="fade">
              <a href="/member/bob">bob</a> 在回复 <a href="/t/100005">感谢与收藏功能讨论</a> 时提到了你
              <span class="snow">3 小时前</span>
              <a href="#;" onclick="deleteNotification(205, 7775)">删除</a>
            </span>
            <div class="payload">看看这个</div>
          </td>
        </tr>
      </table>
    </div>
  `;

  const parsed = parseWebNotificationsHtml(realV2exHtml, 1);
  assert.equal(parsed.items.length, 5);

  const [collectTopic, thankReply, thankTopic, replyWithThankPayload, mentionWithTitleKeywords] =
    parsed.items;

  assert.equal(collectTopic.kind, 'collect');
  assert.equal(collectTopic.targetKind, 'topic');
  assert.equal(collectTopic.actorUsername, 'SerendotyCoisini');
  assert.equal(collectTopic.topicId, 100001);
  assert.equal(collectTopic.topicTitle, '免费开源的 V2EX 客户端上架了');
  assert.equal(collectTopic.timeText, '2 天前');
  assert.equal(collectTopic.once, '7771');
  assert.equal(collectTopic.summary.includes('2 天前'), false);
  assert.equal(collectTopic.summary.includes('删除'), false);

  assert.equal(thankReply.kind, 'thank');
  assert.equal(thankReply.targetKind, 'reply');
  assert.equal(thankReply.topicId, 100002);
  assert.equal(thankReply.topicTitle, '🎉 V2Pal 发布 v1.8.1，支持 phantom 登录');
  assert.equal(thankReply.payload, '@Retas 好建议，会在阅读与排版里面加个是否只显示标题的配置。');
  assert.equal(thankReply.summary.includes('1 天前'), false);
  assert.equal(thankReply.summary.includes('删除'), false);
  assert.equal(thankReply.summary.includes('@Retas 好建议'), false);

  assert.equal(thankTopic.kind, 'thank');
  assert.equal(thankTopic.targetKind, 'topic');
  assert.equal(thankTopic.payload, undefined);
  assert.equal(thankTopic.topicId, 100003);
  assert.equal(thankTopic.topicTitle, '我的分享帖子');

  assert.equal(replyWithThankPayload.kind, 'reply');
  assert.equal(replyWithThankPayload.targetKind, undefined);
  assert.equal(replyWithThankPayload.topicId, 100002);
  assert.equal(
    replyWithThankPayload.topicTitle,
    '🎉 V2Pal 发布 v1.8.1，支持 phantom 登录',
  );
  assert.equal(replyWithThankPayload.payload?.includes('感谢分享，性能很赞'), true);

  assert.equal(mentionWithTitleKeywords.kind, 'mention');
  assert.equal(mentionWithTitleKeywords.topicId, 100005);
  assert.equal(mentionWithTitleKeywords.topicTitle, '感谢与收藏功能讨论');
  assert.equal(mentionWithTitleKeywords.timeText, '3 小时前');
  assert.equal(mentionWithTitleKeywords.summary.includes('3 小时前'), false);
  assert.equal(mentionWithTitleKeywords.summary.includes('删除'), false);

  const v2Reply = parseNotification({
    id: 301,
    text: '<a href="https://www.v2ex.com/member/alice">alice</a> 在 <a href="https://www.v2ex.com/t/888#reply2">感谢与收藏指南</a> 里回复了你',
    payload: '感谢回复！',
    created: 1700000100,
    member: { username: 'alice' },
  });
  assert.equal(v2Reply.kind, 'reply');
  assert.equal(v2Reply.targetKind, undefined);
  assert.equal(v2Reply.topicId, 888);
  assert.equal(v2Reply.topicTitle, '感谢与收藏指南');

  const v2ThankReply = parseNotification({
    id: 302,
    text: '<a href="/member/bob">bob</a> 感谢了你在主题 <a href="/t/889">Test</a> 里的回复',
    payload: '好回答',
    created: 1700000200,
    member: { username: 'bob' },
  });
  assert.equal(v2ThankReply.kind, 'thank');
  assert.equal(v2ThankReply.targetKind, 'reply');

  const v2ThankTopic = parseNotification({
    id: 303,
    text: '<a href="/member/carol">carol</a> 感谢了你发布的主题 <a href="/t/890">Topic</a>',
    created: 1700000300,
    member: { username: 'carol' },
  });
  assert.equal(v2ThankTopic.kind, 'thank');
  assert.equal(v2ThankTopic.targetKind, 'topic');
});

test('parseMemberRepliesHtml and parseMyNodesHtml parse public/private replies and favorite nodes', () => {
  const repliesHtml = `
    <div class="dock_area">
      <span class="fade">2 天前</span>
      回复了 <a href="/member/livid">livid</a> 创建的主题 › <a href="/go/v2ex">V2EX</a> › <a href="/t/12345">Test Topic</a>
    </div>
    <div class="reply_wrap"><div class="reply_content">Looks good!</div></div>
  `;
  const validRepliesHtml = repliesHtml.replace('<div class="reply_wrap">', '<div class="cell">');
  const parsedReplies = parseMemberRepliesHtml(`${validRepliesHtml}<a href="?p=2">2</a>`, 1);
  assert.equal(parsedReplies.isPrivate, false);
  assert.equal(parsedReplies.hasMore, true);
  assert.equal(parsedReplies.items[0].topicId, 12345);
  assert.equal(parsedReplies.items[0].nodeName, 'v2ex');
  assert.equal(parsedReplies.items[0].content, 'Looks good!');

  const privateRes = parseMemberRepliesHtml('<div>根据 alice 的设置，回复列表被隐藏</div>', 1);
  assert.equal(privateRes.isPrivate, true);
  assert.equal(privateRes.items.length, 0);

  const nodesHtml = `
    <div id="my-nodes">
      <a href="/go/python"><img src="//cdn/py.png">Python <span class="fav-node-count">123</span></a>
      <a href="/go/python">dup</a>
      <a href="/go/rust"><span class="fade">9</span></a>
    </div>
  `;
  const parsedNodes = parseMyNodesHtml(nodesHtml);
  assert.equal(parsedNodes.length, 2);
  assert.deepEqual(parsedNodes[0], {
    name: 'python',
    title: 'Python',
    avatar: 'https://cdn/py.png',
    topics: 123,
  });
  assert.equal(parsedNodes[1].title, 'rust');
  assert.equal(parsedNodes[1].topics, 9);
});

test('web.members covers replies, favorites, actionState, toggleBlock, resetBlocked, and checkin', async () => {
  const signedInWrap = (inner) => `<html><body><a href="/signout?once=10001">登出</a>${inner}</body></html>`;

  // replies, favoriteTopics, favoriteNodes
  responses.push(
    new Response('<div>根据 bob 的设置，回复列表被隐藏</div>', { status: 200 }),
    new Response(signedInWrap('<div class="cell item"><span class="item_title"><a href="/t/10">T10</a></span></div>'), { status: 200 }),
    new Response(signedInWrap('<div id="my-nodes"><a href="/go/go">Go</a></div>'), { status: 200 }),
  );
  assert.equal((await web.members.replies('bob', 1)).isPrivate, true);
  assert.equal((await web.members.favoriteTopics(1)).items[0].id, 10);
  assert.equal((await web.members.favoriteNodes())[0].name, 'go');

  // actionState
  responses.push(
    new Response(
      signedInWrap('<a href="/unfollow/88?once=22222">unfollow</a><a href="/unblock/88?t=abc">unblock</a>'),
      { status: 200 },
    ),
  );
  const st = await web.members.actionState('bob');
  assert.deepEqual(st, { memberId: 88, once: '22222', isFollowing: true, isBlocked: true });

  // actionState with DAU rank and target member balance_area (must ignore #Rightbar viewer balance)
  responses.push(
    new Response(
      signedInWrap(
        '<div id="Rightbar"><div id="money"><a href="/balance" class="balance_area">99 <img src="/static/img/gold.png"></a></div></div>' +
          '<div id="Main"><span class="gray">V2EX 第 199288 号会员，加入于 2016-10-31 22:51:55 +08:00<div class="sep5"></div>今日活跃度排名 <a href="/top/dau">704</a></span>' +
          '<div class="balance_area"><div class="coin-row"><span class="coin-widget-amount">1</span><img src="/static/img/diamond-blue.png?r=2" height="16" alt="D" border="0"></div> 3 <img src="/static/img/gold.png"> 12 <img src="/static/img/silver.png"> 45 <img src="/static/img/bronze.png"></div>' +
          '<a href="/follow/199288?once=22223">follow</a></div>',
      ),
      { status: 200 },
    ),
  );
  const stWithDau = await web.members.actionState('alice');
  assert.deepEqual(stWithDau, {
    memberId: 199288,
    once: '22223',
    isFollowing: false,
    isBlocked: false,
    dauRank: 704,
    balance: { diamond: 1, gold: 3, silver: 12, bronze: 45 },
  });

  // public profileMeta helper (works with or without DAU rank / balance)
  responses.push(
    new Response(
      '<html><body><div id="Main"><span class="gray">V2EX 第 199288 号会员，加入于 2016-10-31 22:51:55 +08:00<div class="sep5"></div>今日活跃度排名 <a href="/top/dau">704</a>\n\n</span>' +
        '<div class="balance_area"><div class="coin-row"><span class="coin-widget-amount">2</span><img src="/static/img/diamond-blue.png?r=2" height="16" alt="D" border="0"></div></div></div></body></html>',
      { status: 200 },
    ),
    new Response(
      '<html><body><div id="Main"><span class="gray">V2EX 第 199288 号会员，加入于 2016-10-31 22:51:55 +08:00</span></div></body></html>',
      { status: 200 },
    ),
  );
  assert.deepEqual(await web.members.profileMeta('alice'), {
    dauRank: 704,
    balance: { diamond: 2, gold: 0, silver: 0, bronze: 0 },
  });
  assert.deepEqual(await web.members.profileMeta('inactive_user'), {});

  // toggleBlock by username: already blocked short-circuit
  responses.push(new Response(signedInWrap('<a href="/unblock/88?t=abc">unblock</a>'), { status: 200 }));
  assert.equal(await web.members.toggleBlock({ username: 'bob', currentlyBlocked: false }), true);

  // toggleBlock by username: exact link
  responses.push(
    new Response(signedInWrap('<a href="/block/88?once=33333">block</a>'), { status: 200 }),
    new Response(signedInWrap('<script>let blocked = [88];</script>'), { status: 200 }),
  );
  assert.equal(await web.members.toggleBlock({ username: 'bob', currentlyBlocked: false }), true);

  // toggleBlock by memberId only
  responses.push(
    new Response(signedInWrap('<a href="/signout?once=44444">登出</a>'), { status: 200 }),
    new Response(signedInWrap('ok'), { status: 200 }),
  );
  assert.equal(await web.members.toggleBlock({ memberId: 88, currentlyBlocked: true }), false);

  // toggleBlock missing both username & memberId
  await assert.rejects(() => web.members.toggleBlock({ currentlyBlocked: false }), /缺少目标用户信息/);

  // resetBlocked
  responses.push(
    new Response(signedInWrap('<a href="/signout?once=55555">登出</a>'), { status: 200 }),
    new Response(signedInWrap('<script>let blocked = [];</script>'), { status: 200 }),
  );
  await web.members.resetBlocked();

  // checkin: already checked in
  responses.push(
    new Response(signedInWrap('<li class="fa fa-ok-sign"></li> 已连续登录 7 天'), { status: 200 }),
  );
  const already = await web.members.checkin();
  assert.equal(already.alreadyCheckedIn, true);
  assert.equal(already.streakDays, 7);

  // checkin: missing redeem link throws
  responses.push(new Response(signedInWrap('<div>maintenance</div>'), { status: 200 }));
  await assert.rejects(() => web.members.checkin(), /未能获取签到链接/);

  // checkin: full redeem + balance parsing
  responses.push(
    new Response(
      signedInWrap('<input type="button" value="领取 X 铜币" onclick="location.href=\'/mission/daily/redeem?once=66666\'">'),
      { status: 200 },
    ),
    new Response(signedInWrap('<li class="fa fa-ok-sign"></li> 已连续登录 8 天'), { status: 200 }),
    new Response(
      signedInWrap(
        '<div class="balance_area">1 <img src="/static/img/gold.png"> 20 <img src="/static/img/bronze.png"></div>' +
          '<table><tr><td>1</td><td>每日登录</td><td>25 铜币</td></tr></table>',
      ),
      { status: 200 },
    ),
  );
  const redeemed = await web.members.checkin();
  assert.equal(redeemed.checkedIn, true);
  assert.equal(redeemed.alreadyCheckedIn, false);
  assert.equal(redeemed.amount, 25);
  assert.equal(redeemed.streakDays, 8);
  assert.equal(redeemed.balance?.gold, 1);

  // checkin: redeem succeeds even when /balance throws
  responses.push(
    new Response(signedInWrap('<a href="/mission/daily/redeem?once=77777">go</a>'), { status: 200 }),
    new Response(signedInWrap('每日登录奖励已领取'), { status: 200 }),
    new Error('balance down'),
  );
  const redeemedNoBal = await web.members.checkin();
  assert.equal(redeemedNoBal.checkedIn, true);
  assert.equal(redeemedNoBal.amount, 0);

  // checkin: redeem response still not checked in throws
  responses.push(
    new Response(signedInWrap('<a href="/mission/daily/redeem?once=77778">go</a>'), { status: 200 }),
    new Response(signedInWrap('<div>not redeemed</div>'), { status: 200 }),
  );
  await assert.rejects(() => web.members.checkin(), /签到失败/);

  // toggleFollow: fast-path falls back to executeFromPageHtml, and no-override fetches member page
  responses.push(
    new Response(signedInWrap('<a href="/follow/99?once=11112">follow</a>'), { status: 200 }),
    new Response(signedInWrap('<a href="/unfollow/99?once=11113">unfollow</a>'), { status: 200 }),
  );
  assert.equal(await web.members.toggleFollow('carol', false, 99, '11111'), true);

  responses.push(
    new Response(signedInWrap('<a href="/unfollow/99?once=11114">unfollow</a>'), { status: 200 }),
    new Response(signedInWrap('<a href="/follow/99?once=11115">follow</a>'), { status: 200 }),
  );
  assert.equal(await web.members.toggleFollow('carol', true), false);

  // blacklist: home lacks marker -> falls back to /recent, then passive cache hits without extra requests
  responses.push(
    new Response(signedInWrap('<div>home no marker</div>'), { status: 200 }),
    new Response(signedInWrap('<script>let blocked = [1, 2]; let ignored_topics = [9];</script>'), {
      status: 200,
    }),
  );
  const bl = await web.members.blacklist({ force: true });
  assert.deepEqual(bl.blockedMemberIds, [1, 2]);
  const blCached = await web.members.blacklist();
  assert.deepEqual(blCached.ignoredTopicIds, [9]);

  // balance: /mission/daily lacks balance -> falls back to /balance, then passive cache hits
  const reqCountBeforeBalance = requests.length;
  responses.push(
    new Response(signedInWrap('<div>daily mission no balance</div>'), { status: 200 }),
    new Response(signedInWrap('<div class="balance_area">2 <img src="/static/img/silver.png"></div>'), {
      status: 200,
    }),
  );
  const bal = await web.members.balance({ force: true });
  assert.equal(bal?.silver, 2);
  assert.deepEqual(
    requests.slice(reqCountBeforeBalance).map((r) => r[0]),
    ['/mission/daily', '/balance'],
  );
  const balCached = await web.members.balance();
  assert.equal(balCached?.silver, 2);
  assert.equal(requests.length, reqCountBeforeBalance + 2);
});

test('web.nodes, web.notifications, and web.search cover all primary and fallback paths', async () => {
  const signedInWrap = (inner) => `<html><body><a href="/signout?once=10001">登出</a>${inner}</body></html>`;

  // web.nodes.actionState & toggleFavorite
  responses.push(
    new Response(signedInWrap('<a href="/unfavorite/node/12?once=88888">取消收藏</a>'), { status: 200 }),
  );
  const nodeState = await web.nodes.actionState('python');
  assert.deepEqual(nodeState, { nodeId: 12, once: '88888', isFavorite: true });

  // toggleFavorite fast path + fallback page fetch
  responses.push(
    new Response(signedInWrap('<a href="/favorite/node/12?once=88889">加入收藏</a>'), { status: 200 }),
  );
  assert.equal(await web.nodes.toggleFavorite('python', true, 12, '88888'), false);

  responses.push(
    new Response(signedInWrap('<a href="/favorite/node/12?once=88890">加入收藏</a>'), { status: 200 }),
    new Response(signedInWrap('<a href="/unfavorite/node/12?once=88891">取消收藏</a>'), { status: 200 }),
  );
  assert.equal(await web.nodes.toggleFavorite('python', false), true);

  // toggleFavorite: already favorite short-circuit, verification error, and missing nodeId error
  responses.push(
    new Response(signedInWrap('<a href="/unfavorite/node/12?once=88892">取消收藏</a>'), { status: 200 }),
  );
  assert.equal(await web.nodes.toggleFavorite('python', false), true);

  responses.push(
    new Response(signedInWrap('<a href="/favorite/node/12?once=88893">加入收藏</a>'), { status: 200 }),
    new Response(signedInWrap('<a href="/favorite/node/12?once=88894">加入收藏</a>'), { status: 200 }),
  );
  await assert.rejects(() => web.nodes.toggleFavorite('python', false), /关注节点未生效/);

  responses.push(new Response(signedInWrap('<div>no node id</div>'), { status: 200 }));
  await assert.rejects(() => web.nodes.toggleFavorite('python', false), /无法解析节点信息/);

  // web.notifications.list (success + cloudflare)
  responses.push(
    new Response(
      signedInWrap('<div id="n_10"><span class="fade"><a href="/member/u1">u1</a> 回复了 <a href="/t/1">T</a></span></div>'),
      { status: 200 },
    ),
  );
  const notifList = await web.notifications.list(2);
  assert.equal(notifList.page, 2);
  assert.equal(notifList.items[0].id, 10);

  responses.push(new Response('<title>Just a moment...</title>', { status: 200 }));
  await assert.rejects(() => web.notifications.list(1), /Cloudflare/);

  // web.notifications.remove (JSON success, JSON failure, invalid JSON, HTML failure, fallback GET)
  responses.push(new Response(JSON.stringify({ success: true, once: 91001 }), { status: 200 }));
  await web.notifications.remove(10, '91000');

  responses.push(
    new Response(JSON.stringify({ success: false, message: 'once expired' }), { status: 200 }),
    new Response(signedInWrap('<a onclick="deleteNotification(10, 91002)">del</a>'), { status: 200 }),
    new Response(JSON.stringify({ success: true, once: 91002 }), { status: 200 }),
  );
  await web.notifications.remove(10, 'stale');

  responses.push(
    new Response('{bad-json', { status: 200 }),
    new Response(signedInWrap('<a href="/signout?once=91003">登出</a>'), { status: 200 }),
    new Response('<html><div id="n_10">still here</div></html>', { status: 200 }),
  );
  await assert.rejects(() => web.notifications.remove(10, '91002'), /删除提醒未生效/);

  // JSON success without once clears cached once cleanly (uses cached once 91003)
  responses.push(new Response(JSON.stringify({ success: true }), { status: 200 }));
  await web.notifications.remove(10);

  // web.search.topics (empty, HTTP error, normal hits)
  assert.deepEqual(await web.search.topics('   '), {
    items: [],
    page: 1,
    hasMore: false,
    source: 'web',
  });

  responses.push(new Response('bad gateway', { status: 502 }));
  await assert.rejects(() => web.search.topics('expo'), /搜索服务暂不可用/);

  const hits = Array.from({ length: 20 }, (_, i) => ({
    _id: String(i + 1),
    _source: {
      id: i + 1,
      title: `Hit ${i + 1}`,
      content: 'body',
      member: i === 0 ? 'alice' : undefined,
      replies: 3,
      created: i === 0 ? '2026-12-17T00:00:00Z' : 'bad-date',
    },
  }));
  responses.push(new Response(JSON.stringify({ total: 50, hits }), { status: 200 }));
  const searchRes = await web.search.topics('expo', 1, 'created');
  assert.equal(searchRes.items.length, 20);
  assert.equal(searchRes.hasMore, true);
  assert.equal(searchRes.items[0].member?.username, 'alice');
  assert.equal(searchRes.items[1].created, 0);
});

test('parseMemberDauRankFromHtml extracts positive DAU rank and ignores missing or non-numeric links', () => {
  const realSnippet = `<span class="gray">V2EX 第 199288 号会员，加入于 2016-10-31 22:51:55 +08:00<div class="sep5"></div>今日活跃度排名 <a href="/top/dau">704</a>
                
                
                </span>`;
  assert.equal(parseMemberDauRankFromHtml(realSnippet), 704);
  assert.equal(
    parseMemberDauRankFromHtml('<span>Today\'s DAU rank <a class="dark" href="/top/dau"> 1,234 </a></span>'),
    1234,
  );
  assert.equal(parseMemberDauRankFromHtml('<a href="/top/dau">42</a>'), 42);
  assert.equal(
    parseMemberDauRankFromHtml(
      '<span class="gray">V2EX 第 199288 号会员，加入于 2016-10-31 22:51:55 +08:00</span>',
    ),
    undefined,
  );
  assert.equal(parseMemberDauRankFromHtml('<a href="/top/dau">活跃度排名</a>'), undefined);
  assert.equal(parseMemberDauRankFromHtml('<a href="/top/dau">0</a>'), undefined);
});

test('parseBalanceFromHtml and parseMemberBalanceFromHtml support diamond coin-row and isolate #Main from #Rightbar', () => {
  const diamondArea =
    '<div class="balance_area">' +
    '<div class="coin-row"><span class="coin-widget-amount">1</span><img src="/static/img/diamond-blue.png?r=2" height="16" alt="D" border="0"></div>' +
    '<div class="coin-row"><span class="coin-widget-amount">5</span><img src="/static/img/gold@2x.png" height="16" alt="G" border="0"></div>' +
    '<div class="coin-row"><span class="coin-widget-amount">18</span><img src="/static/img/silver@2x.png" height="16" alt="S" border="0"></div>' +
    '<div class="coin-row"><span class="coin-widget-amount">42</span><img src="/static/img/bronze@2x.png" height="16" alt="B" border="0"></div>' +
    '</div>';

  assert.deepEqual(parseBalanceFromHtml(diamondArea), {
    diamond: 1,
    gold: 5,
    silver: 18,
    bronze: 42,
    unreadNotifications: undefined,
  });

  // Member with hidden balance: #Rightbar has viewer balance, #Main has none -> must return null
  const hiddenMemberHtml =
    '<div id="Rightbar"><div id="money"><a href="/balance" class="balance_area">88 <img src="/static/img/gold.png"></a></div></div>' +
    '<div id="Main"><div class="box"><span class="gray">V2EX 第 100 号会员</span></div></div>';
  assert.equal(parseMemberBalanceFromHtml(hiddenMemberHtml), null);

  // Member with public balance in #Main: returns #Main balance, not #Rightbar balance
  const publicMemberHtml =
    '<div id="Rightbar"><div id="money"><a href="/balance" class="balance_area">88 <img src="/static/img/gold.png"></a></div></div>' +
    `<div id="Main"><div class="box">${diamondArea}</div></div>`;
  assert.deepEqual(parseMemberBalanceFromHtml(publicMemberHtml), {
    diamond: 1,
    gold: 5,
    silver: 18,
    bronze: 42,
  });

  // Sibling .coin-row outside .balance_area (both in #Rightbar and #Main)
  const siblingCoinRowHtml =
    '<div id="Rightbar"><div id="money"><a href="/balance" class="balance_area">88 <img src="/static/img/gold.png"></a>' +
    '<div class="coin-row"><span class="coin-widget-amount">3</span><img src="/static/img/diamond-blue.png?r=2" height="16" alt="D" border="0"></div></div></div>' +
    '<div id="Main"><div class="box"><div class="balance_area">5 <img src="/static/img/gold.png"> 10 <img src="/static/img/bronze.png"></div>' +
    '<div class="coin-row"><span class="coin-widget-amount">1</span><img src="/static/img/diamond-blue.png?r=2" height="16" alt="D" border="0"></div></div></div>';
  assert.deepEqual(parseBalanceFromHtml(siblingCoinRowHtml), {
    diamond: 3,
    gold: 88,
    silver: 0,
    bronze: 0,
    unreadNotifications: undefined,
  });
  assert.deepEqual(parseMemberBalanceFromHtml(siblingCoinRowHtml), {
    diamond: 1,
    gold: 5,
    silver: 0,
    bronze: 10,
  });

  // Member with only sibling .coin-row diamond and no .balance_area
  const diamondOnlyMemberHtml =
    '<div id="Rightbar"><div id="money"><a href="/balance" class="balance_area">88 <img src="/static/img/gold.png"></a></div></div>' +
    '<div id="Main"><div class="box"><div class="coin-row"><span class="coin-widget-amount">2</span><img src="/static/img/diamond-blue.png?r=2" height="16" alt="D" border="0"></div></div></div>';
  assert.deepEqual(parseMemberBalanceFromHtml(diamondOnlyMemberHtml), {
    diamond: 2,
    gold: 0,
    silver: 0,
    bronze: 0,
  });

  // Decimal diamond values from .coin-widget-amount must not be truncated or rounded to integers
  const decimalDiamondHtml =
    '<div id="Rightbar"><div id="money">' +
    '<a href="/balance" class="balance_area">12 <img src="/static/img/gold.png"> 34 <img src="/static/img/bronze.png"></a>' +
    '<div class="coin-row"><div class="coin-icon"><img src="/static/img/diamond-blue.png?r=2" height="16" alt="D"></div><span class="coin-widget-amount">1,234.56</span></div>' +
    '</div></div>' +
    '<div id="Main"><div class="box"><div class="balance_area">' +
    '<div class="coin-row"><span class="coin-widget-amount">0.25</span><img src="/static/img/diamond-blue.png?r=2" height="16" alt="D" border="0"></div>' +
    '<div class="coin-row"><span class="coin-widget-amount">5</span><img src="/static/img/gold@2x.png" height="16" alt="G" border="0"></div>' +
    '</div></div></div>';
  assert.deepEqual(parseBalanceFromHtml(decimalDiamondHtml), {
    diamond: 1234.56,
    gold: 12,
    silver: 0,
    bronze: 34,
    unreadNotifications: undefined,
  });
  assert.deepEqual(parseMemberBalanceFromHtml(decimalDiamondHtml), {
    diamond: 0.25,
    gold: 5,
    silver: 0,
    bronze: 0,
  });

  // Inline .coin-widget-amount adjacent to diamond icon without .coin-row wrapper (including after other coin widgets)
  const inlineDecimalDiamondHtml =
    '<div class="balance_area"><img src="/static/img/diamond-blue.png?r=2" height="16"><span class="coin-widget-amount">1.5</span> 3 <img src="/static/img/silver.png"></div>';
  assert.deepEqual(parseBalanceFromHtml(inlineDecimalDiamondHtml), {
    diamond: 1.5,
    gold: 0,
    silver: 3,
    bronze: 0,
    unreadNotifications: undefined,
  });

  const inlineAfterGoldDiamondHtml =
    '<div class="balance_area"><span class="coin-widget-amount">5</span><img src="/static/img/gold@2x.png"><span class="coin-widget-amount">0.75</span><img src="/static/img/diamond-blue.png?r=2"></div>';
  assert.deepEqual(parseBalanceFromHtml(inlineAfterGoldDiamondHtml), {
    diamond: 0.75,
    gold: 5,
    silver: 0,
    bronze: 0,
    unreadNotifications: undefined,
  });

  const zeroDiamondHtml =
    '<div class="balance_area"><div class="coin-row"><span class="coin-widget-amount">0.00</span><img src="/static/img/diamond-blue.png?r=2"></div> 1 <img src="/static/img/bronze.png"></div>';
  assert.deepEqual(parseBalanceFromHtml(zeroDiamondHtml), {
    gold: 0,
    silver: 0,
    bronze: 1,
    unreadNotifications: undefined,
  });
});
