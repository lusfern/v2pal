// Run with node --test scripts/api-facade.test.mjs (Node 24).
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { after, beforeEach, test } from 'node:test';

const mockState = {
  calls: [],
  v2palConfigured: false,
  v2palDaily: [],
  v2palDailyError: null,
  v1Hot: [{ id: 1, title: 'H1', replies: 5, created: 100, member: { username: 'a' } }],
  v1Latest: [{ id: 2, title: 'L1', replies: 1, created: 200 }],
  v1Member: { id: 10, username: 'alice', avatar: 'av.png' },
  v1MemberError: null,
  v1ByUsername: [{ id: 3, title: 'U1', replies: 2, created: 300 }],
  webByUsernamePages: null,
  webByUsernameError: null,
  webReplyError: null,
  seenHotCalls: [],
  hotWidgetCalls: [],
  latestWidgetCalls: [],
  nodeWidgetCalls: [],
};

globalThis.__AF_STATE__ = mockState;
globalThis.__DEV__ = false;

const afFiles = new Map();
globalThis.__AF_FS__ = afFiles;

const hooks = registerHooks({
  resolve(name, context, next) {
    if (name === 'expo-file-system') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent(`
            export const Paths = { cache: { uri: 'file:///cache' } };
            export class File {
              constructor(...parts) {
                this.uri = parts.map((p) => (typeof p === 'string' ? p : p?.uri || '')).join('/');
              }
              get exists() {
                return globalThis.__AF_FS__.has(this.uri);
              }
              async text() {
                return globalThis.__AF_FS__.get(this.uri) ?? '';
              }
              async write(content) {
                globalThis.__AF_FS__.set(this.uri, String(content));
              }
              delete() {
                globalThis.__AF_FS__.delete(this.uri);
              }
            }
          `),
      };
    }
    if (name === 'react-native') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent(`
            export const Platform = { OS: 'ios' };
            export const TurboModuleRegistry = { get: () => null };
            export const NativeModules = { Networking: { clearCookies: (cb) => cb(true) } };
          `),
      };
    }
    if (name === '@/services/backgroundNotifications') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent(
            'export async function recordSeenHotTopics(items) { globalThis.__AF_STATE__.seenHotCalls.push(items); }',
          ),
      };
    }
    if (name === '@/widgets/syncHotTopicsWidget') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent(`
            export function syncHotTopicsToWidget(items) { globalThis.__AF_STATE__.hotWidgetCalls.push(items); }
            export function syncLatestTopicsToWidget(items) { globalThis.__AF_STATE__.latestWidgetCalls.push(items); }
          `),
      };
    }
    if (name === '@/widgets/syncNodeTopicsWidget') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent(
            'export async function syncNodeTopicsToWidget(n, items) { globalThis.__AF_STATE__.nodeWidgetCalls.push({ n, items }); }',
          ),
      };
    }
    if (name === '@/api/v2pal') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent(`
            const rec = (m, ...args) => globalThis.__AF_STATE__.calls.push([m, ...args]);
            export function hasV2palHost() {
              return globalThis.__AF_STATE__.v2palConfigured;
            }
            export const v2pal = {
              hot: {
                async daily() {
                  rec('v2pal.hot.daily');
                  if (globalThis.__AF_STATE__.v2palDailyError) {
                    throw globalThis.__AF_STATE__.v2palDailyError;
                  }
                  return globalThis.__AF_STATE__.v2palDaily;
                },
              },
            };
          `),
      };
    }
    if (name === '@/api/v1') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent(`
            const rec = (m, ...args) => globalThis.__AF_STATE__.calls.push([m, ...args]);
            export const v1 = {
              nodes: {
                async list() { rec('v1.nodes.list'); return [{ name: 'python', title: 'Python', topics: 1 }]; },
                async get(n) { rec('v1.nodes.get', n); return { name: n, title: n, topics: 1 }; },
              },
              topics: {
                async hot(opts) { rec('v1.topics.hot', opts); return globalThis.__AF_STATE__.v1Hot; },
                async latest() { rec('v1.topics.latest'); return globalThis.__AF_STATE__.v1Latest; },
                async byNode(n) { rec('v1.topics.byNode', n); return [{ id: 11, title: n, replies: 0, created: 1 }]; },
                async byUsername(u) { rec('v1.topics.byUsername', u); return globalThis.__AF_STATE__.v1ByUsername; },
                async get(id) { rec('v1.topics.get', id); return { id, title: 'T', content: '', replies: 0, created: 1, url: '' }; },
              },
              replies: {
                async list(id) { rec('v1.replies.list', id); return []; },
              },
              members: {
                async get(u) {
                  rec('v1.members.get', u);
                  if (globalThis.__AF_STATE__.v1MemberError) throw globalThis.__AF_STATE__.v1MemberError;
                  return globalThis.__AF_STATE__.v1Member;
                },
                async getById(id) { rec('v1.members.getById', id); return { id, username: 'idUser' }; },
              },
            };
          `),
      };
    }
    if (name === '@/api/v2') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent(`
            const rec = (m, ...args) => globalThis.__AF_STATE__.calls.push([m, ...args]);
            export const v2 = {
              auth: {
                async tokenInfo(t) { rec('v2.auth.tokenInfo', t); return { token: t || 'tok' }; },
                async me(t) { rec('v2.auth.me', t); return { id: 1, username: 'v2user' }; },
              },
              nodes: {
                async get(n) { rec('v2.nodes.get', n); return { name: n, title: n, topics: 2 }; },
                async topics(n, p) { rec('v2.nodes.topics', n, p); return { items: [{ id: 21, title: n, replies: 0, created: 1 }], page: p, hasMore: false, source: 'v2' }; },
              },
              topics: {
                async latest(p) { rec('v2.topics.latest', p); return { items: [{ id: 22, title: 'L', replies: 0, created: 1 }], page: p, hasMore: false, source: 'v2' }; },
                async get(id) { rec('v2.topics.get', id); return { id, title: 'V2', content: '', replies: 0, created: 1, url: '' }; },
                async replies(id, p) { rec('v2.topics.replies', id, p); return { items: [], page: p, hasMore: false, source: 'v2' }; },
                async reply(id, c) { rec('v2.topics.reply', id, c); return { id: 99, content: c, created: 1 }; },
              },
              notifications: {
                async list(p) { rec('v2.notifications.list', p); return { items: [], page: p, hasMore: false, source: 'v2' }; },
                async remove(id) { rec('v2.notifications.remove', id); },
              },
            };
          `),
      };
    }
    if (name === '@/api/web') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent(`
            const rec = (m, ...args) => globalThis.__AF_STATE__.calls.push([m, ...args]);
            export const web = {
              auth: {
                async sessionStatus() { rec('web.auth.sessionStatus'); return { username: 'w' }; },
                async signinInfo(o) { rec('web.auth.signinInfo', o); return { formUnavailable: false, isRateLimited: false, next: '/' }; },
                async signin(p) { rec('web.auth.signin', p); return { requires2fa: false, session: { username: 'w' } }; },
                async twoStepSignin(p) { rec('web.auth.twoStepSignin', p); return { ok: true, session: { username: 'w' } }; },
                async solanaNonce(o) { rec('web.auth.solanaNonce', o); return { nonce: 'n' }; },
                async solanaSignin(p) { rec('web.auth.solanaSignin', p); return { requires2fa: false, session: { username: 'w' } }; },
                async signout(o) { rec('web.auth.signout', o); },
              },
              nodes: {
                async actionState(n) { rec('web.nodes.actionState', n); return { isFavorite: true }; },
                async toggleFavorite(n, c, id, o) { rec('web.nodes.toggleFavorite', n, c, id, o); return !c; },
              },
              topics: {
                async hot() { rec('web.topics.hot'); return { items: [], page: 1, hasMore: false, source: 'web' }; },
                async all() { rec('web.topics.all'); return { items: [], page: 1, hasMore: false, source: 'web' }; },
                async tab(t) { rec('web.topics.tab', t); return { items: [], page: 1, hasMore: false, source: 'web' }; },
                async recent(p) { rec('web.topics.recent', p); return { items: [], page: p, hasMore: false, source: 'web' }; },
                async byNode(n, p) { rec('web.topics.byNode', n, p); return { items: [{ id: 11, title: n, replies: 0, created: 1 }], page: p, hasMore: false, source: 'web' }; },
                async byUsername(u, p) {
                  rec('web.topics.byUsername', u, p);
                  if (globalThis.__AF_STATE__.webByUsernameError) throw globalThis.__AF_STATE__.webByUsernameError;
                  if (globalThis.__AF_STATE__.webByUsernamePages?.[p]) {
                    return globalThis.__AF_STATE__.webByUsernamePages[p];
                  }
                  return { items: [{ id: 31 }], page: p, hasMore: false, source: 'web' };
                },
                async get(id) { rec('web.topics.get', id); return { id, title: 'W', content: '', replies: 0, created: 1, url: '' }; },
                async replies(id, p) { rec('web.topics.replies', id, p); return { items: [], page: p, hasMore: false, source: 'web' }; },
                async reply(id, c, o) {
                  rec('web.topics.reply', id, c, o);
                  if (globalThis.__AF_STATE__.webReplyError) throw globalThis.__AF_STATE__.webReplyError;
                  return { id: 88, content: c, created: 1 };
                },
                async create(p) { rec('web.topics.create', p); return { topicId: 500 }; },
                async append(id, p) { rec('web.topics.append', id, p); return { topicId: id, supplements: [] }; },
                async actionState(id) { rec('web.topics.actionState', id); return { isCollected: true, isThanked: false, thankedReplyIds: [], replyThanksMap: {} }; },
                async toggleFavorite(id, c, o) { rec('web.topics.toggleFavorite', id, c, o); return !c; },
                async thank(id, o) { rec('web.topics.thank', id, o); },
                async thankReply(id, r, o) { rec('web.topics.thankReply', id, r, o); },
              },
              members: {
                async replies(u, p) { rec('web.members.replies', u, p); return { items: [], isPrivate: false, page: p, hasMore: false }; },
                async favoriteTopics(p) { rec('web.members.favoriteTopics', p); return { items: [], page: p, hasMore: false, source: 'web' }; },
                async favoriteNodes() { rec('web.members.favoriteNodes'); return []; },
                async actionState(u) { rec('web.members.actionState', u); return { isFollowing: true, isBlocked: false }; },
                async profileMeta(u) { rec('web.members.profileMeta', u); return { dauRank: 704, balance: { diamond: 1, gold: 2, silver: 3, bronze: 4 } }; },
                async blacklist(o) { rec('web.members.blacklist', o); return { hasBlacklistMarker: true, blockedMemberIds: [], ignoredTopicIds: [] }; },
                async toggleBlock(p) { rec('web.members.toggleBlock', p); return true; },
                async resetBlocked() { rec('web.members.resetBlocked'); },
                async toggleFollow(u, c, m, o) { rec('web.members.toggleFollow', u, c, m, o); return !c; },
                async balance(o) { rec('web.members.balance', o); return { gold: 1, silver: 2, bronze: 3 }; },
                async checkinStatus() { rec('web.members.checkinStatus'); return { checkedIn: true }; },
                async checkin() { rec('web.members.checkin'); return { checkedIn: true, alreadyCheckedIn: false, amount: 10 }; },
              },
              notifications: {
                async list(p) { rec('web.notifications.list', p); return { items: [], page: p, hasMore: false, source: 'web' }; },
                async remove(id, o) { rec('web.notifications.remove', id, o); },
              },
              search: {
                async topics(q, p, s) { rec('web.search.topics', q, p, s); return { items: [], page: p, hasMore: false, source: 'web' }; },
              },
              settings: {
                async getReplyThreadStyle() { rec('web.settings.getReplyThreadStyle'); return { style: 'tree' }; },
                async setReplyThreadStyle(s) { rec('web.settings.setReplyThreadStyle', s); return s; },
              },
            };
          `),
      };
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

