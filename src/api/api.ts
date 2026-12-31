import {
  publicRead,
  canFallbackRead,
  getWebSession,
  hasApiToken,
  hasWebSession,
  V2exApiError,
} from '@/api/client';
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
  ReplyThreadSettingsInfo,
  ReplyThreadStyle,
  TokenInfo,
  TopicDetail,
  TopicSummary,
} from '@/api/types';
import { READ_TIMEOUT_MS } from '@/api/readPolicy';
import { v1 } from '@/api/v1';
import { v2 } from '@/api/v2';
import { hasV2palHost, v2pal } from '@/api/v2pal';
import { recordSeenHotTopics } from '@/services/backgroundNotifications';
import { loadAllNodesWithCache, type LoadAllNodesOptions } from '@/utils/allNodesCache';
import { syncHotTopicsToWidget, syncLatestTopicsToWidget } from '@/widgets/syncHotTopicsWidget';
import { syncNodeTopicsToWidget } from '@/widgets/syncNodeTopicsWidget';
import {
  web,
  type AppendTopicParams,
  type AppendTopicResult,
  type BoostTopicResult,
  type CreateTopicParams,
  type CreateTopicResult,
  type FadeTopicResult,
  type MemberActionState,
  type MemberWebProfileMeta,
  type NodeActionState,
  type SearchSortMode,
  type SigninInfo,
  type SigninParams,
  type SigninResult,
  type SolanaNonceResponse,
  type SolanaSigninParams,
  type StickyTopicResult,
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
  signinInfo(options?: { forceClearSession?: boolean; signal?: AbortSignal }): Promise<SigninInfo> {
    return web.auth.signinInfo(options);
  },

  /** 账号密码 + 图形验证码直连登录 */
  signin(params: SigninParams): Promise<SigninResult> {
    return web.auth.signin(params);
  },

  /** 两步验证提交 */
  twoStepSignin(params: TwoStepSigninParams): Promise<TwoStepSigninResult> {
    return web.auth.twoStepSignin(params);
  },

  /** 获取 Solana SIWS 登录 nonce */
  solanaNonce(options?: {
    signinHost?: string;
    forceClearSession?: boolean;
  }): Promise<SolanaNonceResponse> {
    return web.auth.solanaNonce(options);
  },

  /** 提交 Solana SIWS 签名登录 */
  solanaSignin(params: SolanaSigninParams): Promise<SigninResult> {
    return web.auth.solanaSignin(params);
  },

  /** 退出网页登录态 */
  signout(onceFallback?: string): Promise<void> {
    return web.auth.signout(onceFallback);
  },
} as const;

// V2, V1 and HTML do not have the same page boundaries. Pin the source after
// the first page. V1 has no pagination, so resume at the start of the HTML list.
export type ReadPage = number | { page: number; source: 'web' | 'v2'; seen?: number[] };

export function nextReadPage<T extends { id: number }>(
  last: PaginatedResult<T>,
  resumeFromWebFirstPage = true,
): ReadPage | undefined {
  if (!last.hasMore) return undefined;
  if (last.source === 'v1') {
    if (!resumeFromWebFirstPage) return { source: 'web', page: last.page + 1 };
    return { source: 'web', page: 1, seen: last.items.map((item) => item.id) };
  }
  return { page: last.page + 1, source: last.source };
}

const v1Fallback = { timeoutMs: READ_TIMEOUT_MS.v1Fallback };
const webFallback = { timeoutMs: READ_TIMEOUT_MS.webFallback };

async function topicList(
  cursor: ReadPage,
  primary: (page: number) => Promise<PaginatedResult<TopicSummary>>,
  first: ((options?: { timeoutMs?: number }) => Promise<TopicSummary[]>) | null,
  html: (page: number, options?: { timeoutMs?: number }) => Promise<PaginatedResult<TopicSummary>>,
  latest = false,
  hadTopics = false,
): Promise<PaginatedResult<TopicSummary>> {
  if (typeof cursor !== 'number') {
    if (cursor.source === 'v2') return primary(cursor.page);
    const result = await html(cursor.page);
    if (cursor.seen) {
      const seen = new Set(cursor.seen);
      const items = result.items.filter((item) => !seen.has(item.id));
      if (!items.length && result.hasMore) return html(cursor.page + 1);
      return { ...result, items };
    }
    return result;
  }
  if (cursor > 1) return hasApiToken() ? primary(cursor) : html(cursor);
  const tokenMode = hasApiToken();
  return publicRead(
    async () => {
      const result = await primary(1);
      if (!result.items.length && hadTopics)
        throw new V2exApiError('节点未返回已有主题', 502, 'API_ERROR');
      return result;
    },
    async () => {
      if (first) {
        try {
          const items = await first(tokenMode ? v1Fallback : undefined);
          if (items.length || !tokenMode)
            return {
              items,
              page: 1,
              hasMore: latest ? items.length > 0 : items.length >= 10,
              source: 'v1',
            };
        } catch (error) {
          if (!tokenMode || (!canFallbackRead(error) && !(error instanceof SyntaxError))) throw error;
        }
      }
      const result = await html(1, tokenMode ? webFallback : undefined);
      if (!result.items.length && (tokenMode || hadTopics))
        throw new V2exApiError('备用接口未返回主题，请稍后重试', 502, 'API_ERROR');
      return result;
    },
    latest,
  );
}

