import {
  clearNativeCookies,
  getWebSession,
  hasWebSession,
  isWebSessionExpired,
  notifyWebSessionActive,
  notifyWebSessionExpired,
  requestWeb,
  requestWebImageDataUri,
  requestWebWithMeta,
  V2exApiError,
  type WebRequestOptions,
} from '@/api/client';
import {
  parseTopicPageAsync,
  parseWebTopicsAsync,
  type ParsedTopicPageBundle,
} from '@/api/nativeHtmlParser';
import {
  parseAppendTopicFormHtml,
  parseBalanceFromHtml,
  parseCanAppendFromTopicHtml,
  parseDailyCheckinAmountFromBalanceHtml,
  parseDailyMissionHtml,
  parseMainNoticeFromHtml,
  parseMemberRepliesHtml,
  parseMessageFromHtml,
  parseMyNodesHtml,
  parseOnceFromHtml,
  parseProblemFromHtml,
  parseReplyThreadSettingsHtml,
  parseSigninFormHtml,
  parseTopicDetailHtml,
  parseTopicRepliesHtml,
  parseTopicSupplementsHtml,
  parseTwoFactorOnceFromHtml,
  parseWebNotificationsHtml,
  parseWebBlacklistFromHtml,
  parseWebUserFromHtml,
  type BalanceInfo,
  type DailyCheckinResult,
  type DailyCheckinStatus,
  type WebBlacklistSnapshot,
} from '@/api/parsers';
import type {
  MemberRepliesResult,
  NodeSummary,
  NotificationItem,
  PaginatedResult,
  Reply,
  ReplyThreadSettingsInfo,
  ReplyThreadStyle,
  TopicDetail,
  TopicSummary,
  TopicSupplement,
} from '@/api/types';

export interface SigninInfo {
  isRateLimited: boolean;
  formUnavailable: boolean;
  alreadyLoggedIn?: boolean;
  alreadyLoggedInUsername?: string;
  captchaDataUri?: string;
  once?: string;
  next: string;
  usernameField?: string;
  passwordField?: string;
  codeField?: string;
  problem?: string;
  signinHost?: string;
}

export interface SigninParams {
  username: string;
  password: string;
  code: string;
  once: string;
  next?: string;
  usernameField: string;
  passwordField: string;
  codeField: string;
  signinHost?: string;
}

export interface WebSessionIdentity {
  username: string;
  avatar?: string;
  once?: string;
}

export type SigninResult =
  | { requires2fa: true; once: string; signinHost?: string }
  | { requires2fa: false; session: WebSessionIdentity };

export interface TwoStepSigninParams {
  code: string;
  once: string;
  signinHost?: string;
}

export type TwoStepSigninResult =
  { ok: true; session: WebSessionIdentity } | { ok: false; message: string; nextOnce?: string };

export interface SolanaNonceResponse {
  domain: string;
  uri: string;
  statement: string;
  version: string;
  chainId: string;
  nonce: string;
  issuedAt: string;
  expirationTime: string;
  signinHost: string;
}

export interface SolanaSigninParams {
  publicKey: string;
  message: string;
  signatureHex: string;
  signinHost?: string;
}

export function buildSolanaSiwsMessage(
  nonceData: Omit<SolanaNonceResponse, 'signinHost'>,
  publicKey: string,
): string {
  return [
    `${nonceData.domain} wants you to sign in with your Solana account:`,
    publicKey,
    '',
    nonceData.statement,
    '',
    `URI: ${nonceData.uri}`,
    `Version: ${nonceData.version}`,
    `Chain ID: ${nonceData.chainId}`,
    `Nonce: ${nonceData.nonce}`,
    `Issued At: ${nonceData.issuedAt}`,
    `Expiration Time: ${nonceData.expirationTime}`,
  ].join('\n');
}

export interface TopicActionState {
  supplements?: TopicSupplement[];
  canAppend?: boolean;
  once?: string;
  isCollected: boolean;
  isThanked: boolean;
  thankedReplyIds: number[];
  replyThanksMap: Record<number, number>;
}

export interface MemberActionState {
  memberId?: number;
  once?: string;
  isFollowing: boolean;
  isBlocked: boolean;
}

export interface NodeActionState {
  nodeId?: number;
  once?: string;
  isFavorite: boolean;
}

export interface ToggleBlockParams {
  username?: string;
  memberId?: number;
  currentlyBlocked: boolean;
}

export interface CreateTopicParams {
  title: string;
  content: string;
  nodeName: string;
  syntax?: 'default' | 'markdown';
}

export interface CreateTopicResult {
  topicId?: number;
  topic?: TopicDetail;
}

export interface AppendTopicParams {
  content: string;
  syntax?: 'default' | 'markdown';
}

export interface AppendTopicResult {
  supplements: TopicSupplement[];
  canAppend: boolean;
}

export type SearchSortMode = 'sumup' | 'created';

interface Sov2exHit {
  _id: string;
  _source: {
    id: number;
    title: string;
    content?: string;
    member?: string;
    replies?: number;
    created?: string;
  };
}

interface Sov2exResponse {
  total?: number;
  hits?: Sov2exHit[];
}

const SEARCH_PAGE_SIZE = 20;
const AUTH_REQUIRED_SECTION_TABS = new Set(['nodes', 'members']);
const TOPIC_PAGE_CACHE_TTL_MS = 1_500;
const MAX_TOPIC_PAGE_CACHE_SIZE = 4;
const HOME_PAGE_CACHE_TTL_MS = 5_000;
const PASSIVE_META_TTL_MS = 15_000;
const REPLY_SUBMISSION_CACHE_TTL_MS = 10_000;

interface TopicPageCacheEntry {
  html: string;
  fetchedAt: number;
  sessionRef: ReturnType<typeof getWebSession>;
}

interface HomePageCacheEntry {
  html: string;
  fetchedAt: number;
  sessionRef: ReturnType<typeof getWebSession>;
}

interface SessionOnceEntry {
  once: string;
  updatedAt: number;
  sessionRef: ReturnType<typeof getWebSession>;
}

interface PassiveBalanceEntry {
  balance: BalanceInfo;
  fetchedAt: number;
  sessionRef: ReturnType<typeof getWebSession>;
}

interface PassiveBlacklistEntry {
  snapshot: WebBlacklistSnapshot;
  fetchedAt: number;
  sessionRef: ReturnType<typeof getWebSession>;
}

interface TopicReplySubmissionEntry {
  topicId: number;
  page: number;
  bundle: ParsedTopicPageBundle;
  sessionRef: ReturnType<typeof getWebSession>;
  at: number;
}

const topicPageInFlight = new Map<number, Promise<string>>();
const topicPageCache = new Map<number, TopicPageCacheEntry>();

function setTopicPageCache(topicId: number, entry: TopicPageCacheEntry): void {
  const now = entry.fetchedAt;
  for (const [id, existing] of topicPageCache.entries()) {
    if (now - existing.fetchedAt >= TOPIC_PAGE_CACHE_TTL_MS) {
      topicPageCache.delete(id);
    }
  }
  topicPageCache.delete(topicId);
  while (topicPageCache.size >= MAX_TOPIC_PAGE_CACHE_SIZE) {
    const oldestKey = topicPageCache.keys().next().value;
    if (oldestKey === undefined) break;
    topicPageCache.delete(oldestKey);
  }
  topicPageCache.set(topicId, entry);
}
const topicReplyParentFieldCache = new Map<
  number,
  { fieldName: string; sessionRef: ReturnType<typeof getWebSession> }
>();
let cachedSessionOnce: SessionOnceEntry | null = null;
let homePageCache: HomePageCacheEntry | null = null;
let homePageInFlight: {
  sessionRef: ReturnType<typeof getWebSession>;
  promise: Promise<string>;
} | null = null;
let latestPassiveBalance: PassiveBalanceEntry | null = null;
let latestPassiveBlacklist: PassiveBlacklistEntry | null = null;
let activeSignedInMetaRequest: {
  sessionRef: ReturnType<typeof getWebSession>;
  promise: Promise<void>;
} | null = null;
let lastTopicReplySubmission: TopicReplySubmissionEntry | null = null;
let webMutationQueue: Promise<unknown> = Promise.resolve();

function withWebMutationLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = webMutationQueue.catch(() => undefined).then(fn);
  webMutationQueue = next.catch(() => undefined);
  return next;
}

function recordSessionOnce(once?: string): void {
  if (!once || !/^\d+$/.test(once)) return;
  cachedSessionOnce = {
    once,
    updatedAt: Date.now(),
    sessionRef: getWebSession(),
  };
}

function invalidateSessionOnce(): void {
  cachedSessionOnce = {
    once: '',
    updatedAt: Date.now(),
    sessionRef: getWebSession(),
  };
}

function resolveSessionOnce(preferredOnce?: string): string | undefined {
  const sessionRef = getWebSession();
  if (cachedSessionOnce && cachedSessionOnce.sessionRef === sessionRef) {
    return cachedSessionOnce.once || undefined;
  }
  return preferredOnce && /^\d+$/.test(preferredOnce) ? preferredOnce : undefined;
}

export function getCachedWebOnce(): string | undefined {
  const sessionRef = getWebSession();
  if (cachedSessionOnce && cachedSessionOnce.sessionRef === sessionRef && cachedSessionOnce.once) {
    return cachedSessionOnce.once;
  }
  return undefined;
}

export function clearWebRuntimeCaches(): void {
  topicPageCache.clear();
  topicPageInFlight.clear();
  topicReplyParentFieldCache.clear();
  cachedSessionOnce = null;
  homePageCache = null;
  homePageInFlight = null;
  latestPassiveBalance = null;
  latestPassiveBlacklist = null;
  activeSignedInMetaRequest = null;
  lastTopicReplySubmission = null;
  webMutationQueue = Promise.resolve();
}

