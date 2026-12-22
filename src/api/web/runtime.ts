import { Platform } from 'react-native';

import {
  ensureNativeAuthCookieSynced,
  logSessionExpiredCookieDiagnostics,
} from '@/api/authCookie';
import {
  clearStoredA2OCookieForSession,
  enableStoredCookieOnlyFallback,
  getWebSession,
  getWebSessionKey,
  hasWebSession,
  isStoredCookieOnlyFallbackActive,
  isWebSessionExpired,
  notifyWebSessionActive,
  notifyWebSessionExpired,
  requestWeb,
  V2exApiError,
  type WebRequestOptions,
} from '@/api/client';
import { extractA2CookiePair, extractA2OCookiePair } from '@/api/cookieParser';
import type { ParsedTopicPageBundle } from '@/api/nativeHtmlParser';
import {
  parseBalanceFromHtml,
  parseMessageFromHtml,
  parseOnceFromHtml,
  parseProblemFromHtml,
  parseWebBlacklistFromHtml,
  parseWebUserFromHtml,
  type BalanceInfo,
  type WebBlacklistSnapshot,
} from '@/api/parsers';
import type { Reply } from '@/api/types';
import type {
  PassiveBalanceEntry,
  PassiveBlacklistEntry,
  TopicReplySubmissionEntry,
  WebBalanceListener,
  WebBlacklistListener,
} from '@/api/web/types';

export const SEARCH_PAGE_SIZE = 20;
export const AUTH_REQUIRED_SECTION_TABS = new Set(['nodes', 'members']);
export const TOPIC_PAGE_CACHE_TTL_MS = 1_500;
export const MAX_TOPIC_PAGE_CACHE_SIZE = 4;
export const HOME_PAGE_CACHE_TTL_MS = 5_000;
export const PASSIVE_META_TTL_MS = 15_000;
export const PASSIVE_SESSION_VERIFY_COOLDOWN_MS = 60_000;
export const SESSION_ONCE_TTL_MS = 10 * 60 * 1000;
export const REPLY_SUBMISSION_CACHE_TTL_MS = 10_000;

interface TopicPageCacheEntry {
  html: string;
  fetchedAt: number;
  sessionRef: ReturnType<typeof getWebSession>;
}

interface TopicAnyPageCacheEntry extends TopicPageCacheEntry {
  page: number;
}