export type AllNodesListOptions = Pick<LoadAllNodesOptions, 'force' | 'onRevalidated'>;

export const nodes = {
  list(options?: AllNodesListOptions): Promise<NodeSummary[]> {
    return loadAllNodesWithCache(() => v1.nodes.list(), options);
  },

  get(nodeName: string): Promise<NodeSummary> {
    return publicRead(
      () => v2.nodes.get(nodeName),
      () => v1.nodes.get(nodeName, hasApiToken() ? v1Fallback : undefined),
    );
  },

  async topics(
    nodeName: string,
    page: ReadPage = 1,
    hadTopics = false,
  ): Promise<PaginatedResult<TopicSummary>> {
    const result = await topicList(
      page,
      (p) => v2.nodes.topics(nodeName, p),
      null,
      (p, opts) => web.topics.byNode(nodeName, p, opts),
      false,
      hadTopics,
    );
    if (page === 1 && result.items.length) void syncNodeTopicsToWidget(nodeName, result.items);
    return result;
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
    onceOverride?: string,
  ): Promise<boolean> {
    if (!hasWebSession()) {
      throw new V2exApiError('关注节点需要先完成 V2EX 网页登录', 401, 'UNAUTHORIZED');
    }
    return web.nodes.toggleFavorite(nodeName, currentlyFavorite, nodeId, onceOverride);
  },
} as const;

/**
 * 合并官方 API v1 今日热议与网页 `/?tab=hot` 列表：
 * - 优先保留 API 顺序与正文/节点等完整字段，避免列表顶部跳动；
 * - 对同 ID 主题以网页数据补充回复数、最后回复人、Pro 标识与缺失字段；
 * - 将网页端多出的最热主题按原顺序追加到末尾并去重。
 */
