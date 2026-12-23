import { decodeHtmlEntities, stripHtml } from '@/api/parsers/common';
import { findBalancedElementByClass, removeBalancedElementsByClass } from '@/api/parsers/dom';
import type {
  NotificationItem,
  NotificationKind,
  NotificationTargetKind,
  PaginatedResult,
  RawNotification,
} from '@/api/types';
import { normalizeAvatarUrl } from '@/utils/format';

const ACTOR_OR_TOPIC_LINK_REGEX =
  /<a\b[^>]*\bhref\s*=\s*(?:"(?:https?:\/\/[^"]*)?\/(?:member|t)\/[^"]*"|'(?:https?:\/\/[^']*)?\/(?:member|t)\/[^']*')[^>]*>[\s\S]*?<\/a>/gi;

const DELETE_NOTIFICATION_LINK_REGEX =
  /<a\b[^>]*\bonclick\s*=\s*(?:"[^"]*deleteNotification[^"]*"|'[^']*deleteNotification[^']*')[^>]*>[\s\S]*?<\/a>/gi;

const DELETE_NOTIFICATION_HREF_REGEX =
  /<a\b[^>]*\bhref\s*=\s*(?:"[^"]*\/delete\/notification\/[^"]*"|'[^']*\/delete\/notification\/[^']*')[^>]*>[\s\S]*?<\/a>/gi;

