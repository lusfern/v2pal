import { decodeHtmlEntities, stripHtml } from '@/api/parsers/common';
import type {
  NotificationItem,
  NotificationKind,
  PaginatedResult,
  RawNotification,
} from '@/api/types';
import { normalizeAvatarUrl } from '@/utils/format';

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
  const kind = detectNotificationKind(plainText);

  const memberMatch = html.match(/href="\/member\/([^"#?]+)"/i);
  const actorUsername = raw.member?.username || memberMatch?.[1] || 'V2EX 用户';

  const topicMatch = html.match(/href="\/t\/(\d+)[^"]*"[^>]*>([\s\S]*?)<\/a>/i);
  const topicId = topicMatch ? Number(topicMatch[1]) : undefined;
  const topicTitle = topicMatch ? stripHtml(topicMatch[2]) : undefined;

  const payload = raw.payload
    ? decodeHtmlEntities(raw.payload).trim()
    : raw.payload_rendered
      ? stripHtml(raw.payload_rendered)
      : undefined;

  return {
    id: raw.id,
    kind,
    actorUsername,
    actorMemberId: raw.member_id,
    actorAvatar: normalizeAvatarUrl(raw.member?.avatar),
    topicId,
    topicTitle,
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

    const fadeMatch = blockHtml.match(
      /<span[^>]+class=["'][^"']*\bfade\b[^"']*["'][^>]*>([\s\S]*?)<\/span>/i,
    );
    const fadeHtml = fadeMatch?.[1] ?? blockHtml;
    const summary = stripHtml(fadeHtml).replace(/\s+/g, ' ').trim();
    const kind = detectNotificationKind(summary);

    const memberMatch =
      fadeHtml.match(/href=["']\/member\/([^"'#?]+)["']/i) ||
      blockHtml.match(/href=["']\/member\/([^"'#?]+)["']/i);
    const actorUsername = memberMatch?.[1] || 'V2EX 用户';

    const avatarMatch =
      blockHtml.match(/<img[^>]+src=["']([^"']+)["'][^>]*class=["'][^"']*avatar[^"']*["']/i) ||
      blockHtml.match(/<img[^>]+class=["'][^"']*avatar[^"']*["'][^>]*src=["']([^"']+)["']/i) ||
      blockHtml.match(
        /<a[^>]+href=["']\/member\/[^"']+["'][^>]*>\s*<img[^>]+src=["']([^"']+)["']/i,
      );
    const actorAvatar = normalizeAvatarUrl(avatarMatch?.[1]);

    const topicMatch =
      fadeHtml.match(/href=["']\/t\/(\d+)[^"']*["'][^>]*>([\s\S]*?)<\/a>/i) ||
      blockHtml.match(/href=["']\/t\/(\d+)[^"']*["'][^>]*>([\s\S]*?)<\/a>/i);
    const topicId = topicMatch ? Number(topicMatch[1]) : undefined;
    const topicTitle = topicMatch ? stripHtml(topicMatch[2]) : undefined;

    const payloadMatch =
      blockHtml.match(
        /<div[^>]+class=["'][^"']*\bpayload\b[^"']*["'][^>]*>([\s\S]*?)<\/div>\s*<\/td>/i,
      ) ||
      blockHtml.match(/<div[^>]+class=["'][^"']*\bpayload\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i);
    const payload = payloadMatch ? stripHtml(payloadMatch[1]) : undefined;

    const timeMatch = blockHtml.match(
      /<span[^>]+class=["'][^"']*\bsnow\b[^"']*["'][^>]*>([\s\S]*?)<\/span>/i,
    );
    const timeText = timeMatch ? stripHtml(timeMatch[1]).trim() || undefined : undefined;

    const onceMatch = blockHtml.match(/deleteNotification\(\d+,\s*['"]?(\d+)['"]?\)/i);

    items.push({
      id,
      kind,
      actorUsername,
      actorAvatar,
      topicId,
      topicTitle,
      summary: summary || '收到一条新提醒',
      payload: payload || undefined,
      created: 0,
      timeText,
      rawText: fadeHtml,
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