export function invalidateTopicPageCache(topicId?: number): void {
  if (topicId !== undefined) {
    topicPageCache.delete(topicId);
    topicPageInFlight.delete(topicId);
    topicReplyParentFieldCache.delete(topicId);
    if (lastTopicReplySubmission?.topicId === topicId) {
      lastTopicReplySubmission = null;
    }
  } else {
    clearWebRuntimeCaches();
  }
}

export function consumeTopicReplySubmission(
  topicId: number,
): { page: number; bundle: ParsedTopicPageBundle } | null {
  const entry = lastTopicReplySubmission;
  if (!entry || entry.topicId !== topicId) return null;
  lastTopicReplySubmission = null;
  if (
    entry.sessionRef !== getWebSession() ||
    Date.now() - entry.at > REPLY_SUBMISSION_CACHE_TTL_MS
  ) {
    return null;
  }
  return { page: entry.page, bundle: entry.bundle };
}

function trackSignedInMetaRequest<T>(task: Promise<T>): Promise<T> {
  if (!hasWebSession()) return task;
  const sessionRef = getWebSession();
  if (activeSignedInMetaRequest && activeSignedInMetaRequest.sessionRef === sessionRef) {
    return task;
  }
  const settled = task.then(
    () => undefined,
    () => undefined,
  );
  const tracker = { sessionRef, promise: settled };
  activeSignedInMetaRequest = tracker;
  void settled.finally(() => {
    if (activeSignedInMetaRequest === tracker) {
      activeSignedInMetaRequest = null;
    }
  });
  return task;
}

async function fetchTopicPage1Html(
  topicId: number,
  options?: { timeoutMs?: number; bypassCache?: boolean },
): Promise<string> {
  const sessionRef = getWebSession();
  const cached = !options?.bypassCache ? topicPageCache.get(topicId) : undefined;
  if (cached) {
    if (
      cached.sessionRef === sessionRef &&
      Date.now() - cached.fetchedAt < TOPIC_PAGE_CACHE_TTL_MS
    ) {
      return cached.html;
    }
    topicPageCache.delete(topicId);
  }

  if (!options?.bypassCache && !options?.timeoutMs) {
    const existing = topicPageInFlight.get(topicId);
    if (existing) return existing;
  }

  const rawTask = requestWeb(`/t/${topicId}`, options).then((html) => {
    setTopicPageCache(topicId, {
      html,
      fetchedAt: Date.now(),
      sessionRef,
    });
    captureWebPageMeta(html);
    return html;
  });

  const task = (hasWebSession() ? trackSignedInMetaRequest(rawTask) : rawTask).finally(() => {
    if (topicPageInFlight.get(topicId) === task) {
      topicPageInFlight.delete(topicId);
    }
  });

  if (!options?.bypassCache && !options?.timeoutMs) {
    topicPageInFlight.set(topicId, task);
  }
  return task;
}

async function fetchHomePageHtml(options?: { bypassCache?: boolean }): Promise<string> {
  const sessionRef = getWebSession();
  const cached = !options?.bypassCache ? homePageCache : null;
  if (
    cached &&
    cached.sessionRef === sessionRef &&
    Date.now() - cached.fetchedAt < HOME_PAGE_CACHE_TTL_MS
  ) {
    return cached.html;
  }

  if (!options?.bypassCache && homePageInFlight && homePageInFlight.sessionRef === sessionRef) {
    return homePageInFlight.promise;
  }

  const rawTask = requestSignedInWeb('/').then((html) => {
    assertNotCloudflare(html);
    assertWebLoggedIn(html);
    homePageCache = {
      html,
      fetchedAt: Date.now(),
      sessionRef,
    };
    captureWebPageMeta(html);
    return html;
  });

  const tracked = hasWebSession() ? trackSignedInMetaRequest(rawTask) : rawTask;
  const entry = {
    sessionRef,
    promise: tracked.finally(() => {
      if (homePageInFlight === entry) {
        homePageInFlight = null;
      }
    }),
  };

  if (!options?.bypassCache) {
    homePageInFlight = entry;
  }
  return entry.promise;
}