const { configureApiClient, V2exApiError } = await import('../src/api/client.ts');
const { resetAllNodesCacheForTests } = await import('../src/utils/allNodesCache.ts');
const {
  auth,
  nodes,
  topics,
  members,
  notifications,
  search,
  settings,
  mergeHotTopics,
  nextReadPage,
  v2exApi,
} = await import('../src/api/api.ts');
hooks.deregister();

beforeEach(() => {
  afFiles.clear();
  resetAllNodesCacheForTests();
  mockState.calls.length = 0;
  mockState.v2palConfigured = false;
  mockState.v2palDaily = [];
  mockState.v2palDailyError = null;
  mockState.v1Hot = [{ id: 1, title: 'H1', replies: 5, created: 100, member: { username: 'a' } }];
  mockState.v1Latest = [{ id: 2, title: 'L1', replies: 1, created: 200 }];
  mockState.v1Member = { id: 10, username: 'alice', avatar: 'av.png' };
  mockState.v1MemberError = null;
  mockState.v1ByUsername = [{ id: 3, title: 'U1', replies: 2, created: 300 }];
  mockState.webByUsernamePages = null;
  mockState.webByUsernameError = null;
  mockState.webReplyError = null;
  mockState.seenHotCalls.length = 0;
  mockState.hotWidgetCalls.length = 0;
  mockState.latestWidgetCalls.length = 0;
  mockState.nodeWidgetCalls.length = 0;
  configureApiClient({ token: null, webSession: null, webSessionExpired: false });
});