interface TopicAnyPageInFlightEntry {
  page: number;
  promise: Promise<string>;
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

const topicPageInFlight = new Map<number, Promise<string>>();
export const topicPageCache = new Map<number, TopicPageCacheEntry>();
const topicAnyPageInFlight = new Map<number, TopicAnyPageInFlightEntry>();
const topicAnyPageCache = new Map<number, TopicAnyPageCacheEntry>();

function setTopicAnyPageCache(topicId: number, entry: TopicAnyPageCacheEntry): void {
  const now = entry.fetchedAt;
  for (const [id, existing] of topicAnyPageCache.entries()) {
    if (now - existing.fetchedAt >= TOPIC_PAGE_CACHE_TTL_MS) {
      topicAnyPageCache.delete(id);
    }
  }
  topicAnyPageCache.delete(topicId);
  while (topicAnyPageCache.size >= MAX_TOPIC_PAGE_CACHE_SIZE) {
    const oldestKey = topicAnyPageCache.keys().next().value;
    if (oldestKey === undefined) break;
    topicAnyPageCache.delete(oldestKey);
  }
  topicAnyPageCache.set(topicId, entry);
}

export function setTopicPageCache(topicId: number, entry: TopicPageCacheEntry): void {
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

export const topicReplyParentFieldCache = new Map<
  number,
  { fieldName: string; sessionRef: ReturnType<typeof getWebSession> }
>();

let cachedSessionOnce: SessionOnceEntry | null = null;
let homePageCache: HomePageCacheEntry | null = null;
let homePageInFlight: {
  sessionRef: ReturnType<typeof getWebSession>;
  promise: Promise<string>;
} | null = null;
let dailyMissionPageCache: HomePageCacheEntry | null = null;
let dailyMissionPageInFlight: {
  sessionRef: ReturnType<typeof getWebSession>;
  promise: Promise<string>;
} | null = null;
let latestPassiveBalance: PassiveBalanceEntry | null = null;
let latestPassiveBlacklist: PassiveBlacklistEntry | null = null;
let activeSignedInMetaRequest: {
  sessionRef: ReturnType<typeof getWebSession>;
  promise: Promise<void>;
} | null = null;
let passiveSessionVerifyInFlight: {
  sessionRef: ReturnType<typeof getWebSession>;
  promise: Promise<void>;
} | null = null;
let lastPassiveSessionVerify: {
  sessionRef: ReturnType<typeof getWebSession>;
  at: number;
} | null = null;
let lastTopicReplySubmission: TopicReplySubmissionEntry | null = null;
let webMutationQueue: Promise<unknown> = Promise.resolve();

export function getLatestPassiveBalance(): PassiveBalanceEntry | null {
  return latestPassiveBalance;
}

export function getLatestPassiveBlacklist(): PassiveBlacklistEntry | null {
  return latestPassiveBlacklist;
}

export function getActiveSignedInMetaRequest(): {
  sessionRef: ReturnType<typeof getWebSession>;
  promise: Promise<void>;
} | null {
  return activeSignedInMetaRequest;
}

export function setLastTopicReplySubmission(entry: TopicReplySubmissionEntry | null): void {
  lastTopicReplySubmission = entry;
}

export function withWebMutationLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = webMutationQueue.catch(() => undefined).then(fn);
  webMutationQueue = next.catch(() => undefined);
  return next;
}

export function recordSessionOnce(once?: string): void {
  if (!once || !/^\d+$/.test(once)) return;
  cachedSessionOnce = {
    once,
    updatedAt: Date.now(),
    sessionRef: getWebSession(),
  };
}

export function invalidateSessionOnce(): void {
  cachedSessionOnce = {
    once: '',
    updatedAt: Date.now(),
    sessionRef: getWebSession(),
  };
}

export function resolveSessionOnce(preferredOnce?: string): string | undefined {
  const sessionRef = getWebSession();
  if (
    cachedSessionOnce &&
    cachedSessionOnce.sessionRef === sessionRef &&
    Date.now() - cachedSessionOnce.updatedAt < SESSION_ONCE_TTL_MS
  ) {
    return cachedSessionOnce.once || undefined;
  }
  return preferredOnce && /^\d+$/.test(preferredOnce) ? preferredOnce : undefined;
}

export function getCachedWebOnce(): string | undefined {
  const sessionRef = getWebSession();
  if (
    cachedSessionOnce &&
    cachedSessionOnce.sessionRef === sessionRef &&
    cachedSessionOnce.once &&
    Date.now() - cachedSessionOnce.updatedAt < SESSION_ONCE_TTL_MS
  ) {
    return cachedSessionOnce.once;
  }
  return undefined;
}

export function clearWebRuntimeCaches(): void {
  topicPageCache.clear();
  topicPageInFlight.clear();
  topicAnyPageCache.clear();
  topicAnyPageInFlight.clear();
  topicReplyParentFieldCache.clear();
  cachedSessionOnce = null;
  homePageCache = null;
  homePageInFlight = null;
  dailyMissionPageCache = null;
  dailyMissionPageInFlight = null;
  latestPassiveBalance = null;
  latestPassiveBlacklist = null;
  activeSignedInMetaRequest = null;
  passiveSessionVerifyInFlight = null;
  lastPassiveSessionVerify = null;
  lastTopicReplySubmission = null;
  webMutationQueue = Promise.resolve();
}

export function invalidateTopicPageCache(topicId?: number): void {
  if (topicId !== undefined) {
    topicPageCache.delete(topicId);
    topicPageInFlight.delete(topicId);
    topicAnyPageCache.delete(topicId);
    topicAnyPageInFlight.delete(topicId);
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

export function trackSignedInMetaRequest<T>(task: Promise<T>): Promise<T> {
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

export async function fetchTopicPage1Html(
  topicId: number,
  options?: { timeoutMs?: number; bypassCache?: boolean; requireSignedIn?: boolean },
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

  const useSignedInRequest =
    hasWebSession() &&
    (Boolean(options?.requireSignedIn) ||
      (!isWebSessionExpired() && Boolean(extractA2CookiePair(sessionRef?.cookie))));
  const rawTask = (
    useSignedInRequest
      ? requestSignedInWeb(`/t/${topicId}`, options)
      : requestWeb(`/t/${topicId}`, options)
  ).then((html) => {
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

export async function fetchTopicPageHtml(
  topicId: number,
  page = 1,
  options?: { timeoutMs?: number; bypassCache?: boolean; requireSignedIn?: boolean },
): Promise<string> {
  if (page <= 1) {
    return fetchTopicPage1Html(topicId, options);
  }

  const sessionRef = getWebSession();
  if (!options?.bypassCache && !options?.timeoutMs) {
    const existing = topicAnyPageInFlight.get(topicId);
    if (existing && existing.page === page && existing.sessionRef === sessionRef) {
      return existing.promise;
    }
  }

  const useSignedInRequest =
    hasWebSession() &&
    (Boolean(options?.requireSignedIn) ||
      (!isWebSessionExpired() && Boolean(extractA2CookiePair(sessionRef?.cookie))));
  const path = `/t/${topicId}?p=${page}`;
  const rawTask = (
    useSignedInRequest ? requestSignedInWeb(path, options) : requestWeb(path, options)
  ).then((html) => {
    setTopicAnyPageCache(topicId, {
      html,
      page,
      fetchedAt: Date.now(),
      sessionRef,
    });
    captureWebPageMeta(html);
    return html;
  });

  const entry: TopicAnyPageInFlightEntry = {
    page,
    sessionRef,
    promise: Promise.resolve(''),
  };
  const task = (hasWebSession() ? trackSignedInMetaRequest(rawTask) : rawTask).finally(() => {
    if (topicAnyPageInFlight.get(topicId) === entry) {
      topicAnyPageInFlight.delete(topicId);
    }
  });
  entry.promise = task;

  if (!options?.bypassCache && !options?.timeoutMs) {
    topicAnyPageInFlight.set(topicId, entry);
  }
  return task;
}

export async function fetchTopicAnyPageHtml(
  topicId: number,
): Promise<{ html: string; page: number }> {
  const sessionRef = getWebSession();
  const now = Date.now();

  let bestCached: { html: string; page: number; fetchedAt: number } | null = null;
  const cachedPage1 = topicPageCache.get(topicId);
  if (cachedPage1) {
    if (cachedPage1.sessionRef === sessionRef && now - cachedPage1.fetchedAt < TOPIC_PAGE_CACHE_TTL_MS) {
      bestCached = { html: cachedPage1.html, page: 1, fetchedAt: cachedPage1.fetchedAt };
    } else {
      topicPageCache.delete(topicId);
    }
  }

  const cachedAny = topicAnyPageCache.get(topicId);
  if (cachedAny) {
    if (cachedAny.sessionRef === sessionRef && now - cachedAny.fetchedAt < TOPIC_PAGE_CACHE_TTL_MS) {
      if (!bestCached || cachedAny.fetchedAt >= bestCached.fetchedAt) {
        bestCached = { html: cachedAny.html, page: cachedAny.page, fetchedAt: cachedAny.fetchedAt };
      }
    } else {
      topicAnyPageCache.delete(topicId);
    }
  }

  if (bestCached) {
    return { html: bestCached.html, page: bestCached.page };
  }

  const inFlightPage1 = topicPageInFlight.get(topicId);
  if (inFlightPage1) {
    return { html: await inFlightPage1, page: 1 };
  }

  const inFlightAny = topicAnyPageInFlight.get(topicId);
  if (inFlightAny && inFlightAny.sessionRef === sessionRef) {
    try {
      return { html: await inFlightAny.promise, page: inFlightAny.page };
    } catch {
      // Fall back to page 1 if the in-flight page-N fetch fails.
    }
  }

  return { html: await fetchTopicPage1Html(topicId), page: 1 };
}

export async function fetchHomePageHtml(options?: { bypassCache?: boolean }): Promise<string> {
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

export async function fetchDailyMissionPageHtml(options?: {
  bypassCache?: boolean;
}): Promise<string> {
  const sessionRef = getWebSession();
  const cached = !options?.bypassCache ? dailyMissionPageCache : null;
  if (
    cached &&
    cached.sessionRef === sessionRef &&
    Date.now() - cached.fetchedAt < HOME_PAGE_CACHE_TTL_MS
  ) {
    return cached.html;
  }

  if (
    !options?.bypassCache &&
    dailyMissionPageInFlight &&
    dailyMissionPageInFlight.sessionRef === sessionRef
  ) {
    return dailyMissionPageInFlight.promise;
  }

  const rawTask = requestSignedInWeb('/mission/daily').then((html) => {
    assertNotCloudflare(html);
    assertWebLoggedIn(html);
    dailyMissionPageCache = {
      html,
      fetchedAt: Date.now(),
      sessionRef,
    };
    captureWebPageMeta(html);
    return html;
  });

  const entry = {
    sessionRef,
    promise: rawTask.finally(() => {
      if (dailyMissionPageInFlight === entry) {
        dailyMissionPageInFlight = null;
      }
    }),
  };

  if (!options?.bypassCache) {
    dailyMissionPageInFlight = entry;
  }
  return entry.promise;
}

export function extractCreatedTopicId(finalUrl: string, html: string): number | undefined {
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

export function isCloudflareChallenge(html: string): boolean {
  return (
    html.includes('cf-browser-verification') ||
    html.includes('challenge-platform') ||
    /<title>\s*Just a moment/i.test(html)
  );
}

export function assertNotCloudflare(
  html: string,
  hint = '网页请求触发了 Cloudflare 验证，请稍后重试',
): void {
  if (isCloudflareChallenge(html)) {
    throw new V2exApiError(hint, 403, 'API_ERROR');
  }
}

export function isTwoFactorPage(html: string): boolean {
  return (
    /id=["']otp_code["']/i.test(html) ||
    /<form\b[^>]*\baction=["'][^"']*\/2fa(?:[?"'#]|["'])/i.test(html)
  );
}

export function isSignedInHtml(html: string): boolean {
  return html.includes('/signout') || html.includes('登出') || html.includes('Sign Out');
}

export function isSigninPageHtml(html: string): boolean {
  return /\b(?:href|action)=["']\/signin(?:[?"'#]|$)/i.test(html) && !isSignedInHtml(html);
}

export function syncWebSessionHealthFromHtml(html: string): void {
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

export function throwWebExpired(
  message: string,
  context?: { path?: string; finalUrl?: string },
): never {
  if (hasWebSession() && !isWebSessionExpired()) {
    void logSessionExpiredCookieDiagnostics({
      path: context?.path,
      finalUrl: context?.finalUrl,
      hasStoredA2: Boolean(extractA2CookiePair(getWebSession()?.cookie)),
    });
  }
  notifyWebSessionExpired();
  throw new V2exApiError(message, 401, 'UNAUTHORIZED');
}

export function assertWebLoggedIn(html: string): void {
  if (isTwoFactorPage(html)) {
    throwWebExpired('当前网页会话尚未完成两步验证，请前往「网页登录」完成两步验证');
  }
  if (isSigninPageHtml(html)) {
    throwWebExpired('网页登录态已过期，请重新登录');
  }
  syncWebSessionHealthFromHtml(html);
}

export function isRecoverableAuthGateHtml(html: string): boolean {
  if (isCloudflareChallenge(html)) return false;
  if (isSigninPageHtml(html)) return true;
  if (isTwoFactorPage(html) && Boolean(extractA2OCookiePair(getWebSession()?.cookie))) {
    return true;
  }
  return false;
}

export async function requestSignedInWeb(
  path: string,
  options?: WebRequestOptions,
): Promise<string> {
  const initialSessionKey = getWebSessionKey(getWebSession());
  const html = await requestWeb(path, options);
  if (
    initialSessionKey &&
    getWebSessionKey(getWebSession()) === initialSessionKey &&
    hasWebSession() &&
    (!options?.method || options.method === 'GET') &&
    isRecoverableAuthGateHtml(html)
  ) {
    const syncResult = await ensureNativeAuthCookieSynced(getWebSession(), {
      reason: 'request_signed_in_retry',
      forceRestoreStored: true,
    });
    if (getWebSessionKey(getWebSession()) !== initialSessionKey) {
      return html;
    }
    let restoredHtml: string | undefined;
    if (syncResult.restored) {
      restoredHtml = await requestWeb(path, options);
      if (getWebSessionKey(getWebSession()) !== initialSessionKey) {
        return restoredHtml;
      }
      if (!isRecoverableAuthGateHtml(restoredHtml)) {
        return restoredHtml;
      }
    }

    if (
      Platform.OS !== 'web' &&
      !options?.useStoredCookieOnly &&
      !isStoredCookieOnlyFallbackActive() &&
      extractA2CookiePair(getWebSession()?.cookie)
    ) {
      const retryHtml = await requestWeb(path, { ...options, useStoredCookieOnly: true });
      if (getWebSessionKey(getWebSession()) === initialSessionKey) {
        if (isSignedInHtml(retryHtml)) {
          enableStoredCookieOnlyFallback(getWebSession());
        } else if (
          isTwoFactorPage(retryHtml) &&
          Boolean(extractA2OCookiePair(getWebSession()?.cookie))
        ) {
          clearStoredA2OCookieForSession(getWebSession());
        }
      }
      return retryHtml;
    }

    if (restoredHtml !== undefined) {
      if (
        getWebSessionKey(getWebSession()) === initialSessionKey &&
        isTwoFactorPage(restoredHtml) &&
        Boolean(extractA2OCookiePair(getWebSession()?.cookie))
      ) {
        clearStoredA2OCookieForSession(getWebSession());
      }
      return restoredHtml;
    }

    return requestWeb(path, options);
  }
  return html;
}

export function assertActionOnce(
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

export function parseAjaxSuccessJson(resText: string, fallbackMessage: string): { once?: string } {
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

export function isNonRetryableThankError(err: unknown): boolean {
  if (!(err instanceof V2exApiError)) return false;
  if (err.code === 'UNAUTHORIZED' || err.code === 'RATE_LIMITED' || err.code === 'NETWORK_ERROR') {
    return true;
  }
  if (err.status === 403 || /Cloudflare/i.test(err.message)) {
    return true;
  }
  return /(?:已经感谢|不能感谢|余额不足|铜币不足|too young|权限)/i.test(err.message);
}

export function throwIfAborted(signal?: AbortSignal): void {
  if (!signal?.aborted) return;
  const err = new Error('Aborted');
  err.name = 'AbortError';
  throw err;
}

export async function runWithSolanaNetworkRetry<T>(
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

export function emitWebBlacklistIfPresent(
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

export async function verifyPassiveWebSession(options?: {
  force?: boolean;
  reason?: string;
}): Promise<void> {
  if (!hasWebSession() || isWebSessionExpired()) {
    return;
  }

  const sessionRef = getWebSession();
  if (passiveSessionVerifyInFlight && passiveSessionVerifyInFlight.sessionRef === sessionRef) {
    return passiveSessionVerifyInFlight.promise;
  }

  const now = Date.now();
  if (
    !options?.force &&
    lastPassiveSessionVerify &&
    lastPassiveSessionVerify.sessionRef === sessionRef &&
    now - lastPassiveSessionVerify.at < PASSIVE_SESSION_VERIFY_COOLDOWN_MS
  ) {
    return;
  }

  lastPassiveSessionVerify = { sessionRef, at: now };

  const task = (async () => {
    try {
      await ensureNativeAuthCookieSynced(sessionRef, {
        reason: options?.reason ?? 'passive_browse_detect',
      });
      if (getWebSession() !== sessionRef || !hasWebSession() || isWebSessionExpired()) {
        return;
      }

      const checkHtml =
        homePageInFlight && homePageInFlight.sessionRef === sessionRef
          ? await homePageInFlight.promise
          : await requestSignedInWeb('/');

      if (getWebSession() !== sessionRef || !hasWebSession() || isWebSessionExpired()) {
        return;
      }

      if (isCloudflareChallenge(checkHtml)) {
        return;
      }

      if (isTwoFactorPage(checkHtml) || isSigninPageHtml(checkHtml)) {
        void logSessionExpiredCookieDiagnostics({
          path: '/',
          hasStoredA2: Boolean(extractA2CookiePair(sessionRef?.cookie)),
        });
        notifyWebSessionExpired();
        return;
      }

      if (isSignedInHtml(checkHtml)) {
        syncWebSessionHealthFromHtml(checkHtml);
        captureWebPageMeta(checkHtml);
      }
    } catch {
      // Swallow transient network or abort errors during passive background verification
    }
  })();

  const entry = {
    sessionRef,
    promise: task.finally(() => {
      if (passiveSessionVerifyInFlight === entry) {
        passiveSessionVerifyInFlight = null;
      }
    }),
  };

  passiveSessionVerifyInFlight = entry;
  return entry.promise;
}

export function captureWebPageMeta(
  html: string,
  preParsed?: {
    blacklist?: WebBlacklistSnapshot;
    once?: string;
    skipBalance?: boolean;
    detectPassiveExpiry?: boolean;
  },
): { blacklist: WebBlacklistSnapshot; once?: string; balance: BalanceInfo | null } {
  const blacklist = emitWebBlacklistIfPresent(html, preParsed?.blacklist);
  if (!isSignedInHtml(html)) {
    if (
      preParsed?.detectPassiveExpiry &&
      hasWebSession() &&
      !isWebSessionExpired() &&
      !isCloudflareChallenge(html) &&
      (isTwoFactorPage(html) || isSigninPageHtml(html))
    ) {
      void verifyPassiveWebSession({ reason: 'passive_browse_detect' });
    }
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
