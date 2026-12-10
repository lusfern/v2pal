import { getWebSession, hasApiToken, hasWebSession, V2exApiError } from '@/api/client';
import type {
  BalanceInfo,
  DailyCheckinResult,
  DailyCheckinStatus,
  WebBlacklistSnapshot,
} from '@/api/parsers';
import type {
  Member,
  MemberRepliesResult,
  NodeSummary,
  NotificationItem,
  PaginatedResult,
  Reply,
  TokenInfo,
  TopicDetail,
  TopicSummary,
} from '@/api/types';
import { v1 } from '@/api/v1';
import { v2 } from '@/api/v2';
import { syncHotTopicsToWidget, syncLatestTopicsToWidget } from '@/widgets/syncHotTopicsWidget';
import { syncNodeTopicsToWidget } from '@/widgets/syncNodeTopicsWidget';
import {
  web,
  type CreateTopicParams,
  type MemberActionState,
  type NodeActionState,
  type SearchSortMode,
  type SigninInfo,
  type SigninParams,
  type SigninResult,
  type ToggleBlockParams,
  type TopicActionState,
  type TwoStepSigninParams,
  type TwoStepSigninResult,
} from '@/api/web';

/**
 * 统一语义化 API 门面（自动路由策略：API v2 优先 -> API v1 公开兜底 -> Web 会话/HTML 兜底）。
 *
 * 业务层统一通过语义化命名空间调用，无需关心底层走的是 v1、v2 还是 web：
 * - `nodes.list()` / `nodes.get('python')` / `nodes.topics('python', 1)`
 * - `topics.feed('latest', 1)` / `topics.get(id)` / `topics.replies(id)` / `topics.reply(id, text)` / `topics.create(...)`
 * - `members.get('livid')` / `members.topics('livid')` / `members.replies('livid')`
 * - `notifications.list(1)` / `notifications.remove(id)`
 * - `auth.tokenInfo()` / `auth.me()` / `auth.sessionStatus()` / `auth.signout()`
 * - `search.topics('react', 1)`
 *
 * 如需显式指定底层通道，也可通过 `v2exApi.v1`、`v2exApi.v2`、`v2exApi.web` 访问。
 */

export const auth = {
  /** 获取当前 Personal Access Token 信息（API v2） */
  tokenInfo(tokenOverride?: string): Promise<TokenInfo> {
    return v2.auth.tokenInfo(tokenOverride);
  },

  /** 获取当前登录用户信息（API v2 -> Web 会话 + API v1） */
  async me(tokenOverride?: string): Promise<Member> {
    if (tokenOverride || hasApiToken()) {
      return v2.auth.me(tokenOverride);
    }

    const webSession = getWebSession();
    if (webSession?.username) {
      try {
        return await v1.members.get(webSession.username);
      } catch {
        return {
          id: 0,
          username: webSession.username,
          avatar: webSession.avatar,
        };
      }
    }

    throw new V2exApiError('尚未登录 V2EX', 401, 'UNAUTHORIZED');
  },

  /** 检查当前 WebView/Cookie 登录状态 */
  sessionStatus(): Promise<{ username?: string; avatar?: string; once?: string }> {
    return web.auth.sessionStatus();
  },

  /** 获取原生表单登录所需的动态字段与验证码 */
  signinInfo(): Promise<SigninInfo> {
    return web.auth.signinInfo();
  },

  /** 账号密码 + 图形验证码直连登录 */
  signin(params: SigninParams): Promise<SigninResult> {
    return web.auth.signin(params);
  },

  /** 两步验证提交 */
  twoStepSignin(params: TwoStepSigninParams): Promise<TwoStepSigninResult> {
    return web.auth.twoStepSignin(params);
  },

  /** 退出网页登录态 */
  signout(onceFallback?: string): Promise<void> {
    return web.auth.signout(onceFallback);
  },
} as const;