after(() => {
  // clean
});

test('auth facade routes tokenInfo, me, and web auth methods', async () => {
  assert.equal(typeof v2exApi.auth, 'object');
  await auth.tokenInfo('t_over');

  // Unauthenticated me -> 401
  await assert.rejects(() => auth.me(), (err) => err.code === 'UNAUTHORIZED');

  // Token override -> v2.auth.me
  const meToken = await auth.me('t_over');
  assert.equal(meToken.username, 'v2user');

  // Web session -> v1.members.get, and fallback on v1 error
  configureApiClient({ webSession: { username: 'alice', avatar: 'web.png' } });
  const meWeb = await auth.me();
  assert.equal(meWeb.id, 10);

  mockState.v1MemberError = new Error('v1 down');
  const meFallback = await auth.me();
  assert.deepEqual(meFallback, { id: 0, username: 'alice', avatar: 'web.png' });

  await auth.sessionStatus();
  await auth.signinInfo();
  await auth.signin({});
  await auth.twoStepSignin({});
  await auth.solanaNonce();
  await auth.solanaSignin({});
  await auth.signout('123');
  assert.ok(mockState.calls.some(([m]) => m === 'web.auth.signout'));
});

test('mergeHotTopics merges overlapping fields and appends unique web topics', () => {
  const apiItems = [
    { id: 1, title: 'T1', replies: 5, created: 100, lastTouched: 110, member: { username: 'a' } },
    { id: 1, title: 'Dup', replies: 5, created: 100 },
  ];
  const webItems = [
    { id: 1, title: 'T1', replies: 12, created: 100, lastTouched: 200, lastReplyBy: 'bob', isPinned: true, member: { id: 9, username: 'a', avatar: 'av', isPro: true, proTier: 2 } },
    { id: 2, title: 'T2', replies: 3, created: 150 },
  ];

  assert.deepEqual(mergeHotTopics(apiItems, []), apiItems);
  assert.deepEqual(mergeHotTopics([], webItems), webItems);

  const merged = mergeHotTopics(apiItems, webItems);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].replies, 12);
  assert.equal(merged[0].lastTouched, 200);
  assert.equal(merged[0].lastReplyBy, 'bob');
  assert.equal(merged[0].isPinned, true);
  assert.equal(merged[0].member.isPro, true);
  assert.equal(merged[0].member.proTier, 2);
  apiItems[0].member.proTier = 5;
  assert.equal(mergeHotTopics(apiItems, webItems)[0].member.proTier, 5);
  assert.equal(merged[1].id, 2);
  assert.equal(merged[1].isPinned, undefined);
});

