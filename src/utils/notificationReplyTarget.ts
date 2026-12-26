import { parseNotificationTopicLink } from '@/api/parsers/notifications';
import {
  getRepliesPageSize,
  V2_REPLIES_PAGE_SIZE,
  WEB_REPLIES_PAGE_SIZE,
  type ReplySortOrder,
  type ReplySource,
} from '@/api/replySortUtils';
import type { NotificationItem, Reply } from '@/api/types';

export interface InitialReplyTarget {
  replyId?: number;
  floor?: number;
  page?: number;
  author?: string;
  snippet?: string;
}

export interface ReplyTargetRouteParams {
  replyId?: string;
  replyFloor?: string;
  page?: string;
  replyAuthor?: string;
  replySnippet?: string;
}

export const MAX_REPLY_SNIPPET_LENGTH = 80;
export const MAX_AUTO_PAGES_WITH_HINT = 10;
export const MAX_AUTO_PAGES_WITHOUT_HINT = 5;
export const INITIAL_REPLY_LOCATE_BANNER_DELAY_MS = 220;

const FALLBACK_UNKNOWN_ACTOR = 'V2EX 用户';

function normalizeTextForMatch(raw: string): string {
  return raw
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/(?:\.{3}|…)+$/, '')
    .trim()
    .toLowerCase();
}

export function buildReplySnippet(raw?: string): string | undefined {
  if (!raw) return undefined;
  const cleaned = raw.replace(/\s+/g, ' ').trim();
  if (!cleaned) return undefined;
  return cleaned.length > MAX_REPLY_SNIPPET_LENGTH
    ? cleaned.slice(0, MAX_REPLY_SNIPPET_LENGTH).trim()
    : cleaned;
}

export function hasInitialReplyTarget(target?: InitialReplyTarget | null): target is InitialReplyTarget {
  if (!target) return false;
  return Boolean(
    (target.replyId && target.replyId > 0) ||
      (target.floor && target.floor > 0) ||
      (target.page && target.page > 0) ||
      (target.snippet && target.snippet.trim().length > 0),
  );
}

/**
 * Extracts a reply jump target from a notification item.
 * Returns `undefined` for topic-level notifications (e.g. collect, thank-on-topic)
 * so they open at the top of the topic as usual.
 */
export function buildNotificationReplyTarget(
  item: NotificationItem,
  currentUsername?: string,
): InitialReplyTarget | undefined {
  if (!item.topicId) return undefined;

  if (item.kind === 'collect') {
    return undefined;
  }

  if (item.kind === 'thank' && item.targetKind !== 'reply') {
    return undefined;
  }

  const fallbackLink =
    item.replyId === undefined &&
    item.replyFloor === undefined &&
    item.replyPage === undefined &&
    item.rawText
      ? parseNotificationTopicLink(item.rawText)
      : undefined;

  const replyId = item.replyId ?? fallbackLink?.replyId;
  const floor = item.replyFloor ?? fallbackLink?.replyFloor;
  const page = item.replyPage ?? fallbackLink?.replyPage;
  const snippet = buildReplySnippet(item.payload);

  if (item.kind === 'other' && replyId === undefined && floor === undefined) {
    return undefined;
  }

  let author: string | undefined;
  if (item.kind === 'thank' && item.targetKind === 'reply') {
    author = currentUsername?.trim() || undefined;
  } else if (item.actorUsername && item.actorUsername !== FALLBACK_UNKNOWN_ACTOR) {
    author = item.actorUsername.trim() || undefined;
  }

  const target: InitialReplyTarget = {
    ...(replyId !== undefined ? { replyId } : {}),
    ...(floor !== undefined ? { floor } : {}),
    ...(page !== undefined ? { page } : {}),
    ...(author ? { author } : {}),
    ...(snippet ? { snippet } : {}),
  };

  return hasInitialReplyTarget(target) ? target : undefined;
}

