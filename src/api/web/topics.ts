import {
  getWebSession,
  hasWebSession,
  requestWeb,
  requestWebWithMeta,
  V2exApiError,
} from '@/api/client';
import { parseTopicPageAsync, parseWebTopicsAsync } from '@/api/nativeHtmlParser';
import {
  parseAppendTopicFormHtml,
  parseBoostHrefFromTopicHtml,
  parseCanAppendFromTopicHtml,
  parseCanBoostFromTopicHtml,
  parseCanFadeFromTopicHtml,
  parseCanStickyFromTopicHtml,
  parseFadeHrefFromTopicHtml,
  parseMessageFromHtml,
  parseNodeTitleFromHtml,
  parseNodeTopicPublishedTimes,
  parseOnceFromHtml,
  parseProblemFromHtml,
  parseStickyHrefFromTopicHtml,
  parseTopicDetailHtml,
  parseTopicRepliesHtml,
  parseTopicSupplementsHtml,
  parseTopicTagsFromHtml,
  parseWebUserFromHtml,
} from '@/api/parsers';
import type { PaginatedResult, Reply, TopicDetail, TopicSummary } from '@/api/types';
import {
  AUTH_REQUIRED_SECTION_TABS,
  assertActionOnce,
  assertNotCloudflare,
  assertWebLoggedIn,
  captureWebPageMeta,
  extractCreatedTopicId,
  extractSubmittedReplyFromHtml,
  fetchTopicAnyPageHtml,
  fetchTopicPage1Html,
  fetchTopicPageHtml,
  invalidateSessionOnce,
  invalidateTopicPageCache,
  isCloudflareChallenge,
  isNonRetryableThankError,
  isRecoverableAuthGateHtml,
  isSignedInHtml,
  isSigninPageHtml,
  isTwoFactorPage,
  parseAjaxSuccessJson,
  recordSessionOnce,
  requestSignedInWeb,
  resolveSessionOnce,
  setLastTopicReplySubmission,
  setTopicPageCache,
  syncWebSessionHealthFromHtml,
  throwWebExpired,
  topicPageCache,
  topicReplyParentFieldCache,
  trackSignedInMetaRequest,
  withWebMutationLock,
} from '@/api/web/runtime';
import type {
  AppendTopicParams,
  AppendTopicResult,
  BoostTopicResult,
  CreateTopicParams,
  CreateTopicResult,
  FadeTopicResult,
  StickyTopicResult,
  TopicActionState,
} from '@/api/web/types';