test('nodes, topics, members, notifications, search, and settings facades cover auth guards & routing', async () => {
  // Guest defaults & 401 guards
  await nodes.list();
  await nodes.get('python');
  assert.deepEqual(await nodes.actionState('python'), { isFavorite: false });
  assert.throws(() => nodes.toggleFavorite('python', false), /网页登录/);

  await topics.hot();
  assert.equal(mockState.hotWidgetCalls.length, 1);
  assert.equal(mockState.seenHotCalls.length, 1);
  await topics.hotWeb();
  await topics.all();
  await topics.tab('creative');
  await topics.feed('hot');
  await topics.feed('tab:hot');
  await topics.feed('latest');
  await topics.feed('all');
  await topics.feed('tab:apple');
  await topics.feed('node:python');
  await topics.feed('rust');
  assert.equal(mockState.hotWidgetCalls.length, 3);
  assert.equal(mockState.latestWidgetCalls.length, 1);
  assert.equal(mockState.nodeWidgetCalls.length, 2);
  assert.ok(
    mockState.calls.some(([name, arg]) => name === 'web.topics.byNode' && arg === 'python'),
  );
  assert.ok(mockState.calls.some(([name, arg]) => name === 'web.topics.byNode' && arg === 'rust'));
  assert.ok(!mockState.calls.some(([name]) => name === 'v1.topics.byNode'));

  assert.throws(() => topics.create({ title: 'a', content: 'b', nodeName: 'qna' }), /网页登录/);
  assert.throws(() => topics.append(1, { content: 'c' }), /网页登录/);
  assert.deepEqual(await topics.actionState(1), {
    isCollected: false,
    isThanked: false,
    thankedReplyIds: [],
    replyThanksMap: {},
  });
  assert.throws(() => topics.toggleFavorite(1, false), /网页登录/);
  assert.throws(() => topics.thank(1), /网页登录/);
  assert.throws(() => topics.thankReply(1, 2), /网页登录/);
  await assert.rejects(() => topics.reply(1, 'hi'), /请先登录/);

  await members.get('alice');
  await members.getById(10);
  await members.topics('alice', 1);
  mockState.webByUsernameError = new Error('private');
  await assert.rejects(() => members.topics('alice', 2), /private/);
  mockState.webByUsernameError = null;
  await members.topics('alice', 2);
  await members.replies('alice', 1);

  assert.throws(() => members.favoriteTopics(), /网页登录/);
  assert.throws(() => members.favoriteNodes(), /网页登录/);
  assert.deepEqual(await members.actionState('alice'), { isFollowing: false, isBlocked: false });
  assert.deepEqual(await members.profileMeta('alice'), {
    dauRank: 704,
    balance: { diamond: 1, gold: 2, silver: 3, bronze: 4 },
  });
  assert.deepEqual(await members.blacklist(), {
    hasBlacklistMarker: false,
    blockedMemberIds: [],
    ignoredTopicIds: [],
  });
  assert.throws(() => members.toggleBlock({ currentlyBlocked: false }), /网页登录/);
  assert.throws(() => members.resetBlocked(), /网页登录/);
  assert.throws(() => members.toggleFollow('alice', false), /网页登录/);
  assert.equal(await members.balance(), null);
  assert.equal(await members.checkinStatus(), null);
  assert.throws(() => members.checkin(), /网页登录/);

  assert.throws(() => notifications.list(), /请先登录/);
  assert.throws(() => notifications.remove(1), /请先登录/);
  await search.topics('react', 1, 'sumup');
  assert.throws(() => settings.getReplyThreadStyle(), /网页登录/);
  assert.throws(() => settings.setReplyThreadStyle('tree'), /网页登录/);

  // Token-only paths (reply, notifications)
  configureApiClient({ token: 'tok_1', webSession: null });
  await topics.reply(1, 'via token');
  await notifications.list(1);
  await notifications.remove(9);

  // WebSession + Token fallback on reply 401
  configureApiClient({ token: 'tok_1', webSession: { username: 'alice' } });
  mockState.webReplyError = new V2exApiError('expired', 401, 'UNAUTHORIZED');
  const fallbackReply = await topics.reply(1, 'fallback v2');
  assert.equal(fallbackReply.id, 99);
  mockState.webReplyError = null;

  // WebSession-enabled delegations
  configureApiClient({ token: null, webSession: { username: 'alice' } });
  await nodes.actionState('python');
  await nodes.toggleFavorite('python', false, 1, '99');
  await topics.create({ title: 'a', content: 'b', nodeName: 'qna' });
  await topics.append(1, { content: 'c' });
  await topics.actionState(1);
  await topics.toggleFavorite(1, false);
  await topics.thank(1);
  await topics.thankReply(1, 2);
  await topics.reply(1, 'via web');
  await members.favoriteTopics(1);
  await members.favoriteNodes();
  await members.actionState('alice');
  await members.blacklist({ force: true });
  await members.toggleBlock({ username: 'bob', currentlyBlocked: false });
  await members.resetBlocked();
  await members.toggleFollow('bob', false);
  await members.balance({ force: true });
  await members.checkinStatus();
  await members.checkin();
  await notifications.list(1);
  await notifications.remove(9, '99');
  await settings.getReplyThreadStyle();
  await settings.setReplyThreadStyle('flat');
});