export function serializeReplyTargetParams(
  target?: InitialReplyTarget | null,
): ReplyTargetRouteParams {
  if (!hasInitialReplyTarget(target)) return {};
  const params: ReplyTargetRouteParams = {};
  if (target.replyId !== undefined) params.replyId = String(target.replyId);
  if (target.floor !== undefined) params.replyFloor = String(target.floor);
  if (target.page !== undefined) params.page = String(target.page);
  if (target.author) params.replyAuthor = target.author;
  if (target.snippet) params.replySnippet = target.snippet;
  return params;
}

export function buildTopicRouteWithReplyTarget(
  topicId: number,
  target?: InitialReplyTarget | null,
): string {
  const params = serializeReplyTargetParams(target);
  const query = new URLSearchParams();
  if (params.replyId) query.set('replyId', params.replyId);
  if (params.replyFloor) query.set('replyFloor', params.replyFloor);
  if (params.page) query.set('page', params.page);
  if (params.replyAuthor) query.set('replyAuthor', params.replyAuthor);
  if (params.replySnippet) query.set('replySnippet', params.replySnippet);
  const qs = query.toString();
  return qs ? `/topic/${topicId}?${qs}` : `/topic/${topicId}`;
}

/**
 * Estimates the 1-based page number containing `target` for the active reply source.
 */
export function resolveTargetPageForSource(
  target: InitialReplyTarget,
  source: ReplySource,
): number | undefined {
  const pageSize = getRepliesPageSize(source);
  if (pageSize === null) return 1;

  if (target.floor && target.floor > 0) {
    return Math.max(1, Math.ceil(target.floor / pageSize));
  }

  if (target.page && target.page > 0) {
    if (source === 'web') return target.page;
    if (source === 'v2') {
      // V2EX links use web page numbers (100 replies/page); map to the first corresponding v2 page (20/page).
      const ratio = WEB_REPLIES_PAGE_SIZE / V2_REPLIES_PAGE_SIZE;
      return Math.max(1, (target.page - 1) * ratio + 1);
    }
  }

  return undefined;
}

/**
 * Returns true when `target` has an explicit floor/page hint that maps beyond page 1
 * for the active reply source.
 */
export function isTargetBeyondFirstPage(
  target: InitialReplyTarget | null | undefined,
  source: ReplySource,
): boolean {
  if (!target) return false;
  const targetPage = resolveTargetPageForSource(target, source);
  return targetPage !== undefined && targetPage > 1;
}

/**
 * Chooses the faster pagination direction (`default` from page 1 vs `latest` from the last page)
 * when jumping to a specific reply on a multi-page topic.
 * Returns `null` if `totalReplies` is not known yet.
 */
export function chooseInitialReplyTargetSort(options: {
  target: InitialReplyTarget;
  totalReplies?: number;
  source: ReplySource;
}): ReplySortOrder | null {
  const { target, totalReplies, source } = options;
  const pageSize = getRepliesPageSize(source);
  if (pageSize === null) return 'default';
  if (totalReplies === undefined || !Number.isFinite(totalReplies) || totalReplies <= 0) {
    return null;
  }

  const totalPages = Math.max(1, Math.ceil(totalReplies / pageSize));
  if (totalPages <= 1) return 'default';

  const targetPage = resolveTargetPageForSource(target, source);
  if (targetPage === undefined) return 'default';

  const clampedTargetPage = Math.min(Math.max(1, targetPage), totalPages);
  const fromStart = clampedTargetPage - 1;
  const fromEnd = totalPages - clampedTargetPage;

  if (clampedTargetPage > 1 && fromEnd < fromStart) {
    return 'latest';
  }
  return 'default';
}

/**
 * Determines whether the topic detail screen should automatically fetch another page
 * while locating an initial reply target.
 */