export const nodes = {
  /** 获取全部节点列表（API v1，按主题数降序） */
  list(): Promise<NodeSummary[]> {
    return v1.nodes.list();
  },

  /** 获取单个节点详情（API v2 -> API v1） */
  get(nodeName: string): Promise<NodeSummary> {
    if (hasApiToken()) {
      return v2.nodes.get(nodeName);
    }
    return v1.nodes.get(nodeName);
  },

  /** 获取指定节点下的主题列表（API v2 -> API v1 首页 / Web 翻页） */
  async topics(nodeName: string, page = 1): Promise<PaginatedResult<TopicSummary>> {
    if (hasApiToken()) {
      const result = await v2.nodes.topics(nodeName, page);
      if (page === 1 && result.items.length > 0) {
        void syncNodeTopicsToWidget(nodeName, result.items);
      }
      return result;
    }

    if (page === 1) {
      const items = await v1.topics.byNode(nodeName);
      if (items.length > 0) {
        void syncNodeTopicsToWidget(nodeName, items);
      }
      return {
        items,
        page: 1,
        hasMore: items.length >= 10,
        source: 'v1',
      };
    }

    try {
      return await web.topics.byNode(nodeName, page);
    } catch {
      return { items: [], page, hasMore: false, source: 'web' };
    }
  },

  /** 获取节点关注状态与 once（网页登录） */
  actionState(nodeName: string): Promise<NodeActionState> {
    if (!hasWebSession()) {
      return Promise.resolve({ isFavorite: false });
    }
    return web.nodes.actionState(nodeName);
  },

  /** 关注/取消关注节点（网页登录） */
  toggleFavorite(
    nodeName: string,
    currentlyFavorite: boolean,
    nodeId?: number,
  ): Promise<boolean> {
    if (!hasWebSession()) {
      throw new V2exApiError('关注节点需要先完成 V2EX 网页登录', 401, 'UNAUTHORIZED');
    }
    return web.nodes.toggleFavorite(nodeName, currentlyFavorite, nodeId);
  },
} as const;

/**
 * 合并官方 API v1 今日热议与网页 `/?tab=hot` 列表：
 * - 优先保留 API 顺序与正文/节点等完整字段，避免列表顶部跳动；
 * - 对同 ID 主题以网页数据补充回复数、最后回复人、Pro 标识与缺失字段；
 * - 将网页端多出的最热主题按原顺序追加到末尾并去重。
 */
export function mergeHotTopics(
  apiItems: TopicSummary[],
  webItems: TopicSummary[],
): TopicSummary[] {
  if (webItems.length === 0) return apiItems;
  if (apiItems.length === 0) return webItems;

  const webMap = new Map<number, TopicSummary>();
  for (const item of webItems) {
    if (!webMap.has(item.id)) {
      webMap.set(item.id, item);
    }
  }

  const seen = new Set<number>();
  const merged: TopicSummary[] = [];

  for (const apiItem of apiItems) {
    if (seen.has(apiItem.id)) continue;
    seen.add(apiItem.id);

    const webItem = webMap.get(apiItem.id);
    if (!webItem) {
      merged.push(apiItem);
      continue;
    }

    const lastTouched =
      Math.max(apiItem.lastTouched ?? 0, webItem.lastTouched ?? 0) || apiItem.lastTouched;

    merged.push({
      ...apiItem,
      replies: Math.max(apiItem.replies, webItem.replies),
      lastTouched,
      lastReplyBy: webItem.lastReplyBy ?? apiItem.lastReplyBy,
      member: apiItem.member
        ? {
            ...apiItem.member,
            id: apiItem.member.id ?? webItem.member?.id,
            avatar: apiItem.member.avatar ?? webItem.member?.avatar,
            isPro: Boolean(apiItem.member.isPro || webItem.member?.isPro) || undefined,
          }
        : webItem.member,
    });
  }

  for (const webItem of webItems) {
    if (seen.has(webItem.id)) continue;
    seen.add(webItem.id);
    merged.push(webItem);
  }

  return merged;
}