test('topics.hot prefers v2pal.hot.daily and falls back to v1.topics.hot on error or empty result', async () => {
  // 1. Primary v2pal.hot.daily succeeds -> skips v1.topics.hot and keeps thumbhash/imageUrl
  mockState.v2palConfigured = true;
  mockState.v2palDaily = [
    {
      id: 1265743,
      title: 'Daily hot topic',
      replies: 102,
      created: 1797582575,
      imageUrl: 'https://v2ex-hot-image.wowlusitong.workers.dev/images/1265743',
      imageStatus: 'ready',
      thumbhash: 'LAkOE4JAh2h8iHh4Q7AFVGg=',
    },
  ];
  const dailyRes = await topics.hot();
  assert.equal(dailyRes.items.length, 1);
  assert.equal(dailyRes.items[0].thumbhash, 'LAkOE4JAh2h8iHh4Q7AFVGg=');
  assert.ok(mockState.calls.some(([m]) => m === 'v2pal.hot.daily'));
  assert.ok(!mockState.calls.some(([m]) => m === 'v1.topics.hot'));
  assert.equal(mockState.hotWidgetCalls.length, 1);
  assert.equal(mockState.seenHotCalls.length, 1);

  // 2. Primary throws -> falls back to v1.topics.hot({ force: true })
  mockState.calls.length = 0;
  mockState.v2palDailyError = new Error('daily timeout');
  const fallbackOnError = await topics.hot();
  assert.equal(fallbackOnError.items[0].id, 1);
  assert.ok(mockState.calls.some(([m]) => m === 'v2pal.hot.daily'));
  assert.ok(mockState.calls.some(([m, opts]) => m === 'v1.topics.hot' && opts?.force === true));

  // 3. Primary returns empty array -> falls back to v1.topics.hot({ force: true })
  mockState.calls.length = 0;
  mockState.v2palDailyError = null;
  mockState.v2palDaily = [];
  const fallbackOnEmpty = await topics.hot();
  assert.equal(fallbackOnEmpty.items[0].id, 1);
  assert.ok(mockState.calls.some(([m]) => m === 'v1.topics.hot'));
});