export function mergeHotTopics(apiItems: TopicSummary[], webItems: TopicSummary[]): TopicSummary[] {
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
      ...(apiItem.isPinned || webItem.isPinned ? { isPinned: true } : {}),
      member: apiItem.member
        ? {
            ...apiItem.member,
            id: apiItem.member.id ?? webItem.member?.id,
            avatar: apiItem.member.avatar ?? webItem.member?.avatar,
            isPro: Boolean(apiItem.member.isPro || webItem.member?.isPro) || undefined,
            proTier: apiItem.member.proTier ?? webItem.member?.proTier,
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
  /** 获取今日热议主题（优先 V2Pal /api/hot/daily，失败自动回退 V2EX 官方 API v1） */
  async hot(): Promise<PaginatedResult<TopicSummary>> {
    let items: TopicSummary[] | null = null;
    if (hasV2palHost()) {
      try {
        const dailyItems = await v2pal.hot.daily();
        if (dailyItems.length > 0) {
          items = dailyItems;
        }
      } catch {
        // 请求失败或超时自动回退官方 API v1
      }
    }
    if (!items) {
      items = await v1.topics.hot({ force: true });
    }
    if (items.length > 0) {
      syncHotTopicsToWidget(items);
      void recordSeenHotTopics(items);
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

  /** 获取网页端标签主题列表（HTML /tag/:tagName，无分页） */
  async byTag(tagName: string): Promise<PaginatedResult<TopicSummary>> {
    return web.topics.byTag(tagName);
  },

  /** 获取主题标签列表（Web HTML 解析，复用缓存/在途请求） */
  async tags(topicId: number): Promise<string[]> {
    return web.topics.tags(topicId);
  },

  /** 获取最新主题（API v2 -> API v1 首页 / Web 翻页） */
  async latest(page: ReadPage = 1): Promise<PaginatedResult<TopicSummary>> {
    const result = await topicList(
      page,
      v2.topics.latest,
      v1.topics.latest,
      web.topics.recent,
      true,
    );
    if (page === 1 && result.items.length) syncLatestTopicsToWidget(result.items);
    return result;
  },

  /** 按 feedKey 获取首页信息流（'latest' | 'hot' | 'tab:<tabName>' | 'node:<nodeName>'） */
  feed(
    feedKey: string,
    page: ReadPage = 1,
    hadTopics = false,
  ): Promise<PaginatedResult<TopicSummary>> {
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
    return nodes.topics(nodeName, page, hadTopics);
  },

  /** 获取主题详情（API v2 -> API v1 -> Web HTML 兜底） */
  get(topicId: number): Promise<TopicDetail> {
    const tokenMode = hasApiToken();
    return publicRead(
      async () => {
        try {
          return await v2.topics.get(topicId);
        } catch (error) {
          if (error instanceof V2exApiError && error.code === 'API_ERROR' && error.status === 200) {
            throw new V2exApiError(error.message, 404, 'API_ERROR');
          }
          throw error;
        }
      },
      async () => {
        try {
          return await v1.topics.get(topicId, tokenMode ? v1Fallback : undefined);
        } catch (error) {
          const canTryWeb =
            error instanceof SyntaxError ||
            canFallbackRead(error) ||
            (error instanceof V2exApiError && error.status === 404);
          if (!canTryWeb) {
            throw error;
          }
          return web.topics.get(topicId, tokenMode ? webFallback : undefined);
        }
      },
      true,
    );
  },

  async replies(
    topicId: number,
    page: ReadPage = 1,
    expectReplies = () => false,
  ): Promise<PaginatedResult<Reply>> {
    if (typeof page !== 'number') {
      return page.source === 'web'
        ? web.topics.replies(topicId, page.page)
        : v2.topics.replies(topicId, page.page);
    }

    const webSessionActive = hasWebSession();
    if (page > 1) {
      return webSessionActive || !hasApiToken()
        ? web.topics.replies(topicId, page)
        : v2.topics.replies(topicId, page);
    }

    let webFailure: unknown;
    if (webSessionActive) {
      try {
        const result = await web.topics.replies(topicId, 1);
        if (result.items.length || !expectReplies()) {
          return result;
        }
        webFailure = new V2exApiError('网页未返回已有回复', 502, 'API_ERROR');
      } catch (error) {
        if (error instanceof V2exApiError && error.status === 404) {
          throw error;
        }
        webFailure = error;
      }
    }

    const tokenMode = hasApiToken();
    return publicRead(
      async () => {
        const result = await v2.topics.replies(topicId, 1);
        if (!result.items.length && expectReplies())
          throw new V2exApiError('未返回已有回复', 502, 'API_ERROR');
        return result;
      },
      async () => {
        let items: Reply[] | undefined;
        try {
          items = await v1.replies.list(topicId, tokenMode ? v1Fallback : { timeoutMs: 4_500 });
        } catch (error) {
          if (!tokenMode && webFailure) {
            throw webFailure;
          }
          if (!canFallbackRead(error) && !(error instanceof SyntaxError)) throw error;
        }
        if (items && (items.length || (!webSessionActive && !expectReplies()))) {
          return { items, page: 1, hasMore: false, source: 'v1' };
        }
        if (webSessionActive) {
          if (webFailure) throw webFailure;
          throw new V2exApiError('备用接口未返回已有回复，请稍后重试', 502, 'API_ERROR');
        }
        const result = await web.topics.replies(topicId, 1, tokenMode ? webFallback : undefined);
        if (expectReplies() && !result.items.length)
          throw new V2exApiError('备用接口未返回已有回复，请稍后重试', 502, 'API_ERROR');
        return result;
      },
    );
  },

  /** 发表主题回复（网页登录优先以支持楼中楼父回复关联；未网页登录或未携带父回复且确定未被受理时降级 API v2） */
  async reply(
    topicId: number,
    content: string,
    options?: { parentReplyId?: number; replyParentFieldName?: string },
  ): Promise<Reply> {
    if (hasWebSession()) {
      try {
        return await web.topics.reply(topicId, content, options);
      } catch (err) {
        const canFallbackToV2 =
          !options?.parentReplyId &&
          hasApiToken() &&
          err instanceof V2exApiError &&
          (err.code === 'UNAUTHORIZED' || err.status === 401 || err.status === 403);
        if (canFallbackToV2) {
          return v2.topics.reply(topicId, content);
        }
        throw err;
      }
    }

    if (hasApiToken()) {
      return v2.topics.reply(topicId, content);
    }

    throw new V2exApiError('请先登录后再发表回复', 401, 'UNAUTHORIZED');
  },

  /** 发布新主题（仅支持 Web 会话，官方 API 暂未开放） */
  create(params: CreateTopicParams): Promise<CreateTopicResult> {
    if (hasWebSession()) {
      return web.topics.create(params);
    }
    throw new V2exApiError('发帖需要使用 V2EX 网页登录，请先完成网页登录', 401, 'UNAUTHORIZED');
  },

  /** 为自己的主题添加附言（仅支持 Web 会话，官方 API 暂未开放） */
  append(topicId: number, params: AppendTopicParams): Promise<AppendTopicResult> {
    if (hasWebSession()) {
      return web.topics.append(topicId, params);
    }
    throw new V2exApiError('添加附言需要使用 V2EX 网页登录，请先完成网页登录', 401, 'UNAUTHORIZED');
  },

  /** PRO 会员将自己的主题放到首页（仅支持 Web 会话，官方 API 暂未开放） */
  boost(topicId: number, onceOverride?: string): Promise<BoostTopicResult> {
    if (hasWebSession()) {
      return web.topics.boost(topicId, onceOverride);
    }
    throw new V2exApiError('放到首页需要使用 V2EX 网页登录，请先完成网页登录', 401, 'UNAUTHORIZED');
  },

  /** 将自己发布的主题下沉 10 天（仅支持 Web 会话，官方 API 暂未开放） */
  fade(topicId: number, onceOverride?: string): Promise<FadeTopicResult> {
    if (hasWebSession()) {
      return web.topics.fade(topicId, onceOverride);
    }
    throw new V2exApiError('下沉主题需要使用 V2EX 网页登录，请先完成网页登录', 401, 'UNAUTHORIZED');
  },

  /** PRO 会员将自己的主题置顶 1 小时（仅支持 Web 会话，官方 API 暂未开放） */
  sticky(topicId: number, onceOverride?: string): Promise<StickyTopicResult> {
    if (hasWebSession()) {
      return web.topics.sticky(topicId, onceOverride);
    }
    throw new V2exApiError('置顶主题需要使用 V2EX 网页登录，请先完成网页登录', 401, 'UNAUTHORIZED');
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

  /** 获取用户发布的主题（网页登录优先统一走 Web 分页，未网页登录或临时降级走 API v1 并由 Web p=1 去重续接） */
  async topics(username: string, page: ReadPage = 1): Promise<PaginatedResult<TopicSummary>> {
    if (typeof page !== 'number') {
      const result = await web.topics.byUsername(username, page.page);
      if (page.seen) {
        const seen = new Set(page.seen);
        const items = result.items.filter((item) => !seen.has(item.id));
        if (!items.length && result.hasMore) {
          return web.topics.byUsername(username, page.page + 1);
        }
        return { ...result, items };
      }
      return result;
    }

    if (page > 1) {
      return web.topics.byUsername(username, page);
    }

    if (hasWebSession()) {
      try {
        return await web.topics.byUsername(username, 1);
      } catch (error) {
        const canFallbackToV1 =
          canFallbackRead(error) ||
          error instanceof SyntaxError ||
          (error instanceof V2exApiError && error.status === 403);
        if (!canFallbackToV1) {
          throw error;
        }
      }
    }

    const items = await v1.topics.byUsername(username);
    return {
      items,
      page: 1,
      hasMore: items.length >= 10,
      source: 'v1',
    };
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

  /** 获取指定用户主页补充信息（今日活跃度排名与公开余额，Web HTML 公开解析） */
  profileMeta(username: string): Promise<MemberWebProfileMeta> {
    return web.members.profileMeta(username);
  },

  /** 获取当前登录账号的屏蔽用户与忽略主题 ID 列表（仅 Web 会话） */
  blacklist(options?: { force?: boolean }): Promise<WebBlacklistSnapshot> {
    if (hasWebSession()) {
      return web.members.blacklist(options);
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
    onceOverride?: string,
  ): Promise<boolean> {
    if (hasWebSession()) {
      return web.members.toggleFollow(username, currentlyFollowing, memberIdOverride, onceOverride);
    }
    throw new V2exApiError('关注用户需要使用 V2EX 网页登录，请先完成网页登录', 401, 'UNAUTHORIZED');
  },

  /** 获取当前登录用户的金/银/铜币余额（仅 Web 会话） */
  balance(options?: { force?: boolean }): Promise<BalanceInfo | null> {
    if (hasWebSession()) {
      return web.members.balance(options);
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

export const settings = {
  /** 获取当前网页账号的 V2EX 楼中楼样式设置（仅 Web 会话） */
  getReplyThreadStyle(): Promise<ReplyThreadSettingsInfo> {
    if (hasWebSession()) {
      return web.settings.getReplyThreadStyle();
    }
    throw new V2exApiError('读取楼中楼设置需要先完成 V2EX 网页登录', 401, 'UNAUTHORIZED');
  },

  /** 切换并保存 V2EX 网页账号的楼中楼样式设置（仅 Web 会话） */
  setReplyThreadStyle(style: ReplyThreadStyle): Promise<ReplyThreadStyle> {
    if (hasWebSession()) {
      return web.settings.setReplyThreadStyle(style);
    }
    throw new V2exApiError('同步楼中楼设置需要先完成 V2EX 网页登录', 401, 'UNAUTHORIZED');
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
  settings,
  v1,
  v2,
  web,
} as const;