export const topics = {
  /** 获取今日热议主题（API v1） */
  async hot(): Promise<PaginatedResult<TopicSummary>> {
    const items = await v1.topics.hot();
    if (items.length > 0) {
      syncHotTopicsToWidget(items);
    }
    return {
      items,
      page: 1,
      hasMore: false,
      source: 'v1',
    };
  },

  /** 获取网页端「最热」标签页主题（HTML /?tab=hot） */
  async hotWeb(): Promise<PaginatedResult<TopicSummary>> {
    return web.topics.hot();
  },

  /** 获取网页端「全部」标签页主题（HTML /?tab=all） */
  async all(): Promise<PaginatedResult<TopicSummary>> {
    return web.topics.all();
  },

  /** 获取网页端首页板块主题列表（HTML /?tab=:tabName） */
  async tab(tabName: string): Promise<PaginatedResult<TopicSummary>> {
    return web.topics.tab(tabName);
  },

  /** 获取最新主题（API v2 -> API v1 首页 / Web 翻页） */
  async latest(page = 1): Promise<PaginatedResult<TopicSummary>> {
    if (hasApiToken()) {
      try {
        const result = await v2.topics.latest(page);
        if (page === 1 && result.items.length > 0) {
          syncLatestTopicsToWidget(result.items);
        }
        return result;
      } catch {
        // Fallback to V1 / Web if V2 latest endpoint is unavailable
      }
    }

    if (page === 1) {
      const items = await v1.topics.latest();
      if (items.length > 0) {
        syncLatestTopicsToWidget(items);
      }
      return {
        items,
        page: 1,
        hasMore: items.length > 0,
        source: 'v1',
      };
    }

    try {
      return await web.topics.recent(page);
    } catch {
      return { items: [], page, hasMore: false, source: 'web' };
    }
  },

  /** 按 feedKey 获取首页信息流（'latest' | 'hot' | 'tab:<tabName>' | 'node:<nodeName>'） */
  feed(feedKey: string, page = 1): Promise<PaginatedResult<TopicSummary>> {
    if (feedKey === 'hot' || feedKey === 'tab:hot') {
      return topics.hot();
    }
    if (feedKey === 'latest') {
      return topics.latest(page);
    }
    if (feedKey === 'all') {
      return topics.tab('all');
    }
    if (feedKey.startsWith('tab:')) {
      return topics.tab(feedKey.slice(4));
    }
    const nodeName = feedKey.startsWith('node:') ? feedKey.slice(5) : feedKey;
    return nodes.topics(nodeName, page);
  },

  /** 获取主题详情（API v2 -> API v1） */
  get(topicId: number): Promise<TopicDetail> {
    if (hasApiToken()) {
      return v2.topics.get(topicId);
    }
    return v1.topics.get(topicId);
  },

  /** 获取主题回复列表（Token 登录 -> API v2；无 Token -> API v1 快速超时，失败或慢时自动降级网页 HTML 解析） */
  async replies(topicId: number, page = 1): Promise<PaginatedResult<Reply>> {
    if (hasApiToken()) {
      return v2.topics.replies(topicId, page);
    }

    // API v1 不支持分页，第 2 页起直接走网页 HTML 解析
    if (page > 1) {
      return web.topics.replies(topicId, page);
    }

    const V1_REPLIES_TIMEOUT_MS = 4_500;
    try {
      const items = await v1.replies.list(topicId, { timeoutMs: V1_REPLIES_TIMEOUT_MS });
      if (items.length > 0 || !hasWebSession()) {
        return {
          items,
          page: 1,
          hasMore: false,
          source: 'v1',
        };
      }

      // 已网页登录且 v1 返回空数组（如受限/需登录节点），尝试走网页 HTML 解析补充
      try {
        return await web.topics.replies(topicId, 1);
      } catch {
        return {
          items,
          page: 1,
          hasMore: false,
          source: 'v1',
        };
      }
    } catch (v1Error) {
      if (__DEV__) {
        console.warn('[V2EX] replies v1 failed/slow, falling back to web HTML:', v1Error);
      }
      return web.topics.replies(topicId, 1);
    }
  },

  /** 发表主题回复（API v2 优先；仅当确定未被服务端受理时才降级 Web 会话，避免超时/5xx 重复提交） */
  async reply(topicId: number, content: string): Promise<Reply> {
    if (hasApiToken()) {
      try {
        return await v2.topics.reply(topicId, content);
      } catch (err) {
        const canFallbackToWeb =
          hasWebSession() &&
          err instanceof V2exApiError &&
          (err.status === 401 || err.status === 403 || err.status === 404 || err.status === 405);
        if (canFallbackToWeb) {
          return web.topics.reply(topicId, content);
        }
        throw err;
      }
    }

    if (hasWebSession()) {
      return web.topics.reply(topicId, content);
    }

    throw new V2exApiError('请先登录后再发表回复', 401, 'UNAUTHORIZED');
  },

  /** 发布新主题（仅支持 Web 会话，官方 API 暂未开放） */
  create(params: CreateTopicParams): Promise<{ topicId?: number }> {
    if (hasWebSession()) {
      return web.topics.create(params);
    }
    throw new V2exApiError('发帖需要使用 V2EX 网页登录，请先完成网页登录', 401, 'UNAUTHORIZED');
  },

  /** 获取主题的收藏/感谢及回复感谢状态（仅 Web 会话） */
  actionState(topicId: number): Promise<TopicActionState> {
    if (hasWebSession()) {
      return web.topics.actionState(topicId);
    }
    return Promise.resolve({
      isCollected: false,
      isThanked: false,
      thankedReplyIds: [],
      replyThanksMap: {},
    });
  },

  /** 收藏 / 取消收藏主题（仅 Web 会话） */
  toggleFavorite(
    topicId: number,
    currentlyCollected: boolean,
    onceOverride?: string,
  ): Promise<boolean> {
    if (hasWebSession()) {
      return web.topics.toggleFavorite(topicId, currentlyCollected, onceOverride);
    }
    throw new V2exApiError('收藏主题需要使用 V2EX 网页登录，请先完成网页登录', 401, 'UNAUTHORIZED');
  },

  /** 感谢主题作者（仅 Web 会话） */
  thank(topicId: number, onceOverride?: string): Promise<void> {
    if (hasWebSession()) {
      return web.topics.thank(topicId, onceOverride);
    }
    throw new V2exApiError('感谢主题需要使用 V2EX 网页登录，请先完成网页登录', 401, 'UNAUTHORIZED');
  },

  /** 感谢回复作者（仅 Web 会话） */
  thankReply(topicId: number, replyId: number, onceOverride?: string): Promise<void> {
    if (hasWebSession()) {
      return web.topics.thankReply(topicId, replyId, onceOverride);
    }
    throw new V2exApiError('感谢回复需要使用 V2EX 网页登录，请先完成网页登录', 401, 'UNAUTHORIZED');
  },
} as const;