test('members.topics uses web pagination when signed in and resumes from web p=1 without dropping items after v1 fallback', async () => {
  const makeTopic = (id) => ({ id, title: `T${id}`, replies: 0, created: id });

  // 1. Signed-in web session: page 1 and page 2 both use web pagination directly (20/page boundary stays aligned)
  configureApiClient({ webSession: { username: 'alice' } });
  mockState.webByUsernamePages = {
    1: {
      items: Array.from({ length: 20 }, (_, i) => makeTopic(100 - i)),
      page: 1,
      hasMore: true,
      source: 'web',
    },
    2: {
      items: Array.from({ length: 5 }, (_, i) => makeTopic(80 - i)),
      page: 2,
      hasMore: false,
      source: 'web',
    },
  };

  const webPage1 = await members.topics('alice', 1);
  assert.equal(webPage1.source, 'web');
  assert.equal(webPage1.items.length, 20);
  assert.ok(!mockState.calls.some(([m]) => m === 'v1.topics.byUsername'));

  const nextAfterWeb1 = nextReadPage(webPage1, true);
  assert.deepEqual(nextAfterWeb1, { page: 2, source: 'web' });
  const webPage2 = await members.topics('alice', nextAfterWeb1);
  assert.equal(webPage2.items.length, 5);
  assert.equal(webPage2.items[0].id, 80);

  // 2. Temporary web failure on page 1 falls back to v1 (10 items), then nextReadPage resumes at web p=1 and dedupes
  //    so items 11..20 are recovered instead of being skipped by jumping straight to web p=2.
  mockState.calls.length = 0;
  mockState.v1ByUsername = Array.from({ length: 10 }, (_, i) => makeTopic(100 - i));
  mockState.webByUsernameError = new V2exApiError('Cloudflare', 403, 'API_ERROR');

  const v1FallbackPage1 = await members.topics('alice', 1);
  assert.equal(v1FallbackPage1.source, 'v1');
  assert.equal(v1FallbackPage1.items.length, 10);
  assert.equal(v1FallbackPage1.hasMore, true);

  mockState.webByUsernameError = null;
  const resumeCursor = nextReadPage(v1FallbackPage1, true);
  assert.equal(resumeCursor.source, 'web');
  assert.equal(resumeCursor.page, 1);

  const resumedPage = await members.topics('alice', resumeCursor);
  assert.equal(resumedPage.source, 'web');
  assert.equal(resumedPage.page, 1);
  assert.deepEqual(
    resumedPage.items.map((item) => item.id),
    Array.from({ length: 10 }, (_, i) => 90 - i),
  );

  // 3. When web p=1 items were all already seen in v1 page 1 and hasMore is true, automatically advance to web p=2
  mockState.webByUsernamePages = {
    1: {
      items: Array.from({ length: 10 }, (_, i) => makeTopic(100 - i)),
      page: 1,
      hasMore: true,
      source: 'web',
    },
    2: {
      items: [makeTopic(80), makeTopic(79)],
      page: 2,
      hasMore: false,
      source: 'web',
    },
  };
  const advancedPage = await members.topics('alice', resumeCursor);
  assert.equal(advancedPage.page, 2);
  assert.deepEqual(
    advancedPage.items.map((item) => item.id),
    [80, 79],
  );
});