export function shouldAutoFetchMoreForTarget(options: {
  target: InitialReplyTarget;
  sortOrder: ReplySortOrder;
  loadedPages: readonly { page: number; source: ReplySource }[];
  hasNextPage: boolean;
}): boolean {
  const { target, sortOrder, loadedPages, hasNextPage } = options;
  if (!hasNextPage || loadedPages.length === 0) return false;

  const source = loadedPages[0].source;
  if (source === 'v1') return false;

  const targetPage = resolveTargetPageForSource(target, source);
  const maxAutoPages =
    targetPage !== undefined ? MAX_AUTO_PAGES_WITH_HINT : MAX_AUTO_PAGES_WITHOUT_HINT;
  if (loadedPages.length >= maxAutoPages) return false;

  if (targetPage === undefined) {
    return true;
  }

  const boundaryPage = loadedPages[loadedPages.length - 1].page;
  if (sortOrder === 'latest') {
    const minTargetBoundary = Math.max(1, targetPage - 1);
    return boundaryPage > minTargetBoundary;
  }

  // Allow +1 boundary page in case earlier replies were deleted/shifted across a page boundary.
  return boundaryPage < targetPage + 1;
}

export interface InitialReplyLocateMessageOptions {
  target: InitialReplyTarget;
  source: ReplySource;
  sortOrder: ReplySortOrder;
  loadedPagesCount: number;
  totalReplies?: number;
  isRefetching?: boolean;
  isWaitingForDirection?: boolean;
}

/**
 * Formats a concise status message for the floating banner while auto-locating
 * a notification / deep-link target reply across pages.
 */
export function formatInitialReplyLocateMessage(options: InitialReplyLocateMessageOptions): string {
  const {
    target,
    source,
    sortOrder,
    loadedPagesCount,
    totalReplies,
    isRefetching = false,
    isWaitingForDirection = false,
  } = options;

  const hasFloor = Boolean(target.floor && target.floor > 0);
  const hasPage = Boolean(target.page && target.page > 0);

  if (isRefetching) {
    return hasFloor
      ? `正在刷新回复以定位 #${target.floor} 楼…`
      : '正在刷新最新回复以定位…';
  }

  if (isWaitingForDirection || loadedPagesCount <= 0) {
    if (hasFloor) return `正在定位 #${target.floor} 楼…`;
    if (hasPage) return `正在前往第 ${target.page} 页…`;
    return '正在查找目标回复…';
  }

  const pageSize = getRepliesPageSize(source);
  const targetPage = resolveTargetPageForSource(target, source);
  let estimatedSteps: number | undefined;

  if (targetPage !== undefined && pageSize !== null) {
    if (sortOrder === 'latest' && totalReplies && Number.isFinite(totalReplies) && totalReplies > 0) {
      const totalPages = Math.max(1, Math.ceil(totalReplies / pageSize));
      const clampedTargetPage = Math.min(Math.max(1, targetPage), totalPages);
      estimatedSteps = Math.max(1, totalPages - clampedTargetPage + 1);
    } else if (sortOrder === 'default') {
      estimatedSteps = Math.max(1, targetPage);
    }
  }

  if (hasFloor) {
    if (estimatedSteps && estimatedSteps > 1 && loadedPagesCount < estimatedSteps) {
      return `正在前往 #${target.floor} 楼 · ${loadedPagesCount}/${estimatedSteps} 页`;
    }
    return `正在定位 #${target.floor} 楼 · 已加载 ${loadedPagesCount} 页`;
  }

  if (hasPage) {
    if (estimatedSteps && estimatedSteps > 1 && loadedPagesCount < estimatedSteps) {
      return `正在前往第 ${target.page} 页 · ${loadedPagesCount}/${estimatedSteps} 页`;
    }
    return `正在前往第 ${target.page} 页 · 已加载 ${loadedPagesCount} 页`;
  }

  return `正在查找目标回复 · 已加载 ${loadedPagesCount} 页`;
}

function matchesAuthor(reply: Reply, normalizedAuthor: string): boolean {
  return reply.member.username.trim().toLowerCase() === normalizedAuthor;
}

function matchesSnippet(reply: Reply, normalizedSnippet: string): boolean {
  if (!normalizedSnippet) return false;
  const normalizedContent = normalizeTextForMatch(reply.content);
  if (!normalizedContent) return false;
  if (normalizedContent.includes(normalizedSnippet)) return true;
  if (normalizedContent.length >= 6 && normalizedSnippet.includes(normalizedContent)) return true;
  return false;
}