export const members = {
  /** 获取指定用户主页信息（API v1） */
  get(username: string): Promise<Member> {
    return v1.members.get(username);
  },

  /** 按数字用户 ID 获取用户主页信息（API v1） */
  getById(id: number): Promise<Member> {
    return v1.members.getById(id);
  },

  /** 获取用户发布的主题（API v1 首页 / Web 翻页） */
  async topics(username: string, page = 1): Promise<PaginatedResult<TopicSummary>> {
    if (page === 1) {
      const items = await v1.topics.byUsername(username);
      return {
        items,
        page: 1,
        hasMore: items.length >= 10,
        source: 'v1',
      };
    }

    try {
      return await web.topics.byUsername(username, page);
    } catch {
      return { items: [], page, hasMore: false, source: 'web' };
    }
  },

  /** 获取用户历史回复（Web HTML 解析） */
  replies(username: string, page = 1): Promise<MemberRepliesResult> {
    return web.members.replies(username, page);
  },

  /** 获取当前登录用户收藏的主题（仅 Web 会话） */
  favoriteTopics(page = 1): Promise<PaginatedResult<TopicSummary>> {
    if (hasWebSession()) {
      return web.members.favoriteTopics(page);
    }
    throw new V2exApiError(
      '查看主题收藏需要使用 V2EX 网页登录，请先完成网页登录',
      401,
      'UNAUTHORIZED',
    );
  },

  /** 获取当前登录用户收藏的节点（仅 Web 会话） */
  favoriteNodes(): Promise<NodeSummary[]> {
    if (hasWebSession()) {
      return web.members.favoriteNodes();
    }
    throw new V2exApiError(
      '查看节点收藏需要使用 V2EX 网页登录，请先完成网页登录',
      401,
      'UNAUTHORIZED',
    );
  },

  /** 获取当前用户对指定成员的关注与屏蔽状态（仅 Web 会话） */
  actionState(username: string): Promise<MemberActionState> {
    if (hasWebSession()) {
      return web.members.actionState(username);
    }
    return Promise.resolve({ isFollowing: false, isBlocked: false });
  },

  /** 获取当前登录账号的屏蔽用户与忽略主题 ID 列表（仅 Web 会话） */
  blacklist(): Promise<WebBlacklistSnapshot> {
    if (hasWebSession()) {
      return web.members.blacklist();
    }
    return Promise.resolve({
      hasBlacklistMarker: false,
      blockedMemberIds: [],
      ignoredTopicIds: [],
    });
  },

  /** 屏蔽 / 取消屏蔽指定用户（同步至 V2EX 网页端，仅 Web 会话） */
  toggleBlock(params: ToggleBlockParams): Promise<boolean> {
    if (hasWebSession()) {
      return web.members.toggleBlock(params);
    }
    throw new V2exApiError(
      '同步屏蔽状态需要使用 V2EX 网页登录，请先完成网页登录',
      401,
      'UNAUTHORIZED',
    );
  },

  /** 清除当前 V2EX 账号的屏蔽用户列表（仅 Web 会话） */
  resetBlocked(): Promise<void> {
    if (hasWebSession()) {
      return web.members.resetBlocked();
    }
    throw new V2exApiError(
      '清除屏蔽列表需要使用 V2EX 网页登录，请先完成网页登录',
      401,
      'UNAUTHORIZED',
    );
  },

  /** 关注 / 取消关注指定用户（仅 Web 会话） */
  toggleFollow(
    username: string,
    currentlyFollowing: boolean,
    memberIdOverride?: number,
  ): Promise<boolean> {
    if (hasWebSession()) {
      return web.members.toggleFollow(username, currentlyFollowing, memberIdOverride);
    }
    throw new V2exApiError('关注用户需要使用 V2EX 网页登录，请先完成网页登录', 401, 'UNAUTHORIZED');
  },

  /** 获取当前登录用户的金/银/铜币余额（仅 Web 会话） */
  balance(): Promise<BalanceInfo | null> {
    if (hasWebSession()) {
      return web.members.balance();
    }
    return Promise.resolve(null);
  },

  /** 获取当前登录用户的每日签到状态（仅 Web 会话） */
  checkinStatus(): Promise<DailyCheckinStatus | null> {
    if (hasWebSession()) {
      return web.members.checkinStatus();
    }
    return Promise.resolve(null);
  },

  /** 执行每日签到领取登录铜币（仅 Web 会话） */
  checkin(): Promise<DailyCheckinResult> {
    if (hasWebSession()) {
      return web.members.checkin();
    }
    throw new V2exApiError('每日签到需要使用 V2EX 网页登录，请先完成网页登录', 401, 'UNAUTHORIZED');
  },
} as const;