export const webTopics = {
  /** GET /?tab=:tab 网页端首页板块主题列表（tech / creative / play / apple / jobs / deals / city / hot / all / r2 / nodes / members） */
  async tab(tab: string): Promise<PaginatedResult<TopicSummary>> {
    const normalizedTab = tab.trim();
    const requiresAuth = AUTH_REQUIRED_SECTION_TABS.has(normalizedTab);
    if (requiresAuth && !hasWebSession()) {
      throw new V2exApiError('查看该板块需要先完成 V2EX 网页登录', 401, 'UNAUTHORIZED');
    }
    const tabPath = `/?tab=${encodeURIComponent(normalizedTab)}`;
    const task = (async () => {
      const html = requiresAuth ? await requestSignedInWeb(tabPath) : await requestWeb(tabPath);
      assertNotCloudflare(html);
      if (requiresAuth) {
        assertWebLoggedIn(html);
      }
      captureWebPageMeta(html, { detectPassiveExpiry: !requiresAuth });
      const parsed = await parseWebTopicsAsync(html, 1);
      return {
        ...parsed,
        hasMore: false,
      };
    })();
    return hasWebSession() ? trackSignedInMetaRequest(task) : task;
  },

  /** GET /?tab=hot 网页端「最热」标签页主题列表 */
  async hot(): Promise<PaginatedResult<TopicSummary>> {
    return webTopics.tab('hot');
  },

  /** GET /?tab=all 网页端「全部」标签页主题列表 */
  async all(): Promise<PaginatedResult<TopicSummary>> {
    return webTopics.tab('all');
  },

  /** GET /recent?p=:page */
  async recent(page = 1, options?: { timeoutMs?: number }): Promise<PaginatedResult<TopicSummary>> {
    const task = (async () => {
      const html = await requestWeb(`/recent?p=${page}`, options);
      captureWebPageMeta(html, { detectPassiveExpiry: true });
      return parseWebTopicsAsync(html, page);
    })();
    return page === 1 && hasWebSession() ? trackSignedInMetaRequest(task) : task;
  },

  /** GET /tag/:tagName 网页 HTML 解析标签主题列表（无分页） */
  async byTag(
    tagName: string,
    options?: { timeoutMs?: number },
  ): Promise<PaginatedResult<TopicSummary>> {
    const normalizedTag = tagName.trim();
    if (!normalizedTag) {
      return {
        items: [],
        page: 1,
        hasMore: false,
        source: 'web',
      };
    }
    const task = (async () => {
      const html = await requestWeb(`/tag/${encodeURIComponent(normalizedTag)}`, options);
      assertNotCloudflare(html);
      captureWebPageMeta(html, { detectPassiveExpiry: true });
      const result = await parseWebTopicsAsync(html, 1);
      if (
        result.items.length === 0 &&
        (isTwoFactorPage(html) || /\baction=["']\/signin(?:[?"'#]|$)/i.test(html))
      ) {
        throw new V2exApiError('查看该标签主题列表需要先登录 V2EX', 401, 'UNAUTHORIZED');
      }
      return {
        ...result,
        page: 1,
        hasMore: false,
      };
    })();
    return hasWebSession() ? trackSignedInMetaRequest(task) : task;
  },

  /** GET /t/:topicId 解析主题标签列表（公开/登录态均可，优先复用已缓存或正在进行的主题页请求） */
  async tags(topicId: number): Promise<string[]> {
    try {
      const { html } = await fetchTopicAnyPageHtml(topicId);
      if (isCloudflareChallenge(html) || isTwoFactorPage(html) || isSigninPageHtml(html)) {
        return [];
      }
      return parseTopicTagsFromHtml(html);
    } catch {
      return [];
    }
  },

  /** GET /go/:nodeName?p=:page */
  async byNode(
    nodeName: string,
    page = 1,
    options?: { timeoutMs?: number },
  ): Promise<PaginatedResult<TopicSummary>> {
    const task = (async () => {
      const html = await requestWeb(`/go/${encodeURIComponent(nodeName)}?p=${page}`, options);
      assertNotCloudflare(html);
      captureWebPageMeta(html, { detectPassiveExpiry: true });
      const nodeTitle = parseNodeTitleFromHtml(html);
      const result = await parseWebTopicsAsync(html, page, { name: nodeName, title: nodeTitle });
      if (
        result.items.length === 0 &&
        (isTwoFactorPage(html) || /\baction=["']\/signin(?:[?"'#]|$)/i.test(html))
      ) {
        throw new V2exApiError('查看该节点主题列表需要先登录 V2EX', 401, 'UNAUTHORIZED');
      }
      const published = parseNodeTopicPublishedTimes(html);
      for (const topic of result.items) {
        topic.created = published.get(topic.id) ?? topic.created;
      }
      return result;
    })();
    return page === 1 && hasWebSession() ? trackSignedInMetaRequest(task) : task;
  },

  /** GET /member/:username/topics?p=:page */
  async byUsername(username: string, page = 1): Promise<PaginatedResult<TopicSummary>> {
    const path = `/member/${encodeURIComponent(username)}/topics?p=${page}`;
    const signedIn = hasWebSession();
    const html = signedIn ? await requestSignedInWeb(path) : await requestWeb(path);
    assertNotCloudflare(html);
    if (signedIn) {
      assertWebLoggedIn(html);
    } else if (isTwoFactorPage(html)) {
      throw new V2exApiError('查看该用户主题列表需要完成两步验证', 401, 'UNAUTHORIZED');
    } else if (isSigninPageHtml(html)) {
      throw new V2exApiError('查看该用户主题列表需要先登录 V2EX', 401, 'UNAUTHORIZED');
    }
    captureWebPageMeta(html, { detectPassiveExpiry: !signedIn });
    return parseWebTopicsAsync(html, page);
  },

  /** GET /t/:topicId 网页 HTML 解析主题详情 */
  async get(topicId: number, options?: { timeoutMs?: number }): Promise<TopicDetail> {
    let html: string;
    try {
      html = await fetchTopicPage1Html(topicId, options);
    } catch (err) {
      if (err instanceof V2exApiError && err.status === 404) {
        throw new V2exApiError('未找到该主题', 404, 'API_ERROR');
      }
      throw err;
    }

    assertNotCloudflare(html, '网页请求触发了 Cloudflare 验证，请稍后重试或配置 API Token');
    if (isTwoFactorPage(html)) {
      if (hasWebSession()) {
        throwWebExpired('当前网页会话尚未完成两步验证，请前往「网页登录」完成两步验证');
      }
      throw new V2exApiError('查看该主题需要完成两步验证', 401, 'UNAUTHORIZED');
    }
    if (isSigninPageHtml(html)) {
      if (hasWebSession()) {
        throwWebExpired('网页登录态已过期，请重新登录');
      }
      throw new V2exApiError('查看该主题需要登录 V2EX', 401, 'UNAUTHORIZED');
    }

    syncWebSessionHealthFromHtml(html);
    const bundle = await parseTopicPageAsync(html, topicId, 1);
    captureWebPageMeta(html, {
      blacklist: bundle.blacklist,
      once: bundle.actionState.once,
      skipBalance: true,
    });
    if (bundle.replies.replyParentFieldName) {
      topicReplyParentFieldCache.set(topicId, {
        fieldName: bundle.replies.replyParentFieldName,
        sessionRef: getWebSession(),
      });
    }

    if (!bundle.detail) {
      throw new V2exApiError('未找到该主题', 404, 'API_ERROR');
    }
    return bundle.detail;
  },

  /** POST /new/:nodeName 发布新主题 */
  async create({
    title,
    content,
    nodeName,
    syntax = 'markdown',
  }: CreateTopicParams): Promise<CreateTopicResult> {
    const writeHtml = await requestSignedInWeb(`/new/${encodeURIComponent(nodeName)}`);
    assertNotCloudflare(writeHtml);
    assertWebLoggedIn(writeHtml);

    const once = parseOnceFromHtml(writeHtml);
    assertActionOnce(writeHtml, once, '当前节点暂无法发帖或未能获取发帖凭证');

    const { html: resHtml, finalUrl } = await requestWebWithMeta(
      `/new/${encodeURIComponent(nodeName)}`,
      {
        method: 'POST',
        formBody: {
          title: title.trim(),
          content: content.trim(),
          syntax: syntax === 'markdown' ? '1' : '0',
          once,
        },
        refererPath: `/new/${encodeURIComponent(nodeName)}`,
      },
    );

    assertNotCloudflare(resHtml);
    assertWebLoggedIn(resHtml);

    const problem = parseProblemFromHtml(resHtml);
    if (problem) {
      throw new V2exApiError(problem, 400, 'API_ERROR');
    }

    const topicId = extractCreatedTopicId(finalUrl, resHtml);
    const topic = topicId ? (parseTopicDetailHtml(resHtml, topicId) ?? undefined) : undefined;

    return { topicId, topic };
  },

  /** GET + POST /append/topic/:topicId 为自己的主题添加附言 */
  async append(
    topicId: number,
    { content, syntax = 'markdown' }: AppendTopicParams,
  ): Promise<AppendTopicResult> {
    return withWebMutationLock(async () => {
      const trimmed = content.trim();
      if (!trimmed) {
        throw new V2exApiError('请输入附言内容', 400, 'API_ERROR');
      }

      const sessionRef = getWebSession();
      const appendPath = `/append/topic/${topicId}`;
      const pageHtml = await requestSignedInWeb(appendPath, {
        refererPath: `/t/${topicId}`,
      });
      assertNotCloudflare(pageHtml);
      assertWebLoggedIn(pageHtml);

      const parsedForm = parseAppendTopicFormHtml(pageHtml, topicId);
      if (!parsedForm.hasForm) {
        throw new V2exApiError(
          parsedForm.problem ||
            parsedForm.message ||
            '当前主题暂不可添加附言（可能非主题作者、已达附言上限或仍在冷却期内）',
          400,
          'API_ERROR',
        );
      }

      assertActionOnce(pageHtml, parsedForm.once, '无法获取附言操作凭证，请刷新后重试');

      const formBody: Record<string, string> = {
        content: trimmed,
        once: parsedForm.once,
      };
      if (parsedForm.syntaxFieldMode === 'numeric') {
        formBody.syntax = syntax === 'markdown' ? '1' : '0';
      } else if (parsedForm.syntaxFieldMode === 'named') {
        formBody.syntax = syntax === 'markdown' ? 'markdown' : 'default';
      }

      const resHtml = await requestWeb(appendPath, {
        method: 'POST',
        formBody,
        refererPath: appendPath,
      });

      assertNotCloudflare(resHtml);
      assertWebLoggedIn(resHtml);

      const problem = parseProblemFromHtml(resHtml);
      if (problem) {
        invalidateSessionOnce();
        throw new V2exApiError(problem, 400, 'API_ERROR');
      }

      const resForm = parseAppendTopicFormHtml(resHtml, topicId);
      if (resForm.hasForm) {
        invalidateSessionOnce();
        throw new V2exApiError(
          resForm.problem || resForm.message || '添加附言未生效，请检查内容后重试',
          400,
          'API_ERROR',
        );
      }

      setTopicPageCache(topicId, {
        html: resHtml,
        fetchedAt: Date.now(),
        sessionRef,
      });
      const meta = captureWebPageMeta(resHtml);
      if (!meta.once) {
        invalidateSessionOnce();
      }
      return {
        supplements: parseTopicSupplementsHtml(resHtml),
        canAppend: parseCanAppendFromTopicHtml(resHtml, topicId),
      };
    });
  },

  /** GET /t/:topicId/boost?once=:once PRO 会员将自己的主题放到首页 */
  async boost(topicId: number, onceOverride?: string): Promise<BoostTopicResult> {
    const { canActAgain, message } = await runTopicOnceGetAction(topicId, {
      actionPath: `/t/${topicId}/boost`,
      onceOverride,
      parseHref: parseBoostHrefFromTopicHtml,
      parseCanAct: parseCanBoostFromTopicHtml,
      missingOnceMessage: '无法获取放到首页操作凭证，请刷新后重试',
      ineffectiveMessage: '放到首页未生效，请刷新后重试',
    });
    return { canBoost: canActAgain, message };
  },

  /** GET /fade/topic/:topicId?once=:once 将自己发布的主题下沉 10 天 */
  async fade(topicId: number, onceOverride?: string): Promise<FadeTopicResult> {
    const { canActAgain, message } = await runTopicOnceGetAction(topicId, {
      actionPath: `/fade/topic/${topicId}`,
      onceOverride,
      parseHref: parseFadeHrefFromTopicHtml,
      parseCanAct: parseCanFadeFromTopicHtml,
      missingOnceMessage: '无法获取下沉操作凭证，请刷新后重试',
      ineffectiveMessage: '下沉操作未生效，请刷新后重试',
    });
    return { canFade: canActAgain, message };
  },

  /** GET /sticky_1hr/topic/:topicId?once=:once PRO 会员将自己的主题置顶 1 小时 */
  async sticky(topicId: number, onceOverride?: string): Promise<StickyTopicResult> {
    const { canActAgain, message } = await runTopicOnceGetAction(topicId, {
      actionPath: `/sticky_1hr/topic/${topicId}`,
      onceOverride,
      parseHref: parseStickyHrefFromTopicHtml,
      parseCanAct: parseCanStickyFromTopicHtml,
      missingOnceMessage: '无法获取置顶操作凭证，请刷新后重试',
      ineffectiveMessage: '置顶操作未生效，请刷新后重试',
    });
    return { canSticky: canActAgain, message };
  },

  /** GET /t/:topicId?p=:page 网页 HTML 解析主题回复列表 */
  async replies(
    topicId: number,
    page = 1,
    options?: { timeoutMs?: number; bypassCache?: boolean },
  ): Promise<PaginatedResult<Reply>> {
    const html = await fetchTopicPageHtml(topicId, page, options);
    if (
      html.includes('cf-browser-verification') ||
      html.includes('challenge-platform') ||
      /<title>\s*Just a moment/i.test(html)
    ) {
      throw new V2exApiError(
        '网页请求触发了 Cloudflare 验证，请稍后重试或配置 API Token',
        403,
        'API_ERROR',
      );
    }
    if (isTwoFactorPage(html)) {
      if (hasWebSession()) {
        throwWebExpired('当前网页会话尚未完成两步验证，请前往「网页登录」完成两步验证');
      }
      throw new V2exApiError('查看该主题需要完成两步验证', 401, 'UNAUTHORIZED');
    }
    if (isSigninPageHtml(html)) {
      if (hasWebSession()) {
        throwWebExpired('网页登录态已过期，请重新登录');
      }
      throw new V2exApiError('查看该主题需要登录 V2EX', 401, 'UNAUTHORIZED');
    }
    const bundle = await parseTopicPageAsync(html, topicId, page);
    captureWebPageMeta(html, {
      blacklist: bundle.blacklist,
      once: bundle.actionState.once,
      skipBalance: true,
    });
    if (bundle.replies.replyParentFieldName) {
      topicReplyParentFieldCache.set(topicId, {
        fieldName: bundle.replies.replyParentFieldName,
        sessionRef: getWebSession(),
      });
    }
    return bundle.replies;
  },

  /** POST /t/:topicId 发表主题回复（支持 parentReplyId 关联官方楼中楼） */
  async reply(
    topicId: number,
    content: string,
    options?: { parentReplyId?: number; replyParentFieldName?: string },
  ): Promise<Reply> {
    return withWebMutationLock(async () => {
      const sessionRef = getWebSession();
      const hasParentReply = Boolean(
        options?.parentReplyId &&
        Number.isSafeInteger(options.parentReplyId) &&
        options.parentReplyId > 0,
      );

      const fetchFreshReplyMeta = async (): Promise<{
        once: string;
        parentFieldName: string;
      }> => {
        let topicHtml = await fetchTopicPage1Html(topicId, {
          bypassCache: true,
          requireSignedIn: true,
        });
        if (
          hasWebSession() &&
          !isCloudflareChallenge(topicHtml) &&
          !isTwoFactorPage(topicHtml) &&
          !isSignedInHtml(topicHtml) &&
          !isSigninPageHtml(topicHtml) &&
          !parseOnceFromHtml(topicHtml)
        ) {
          invalidateTopicPageCache(topicId);
          topicHtml = await fetchTopicPage1Html(topicId, {
            bypassCache: true,
            requireSignedIn: true,
          });
        }
        assertNotCloudflare(topicHtml);
        assertWebLoggedIn(topicHtml);
        captureWebPageMeta(topicHtml);

        const freshOnce = parseOnceFromHtml(topicHtml);
        assertActionOnce(topicHtml, freshOnce, '当前主题暂无法回复或未能获取回复凭证');

        let parentFieldName = 'parent_id';
        if (hasParentReply) {
          const parsedMeta = parseTopicRepliesHtml(topicHtml, 1);
          parentFieldName = parsedMeta.replyParentFieldName || 'parent_id';
          if (parsedMeta.replyParentFieldName) {
            topicReplyParentFieldCache.set(topicId, {
              fieldName: parsedMeta.replyParentFieldName,
              sessionRef,
            });
          }
        }
        return { once: freshOnce, parentFieldName };
      };

      const cachedParentEntry = topicReplyParentFieldCache.get(topicId);
      const cachedParentField =
        options?.replyParentFieldName ||
        (cachedParentEntry?.sessionRef === sessionRef ? cachedParentEntry.fieldName : undefined);

      const candidateOnce = resolveSessionOnce();
      const canUseFastPath =
        Boolean(candidateOnce) && (!hasParentReply || Boolean(cachedParentField));

      const buildFormBody = (
        onceValue: string,
        parentFieldName: string,
      ): Record<string, string> => {
        const formBody: Record<string, string> = {
          content,
          once: onceValue,
        };
        if (hasParentReply && options?.parentReplyId) {
          formBody[parentFieldName] = String(options.parentReplyId);
        }
        return formBody;
      };

      const submitPost = async (
        onceValue: string,
        parentFieldName: string,
        allowUnauthenticatedRecovery = false,
      ) => {
        invalidateTopicPageCache(topicId);
        const { html: resHtml, finalUrl } = await requestWebWithMeta(`/t/${topicId}`, {
          method: 'POST',
          formBody: buildFormBody(onceValue, parentFieldName),
          refererPath: `/t/${topicId}`,
        });
        assertNotCloudflare(resHtml);
        if (!allowUnauthenticatedRecovery || !isRecoverableAuthGateHtml(resHtml)) {
          assertWebLoggedIn(resHtml);
        }
        return { resHtml, finalUrl };
      };

      let postResult: { resHtml: string; finalUrl: string };
      if (canUseFastPath && candidateOnce) {
        postResult = await submitPost(candidateOnce, cachedParentField || 'parent_id', true);
        if (isRecoverableAuthGateHtml(postResult.resHtml)) {
          invalidateSessionOnce();
          const freshMeta = await fetchFreshReplyMeta();
          postResult = await submitPost(freshMeta.once, freshMeta.parentFieldName, false);
        } else {
          const problem = parseProblemFromHtml(postResult.resHtml);
          if (
            problem &&
            /(?:once|csrf|会话已过期|页面已过期|请求已过期|验证失效|凭证失效|expired)/i.test(
              problem,
            ) &&
            !/重复/i.test(problem)
          ) {
            const freshMeta = await fetchFreshReplyMeta();
            postResult = await submitPost(freshMeta.once, freshMeta.parentFieldName, false);
          }
        }
      } else {
        const freshMeta = await fetchFreshReplyMeta();
        postResult = await submitPost(freshMeta.once, freshMeta.parentFieldName, false);
      }

      const { resHtml, finalUrl } = postResult;
      const replyProblem = parseProblemFromHtml(resHtml);
      if (replyProblem) {
        invalidateSessionOnce();
        throw new V2exApiError(replyProblem, 400, 'API_ERROR');
      }

      let targetPage = 1;
      try {
        const pRaw = new URL(finalUrl).searchParams.get('p');
        const parsedP = pRaw ? Number(pRaw) : NaN;
        if (Number.isInteger(parsedP) && parsedP > 0) {
          targetPage = parsedP;
        }
      } catch {
        targetPage = 1;
      }

      const bundle = await parseTopicPageAsync(resHtml, topicId, targetPage);
      const meta = captureWebPageMeta(resHtml, {
        blacklist: bundle.blacklist,
        once: bundle.actionState.once,
      });
      if (!meta.once) {
        invalidateSessionOnce();
      }
      if (bundle.replies.replyParentFieldName) {
        topicReplyParentFieldCache.set(topicId, {
          fieldName: bundle.replies.replyParentFieldName,
          sessionRef,
        });
      }

      if (targetPage === 1) {
        setTopicPageCache(topicId, {
          html: resHtml,
          fetchedAt: Date.now(),
          sessionRef,
        });
      } else {
        topicPageCache.delete(topicId);
      }

      setLastTopicReplySubmission({
        topicId,
        page: targetPage,
        bundle,
        sessionRef,
        at: Date.now(),
      });

      const session = getWebSession();
      const pageUser = parseWebUserFromHtml(resHtml);
      const targetUsername = (session?.username || pageUser.username || '').trim().toLowerCase();
      const fallbackAvatar = session?.avatar || pageUser.avatar;

      const matched = extractSubmittedReplyFromHtml(
        bundle.replies.items,
        content,
        targetUsername,
        fallbackAvatar,
      );
      if (matched) {
        return matched;
      }

      let maxFloor = 0;
      for (const item of bundle.replies.items) {
        if (item.floor && item.floor > maxFloor) {
          maxFloor = item.floor;
        }
      }
      return {
        id: Date.now(),
        content,
        created: Math.floor(Date.now() / 1000),
        floor: maxFloor ? maxFloor + 1 : undefined,
        parentId: options?.parentReplyId,
        member: {
          username: session?.username || pageUser.username || '我',
          avatar: fallbackAvatar,
        },
      };
    });
  },

  /** GET /t/:topicId 解析主题附言、收藏和感谢状态（优先复用当前任意页缓存/在途请求） */
  async actionState(topicId: number): Promise<TopicActionState> {
    const { html, page } = await fetchTopicAnyPageHtml(topicId);
    const bundle = await parseTopicPageAsync(html, topicId, page);
    captureWebPageMeta(html, {
      blacklist: bundle.blacklist,
      once: bundle.actionState.once,
      skipBalance: true,
    });
    if (bundle.replies.replyParentFieldName) {
      topicReplyParentFieldCache.set(topicId, {
        fieldName: bundle.replies.replyParentFieldName,
        sessionRef: getWebSession(),
      });
    }
    return bundle.actionState;
  },

  /** GET /favorite/topic/:id 或 /unfavorite/topic/:id 收藏/取消收藏主题 */
  async toggleFavorite(
    topicId: number,
    currentlyCollected: boolean,
    onceOverride?: string,
  ): Promise<boolean> {
    return withWebMutationLock(async () => {
      const sessionRef = getWebSession();
      const expectedCollected = !currentlyCollected;
      const actionType: 'unfavorite' | 'favorite' = currentlyCollected ? 'unfavorite' : 'favorite';
      const unfavoriteRegex = new RegExp(`\\/unfavorite\\/topic\\/${topicId}\\b`, 'i');
      const favoriteRegex = new RegExp(`\\/favorite\\/topic\\/${topicId}\\b`, 'i');

      const verifyFavoriteHtml = (resHtml: string): boolean => {
        const nowCollected = unfavoriteRegex.test(resHtml);
        const nowUncollected = favoriteRegex.test(resHtml) && !nowCollected;
        return (expectedCollected && nowCollected) || (!expectedCollected && nowUncollected);
      };

      const executeFromPageHtml = async (pageHtml: string): Promise<boolean> => {
        if (expectedCollected && unfavoriteRegex.test(pageHtml)) {
          setTopicPageCache(topicId, { html: pageHtml, fetchedAt: Date.now(), sessionRef });
          captureWebPageMeta(pageHtml);
          return true;
        }
        if (!expectedCollected && favoriteRegex.test(pageHtml) && !unfavoriteRegex.test(pageHtml)) {
          setTopicPageCache(topicId, { html: pageHtml, fetchedAt: Date.now(), sessionRef });
          captureWebPageMeta(pageHtml);
          return false;
        }

        const freshOnce = parseOnceFromHtml(pageHtml);
        const favHrefMatch = pageHtml.match(
          new RegExp(`href=["'](\\/(?:un)?favorite\\/topic\\/${topicId}[^"']*)["']`, 'i'),
        );
        if (!favHrefMatch?.[1]) {
          assertActionOnce(pageHtml, freshOnce, '无法获取收藏操作凭证，请刷新后重试');
        }

        const requestPath =
          favHrefMatch?.[1] && favHrefMatch[1].includes(`/${actionType}/topic/${topicId}`)
            ? favHrefMatch[1].replace(/&amp;/g, '&')
            : `/${actionType}/topic/${topicId}?once=${encodeURIComponent(freshOnce!)}`;

        const resHtml = await requestWeb(requestPath, {
          method: 'GET',
          refererPath: `/t/${topicId}`,
        });

        assertNotCloudflare(resHtml);
        assertWebLoggedIn(resHtml);

        if (!verifyFavoriteHtml(resHtml)) {
          invalidateTopicPageCache(topicId);
          invalidateSessionOnce();
          throw new V2exApiError(
            expectedCollected ? '收藏操作未生效，请刷新后重试' : '取消收藏未生效，请刷新后重试',
            400,
            'API_ERROR',
          );
        }

        setTopicPageCache(topicId, { html: resHtml, fetchedAt: Date.now(), sessionRef });
        const meta = captureWebPageMeta(resHtml);
        if (!meta.once) {
          invalidateSessionOnce();
        }
        return expectedCollected;
      };

      const candidateOnce = resolveSessionOnce(onceOverride);
      if (candidateOnce) {
        const resHtml = await requestWeb(
          `/${actionType}/topic/${topicId}?once=${encodeURIComponent(candidateOnce)}`,
          {
            method: 'GET',
            refererPath: `/t/${topicId}`,
          },
        );
        assertNotCloudflare(resHtml);
        if (!isRecoverableAuthGateHtml(resHtml)) {
          assertWebLoggedIn(resHtml);

          if (verifyFavoriteHtml(resHtml)) {
            setTopicPageCache(topicId, { html: resHtml, fetchedAt: Date.now(), sessionRef });
            const meta = captureWebPageMeta(resHtml);
            if (!meta.once) {
              invalidateSessionOnce();
            }
            return expectedCollected;
          }

          const hasTopicActionHint =
            unfavoriteRegex.test(resHtml) ||
            favoriteRegex.test(resHtml) ||
            Boolean(parseOnceFromHtml(resHtml));
          if (hasTopicActionHint) {
            return executeFromPageHtml(resHtml);
          }
        } else {
          invalidateSessionOnce();
        }
        const freshHtml = await requestSignedInWeb(`/t/${topicId}`);
        assertNotCloudflare(freshHtml);
        assertWebLoggedIn(freshHtml);
        captureWebPageMeta(freshHtml);
        return executeFromPageHtml(freshHtml);
      }

      const pageHtml = hasWebSession()
        ? await requestSignedInWeb(`/t/${topicId}`)
        : await fetchTopicPage1Html(topicId);
      assertNotCloudflare(pageHtml);
      assertWebLoggedIn(pageHtml);
      captureWebPageMeta(pageHtml);
      return executeFromPageHtml(pageHtml);
    });
  },

  /** POST /thank/topic/:id?once=:once 感谢主题作者 */
  async thank(topicId: number, onceOverride?: string): Promise<void> {
    return withWebMutationLock(async () => {
      const sendThank = async (once: string) => {
        const resText = await requestWeb(
          `/thank/topic/${topicId}?once=${encodeURIComponent(once)}`,
          {
            method: 'POST',
            refererPath: `/t/${topicId}`,
            isAjax: true,
          },
        );
        assertNotCloudflare(resText);
        assertWebLoggedIn(resText);
        const { once: nextOnce } = parseAjaxSuccessJson(resText, '感谢操作未生效，请刷新后重试');
        if (nextOnce) {
          recordSessionOnce(nextOnce);
        } else {
          invalidateSessionOnce();
        }
        invalidateTopicPageCache(topicId);
      };

      const candidateOnce = resolveSessionOnce(onceOverride);
      if (candidateOnce) {
        try {
          await sendThank(candidateOnce);
          return;
        } catch (err) {
          if (isNonRetryableThankError(err)) {
            throw err;
          }
        }
      }

      const html = await requestSignedInWeb(`/t/${topicId}`);
      assertNotCloudflare(html);
      assertWebLoggedIn(html);
      captureWebPageMeta(html);

      const topicThankBlock =
        html.match(/<div[^>]+id=["']topic_thank["'][^>]*>([\s\S]*?)<\/div>/i)?.[1] ?? '';
      if (
        /class=["'][^"']*\btopic_thanked\b[^"']*["']/i.test(html) ||
        /(?:感谢已发送|thanked)/i.test(topicThankBlock)
      ) {
        return;
      }

      const once = parseOnceFromHtml(html);
      assertActionOnce(html, once, '无法获取感谢操作凭证，请刷新后重试');
      await sendThank(once);
    });
  },

  /** POST /thank/reply/:replyId?once=:once 感谢指定回复 */
  async thankReply(topicId: number, replyId: number, onceOverride?: string): Promise<void> {
    return withWebMutationLock(async () => {
      const sendThankReply = async (once: string) => {
        const resText = await requestWeb(
          `/thank/reply/${replyId}?once=${encodeURIComponent(once)}`,
          {
            method: 'POST',
            refererPath: `/t/${topicId}`,
            isAjax: true,
          },
        );
        assertNotCloudflare(resText);
        assertWebLoggedIn(resText);
        const { once: nextOnce } = parseAjaxSuccessJson(resText, '感谢回复未生效，请刷新后重试');
        if (nextOnce) {
          recordSessionOnce(nextOnce);
        } else {
          invalidateSessionOnce();
        }
        invalidateTopicPageCache(topicId);
      };

      const candidateOnce = resolveSessionOnce(onceOverride);
      if (candidateOnce) {
        try {
          await sendThankReply(candidateOnce);
          return;
        } catch (err) {
          if (isNonRetryableThankError(err)) {
            throw err;
          }
        }
      }

      const html = await requestSignedInWeb(`/t/${topicId}`);
      assertNotCloudflare(html);
      assertWebLoggedIn(html);
      captureWebPageMeta(html);

      const once = parseOnceFromHtml(html);
      assertActionOnce(html, once, '无法获取感谢操作凭证，请刷新后重试');
      await sendThankReply(once);
    });
  },
} as const;

interface TopicOnceGetActionOptions {
  actionPath: string;
  onceOverride?: string;
  parseHref: (html: string, topicId: number) => string | undefined;
  parseCanAct: (html: string, topicId: number) => boolean;
  missingOnceMessage: string;
  ineffectiveMessage: string;
}

async function runTopicOnceGetAction(
  topicId: number,
  {
    actionPath,
    onceOverride,
    parseHref,
    parseCanAct,
    missingOnceMessage,
    ineffectiveMessage,
  }: TopicOnceGetActionOptions,
): Promise<{ canActAgain: boolean; message?: string }> {
  return withWebMutationLock(async () => {
    const sessionRef = getWebSession();

    const getPathname = (url: string): string => {
      try {
        return new URL(url).pathname;
      } catch {
        return '';
      }
    };

    const isTopicPageUrl = (url: string): boolean => getPathname(url) === `/t/${topicId}`;
    const isActionPathUrl = (url: string): boolean => getPathname(url) === actionPath;
    const isStaleOnceProblem = (problem: string): boolean =>
      /(?:once|csrf|会话已过期|页面已过期|请求已过期|验证失效|凭证失效|expired)/i.test(problem);

    const finalizeResponse = (resHtml: string, finalUrl: string) => {
      if (isTopicPageUrl(finalUrl)) {
        setTopicPageCache(topicId, { html: resHtml, fetchedAt: Date.now(), sessionRef });
      } else {
        invalidateTopicPageCache(topicId);
      }
      const meta = captureWebPageMeta(resHtml);
      if (!meta.once) {
        invalidateSessionOnce();
      }
      return {
        canActAgain: parseCanAct(resHtml, topicId),
        message: parseMessageFromHtml(resHtml),
      };
    };

    const executeFromPageHtml = async (pageHtml: string) => {
      const actionHref = parseHref(pageHtml, topicId);
      const freshOnce = parseOnceFromHtml(pageHtml);
      if (!actionHref) {
        assertActionOnce(pageHtml, freshOnce, missingOnceMessage);
      }

      const requestPath = actionHref ?? `${actionPath}?once=${encodeURIComponent(freshOnce!)}`;
      const { html: resHtml, finalUrl } = await requestWebWithMeta(requestPath, {
        method: 'GET',
        refererPath: `/t/${topicId}`,
      });

      assertNotCloudflare(resHtml);
      assertWebLoggedIn(resHtml);

      const problem = parseProblemFromHtml(resHtml);
      if (problem) {
        invalidateTopicPageCache(topicId);
        invalidateSessionOnce();
        throw new V2exApiError(problem, 400, 'API_ERROR');
      }

      const message = parseMessageFromHtml(resHtml);
      const hasTopicSuccessMessage = isTopicPageUrl(finalUrl) && Boolean(message);
      if (
        (!hasTopicSuccessMessage && parseCanAct(resHtml, topicId)) ||
        (isActionPathUrl(finalUrl) && message)
      ) {
        invalidateTopicPageCache(topicId);
        invalidateSessionOnce();
        throw new V2exApiError(message || ineffectiveMessage, 400, 'API_ERROR');
      }

      return finalizeResponse(resHtml, finalUrl);
    };

    const candidateOnce = resolveSessionOnce(onceOverride);
    if (candidateOnce) {
      const { html: resHtml, finalUrl } = await requestWebWithMeta(
        `${actionPath}?once=${encodeURIComponent(candidateOnce)}`,
        {
          method: 'GET',
          refererPath: `/t/${topicId}`,
        },
      );
      assertNotCloudflare(resHtml);
      if (!isRecoverableAuthGateHtml(resHtml)) {
        assertWebLoggedIn(resHtml);

        const problem = parseProblemFromHtml(resHtml);
        if (problem) {
          if (!isStaleOnceProblem(problem)) {
            invalidateTopicPageCache(topicId);
            invalidateSessionOnce();
            throw new V2exApiError(problem, 400, 'API_ERROR');
          }
        } else {
          const message = parseMessageFromHtml(resHtml);
          const hasTopicSuccessMessage = isTopicPageUrl(finalUrl) && Boolean(message);
          if (!hasTopicSuccessMessage && parseCanAct(resHtml, topicId)) {
            return executeFromPageHtml(resHtml);
          }
          if (isActionPathUrl(finalUrl) && message) {
            invalidateTopicPageCache(topicId);
            invalidateSessionOnce();
            throw new V2exApiError(message, 400, 'API_ERROR');
          }
          return finalizeResponse(resHtml, finalUrl);
        }
      } else {
        invalidateSessionOnce();
      }

      const freshHtml = await requestSignedInWeb(`/t/${topicId}`);
      assertNotCloudflare(freshHtml);
      assertWebLoggedIn(freshHtml);
      captureWebPageMeta(freshHtml);
      return executeFromPageHtml(freshHtml);
    }

    const pageHtml = await requestSignedInWeb(`/t/${topicId}`);
    assertNotCloudflare(pageHtml);
    assertWebLoggedIn(pageHtml);
    captureWebPageMeta(pageHtml);
    return executeFromPageHtml(pageHtml);
  });
}