const MEMBER_OR_TOPIC_LINK_TEST_REGEX =
  /\bhref\s*=\s*["'](?:https?:\/\/[^"']*)?\/(?:member|t)\//i;

const NOTIFICATION_TOPIC_LINK_REGEX =
  /href=["']((?:https?:\/\/[^"']*)?\/t\/(\d+)[^"']*)["'][^>]*>([\s\S]*?)<\/a>/i;

function parsePositiveInt(raw?: string): number | undefined {
  if (!raw || !/^\d+$/.test(raw)) return undefined;
  const num = Number(raw);
  return Number.isSafeInteger(num) && num > 0 ? num : undefined;
}

export interface ParsedNotificationTopicLink {
  topicId: number;
  topicTitle?: string;
  replyId?: number;
  replyFloor?: number;
  replyPage?: number;
}

export function parseNotificationTopicLink(html: string): ParsedNotificationTopicLink | undefined {
  const match = html.match(NOTIFICATION_TOPIC_LINK_REGEX);
  if (!match) return undefined;
  const topicId = parsePositiveInt(match[2]);
  if (topicId === undefined) return undefined;

  const href = decodeHtmlEntities(match[1]);
  const topicTitle = stripHtml(match[3]).replace(/\s+/g, ' ').trim() || undefined;
  const replyId = parsePositiveInt(href.match(/#r_(\d+)/i)?.[1]);
  const replyFloor = parsePositiveInt(href.match(/#reply(\d+)/i)?.[1]);
  const replyPage = parsePositiveInt(href.match(/[?&]p=(\d+)/i)?.[1]);

  return {
    topicId,
    ...(topicTitle ? { topicTitle } : {}),
    ...(replyId !== undefined ? { replyId } : {}),
    ...(replyFloor !== undefined ? { replyFloor } : {}),
    ...(replyPage !== undefined ? { replyPage } : {}),
  };
}

export function extractWebNotificationHeaderHtml(blockHtml: string): string {
  const fadeSpan = findBalancedElementByClass(blockHtml, 'span', 'fade');
  let candidate = blockHtml;
  if (fadeSpan) {
    const fadeHasLinks = MEMBER_OR_TOPIC_LINK_TEST_REGEX.test(fadeSpan.innerHtml);
    const blockHasLinks = MEMBER_OR_TOPIC_LINK_TEST_REGEX.test(blockHtml);
    if (fadeHasLinks || !blockHasLinks) {
      candidate = fadeSpan.innerHtml;
    }
  }

  let cleaned = removeBalancedElementsByClass(candidate, 'div', 'payload');
  cleaned = removeBalancedElementsByClass(cleaned, 'span', 'snow');
  cleaned = removeBalancedElementsByClass(cleaned, 'div', 'sep5');
  cleaned = cleaned
    .replace(DELETE_NOTIFICATION_LINK_REGEX, ' ')
    .replace(DELETE_NOTIFICATION_HREF_REGEX, ' ');
  return cleaned;
}

export function extractNotificationActionText(html: string): string {
  return stripHtml(html.replace(ACTOR_OR_TOPIC_LINK_REGEX, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

export function detectNotificationTargetKind(
  actionText: string,
  kind: NotificationKind,
  hasPayload: boolean,
): NotificationTargetKind | undefined {
  const lower = actionText.toLowerCase();
  if (kind === 'thank') {
    if (actionText.includes('回复') || lower.includes('reply')) return 'reply';
    if (actionText.includes('主题') || lower.includes('topic')) return 'topic';
    return hasPayload ? 'reply' : 'topic';
  }
  if (kind === 'collect') {
    if (actionText.includes('回复') || lower.includes('reply')) return 'reply';
    return 'topic';
  }
  return undefined;
}

export function detectNotificationKind(plainText: string): NotificationKind {
  const lower = plainText.toLowerCase();
  if (plainText.includes('感谢') || lower.includes('thank')) return 'thank';
  if (plainText.includes('收藏') || lower.includes('favorite') || lower.includes('collect')) {
    return 'collect';
  }
  if (plainText.includes('提到') || lower.includes('mention')) return 'mention';
  if (plainText.includes('回复') || lower.includes('repl')) return 'reply';
  return 'other';
}

export function parseNotification(raw: RawNotification): NotificationItem {
  const html = raw.text ?? '';
  const plainText = stripHtml(html).replace(/\s+/g, ' ').trim();
  const actionText = extractNotificationActionText(html);
  const kind = detectNotificationKind(actionText);

  const memberMatch = html.match(/href=["'](?:https?:\/\/[^"']*)?\/member\/([^"'#?]+)["']/i);
  const actorUsername = raw.member?.username || memberMatch?.[1] || 'V2EX 用户';

  const topicLink = parseNotificationTopicLink(html);
  const topicId = topicLink?.topicId;
  const topicTitle = topicLink?.topicTitle;

  const payload = raw.payload
    ? decodeHtmlEntities(raw.payload).trim()
    : raw.payload_rendered
      ? stripHtml(raw.payload_rendered)
      : undefined;

  const targetKind = detectNotificationTargetKind(actionText, kind, Boolean(payload));

  return {
    id: raw.id,
    kind,
    ...(targetKind ? { targetKind } : {}),
    actorUsername,
    actorMemberId: raw.member_id,
    actorAvatar: normalizeAvatarUrl(raw.member?.avatar),
    topicId,
    topicTitle,
    ...(topicLink?.replyId !== undefined ? { replyId: topicLink.replyId } : {}),
    ...(topicLink?.replyFloor !== undefined ? { replyFloor: topicLink.replyFloor } : {}),
    ...(topicLink?.replyPage !== undefined ? { replyPage: topicLink.replyPage } : {}),
    summary: plainText,
    payload: payload || undefined,
    created: raw.created,
    rawText: html,
  };
}

/**
 * 网页端提醒解析：`/notifications?p=<page>`（在无 API v2 Token、仅网页登录时使用）
 */
export function parseWebNotificationsHtml(
  html: string,
  page: number,
): PaginatedResult<NotificationItem> {
  const items: NotificationItem[] = [];
  const seen = new Set<number>();

  const startRegex = /<div[^>]+id=["']n_(\d+)["'][^>]*>/gi;
  const starts: { id: number; index: number }[] = [];
  let startMatch: RegExpExecArray | null;
  while ((startMatch = startRegex.exec(html)) !== null) {
    const id = Number(startMatch[1]);
    if (id > 0) {
      starts.push({ id, index: startMatch.index });
    }
  }

  for (let i = 0; i < starts.length; i += 1) {
    const { id, index } = starts[i];
    if (seen.has(id)) continue;
    seen.add(id);

    const endIndex = i + 1 < starts.length ? starts[i + 1].index : html.length;
    const rawBlock = html.slice(index, endIndex);
    const tableEndIdx = rawBlock.indexOf('</table>');
    const blockHtml = tableEndIdx !== -1 ? rawBlock.slice(0, tableEndIdx + 8) : rawBlock;

    const payloadSpan = findBalancedElementByClass(blockHtml, 'div', 'payload');
    const payload = payloadSpan ? stripHtml(payloadSpan.innerHtml) : undefined;

    const timeSpan = findBalancedElementByClass(blockHtml, 'span', 'snow');
    const timeText = timeSpan
      ? stripHtml(timeSpan.innerHtml).replace(/\s+/g, ' ').trim() || undefined
      : undefined;

    const headerHtml = extractWebNotificationHeaderHtml(blockHtml);
    const summary = stripHtml(headerHtml).replace(/\s+/g, ' ').trim();
    const actionText = extractNotificationActionText(headerHtml);
    const kind = detectNotificationKind(actionText);

    const memberMatch =
      headerHtml.match(/href=["'](?:https?:\/\/[^"']*)?\/member\/([^"'#?]+)["']/i) ||
      blockHtml.match(/href=["'](?:https?:\/\/[^"']*)?\/member\/([^"'#?]+)["']/i);
    const actorUsername = memberMatch?.[1] || 'V2EX 用户';

    const avatarMatch =
      blockHtml.match(/<img[^>]+src=["']([^"']+)["'][^>]*class=["'][^"']*avatar[^"']*["']/i) ||
      blockHtml.match(/<img[^>]+class=["'][^"']*avatar[^"']*["'][^>]*src=["']([^"']+)["']/i) ||
      blockHtml.match(
        /<a[^>]+href=["']\/member\/[^"']+["'][^>]*>\s*<img[^>]+src=["']([^"']+)["']/i,
      );
    const actorAvatar = normalizeAvatarUrl(avatarMatch?.[1]);

    const topicLink = parseNotificationTopicLink(headerHtml);
    const topicId = topicLink?.topicId;
    const topicTitle = topicLink?.topicTitle;

    const onceMatch = blockHtml.match(/deleteNotification\(\d+,\s*['"]?(\d+)['"]?\)/i);
    const targetKind = detectNotificationTargetKind(actionText, kind, Boolean(payload));

    items.push({
      id,
      kind,
      ...(targetKind ? { targetKind } : {}),
      actorUsername,
      actorAvatar,
      topicId,
      topicTitle,
      ...(topicLink?.replyId !== undefined ? { replyId: topicLink.replyId } : {}),
      ...(topicLink?.replyFloor !== undefined ? { replyFloor: topicLink.replyFloor } : {}),
      ...(topicLink?.replyPage !== undefined ? { replyPage: topicLink.replyPage } : {}),
      summary: summary || '收到一条新提醒',
      payload: payload || undefined,
      created: 0,
      timeText,
      rawText: headerHtml,
      once: onceMatch?.[1],
    });
  }

  const nextPageRegex = new RegExp(`[?&]p=${page + 1}(?:["'&#]|\\b)`, 'i');
  const maxPageMatch =
    html.match(/<input[^>]+class=["'][^"']*page_input[^"']*["'][^>]+max=["'](\d+)["']/i) ||
    html.match(/<input[^>]+max=["'](\d+)["'][^>]+class=["'][^"']*page_input[^"']*["']/i);
  const maxPage = maxPageMatch ? Number(maxPageMatch[1]) : page;
  const hasMore = items.length > 0 && (nextPageRegex.test(html) || maxPage > page);

  return {
    items,
    page,
    hasMore,
    source: 'web',
  };
}

export function parseUnreadNotificationsFromHtml(html: string): number | undefined {
  const match = html.match(/<a[^>]+href=["'][^"']*\/notifications["'][^>]*>([\s\S]*?)<\/a>/i);
  if (!match?.[1]) return undefined;
  const text = stripHtml(match[1]).trim();
  const numMatch = text.match(/(\d+)/);
  return numMatch ? Number(numMatch[1]) : 0;
}