export const notifications = {
  /** 获取提醒列表（API v2 -> Web 会话） */
  list(page = 1): Promise<PaginatedResult<NotificationItem>> {
    if (hasApiToken()) {
      return v2.notifications.list(page);
    }
    if (hasWebSession()) {
      return web.notifications.list(page);
    }
    throw new V2exApiError('请先登录后查看提醒', 401, 'UNAUTHORIZED');
  },

  /** 删除指定提醒（API v2 -> Web 会话） */
  remove(notificationId: number, onceOverride?: string): Promise<void> {
    if (hasApiToken()) {
      return v2.notifications.remove(notificationId);
    }
    if (hasWebSession()) {
      return web.notifications.remove(notificationId, onceOverride);
    }
    throw new V2exApiError('请先登录后操作提醒', 401, 'UNAUTHORIZED');
  },
} as const;

export const search = {
  /** 搜索主题（SOV2EX 公开搜索接口） */
  topics(
    query: string,
    page = 1,
    sort: SearchSortMode = 'sumup',
  ): Promise<PaginatedResult<TopicSummary>> {
    return web.search.topics(query, page, sort);
  },
} as const;

/** 聚合入口：既支持直接解构语义命名空间，也支持按通道访问 v1 / v2 / web */
export const v2exApi = {
  auth,
  nodes,
  topics,
  members,
  notifications,
  search,
  v1,
  v2,
  web,
} as const;