function pickClosestToFloor(candidates: readonly Reply[], targetFloor: number): Reply | undefined {
  let best: Reply | undefined;
  let bestDist = Infinity;
  for (const item of candidates) {
    const dist = item.floor !== undefined ? Math.abs(item.floor - targetFloor) : Infinity;
    if (dist < bestDist) {
      bestDist = dist;
      best = item;
    }
  }
  return best ?? candidates[0];
}

/**
 * Finds the reply matching `target` in the currently loaded replies list.
 *
 * Matching order:
 * 1. Exact `replyId`
 * 2. `floor` verified by `author` / `snippet` (tolerating small floor shifts from deletions/concurrency)
 * 3. `author` + `snippet` (or unique `snippet` >= 6 chars) when no `floor` is available
 * 4. Exact `floor` fallback when `allowFloorFallback` is true (e.g. after candidate pages are exhausted)
 */
export function findMatchingReply(
  replies: readonly Reply[],
  target: InitialReplyTarget,
  options?: { allowFloorFallback?: boolean },
): Reply | undefined {
  if (replies.length === 0) return undefined;

  if (target.replyId && target.replyId > 0) {
    return replies.find((item) => item.id === target.replyId);
  }

  const normalizedAuthor = target.author?.trim().toLowerCase() ?? '';
  const normalizedSnippet = target.snippet ? normalizeTextForMatch(target.snippet) : '';

  if (target.floor && target.floor > 0) {
    const exactFloorReply = replies.find((item) => item.floor === target.floor);
    if (exactFloorReply) {
      const authorOk = !normalizedAuthor || matchesAuthor(exactFloorReply, normalizedAuthor);
      const snippetOk = !normalizedSnippet || matchesSnippet(exactFloorReply, normalizedSnippet);
      if (authorOk && snippetOk) {
        return exactFloorReply;
      }
    }

    if (normalizedAuthor && normalizedSnippet) {
      const bothMatched = replies.filter(
        (item) => matchesAuthor(item, normalizedAuthor) && matchesSnippet(item, normalizedSnippet),
      );
      if (bothMatched.length > 0) {
        return pickClosestToFloor(bothMatched, target.floor);
      }
    }

    // If exact floor matches the expected author (e.g. snippet differs due to link/image rendering), trust it.
    if (exactFloorReply && normalizedAuthor && matchesAuthor(exactFloorReply, normalizedAuthor)) {
      return exactFloorReply;
    }

    if (normalizedAuthor) {
      const nearbyAuthor = replies.filter(
        (item) =>
          matchesAuthor(item, normalizedAuthor) &&
          item.floor !== undefined &&
          Math.abs(item.floor - target.floor!) <= 5,
      );
      if (nearbyAuthor.length > 0) {
        return pickClosestToFloor(nearbyAuthor, target.floor);
      }
    }

    if (normalizedSnippet) {
      const nearbySnippet = replies.filter(
        (item) =>
          matchesSnippet(item, normalizedSnippet) &&
          item.floor !== undefined &&
          Math.abs(item.floor - target.floor!) <= 15,
      );
      if (nearbySnippet.length > 0) {
        return pickClosestToFloor(nearbySnippet, target.floor);
      }
    }

    if (options?.allowFloorFallback && exactFloorReply) {
      return exactFloorReply;
    }

    return undefined;
  }

  // No replyId and no floor (e.g. thank-on-reply or mention without #replyN): match by snippet (+ author).
  if (normalizedSnippet) {
    if (normalizedAuthor) {
      const bothMatched = replies.filter(
        (item) => matchesAuthor(item, normalizedAuthor) && matchesSnippet(item, normalizedSnippet),
      );
      if (bothMatched.length > 0) {
        return bothMatched[bothMatched.length - 1];
      }
    }

    if (normalizedSnippet.length >= 6) {
      const snippetMatched = replies.filter((item) => matchesSnippet(item, normalizedSnippet));
      if (snippetMatched.length === 1) {
        return snippetMatched[0];
      }
    }
  }

  return undefined;
}