function extractCreatedTopicId(finalUrl: string, html: string): number | undefined {
  const candidates: (string | undefined)[] = [
    finalUrl.match(/\/t\/(\d+)(?:[/?#]|$)/i)?.[1],
    html.match(/<link[^>]+rel=["']canonical["'][^>]+href=["'][^"']*\/t\/(\d+)(?:[/?#]|["'])/i)?.[1],
    html.match(/<link[^>]+href=["'][^"']*\/t\/(\d+)(?:[/?#]|["'])[^>]+rel=["']canonical["']/i)?.[1],
    html.match(
      /<meta[^>]+property=["']og:url["'][^>]+content=["'][^"']*\/t\/(\d+)(?:[/?#]|["'])/i,
    )?.[1],
    html.match(
      /<meta[^>]+content=["'][^"']*\/t\/(\d+)(?:[/?#]|["'])[^>]+property=["']og:url["']/i,
    )?.[1],
    html.match(/action=["'](?:https?:\/\/[^"']+)?\/t\/(\d+)(?:[/?#][^"']*)?["']/i)?.[1],
    html.match(/id=["']topic_(\d+)_votes["']/i)?.[1],
    html.match(
      /href=["'](?:https?:\/\/[^"']+)?\/(?:(?:un)?favorite|append)\/topic\/(\d+)(?:[/?#]|["'])/i,
    )?.[1],
  ];

  for (const raw of candidates) {
    if (!raw) continue;
    const id = Number(raw);
    if (Number.isSafeInteger(id) && id > 0) {
      return id;
    }
  }
  return undefined;
}

function normalizeReplyCompareText(text: string): string {
  return text.trim().replace(/\s+/g, ' ').toLowerCase();
}

/** 从提交回复后的页面解析结果中提取刚刚发表的那条真实回复 */
export function extractSubmittedReplyFromHtml(
  items: readonly Reply[],
  submittedContent: string,
  targetUsername: string,
  fallbackAvatar?: string,
): Reply | undefined {
  if (items.length === 0) return undefined;

  const normalizedTargetUser = targetUsername.trim().toLowerCase();
  const normalizedSubmitted = normalizeReplyCompareText(submittedContent);
  const nowSec = Math.floor(Date.now() / 1000);

  const enrichMatched = (matched: Reply): Reply => ({
    ...matched,
    content: matched.content || submittedContent,
    created: matched.created > 0 ? matched.created : nowSec,
    member: {
      ...matched.member,
      avatar: matched.member.avatar ?? fallbackAvatar,
    },
  });

  if (normalizedSubmitted) {
    for (let i = items.length - 1; i >= 0; i -= 1) {
      const item = items[i];
      if (normalizedTargetUser && item.member.username.toLowerCase() !== normalizedTargetUser) {
        continue;
      }
      const itemText = normalizeReplyCompareText(item.content || '');
      if (
        itemText &&
        (itemText === normalizedSubmitted ||
          itemText.includes(normalizedSubmitted) ||
          normalizedSubmitted.includes(itemText))
      ) {
        return enrichMatched(item);
      }
    }
  }

  if (normalizedTargetUser) {
    let highestIdCandidate: Reply | undefined;
    for (let i = items.length - 1; i >= 0; i -= 1) {
      const item = items[i];
      if (item.member.username.toLowerCase() !== normalizedTargetUser) {
        continue;
      }
      const isRecentCreated = item.created > 0 && Math.abs(nowSec - item.created) <= 180;
      const isRecentText = Boolean(
        item.createdText && /(?:刚刚|秒前|just now)/i.test(item.createdText),
      );
      if (isRecentCreated || isRecentText) {
        return enrichMatched(item);
      }
      if (!highestIdCandidate || item.id > highestIdCandidate.id) {
        highestIdCandidate = item;
      }
    }
    if (highestIdCandidate) {
      return enrichMatched(highestIdCandidate);
    }
  }

  return undefined;
}

function isCloudflareChallenge(html: string): boolean {
  return (
    html.includes('cf-browser-verification') ||
    html.includes('challenge-platform') ||
    /<title>\s*Just a moment/i.test(html)
  );
}

function assertNotCloudflare(
  html: string,
  hint = '网页请求触发了 Cloudflare 验证，请稍后重试',
): void {
  if (isCloudflareChallenge(html)) {
    throw new V2exApiError(hint, 403, 'API_ERROR');
  }
}

function isTwoFactorPage(html: string): boolean {
  return (
    /id=["']otp_code["']/i.test(html) ||
    /<form\b[^>]*\baction=["'][^"']*\/2fa(?:[?"'#]|["'])/i.test(html)
  );
}

function isSignedInHtml(html: string): boolean {
  return html.includes('/signout') || html.includes('登出') || html.includes('Sign Out');
}

function isSigninPageHtml(html: string): boolean {
  return /\b(?:href|action)=["']\/signin(?:[?"'#]|$)/i.test(html) && !isSignedInHtml(html);
}

function syncWebSessionHealthFromHtml(html: string): void {
  if (!isWebSessionExpired() || !isSignedInHtml(html)) {
    return;
  }
  const expected = getWebSession()?.username?.trim().toLowerCase();
  if (!expected) {
    return;
  }
  const pageUser = parseWebUserFromHtml(html);
  if (!pageUser.username || pageUser.username.trim().toLowerCase() === expected) {
    notifyWebSessionActive();
  }
}

function throwWebExpired(message: string): never {
  notifyWebSessionExpired();
  throw new V2exApiError(message, 401, 'UNAUTHORIZED');
}

function assertWebLoggedIn(html: string): void {
  if (isTwoFactorPage(html)) {
    throwWebExpired('当前网页会话尚未完成两步验证，请前往「网页登录」完成两步验证');
  }
  if (isSigninPageHtml(html)) {
    throwWebExpired('网页登录态已过期，请重新登录');
  }
  syncWebSessionHealthFromHtml(html);
}

async function requestSignedInWeb(path: string, options?: WebRequestOptions): Promise<string> {
  const html = await requestWeb(path, options);
  if (
    hasWebSession() &&
    (!options?.method || options.method === 'GET') &&
    !isCloudflareChallenge(html) &&
    !isTwoFactorPage(html) &&
    isSigninPageHtml(html)
  ) {
    return requestWeb(path, options);
  }
  return html;
}

function assertActionOnce(
  html: string,
  once: string | undefined,
  fallbackMessage: string,
): asserts once is string {
  if (once) {
    return;
  }
  if (!isSignedInHtml(html)) {
    throwWebExpired('网页登录态已失效，请重新网页登录');
  }
  const notice = parseProblemFromHtml(html) || parseMessageFromHtml(html);
  throw new V2exApiError(notice || fallbackMessage, 400, 'API_ERROR');
}

function parseAjaxSuccessJson(resText: string, fallbackMessage: string): { once?: string } {
  let parsed: { success?: boolean; message?: string; once?: unknown } | null = null;
  try {
    parsed = JSON.parse(resText) as { success?: boolean; message?: string; once?: unknown };
  } catch {
    parsed = null;
  }
  if (!parsed || parsed.success !== true) {
    throw new V2exApiError(parsed?.message || fallbackMessage, 400, 'API_ERROR');
  }
  const rawOnce =
    typeof parsed.once === 'number'
      ? String(parsed.once)
      : typeof parsed.once === 'string'
        ? parsed.once.trim()
        : undefined;
  return {
    once: rawOnce && /^\d+$/.test(rawOnce) ? rawOnce : undefined,
  };
}

function isNonRetryableThankError(err: unknown): boolean {
  if (!(err instanceof V2exApiError)) return false;
  if (err.code === 'UNAUTHORIZED' || err.code === 'RATE_LIMITED' || err.code === 'NETWORK_ERROR') {
    return true;
  }
  if (err.status === 403 || /Cloudflare/i.test(err.message)) {
    return true;
  }
  return /(?:已经感谢|不能感谢|余额不足|铜币不足|too young|权限)/i.test(err.message);
}

function throwIfAborted(signal?: AbortSignal): void {
  if (!signal?.aborted) return;
  const err = new Error('Aborted');
  err.name = 'AbortError';
  throw err;
}

async function runWithSolanaNetworkRetry<T>(
  operation: (attempt: number) => Promise<T>,
  retryDelaysMs: readonly number[] = [250, 600],
): Promise<T> {
  let attempt = 0;
  while (true) {
    try {
      return await operation(attempt);
    } catch (err) {
      if (!(err instanceof V2exApiError) || err.code !== 'NETWORK_ERROR') {
        throw err;
      }
      if (attempt >= retryDelaysMs.length) {
        throw err;
      }
      const delayMs = retryDelaysMs[attempt];
      attempt += 1;
      await new Promise<void>((resolve) => setTimeout(resolve, delayMs));
    }
  }
}

export type WebBlacklistListener = (snapshot: {
  blockedMemberIds: number[];
  ignoredTopicIds: number[];
}) => void;

export type WebBalanceListener = (balance: BalanceInfo) => void;

const webBlacklistListeners = new Set<WebBlacklistListener>();
const webBalanceListeners = new Set<WebBalanceListener>();

export function subscribeWebBlacklist(listener: WebBlacklistListener): () => void {
  webBlacklistListeners.add(listener);
  return () => {
    webBlacklistListeners.delete(listener);
  };
}

export function subscribeWebBalance(listener: WebBalanceListener): () => void {
  webBalanceListeners.add(listener);
  return () => {
    webBalanceListeners.delete(listener);
  };
}

function emitWebBlacklistIfPresent(
  html: string,
  preParsed?: WebBlacklistSnapshot,
): WebBlacklistSnapshot {
  const snapshot = preParsed ?? parseWebBlacklistFromHtml(html);
  if (isSignedInHtml(html)) {
    syncWebSessionHealthFromHtml(html);
    if (snapshot.hasBlacklistMarker) {
      for (const listener of webBlacklistListeners) {
        try {
          listener({
            blockedMemberIds: snapshot.blockedMemberIds,
            ignoredTopicIds: snapshot.ignoredTopicIds,
          });
        } catch {
          // Ignore subscriber errors
        }
      }
    }
  }
  return snapshot;
}

function captureWebPageMeta(
  html: string,
  preParsed?: { blacklist?: WebBlacklistSnapshot; once?: string; skipBalance?: boolean },
): { blacklist: WebBlacklistSnapshot; once?: string; balance: BalanceInfo | null } {
  const blacklist = emitWebBlacklistIfPresent(html, preParsed?.blacklist);
  if (!isSignedInHtml(html)) {
    return { blacklist, once: undefined, balance: null };
  }

  const sessionRef = getWebSession();
  const once = preParsed?.once ?? parseOnceFromHtml(html);
  recordSessionOnce(once);

  if (blacklist.hasBlacklistMarker) {
    latestPassiveBlacklist = {
      snapshot: {
        hasBlacklistMarker: true,
        blockedMemberIds: [...blacklist.blockedMemberIds],
        ignoredTopicIds: [...blacklist.ignoredTopicIds],
      },
      fetchedAt: Date.now(),
      sessionRef,
    };
  }

  let balance: BalanceInfo | null = null;
  if (
    !preParsed?.skipBalance &&
    (html.includes('balance_area') || html.includes('id="money"') || html.includes("id='money'"))
  ) {
    balance = parseBalanceFromHtml(html);
    if (balance) {
      latestPassiveBalance = {
        balance,
        fetchedAt: Date.now(),
        sessionRef,
      };
      for (const listener of webBalanceListeners) {
        try {
          listener(balance);
        } catch {
          // Ignore subscriber errors
        }
      }
    }
  }

  return { blacklist, once, balance };
}

/**
 * 网页端 & 第三方公开通道（参考 liaoliao666/v2ex 网页服务方式）：
 * 承接官方 API 未提供的能力（发帖、用户历史回复、全站搜索）及无 Token 时的分页/提醒/回复兜底。
 */
export const web = {
  auth: {
    /** GET / 解析当前网页登录状态与 once */
    async sessionStatus(): Promise<{ username?: string; avatar?: string; once?: string }> {
      const html = await requestWeb('/');
      captureWebPageMeta(html);
      return parseWebUserFromHtml(html);
    },

    /**
     * GET /signin 获取登录表单动态字段名、once 与同会话验证码图片（Data URI）
     * （参考 liaoliao666/v2ex servicies/auth.ts signinInfo）
     */
    async signinInfo(options?: {
      forceClearSession?: boolean;
      signal?: AbortSignal;
    }): Promise<SigninInfo> {
      const signal = options?.signal;
      throwIfAborted(signal);
      const shouldClearExisting =
        Boolean(options?.forceClearSession) || !hasWebSession() || isWebSessionExpired();
      // 仅在显式重置、未登录或会话已失效时清理原生 Cookie，避免误进登录页清空有效登录态
      if (shouldClearExisting) {
        await clearNativeCookies();
        throwIfAborted(signal);
      }

      let { html, finalOrigin } = await requestWebWithMeta('/signin', {
        method: 'GET',
        refererPath: '/',
        skipStoredCookie: shouldClearExisting,
        signal,
      });
      throwIfAborted(signal);
      assertNotCloudflare(
        html,
        '获取登录页触发了 Cloudflare 验证，请稍后重试或点击底部「网页登录」',
      );

      let parsed = parseSigninFormHtml(html);

      if (parsed.alreadyLoggedIn) {
        if (!shouldClearExisting) {
          syncWebSessionHealthFromHtml(html);
          const activeUser = parseWebUserFromHtml(html);
          return {
            isRateLimited: false,
            formUnavailable: false,
            alreadyLoggedIn: true,
            alreadyLoggedInUsername: activeUser.username ?? getWebSession()?.username,
            next: parsed.next,
            signinHost: finalOrigin,
          };
        }

        // 若原生 Cookie 池中残留旧登录态导致 /signin 重定向到首页，清理后再拉一次干净的登录表单
        await clearNativeCookies();
        throwIfAborted(signal);
        ({ html, finalOrigin } = await requestWebWithMeta('/signin', {
          method: 'GET',
          refererPath: '/',
          skipStoredCookie: true,
          signal,
        }));
        throwIfAborted(signal);
        assertNotCloudflare(
          html,
          '获取登录页触发了 Cloudflare 验证，请稍后重试或点击底部「网页登录」',
        );
        parsed = parseSigninFormHtml(html);
      }

      if (parsed.formUnavailable || !parsed.captchaPath) {
        return {
          isRateLimited: parsed.isRateLimited,
          formUnavailable: true,
          next: parsed.next,
          problem: parsed.problem,
          signinHost: finalOrigin,
        };
      }

      const sep = parsed.captchaPath.includes('?') ? '&' : '?';
      const captchaUrl = `${parsed.captchaPath}${sep}now=${Date.now()}`;
      const captchaDataUri = await requestWebImageDataUri(captchaUrl, {
        refererPath: '/signin',
        hostOverride: finalOrigin,
        signal,
      });
      throwIfAborted(signal);

      return {
        isRateLimited: false,
        formUnavailable: false,
        captchaDataUri,
        once: parsed.once,
        next: parsed.next,
        usernameField: parsed.usernameField,
        passwordField: parsed.passwordField,
        codeField: parsed.codeField,
        problem: parsed.problem,
        signinHost: finalOrigin,
      };
    },

    /**
     * POST /signin 账号密码 + 图形验证码直连登录（支持 2FA 检测）
     * （参考 liaoliao666/v2ex servicies/auth.ts signin）
     */
    async signin(params: SigninParams): Promise<SigninResult> {
      const trimmedUsername = params.username.trim();
      const formBody: Record<string, string> = {
        [params.usernameField]: trimmedUsername,
        [params.passwordField]: params.password,
        [params.codeField]: params.code.trim(),
        once: params.once,
        next: params.next || '/',
      };

      let { html, finalOrigin } = await requestWebWithMeta('/signin', {
        method: 'POST',
        formBody,
        refererPath: '/signin',
        includeOrigin: true,
        skipStoredCookie: true,
        hostOverride: params.signinHost,
      });

      assertNotCloudflare(html, '登录提交触发了 Cloudflare 验证，请点击底部「网页登录」完成登录');

      // iOS 原生网络层在 POST /signin -> 302 跳转那一跳可能尚未附带刚种下的 A2 Cookie，
      // 导致返回未登录首页（或未把 /2fa 渲染出来）；若已离开 /signin 表单且无报错，补发一次 GET / 确认真实会话/2FA 状态。
      const hasSigninForm =
        /action=["']\/signin["']/i.test(html) || /id=["']captcha-image["']|\/_captcha/i.test(html);
      if (
        !isTwoFactorPage(html) &&
        !parseProblemFromHtml(html) &&
        !isSignedInHtml(html) &&
        !hasSigninForm
      ) {
        try {
          const check = await requestWebWithMeta('/', {
            method: 'GET',
            refererPath: '/signin',
            skipStoredCookie: true,
            hostOverride: finalOrigin,
          });
          if (!isCloudflareChallenge(check.html)) {
            html = check.html;
            finalOrigin = check.finalOrigin;
          }
        } catch {
          // keep original html
        }
      }

      if (isTwoFactorPage(html)) {
        // POST /signin -> 302 -> /2fa 过程中 iOS NSURLSession 可能在 Set-Cookie 落盘前跟随重定向，
        // 补发一次独立的 GET /2fa 确保拿到的 once 与已落盘的 PB3_SESSION / A2 Cookie 完全同步。
        try {
          const fresh2fa = await requestWebWithMeta('/2fa', {
            method: 'GET',
            refererPath: '/signin',
            skipStoredCookie: true,
            hostOverride: finalOrigin,
          });
          if (!isCloudflareChallenge(fresh2fa.html)) {
            html = fresh2fa.html;
            finalOrigin = fresh2fa.finalOrigin;
          }
        } catch {
          // keep original 2fa html
        }
      }

      if (isTwoFactorPage(html)) {
        const twoStepOnce = parseTwoFactorOnceFromHtml(html);
        if (!twoStepOnce) {
          throw new V2exApiError(
            '需要两步验证但未能解析凭证，请点击底部「网页登录」',
            400,
            'API_ERROR',
          );
        }
        return {
          requires2fa: true,
          once: twoStepOnce,
          signinHost: finalOrigin,
        };
      }

      const problem = parseProblemFromHtml(html);
      if (problem) {
        throw new V2exApiError(problem, 400, 'API_ERROR');
      }

      if (isSignedInHtml(html)) {
        let user = parseWebUserFromHtml(html);
        if (!user.username) {
          try {
            const freshHome = await requestWebWithMeta('/', {
              method: 'GET',
              refererPath: '/signin',
              skipStoredCookie: true,
              hostOverride: finalOrigin,
            });
            if (!isCloudflareChallenge(freshHome.html)) {
              const fresh = parseWebUserFromHtml(freshHome.html);
              user = {
                username: fresh.username ?? user.username,
                avatar: fresh.avatar ?? user.avatar,
                once: fresh.once ?? user.once,
              };
            }
          } catch {
            // ignore fallback failure
          }
        }

        const resolvedUsername =
          user.username || (!trimmedUsername.includes('@') ? trimmedUsername : '');
        if (!resolvedUsername) {
          throw new V2exApiError(
            '登录成功但未能识别用户名，请点击底部「网页登录」重试',
            400,
            'API_ERROR',
          );
        }

        return {
          requires2fa: false,
          session: {
            username: resolvedUsername,
            avatar: user.avatar,
            once: user.once,
          },
        };
      }

      const pageMessage = parseMessageFromHtml(html);
      if (pageMessage) {
        throw new V2exApiError(pageMessage, 400, 'API_ERROR');
      }

      const hasCaptcha = /id=["']captcha-image["']|\/_captcha/i.test(html);
      const mainNotice = !hasCaptcha ? parseMainNoticeFromHtml(html) : undefined;
      throw new V2exApiError(
        mainNotice ||
          (hasCaptcha
            ? '登录失败，请检查账号、密码和验证码后重试'
            : '登录失败，未能从 V2EX 页面获取到具体原因，请重试或点击底部「网页登录」'),
        400,
        'API_ERROR',
      );
    },

    /**
     * POST /2fa 两步验证提交（参考 liaoliao666/v2ex servicies/auth.ts twoStepSignin）
     */
    async twoStepSignin({
      code,
      once,
      signinHost,
    }: TwoStepSigninParams): Promise<TwoStepSigninResult> {
      const trimmedCode = code.trim();

      const submit2faOnce = async (targetOnce: string, host?: string) => {
        const res = await requestWebWithMeta('/2fa', {
          method: 'POST',
          formBody: {
            code: trimmedCode,
            once: targetOnce,
          },
          refererPath: '/2fa',
          includeOrigin: true,
          skipStoredCookie: true,
          hostOverride: host,
        });
        assertNotCloudflare(
          res.html,
          '两步验证触发了 Cloudflare 验证，请点击底部「网页登录」完成登录',
        );
        return res;
      };

      const verifySettledHome = async (currentHtml: string, currentOrigin: string) => {
        try {
          const check = await requestWebWithMeta('/', {
            method: 'GET',
            refererPath: '/2fa',
            skipStoredCookie: true,
            hostOverride: currentOrigin,
          });
          if (!isCloudflareChallenge(check.html)) {
            return check;
          }
        } catch {
          // keep original html
        }
        return { html: currentHtml, finalOrigin: currentOrigin };
      };

      let { html, finalOrigin } = await submit2faOnce(once, signinHost);

      // 注意：iOS NSURLSession 在 POST /2fa 验证通过返回 302 -> / 时，跟随重定向的那一跳可能尚未附带
      // 刚落盘的 2FA 已验证 Cookie，导致 GET / 又被 302 回 /2fa（此时 isTwoFactorPage 为 true 且无 problem，
      // 同时 /2fa 顶栏也含 /signout）。因此只要没有明确 problem，若仍停留在 /2fa 或未登录，都必须补发一次
      // 独立的 GET / 读取已落盘 Cookie 下的真实状态。
      if (!parseProblemFromHtml(html) && (isTwoFactorPage(html) || !isSignedInHtml(html))) {
        ({ html, finalOrigin } = await verifySettledHome(html, finalOrigin));

        // 若独立 GET / 后仍在 /2fa 且无报错，说明首次提交的 once 已静默失效/轮换（未消耗 TOTP 验证码），
        // 使用页面返回的最新 once 自动补交一次。
        if (!parseProblemFromHtml(html) && isTwoFactorPage(html)) {
          const refreshedOnce = parseTwoFactorOnceFromHtml(html);
          if (refreshedOnce && refreshedOnce !== once) {
            ({ html, finalOrigin } = await submit2faOnce(refreshedOnce, finalOrigin));
            if (!parseProblemFromHtml(html) && (isTwoFactorPage(html) || !isSignedInHtml(html))) {
              ({ html, finalOrigin } = await verifySettledHome(html, finalOrigin));
            }
          }
        }
      }

      const problem = parseProblemFromHtml(html);
      if (problem) {
        return {
          ok: false,
          message: problem,
          nextOnce: parseTwoFactorOnceFromHtml(html),
        };
      }

      if (isTwoFactorPage(html)) {
        return {
          ok: false,
          message: '两步验证码不正确或已过期，请重试',
          nextOnce: parseTwoFactorOnceFromHtml(html),
        };
      }

      if (isSignedInHtml(html)) {
        let user = parseWebUserFromHtml(html);
        if (!user.username) {
          try {
            const freshHome = await requestWebWithMeta('/', {
              method: 'GET',
              refererPath: '/2fa',
              skipStoredCookie: true,
              hostOverride: finalOrigin,
            });
            if (!isCloudflareChallenge(freshHome.html)) {
              const fresh = parseWebUserFromHtml(freshHome.html);
              user = {
                username: fresh.username ?? user.username,
                avatar: fresh.avatar ?? user.avatar,
                once: fresh.once ?? user.once,
              };
            }
          } catch {
            // ignore fallback failure
          }
        }
        if (!user.username) {
          return {
            ok: false,
            message: '验证成功但未能识别用户名，请点击底部「网页登录」重试',
          };
        }
        return {
          ok: true,
          session: {
            username: user.username,
            avatar: user.avatar,
            once: user.once,
          },
        };
      }

      return {
        ok: false,
        message: '两步验证失败，请重试',
        nextOnce: parseTwoFactorOnceFromHtml(html),
      };
    },

    /** POST /auth/solana/nonce 获取 SIWS 签名挑战 */
    async solanaNonce(options?: {
      signinHost?: string;
      forceClearSession?: boolean;
    }): Promise<SolanaNonceResponse> {
      let targetHost = options?.signinHost;
      const shouldClearExisting =
        Boolean(options?.forceClearSession) || !hasWebSession() || isWebSessionExpired();

      const refreshSigninSession = async (clearCookiesFirst: boolean) => {
        if (clearCookiesFirst) {
          await clearNativeCookies();
        }
        const signinRes = await requestWebWithMeta('/signin', {
          method: 'GET',
          refererPath: '/',
          skipStoredCookie: true,
          hostOverride: targetHost,
        });
        assertNotCloudflare(
          signinRes.html,
          '获取登录页触发了 Cloudflare 验证，请稍后重试或点击底部「网页登录」',
        );
        targetHost = signinRes.finalOrigin;
      };

      if (!targetHost) {
        await runWithSolanaNetworkRetry((attempt) =>
          refreshSigninSession(attempt === 0 && shouldClearExisting),
        );
      }

      const { html, finalOrigin } = await runWithSolanaNetworkRetry(async (attempt) => {
        if (attempt > 0) {
          await refreshSigninSession(false);
        }
        return requestWebWithMeta('/auth/solana/nonce', {
          method: 'POST',
          isAjax: true,
          includeOrigin: true,
          refererPath: '/signin',
          skipStoredCookie: true,
          hostOverride: targetHost,
        });
      });

      assertNotCloudflare(html, '获取 Solana 登录凭证触发了 Cloudflare 验证，请稍后重试');

      let parsed: Partial<Omit<SolanaNonceResponse, 'signinHost'>> | null = null;
      try {
        parsed = JSON.parse(html) as Partial<Omit<SolanaNonceResponse, 'signinHost'>>;
      } catch {
        parsed = null;
      }

      if (
        !parsed ||
        typeof parsed.domain !== 'string' ||
        typeof parsed.uri !== 'string' ||
        typeof parsed.statement !== 'string' ||
        typeof parsed.version !== 'string' ||
        typeof parsed.chainId !== 'string' ||
        typeof parsed.nonce !== 'string' ||
        typeof parsed.issuedAt !== 'string' ||
        typeof parsed.expirationTime !== 'string'
      ) {
        throw new V2exApiError('未能获取有效的 Solana 登录凭证，请稍后重试', 502, 'API_ERROR');
      }

      return {
        domain: parsed.domain,
        uri: parsed.uri,
        statement: parsed.statement,
        version: parsed.version,
        chainId: parsed.chainId,
        nonce: parsed.nonce,
        issuedAt: parsed.issuedAt,
        expirationTime: parsed.expirationTime,
        signinHost: finalOrigin,
      };
    },

    /** POST /auth/solana 提交 SIWS 签名并确认网页会话（支持 2FA 检测） */
    async solanaSignin(params: SolanaSigninParams): Promise<SigninResult> {
      const { html: resText, finalOrigin } = await runWithSolanaNetworkRetry(() =>
        requestWebWithMeta('/auth/solana', {
          method: 'POST',
          isAjax: true,
          includeOrigin: true,
          refererPath: '/signin',
          skipStoredCookie: true,
          hostOverride: params.signinHost,
          jsonBody: {
            signature: params.signatureHex,
            message: params.message,
            public_key: params.publicKey,
            mode: 'siws',
          },
        }),
      );

      assertNotCloudflare(resText, 'Solana 登录验证触发了 Cloudflare 验证，请稍后重试');

      let parsed: {
        success?: boolean;
        member_id?: number;
        auth_mode?: string;
        message?: string;
        error?: string;
      } | null = null;
      try {
        parsed = JSON.parse(resText) as {
          success?: boolean;
          member_id?: number;
          auth_mode?: string;
          message?: string;
          error?: string;
        };
      } catch {
        parsed = null;
      }

      if (!parsed || parsed.success !== true) {
        throw new V2exApiError(
          parsed?.message || parsed?.error || 'Solana 钱包登录失败，请确认该钱包已绑定 V2EX 账号',
          400,
          'API_ERROR',
        );
      }

      const fetchHome = async () =>
        runWithSolanaNetworkRetry(
          () =>
            requestWebWithMeta('/', {
              method: 'GET',
              refererPath: '/signin',
              skipStoredCookie: true,
              hostOverride: finalOrigin,
            }),
          [250],
        );

      let homeRes = await fetchHome();
      assertNotCloudflare(homeRes.html, '读取登录态触发了 Cloudflare 验证，请稍后重试');

      if (!isTwoFactorPage(homeRes.html) && !isSignedInHtml(homeRes.html)) {
        await new Promise<void>((resolve) => setTimeout(resolve, 250));
        homeRes = await fetchHome();
        assertNotCloudflare(homeRes.html, '读取登录态触发了 Cloudflare 验证，请稍后重试');
      }

      if (isTwoFactorPage(homeRes.html)) {
        let twoFaHtml = homeRes.html;
        let twoFaOrigin = homeRes.finalOrigin;
        try {
          const fresh2fa = await requestWebWithMeta('/2fa', {
            method: 'GET',
            refererPath: '/signin',
            skipStoredCookie: true,
            hostOverride: homeRes.finalOrigin,
          });
          if (!isCloudflareChallenge(fresh2fa.html)) {
            twoFaHtml = fresh2fa.html;
            twoFaOrigin = fresh2fa.finalOrigin;
          }
        } catch {
          // keep homeRes.html
        }

        const twoStepOnce = parseTwoFactorOnceFromHtml(twoFaHtml);
        if (!twoStepOnce) {
          throw new V2exApiError(
            '需要两步验证但未能解析凭证，请点击底部「网页登录」',
            400,
            'API_ERROR',
          );
        }
        return {
          requires2fa: true,
          once: twoStepOnce,
          signinHost: twoFaOrigin,
        };
      }

      if (isSignedInHtml(homeRes.html)) {
        let user = parseWebUserFromHtml(homeRes.html);
        if (!user.username) {
          await new Promise<void>((resolve) => setTimeout(resolve, 250));
          try {
            const retryHome = await fetchHome();
            if (!isCloudflareChallenge(retryHome.html)) {
              const fresh = parseWebUserFromHtml(retryHome.html);
              user = {
                username: fresh.username ?? user.username,
                avatar: fresh.avatar ?? user.avatar,
                once: fresh.once ?? user.once,
              };
            }
          } catch {
            // ignore fallback failure
          }
        }

        if (!user.username) {
          throw new V2exApiError(
            'Solana 钱包验证已通过，但未能识别用户名，请点击底部「网页登录」重试',
            400,
            'API_ERROR',
          );
        }

        return {
          requires2fa: false,
          session: {
            username: user.username,
            avatar: user.avatar,
            once: user.once,
          },
        };
      }

      throw new V2exApiError(
        'Solana 验证通过但未能同步登录会话，请稍后重试或点击底部「网页登录」',
        400,
        'API_ERROR',
      );
    },

    /** GET /signout?once=:once 退出网页登录态并清理原生 Cookie（短超时不阻塞登出） */
    async signout(onceFallback?: string): Promise<void> {
      const REMOTE_SIGNOUT_TIMEOUT_MS = 3_500;
      const controller = new AbortController();

      const remoteSignout = async () => {
        let once: string | undefined;
        try {
          const html = await requestWeb('/', { timeoutMs: 1_500, signal: controller.signal });
          once = parseOnceFromHtml(html);
        } catch {
          if (controller.signal.aborted) return;
          once = onceFallback ?? getWebSession()?.once;
        }
        if (controller.signal.aborted) return;
        if (once) {
          await requestWeb(`/signout?once=${encodeURIComponent(once)}`, {
            method: 'GET',
            refererPath: '/',
            timeoutMs: 1_500,
            signal: controller.signal,
          });
        }
      };

      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          remoteSignout(),
          new Promise<void>((resolve) => {
            timer = setTimeout(() => {
              controller.abort();
              resolve();
            }, REMOTE_SIGNOUT_TIMEOUT_MS);
          }),
        ]);
      } catch {
        // Best-effort remote signout; local cookies and session will still be cleared
      } finally {
        if (timer) {
          clearTimeout(timer);
        }
        controller.abort();
        invalidateTopicPageCache();
        await clearNativeCookies();
      }
    },
  },

  topics: {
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
        captureWebPageMeta(html);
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
      return web.topics.tab('hot');
    },

    /** GET /?tab=all 网页端「全部」标签页主题列表 */
    async all(): Promise<PaginatedResult<TopicSummary>> {
      return web.topics.tab('all');
    },

    /** GET /recent?p=:page */
    async recent(
      page = 1,
      options?: { timeoutMs?: number },
    ): Promise<PaginatedResult<TopicSummary>> {
      const task = (async () => {
        const html = await requestWeb(`/recent?p=${page}`, options);
        captureWebPageMeta(html);
        return parseWebTopicsAsync(html, page);
      })();
      return page === 1 && hasWebSession() ? trackSignedInMetaRequest(task) : task;
    },

    /** GET /go/:nodeName?p=:page */
    async byNode(
      nodeName: string,
      page = 1,
      options?: { timeoutMs?: number },
    ): Promise<PaginatedResult<TopicSummary>> {
      const task = (async () => {
        const html = await requestWeb(`/go/${encodeURIComponent(nodeName)}?p=${page}`, options);
        captureWebPageMeta(html);
        return parseWebTopicsAsync(html, page, { name: nodeName });
      })();
      return page === 1 && hasWebSession() ? trackSignedInMetaRequest(task) : task;
    },

    /** GET /member/:username/topics?p=:page */
    async byUsername(username: string, page = 1): Promise<PaginatedResult<TopicSummary>> {
      const html = await requestWeb(`/member/${encodeURIComponent(username)}/topics?p=${page}`);
      captureWebPageMeta(html);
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

    /** GET /t/:topicId?p=:page 网页 HTML 解析主题回复列表 */
    async replies(
      topicId: number,
      page = 1,
      options?: { timeoutMs?: number; bypassCache?: boolean },
    ): Promise<PaginatedResult<Reply>> {
      const html =
        page === 1
          ? await fetchTopicPage1Html(topicId, options)
          : await requestWeb(`/t/${topicId}?p=${page}`, options);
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
          let topicHtml = await fetchTopicPage1Html(topicId, { bypassCache: true });
          if (
            hasWebSession() &&
            !isCloudflareChallenge(topicHtml) &&
            !isTwoFactorPage(topicHtml) &&
            (isSigninPageHtml(topicHtml) ||
              (!isSignedInHtml(topicHtml) && !parseOnceFromHtml(topicHtml)))
          ) {
            invalidateTopicPageCache(topicId);
            topicHtml = await fetchTopicPage1Html(topicId, { bypassCache: true });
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

        const submitPost = async (onceValue: string, parentFieldName: string) => {
          invalidateTopicPageCache(topicId);
          const { html: resHtml, finalUrl } = await requestWebWithMeta(`/t/${topicId}`, {
            method: 'POST',
            formBody: buildFormBody(onceValue, parentFieldName),
            refererPath: `/t/${topicId}`,
          });
          assertNotCloudflare(resHtml);
          assertWebLoggedIn(resHtml);
          return { resHtml, finalUrl };
        };

        let postResult: { resHtml: string; finalUrl: string };
        if (canUseFastPath && candidateOnce) {
          postResult = await submitPost(candidateOnce, cachedParentField || 'parent_id');
          const problem = parseProblemFromHtml(postResult.resHtml);
          if (
            problem &&
            /(?:once|csrf|会话已过期|页面已过期|请求已过期|验证失效|凭证失效|expired)/i.test(
              problem,
            ) &&
            !/重复/i.test(problem)
          ) {
            const freshMeta = await fetchFreshReplyMeta();
            postResult = await submitPost(freshMeta.once, freshMeta.parentFieldName);
          }
        } else {
          const freshMeta = await fetchFreshReplyMeta();
          postResult = await submitPost(freshMeta.once, freshMeta.parentFieldName);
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

        lastTopicReplySubmission = {
          topicId,
          page: targetPage,
          bundle,
          sessionRef,
          at: Date.now(),
        };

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

    /** GET /t/:topicId 解析主题附言、收藏和感谢状态 */
    async actionState(topicId: number): Promise<TopicActionState> {
      const html = await fetchTopicPage1Html(topicId);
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
        const actionType: 'unfavorite' | 'favorite' = currentlyCollected
          ? 'unfavorite'
          : 'favorite';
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
          if (
            !expectedCollected &&
            favoriteRegex.test(pageHtml) &&
            !unfavoriteRegex.test(pageHtml)
          ) {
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
  },

  members: {
    /** GET /member/:username/replies?p=:page */
    async replies(username: string, page = 1): Promise<MemberRepliesResult> {
      const html = await requestWeb(`/member/${encodeURIComponent(username)}/replies?p=${page}`);
      return parseMemberRepliesHtml(html, page);
    },

    /** GET /my/topics?p=:page 我收藏的主题 */
    async favoriteTopics(page = 1): Promise<PaginatedResult<TopicSummary>> {
      const html = await requestSignedInWeb(`/my/topics?p=${page}`);
      assertNotCloudflare(html);
      assertWebLoggedIn(html);
      captureWebPageMeta(html);
      return parseWebTopicsAsync(html, page);
    },

    /** GET /my/nodes 我收藏的节点 */
    async favoriteNodes(): Promise<NodeSummary[]> {
      const html = await requestSignedInWeb('/my/nodes');
      assertNotCloudflare(html);
      assertWebLoggedIn(html);
      captureWebPageMeta(html);
      return parseMyNodesHtml(html);
    },

    /** GET /member/:username 解析当前用户对该成员的关注状态、屏蔽状态与 once */
    async actionState(username: string): Promise<MemberActionState> {
      const html = await requestSignedInWeb(`/member/${encodeURIComponent(username)}`);
      assertNotCloudflare(html);
      assertWebLoggedIn(html);
      captureWebPageMeta(html);
      const followMatch = html.match(/\/(un)?follow\/(\d+)\?once=(\d+)/i);
      const blockMatch = html.match(/\/(un)?block\/(\d+)\?(?:once|t)=([^"'&\s]+)/i);
      const memberNumberMatch = html.match(/V2EX\s*第\s*(\d+)/i);
      const isFollowing = Boolean(followMatch?.[1]) || /\/unfollow\/\d+/i.test(html);
      const isBlocked =
        Boolean(blockMatch?.[1]) ||
        /\/unblock\/\d+/i.test(html) ||
        /value=["']\s*unblock\s*["']/i.test(html);
      const memberId = followMatch?.[2]
        ? Number(followMatch[2])
        : blockMatch?.[2]
          ? Number(blockMatch[2])
          : memberNumberMatch?.[1]
            ? Number(memberNumberMatch[1])
            : undefined;
      const once = followMatch?.[3] ?? parseOnceFromHtml(html);
      return { memberId, once, isFollowing, isBlocked };
    },

    /** GET / 或 /recent 提取当前账号的 blocked 与 ignored_topics 列表 */
    async blacklist(options?: { force?: boolean }): Promise<WebBlacklistSnapshot> {
      const sessionRef = getWebSession();
      const readFreshPassiveBlacklist = (): WebBlacklistSnapshot | null => {
        if (
          !options?.force &&
          latestPassiveBlacklist &&
          latestPassiveBlacklist.sessionRef === sessionRef &&
          Date.now() - latestPassiveBlacklist.fetchedAt < PASSIVE_META_TTL_MS
        ) {
          return {
            hasBlacklistMarker: true,
            blockedMemberIds: [...latestPassiveBlacklist.snapshot.blockedMemberIds],
            ignoredTopicIds: [...latestPassiveBlacklist.snapshot.ignoredTopicIds],
          };
        }
        return null;
      };

      const cachedPassive = readFreshPassiveBlacklist();
      if (cachedPassive) {
        return cachedPassive;
      }

      if (
        !options?.force &&
        activeSignedInMetaRequest &&
        activeSignedInMetaRequest.sessionRef === sessionRef
      ) {
        await activeSignedInMetaRequest.promise;
        const afterInFlight = readFreshPassiveBlacklist();
        if (afterInFlight) {
          return afterInFlight;
        }
      }

      const homeHtml = await fetchHomePageHtml({ bypassCache: options?.force });
      assertNotCloudflare(homeHtml);
      assertWebLoggedIn(homeHtml);
      let snapshot = captureWebPageMeta(homeHtml).blacklist;

      if (!snapshot.hasBlacklistMarker) {
        const recentHtml = await requestSignedInWeb('/recent', { refererPath: '/' });
        assertNotCloudflare(recentHtml);
        assertWebLoggedIn(recentHtml);
        snapshot = captureWebPageMeta(recentHtml).blacklist;
      }

      return snapshot;
    },

    /** GET /block/:memberId?once=:once 或 /unblock/:memberId?once=:once 同步网页端屏蔽状态 */
    async toggleBlock({
      username,
      memberId,
      currentlyBlocked,
    }: ToggleBlockParams): Promise<boolean> {
      const actionType: 'unblock' | 'block' = currentlyBlocked ? 'unblock' : 'block';
      const expectedBlocked = !currentlyBlocked;

      if (username) {
        const memberPath = `/member/${encodeURIComponent(username)}`;
        const pageHtml = await requestSignedInWeb(memberPath);
        assertNotCloudflare(pageHtml);
        assertWebLoggedIn(pageHtml);

        const hasUnblock = /\/unblock\/\d+/i.test(pageHtml);
        const hasBlock = /\/block\/\d+/i.test(pageHtml);
        if (expectedBlocked && hasUnblock) {
          return true;
        }
        if (!expectedBlocked && hasBlock && !hasUnblock) {
          return false;
        }

        const exactMatch = pageHtml.match(
          new RegExp(`(\\/${actionType}\\/\\d+\\?(?:once|t)=[^"'\\s)]+)`, 'i'),
        );
        const anyBlockMatch = pageHtml.match(/\/(?:un)?block\/(\d+)\?(?:once|t)=([^"'\s)]+)/i);
        const followMatch = pageHtml.match(/\/(?:un)?follow\/(\d+)\?once=(\d+)/i);
        const memberNumberMatch = pageHtml.match(/V2EX\s*第\s*(\d+)/i);

        let requestPath: string;
        if (exactMatch?.[1]) {
          requestPath = exactMatch[1].replace(/&amp;/g, '&');
        } else {
          const resolvedId =
            (anyBlockMatch?.[1] ? Number(anyBlockMatch[1]) : undefined) ??
            (followMatch?.[1] ? Number(followMatch[1]) : undefined) ??
            (memberNumberMatch?.[1] ? Number(memberNumberMatch[1]) : undefined) ??
            memberId;
          const freshOnce = followMatch?.[2] ?? parseOnceFromHtml(pageHtml);
          if (!resolvedId || !freshOnce) {
            throw new V2exApiError('无法获取屏蔽操作凭证，请刷新后重试', 400, 'API_ERROR');
          }
          requestPath = `/${actionType}/${resolvedId}?once=${encodeURIComponent(freshOnce)}`;
        }

        const resHtml = await requestWeb(requestPath, {
          method: 'GET',
          refererPath: memberPath,
        });
        assertNotCloudflare(resHtml);
        assertWebLoggedIn(resHtml);
        emitWebBlacklistIfPresent(resHtml);
        return expectedBlocked;
      }

      if (memberId && memberId > 0) {
        const homeHtml = await requestSignedInWeb('/');
        assertNotCloudflare(homeHtml);
        assertWebLoggedIn(homeHtml);
        const once = parseOnceFromHtml(homeHtml);
        assertActionOnce(homeHtml, once, '无法获取屏蔽操作凭证，请刷新后重试');

        const resHtml = await requestWeb(
          `/${actionType}/${memberId}?once=${encodeURIComponent(once)}`,
          {
            method: 'GET',
            refererPath: '/',
          },
        );
        assertNotCloudflare(resHtml);
        assertWebLoggedIn(resHtml);
        emitWebBlacklistIfPresent(resHtml);
        return expectedBlocked;
      }

      throw new V2exApiError('缺少目标用户信息，无法同步屏蔽状态', 400, 'API_ERROR');
    },

    /** GET /settings/reset/blocked?once=:once 清除 V2EX 账号的全部屏蔽用户 */
    async resetBlocked(): Promise<void> {
      const homeHtml = await requestSignedInWeb('/');
      assertNotCloudflare(homeHtml);
      assertWebLoggedIn(homeHtml);
      const once = parseOnceFromHtml(homeHtml);
      assertActionOnce(homeHtml, once, '无法获取操作凭证，请刷新后重试');

      const resHtml = await requestWeb(`/settings/reset/blocked?once=${encodeURIComponent(once)}`, {
        method: 'GET',
        refererPath: '/settings/block',
      });
      assertNotCloudflare(resHtml);
      assertWebLoggedIn(resHtml);
      emitWebBlacklistIfPresent(resHtml);
    },

    /** GET /follow/:memberId?once=:once 或 /unfollow/:memberId?once=:once 关注/取消关注用户 */
    async toggleFollow(
      username: string,
      currentlyFollowing: boolean,
      memberIdOverride?: number,
      onceOverride?: string,
    ): Promise<boolean> {
      return withWebMutationLock(async () => {
        const memberPath = `/member/${encodeURIComponent(username)}`;
        const expectedFollowing = !currentlyFollowing;
        const actionType: 'unfollow' | 'follow' = currentlyFollowing ? 'unfollow' : 'follow';
        const unfollowRegex = /\/unfollow\/\d+/i;
        const followRegex = /\/follow\/\d+/i;

        const verifyFollowHtml = (resHtml: string): boolean => {
          const nowFollowing = unfollowRegex.test(resHtml);
          const nowUnfollowing = followRegex.test(resHtml) && !nowFollowing;
          return (expectedFollowing && nowFollowing) || (!expectedFollowing && nowUnfollowing);
        };

        const executeFromPageHtml = async (pageHtml: string): Promise<boolean> => {
          const exactMatch = pageHtml.match(
            new RegExp(`(\\/${actionType}\\/\\d+\\?once=\\d+)`, 'i'),
          );
          const anyFollowMatch = pageHtml.match(/\/(?:un)?follow\/(\d+)\?once=(\d+)/i);

          let requestPath: string;
          if (exactMatch?.[1]) {
            requestPath = exactMatch[1];
          } else {
            const resolvedId = anyFollowMatch?.[1] ? Number(anyFollowMatch[1]) : memberIdOverride;
            const freshOnce = anyFollowMatch?.[2] ?? parseOnceFromHtml(pageHtml);
            if (!resolvedId || !freshOnce) {
              throw new V2exApiError('无法获取关注操作凭证，请刷新后重试', 400, 'API_ERROR');
            }
            requestPath = `/${actionType}/${resolvedId}?once=${encodeURIComponent(freshOnce)}`;
          }

          const resHtml = await requestWeb(requestPath, {
            method: 'GET',
            refererPath: memberPath,
          });
          assertNotCloudflare(resHtml);
          assertWebLoggedIn(resHtml);
          const meta = captureWebPageMeta(resHtml);
          if (!meta.once) {
            invalidateSessionOnce();
          }

          return expectedFollowing;
        };

        const candidateOnce = resolveSessionOnce(onceOverride);
        if (memberIdOverride && candidateOnce) {
          const resHtml = await requestWeb(
            `/${actionType}/${memberIdOverride}?once=${encodeURIComponent(candidateOnce)}`,
            {
              method: 'GET',
              refererPath: memberPath,
            },
          );
          assertNotCloudflare(resHtml);
          assertWebLoggedIn(resHtml);

          if (verifyFollowHtml(resHtml)) {
            const meta = captureWebPageMeta(resHtml);
            if (!meta.once) {
              invalidateSessionOnce();
            }
            return expectedFollowing;
          }

          if (followRegex.test(resHtml) || unfollowRegex.test(resHtml)) {
            return executeFromPageHtml(resHtml);
          }
        }

        const pageHtml = await requestSignedInWeb(memberPath);
        assertNotCloudflare(pageHtml);
        assertWebLoggedIn(pageHtml);
        captureWebPageMeta(pageHtml);
        return executeFromPageHtml(pageHtml);
      });
    },

    /** GET / 或 /balance 解析当前账号金/银/铜币余额 */
    async balance(options?: { force?: boolean }): Promise<BalanceInfo | null> {
      const sessionRef = getWebSession();
      const readFreshPassiveBalance = (): BalanceInfo | null => {
        if (
          !options?.force &&
          latestPassiveBalance &&
          latestPassiveBalance.sessionRef === sessionRef &&
          Date.now() - latestPassiveBalance.fetchedAt < PASSIVE_META_TTL_MS
        ) {
          return latestPassiveBalance.balance;
        }
        return null;
      };

      const cachedPassive = readFreshPassiveBalance();
      if (cachedPassive) {
        return cachedPassive;
      }

      if (
        !options?.force &&
        activeSignedInMetaRequest &&
        activeSignedInMetaRequest.sessionRef === sessionRef
      ) {
        await activeSignedInMetaRequest.promise;
        const afterInFlight = readFreshPassiveBalance();
        if (afterInFlight) {
          return afterInFlight;
        }
      }

      const homeHtml = await fetchHomePageHtml({ bypassCache: options?.force });
      assertNotCloudflare(homeHtml);
      assertWebLoggedIn(homeHtml);
      const { balance: fromMeta } = captureWebPageMeta(homeHtml);
      const fromHome = fromMeta ?? parseBalanceFromHtml(homeHtml);
      if (fromHome) {
        return fromHome;
      }

      const balanceHtml = await requestSignedInWeb('/balance');
      assertNotCloudflare(balanceHtml);
      assertWebLoggedIn(balanceHtml);
      captureWebPageMeta(balanceHtml);
      return parseBalanceFromHtml(balanceHtml);
    },

    /** GET /mission/daily 检查当前账号今日签到状态 */
    async checkinStatus(): Promise<DailyCheckinStatus> {
      const html = await requestSignedInWeb('/mission/daily');
      assertNotCloudflare(html);
      assertWebLoggedIn(html);
      captureWebPageMeta(html);
      return parseDailyMissionHtml(html);
    },

    /**
     * 每日签到领取铜币（参考 liaoliao666/v2ex servicies/member.ts checkin）：
     * 1. GET /mission/daily 解析领取链接 `/mission/daily/redeem?once=...`
     * 2. GET /mission/daily/redeem?once=... 验证 `li.fa.fa-ok-sign` / 领取成功标记
     * 3. GET /balance 解析最新一条「每日登录」奖励铜币数与最新余额
     */
    async checkin(): Promise<DailyCheckinResult> {
      const missionHtml = await requestSignedInWeb('/mission/daily');
      assertNotCloudflare(missionHtml);
      assertWebLoggedIn(missionHtml);

      const status = parseDailyMissionHtml(missionHtml);
      if (!status.redeemPath) {
        if (status.checkedIn) {
          return {
            checkedIn: true,
            alreadyCheckedIn: true,
            amount: 0,
            streakDays: status.streakDays,
          };
        }
        throw new V2exApiError('未能获取签到链接，请稍后重试', 400, 'API_ERROR');
      }

      const redeemHtml = await requestWeb(status.redeemPath, {
        method: 'GET',
        refererPath: '/mission/daily',
      });
      assertNotCloudflare(redeemHtml);
      assertWebLoggedIn(redeemHtml);

      const redeemedStatus = parseDailyMissionHtml(redeemHtml);
      if (!redeemedStatus.checkedIn) {
        throw new V2exApiError('签到失败，请稍后重试', 400, 'API_ERROR');
      }

      let amount = 0;
      let balance: BalanceInfo | null = null;
      try {
        const balanceHtml = await requestWeb('/balance', {
          refererPath: '/mission/daily',
        });
        assertNotCloudflare(balanceHtml);
        assertWebLoggedIn(balanceHtml);
        amount = parseDailyCheckinAmountFromBalanceHtml(balanceHtml);
        balance = parseBalanceFromHtml(balanceHtml);
      } catch {
        // 签到已成功，忽略余额页查询异常
      }

      return {
        checkedIn: true,
        alreadyCheckedIn: false,
        amount,
        streakDays: redeemedStatus.streakDays ?? status.streakDays,
        balance,
      };
    },
  },

  notifications: {
    /** GET /notifications?p=:page */
    async list(page = 1): Promise<PaginatedResult<NotificationItem>> {
      const path = page > 1 ? `/notifications?p=${page}` : '/notifications';
      const html = await requestSignedInWeb(path);
      if (
        html.includes('cf-browser-verification') ||
        html.includes('challenge-platform') ||
        /<title>\s*Just a moment/i.test(html)
      ) {
        throw new V2exApiError(
          '网页请求触发了 Cloudflare 验证，请稍后重试或绑定 API Token',
          403,
          'API_ERROR',
        );
      }
      assertWebLoggedIn(html);
      captureWebPageMeta(html);
      return parseWebNotificationsHtml(html, page);
    },

    /** POST /delete/notification/:id?once=:once */
    async remove(notificationId: number, onceOverride?: string): Promise<void> {
      return withWebMutationLock(async () => {
        const submitRemove = async (once: string) => {
          const resText = await requestWeb(
            `/delete/notification/${notificationId}?once=${encodeURIComponent(once)}`,
            {
              method: 'POST',
              refererPath: '/notifications',
              isAjax: true,
            },
          );

          assertNotCloudflare(resText);
          assertWebLoggedIn(resText);

          const trimmed = resText.trim();
          if (trimmed.startsWith('{')) {
            let parsed: { success?: boolean; message?: string; once?: unknown } | null = null;
            try {
              parsed = JSON.parse(trimmed) as {
                success?: boolean;
                message?: string;
                once?: unknown;
              };
            } catch {
              throw new V2exApiError('删除提醒响应异常，请刷新后重试', 400, 'API_ERROR');
            }
            if (parsed.success === false) {
              throw new V2exApiError(
                parsed.message || '删除提醒失败，请刷新后重试',
                400,
                'API_ERROR',
              );
            }
            const rawOnce =
              typeof parsed.once === 'number'
                ? String(parsed.once)
                : typeof parsed.once === 'string'
                  ? parsed.once.trim()
                  : undefined;
            if (rawOnce && /^\d+$/.test(rawOnce)) {
              recordSessionOnce(rawOnce);
            } else {
              invalidateSessionOnce();
            }
            return;
          }

          if (
            /<(?:!doctype|html|head|body)\b/i.test(trimmed) ||
            new RegExp(`id=["']n_${notificationId}["']`, 'i').test(trimmed)
          ) {
            throw new V2exApiError('删除提醒未生效，请刷新后重试', 400, 'API_ERROR');
          }

          invalidateSessionOnce();
        };

        const candidateOnce = resolveSessionOnce(onceOverride);
        if (candidateOnce) {
          try {
            await submitRemove(candidateOnce);
            return;
          } catch (err) {
            if (
              err instanceof V2exApiError &&
              (err.code === 'UNAUTHORIZED' ||
                err.code === 'RATE_LIMITED' ||
                err.code === 'NETWORK_ERROR' ||
                err.status === 403 ||
                /Cloudflare/i.test(err.message))
            ) {
              throw err;
            }
          }
        }

        const html = await requestSignedInWeb('/notifications');
        assertNotCloudflare(html, '网页请求触发了 Cloudflare 验证，请稍后重试或绑定 API Token');
        assertWebLoggedIn(html);
        captureWebPageMeta(html);

        const itemOnceMatch = html.match(
          new RegExp(`deleteNotification\\(${notificationId},\\s*['"]?(\\d+)['"]?\\)`, 'i'),
        );
        const once = itemOnceMatch?.[1] ?? parseOnceFromHtml(html);
        assertActionOnce(html, once, '无法获取删除提醒凭证，请刷新后重试');
        await submitRemove(once);
      });
    },
  },

  nodes: {
    /** GET /go/:nodeName 解析当前用户对该节点的收藏（关注）状态、nodeId 与 once */
    async actionState(nodeName: string): Promise<NodeActionState> {
      const nodePath = `/go/${encodeURIComponent(nodeName)}`;
      const html = await requestSignedInWeb(nodePath);
      assertNotCloudflare(html);
      assertWebLoggedIn(html);
      captureWebPageMeta(html);

      const favMatch = html.match(/\/(un)?favorite\/node\/(\d+)(?:\?once=(\d+))?/i);
      const isFavorite = Boolean(favMatch?.[1]) || /\/unfavorite\/node\/\d+/i.test(html);
      const nodeId = favMatch?.[2] ? Number(favMatch[2]) : undefined;
      const once = favMatch?.[3] ?? parseOnceFromHtml(html);
      recordSessionOnce(once);

      return { nodeId, once, isFavorite };
    },

    /** GET /favorite/node/:nodeId?once=:once 或 /unfavorite/node/:nodeId?once=:once 关注/取消关注节点 */
    async toggleFavorite(
      nodeName: string,
      currentlyFavorite: boolean,
      nodeIdOverride?: number,
      onceOverride?: string,
    ): Promise<boolean> {
      return withWebMutationLock(async () => {
        const nodePath = `/go/${encodeURIComponent(nodeName)}`;
        const expectedFavorite = !currentlyFavorite;
        const actionType: 'unfavorite' | 'favorite' = currentlyFavorite ? 'unfavorite' : 'favorite';
        const unfavoriteRegex = /\/unfavorite\/node\/(\d+)/i;
        const favoriteRegex = /\/favorite\/node\/(\d+)/i;

        const verifyFavoriteHtml = (resHtml: string): boolean => {
          const nowFavorite = unfavoriteRegex.test(resHtml);
          const nowUnfavorite = favoriteRegex.test(resHtml) && !nowFavorite;
          return (expectedFavorite && nowFavorite) || (!expectedFavorite && nowUnfavorite);
        };

        const executeFromPageHtml = async (pageHtml: string): Promise<boolean> => {
          if (expectedFavorite && unfavoriteRegex.test(pageHtml)) {
            captureWebPageMeta(pageHtml);
            return true;
          }
          if (
            !expectedFavorite &&
            favoriteRegex.test(pageHtml) &&
            !unfavoriteRegex.test(pageHtml)
          ) {
            captureWebPageMeta(pageHtml);
            return false;
          }

          const exactHrefMatch = pageHtml.match(
            new RegExp(`href=["'](\\/${actionType}\\/node\\/\\d+[^"']*)["']`, 'i'),
          );

          let requestPath: string;
          if (exactHrefMatch?.[1]) {
            requestPath = exactHrefMatch[1].replace(/&amp;/g, '&');
          } else {
            const anyFavMatch = pageHtml.match(/\/(?:un)?favorite\/node\/(\d+)(?:\?once=(\d+))?/i);
            const resolvedNodeId =
              (anyFavMatch?.[1] ? Number(anyFavMatch[1]) : undefined) ?? nodeIdOverride;
            const freshOnce = anyFavMatch?.[2] ?? parseOnceFromHtml(pageHtml);
            assertActionOnce(pageHtml, freshOnce, '无法获取节点关注凭证，请刷新后重试');
            if (!resolvedNodeId) {
              throw new V2exApiError('无法解析节点信息，请刷新后重试', 400, 'API_ERROR');
            }
            requestPath = `/${actionType}/node/${resolvedNodeId}?once=${encodeURIComponent(freshOnce)}`;
          }

          const resHtml = await requestWeb(requestPath, {
            method: 'GET',
            refererPath: nodePath,
          });

          assertNotCloudflare(resHtml);
          assertWebLoggedIn(resHtml);

          if (!verifyFavoriteHtml(resHtml)) {
            invalidateSessionOnce();
            throw new V2exApiError(
              expectedFavorite ? '关注节点未生效，请刷新后重试' : '取消关注未生效，请刷新后重试',
              400,
              'API_ERROR',
            );
          }

          const meta = captureWebPageMeta(resHtml);
          if (!meta.once) {
            invalidateSessionOnce();
          }
          return expectedFavorite;
        };

        const candidateOnce = resolveSessionOnce(onceOverride);
        if (nodeIdOverride && candidateOnce) {
          const resHtml = await requestWeb(
            `/${actionType}/node/${nodeIdOverride}?once=${encodeURIComponent(candidateOnce)}`,
            {
              method: 'GET',
              refererPath: nodePath,
            },
          );
          assertNotCloudflare(resHtml);
          assertWebLoggedIn(resHtml);

          if (verifyFavoriteHtml(resHtml)) {
            const meta = captureWebPageMeta(resHtml);
            if (!meta.once) {
              invalidateSessionOnce();
            }
            return expectedFavorite;
          }

          const hasNodeHint =
            unfavoriteRegex.test(resHtml) ||
            favoriteRegex.test(resHtml) ||
            Boolean(parseOnceFromHtml(resHtml));
          if (hasNodeHint) {
            return executeFromPageHtml(resHtml);
          }
        }

        const pageHtml = await requestSignedInWeb(nodePath);
        assertNotCloudflare(pageHtml);
        assertWebLoggedIn(pageHtml);
        captureWebPageMeta(pageHtml);
        return executeFromPageHtml(pageHtml);
      });
    },
  },

  search: {
    /** GET https://www.sov2ex.com/api/search */
    async topics(
      query: string,
      page = 1,
      sort: SearchSortMode = 'sumup',
    ): Promise<PaginatedResult<TopicSummary>> {
      const trimmed = query.trim();
      if (!trimmed) {
        return { items: [], page: 1, hasMore: false, source: 'web' };
      }

      const from = (page - 1) * SEARCH_PAGE_SIZE;
      const url = `https://www.sov2ex.com/api/search?q=${encodeURIComponent(trimmed)}&from=${from}&size=${SEARCH_PAGE_SIZE}&sort=${sort}`;

      const res = await fetch(url, {
        headers: { Accept: 'application/json' },
      });

      if (!res.ok) {
        throw new V2exApiError(`搜索服务暂不可用 (${res.status})`, res.status, 'API_ERROR');
      }

      const json = (await res.json()) as Sov2exResponse;
      const hits = json.hits ?? [];
      const total = json.total ?? 0;

      const items: TopicSummary[] = hits.map((hit) => {
        const src = hit._source;
        const parsedTime = src.created ? Date.parse(src.created) : NaN;
        const created = Number.isNaN(parsedTime) ? 0 : Math.floor(parsedTime / 1000);
        return {
          id: src.id || Number(hit._id),
          title: src.title ?? '',
          content: src.content,
          replies: src.replies ?? 0,
          created,
          member: src.member ? { username: src.member } : undefined,
        };
      });

      return {
        items,
        page,
        hasMore: from + items.length < total && items.length >= SEARCH_PAGE_SIZE,
        source: 'web',
      };
    },
  },

  settings: {
    /** GET /settings 解析当前账号的网页楼中楼样式及表单基线 */
    async getReplyThreadStyle(): Promise<ReplyThreadSettingsInfo> {
      const html = await requestSignedInWeb('/settings');
      assertNotCloudflare(html);
      assertWebLoggedIn(html);

      const info = parseReplyThreadSettingsHtml(html);
      if (!info) {
        throw new V2exApiError('未能从网页设置中解析楼中楼样式选项', 400, 'API_ERROR');
      }
      return info;
    },

    /** GET + POST /settings 修改楼中楼样式（完整保留表单中其他个人设置） */
    async setReplyThreadStyle(style: ReplyThreadStyle): Promise<ReplyThreadStyle> {
      const html = await requestSignedInWeb('/settings');
      assertNotCloudflare(html);
      assertWebLoggedIn(html);

      const info = parseReplyThreadSettingsHtml(html);
      if (!info) {
        throw new V2exApiError('未能从网页设置中解析楼中楼样式选项', 400, 'API_ERROR');
      }

      const targetOption = info.options.find((opt) => opt.style === style);
      if (!targetOption) {
        throw new V2exApiError('网页设置暂不支持该楼中楼样式', 400, 'API_ERROR');
      }

      const formPairs: [string, string][] = [
        ...info.baseFields,
        [info.fieldName, targetOption.value],
      ];

      const resHtml = await requestWeb(info.formAction || '/settings', {
        method: 'POST',
        formBody: formPairs,
        refererPath: '/settings',
        includeOrigin: true,
      });

      assertNotCloudflare(resHtml);
      assertWebLoggedIn(resHtml);

      const problem = parseProblemFromHtml(resHtml);
      if (problem) {
        throw new V2exApiError(problem, 400, 'API_ERROR');
      }

      invalidateTopicPageCache();
      const updated = parseReplyThreadSettingsHtml(resHtml);
      return updated?.currentStyle ?? style;
    },
  },
} as const;
