import type {
  MemberRepliesResult,
  MemberReplyItem,
  NodeSummary,
  NotificationItem,
  NotificationKind,
  PaginatedResult,
  RawNotification,
  Reply,
  ReplyChipRef,
  ReplyPreviewData,
  ReplyQuoteNode,
  ReplyStripMeta,
  ReplyThreadSettingsInfo,
  ReplyThreadSettingsOption,
  ReplyThreadStyle,
  ReplyToLabel,
  TopicDetail,
  TopicSummary,
  TopicSupplement,
} from '@/api/types';
import { normalizeAvatarUrl } from '@/utils/format';

const HTML_ENTITY_MAP: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&apos;': "'",
  '&nbsp;': ' ',
  '&rsaquo;': '›',
  '&raquo;': '»',
  '&middot;': '·',
};

export function decodeHtmlEntities(input: string): string {
  return input
    .replace(
      /&(?:amp|lt|gt|quot|#39|apos|nbsp|rsaquo|raquo|middot);/g,
      (m) => HTML_ENTITY_MAP[m] ?? m,
    )
    .replace(/&#(\d+);/g, (_, num: string) => String.fromCharCode(Number(num)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
}

export function stripHtml(html?: string | null): string {
  if (!html) return '';
  return decodeHtmlEntities(
    html
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/p>/gi, '\n')
      .replace(/<[^>]+>/g, ''),
  )
    .replace(/\n{3,}/g, '\n\n')
    .trim();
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

export interface WebBlacklistSnapshot {
  hasBlacklistMarker: boolean;
  blockedMemberIds: number[];
  ignoredTopicIds: number[];
}

function parseNumericIdList(raw?: string): number[] {
  if (!raw) return [];
  const seen = new Set<number>();
  const ids: number[] = [];
  for (const part of raw.split(',')) {
    const num = Number(part.trim());
    if (Number.isInteger(num) && num > 0 && !seen.has(num)) {
      seen.add(num);
      ids.push(num);
    }
  }
  return ids;
}

interface WebBlacklistCacheEntry {
  html: string;
  result: WebBlacklistSnapshot;
}

const MAX_BLACKLIST_CACHE_SIZE = 2;
const webBlacklistParseCache: WebBlacklistCacheEntry[] = [];

/**
 * 从 V2EX 已登录网页 HTML 的内联脚本变量中提取 `blocked = [...]` 与 `ignored_topics = [...]`
 */
export function parseWebBlacklistFromHtml(html: string): WebBlacklistSnapshot {
  for (let i = 0; i < webBlacklistParseCache.length; i += 1) {
    const entry = webBlacklistParseCache[i];
    if (entry.html === html) {
      return {
        hasBlacklistMarker: entry.result.hasBlacklistMarker,
        blockedMemberIds: [...entry.result.blockedMemberIds],
        ignoredTopicIds: [...entry.result.ignoredTopicIds],
      };
    }
  }

  const blockedMatch = html.match(/\bblocked\s*=\s*\[([^\]]*)\]/);
  const ignoredMatch = html.match(/\bignored_topics\s*=\s*\[([^\]]*)\]/);

  const result: WebBlacklistSnapshot = {
    hasBlacklistMarker: Boolean(blockedMatch || ignoredMatch),
    blockedMemberIds: parseNumericIdList(blockedMatch?.[1]),
    ignoredTopicIds: parseNumericIdList(ignoredMatch?.[1]),
  };

  if (webBlacklistParseCache.length >= MAX_BLACKLIST_CACHE_SIZE) {
    webBlacklistParseCache.shift();
  }
  webBlacklistParseCache.push({ html, result });

  return {
    hasBlacklistMarker: result.hasBlacklistMarker,
    blockedMemberIds: [...result.blockedMemberIds],
    ignoredTopicIds: [...result.ignoredTopicIds],
  };
}

/**
 * 从 V2EX 网页 HTML 中提取当前登录用户信息和 anti-CSRF `once` 参数
 */
export function parseOnceFromHtml(html: string): string | undefined {
  const inputTagRegex = /<input\b[^>]*\bname=["']once["'][^>]*>/gi;
  let tagMatch: RegExpExecArray | null;
  while ((tagMatch = inputTagRegex.exec(html)) !== null) {
    const valMatch = tagMatch[0].match(/\bvalue=["'](\d+)["']/i);
    if (valMatch?.[1]) {
      return valMatch[1];
    }
  }

  const fallbackMatch =
    html.match(/\/(?:un)?favorite\/topic\/\d+\?once=(\d+)/i) ||
    html.match(/\/(?:un)?favorite\/node\/\d+\?once=(\d+)/i) ||
    html.match(/\/signout\?once=(\d+)/i) ||
    html.match(/deleteNotification\(\d+,\s*(\d+)\)/i) ||
    html.match(/[?&]once=(\d+)/i);
  return fallbackMatch?.[1];
}

/**
 * 优先从 `/2fa` 表单内部提取 anti-CSRF `once`，避免误取页面其他位置的旧参数
 */
export function parseTwoFactorOnceFromHtml(html: string): string | undefined {
  const formMatch = html.match(/<form\b[^>]*\baction=["'][^"']*\/2fa["'][^>]*>([\s\S]*?)<\/form>/i);
  if (formMatch?.[1]) {
    const formOnce = parseOnceFromHtml(formMatch[1]);
    if (formOnce) {
      return formOnce;
    }
  }
  return parseOnceFromHtml(html);
}

export function parseWebUserFromHtml(html: string): {
  username?: string;
  avatar?: string;
  once?: string;
} {
  const once = parseOnceFromHtml(html);

  // Logged-in top bar or right sidebar contains /member/<username> and /signout
  const isLoggedIn =
    html.includes('/signout') || html.includes('登出') || html.includes('Sign Out');
  if (!isLoggedIn) {
    return { once };
  }

  const topMemberMatch =
    html.match(/<a[^>]+href="\/member\/([^"#?]+)"[^>]*class="top"/i) ||
    html.match(/<span class="bigger">\s*<a[^>]+href="\/member\/([^"#?]+)"/i) ||
    html.match(/href="\/member\/([^"#?]+)"[^>]*>\s*<img[^>]+class="avatar"/i);

  const avatarMatch = html.match(/<img[^>]+src="([^"]+)"[^>]*class="avatar"/i);

  return {
    username: topMemberMatch?.[1],
    avatar: normalizeAvatarUrl(avatarMatch?.[1]),
    once,
  };
}

/**
 * 提取 V2EX 页面中所有非空且可见的 `<div class="problem">` 错误条目。
 * 注意：V2EX `/signin` 页面会先输出一个空的隐藏占位
 * `<div id="problem" class="problem ..." style="display: none;"></div>`，
 * 真正的错误提示在后面的 `<div class="problem">` 节点中，且可能包含多个 `<li>`。
 */
export function parseProblemItemsFromHtml(html: string): string[] {
  const blockRegex = /<div([^>]+class=["'][^"']*\bproblem\b[^"']*["'][^>]*)>([\s\S]*?)<\/div>/gi;
  const items: string[] = [];
  let blockMatch: RegExpExecArray | null;

  while ((blockMatch = blockRegex.exec(html)) !== null) {
    const attrs = blockMatch[1] ?? '';
    const inner = blockMatch[2] ?? '';
    if (/style=["'][^"']*display\s*:\s*none/i.test(attrs)) {
      continue;
    }

    const liRegex = /<li\b[^>]*>([\s\S]*?)<\/li>/gi;
    let liMatch: RegExpExecArray | null;
    let foundLi = false;
    while ((liMatch = liRegex.exec(inner)) !== null) {
      foundLi = true;
      const itemText = stripHtml(liMatch[1]).replace(/\s+/g, ' ').trim();
      if (itemText) {
        items.push(itemText);
      }
    }

    if (!foundLi) {
      const text = stripHtml(inner)
        .replace(
          /^(?:请解决以下问题然后再提交|Please fix following problems and submit again)[：:]\s*/i,
          '',
        )
        .replace(/\s+/g, ' ')
        .trim();
      if (text) {
        items.push(text);
      }
    }
  }

  return items;
}

/**
 * 将 V2EX `<div class="problem">` 中的错误条目格式化为展示文本（不含前缀提示语）。
 */
export function parseProblemFromHtml(html: string): string | undefined {
  const items = parseProblemItemsFromHtml(html);
  if (items.length === 0) return undefined;
  if (items.length === 1) return items[0];
  return items.map((item) => `• ${item}`).join('\n');
}

/**
 * 提取 V2EX 页面中非空的 `<div class="message">` 提示信息（用于失败兜底）。
 */
export function parseMessageFromHtml(html: string): string | undefined {
  const regex = /<div([^>]+class=["'][^"']*\bmessage\b[^"']*["'][^>]*)>([\s\S]*?)<\/div>/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(html)) !== null) {
    const attrs = match[1] ?? '';
    const inner = match[2] ?? '';
    if (/style=["'][^"']*display\s*:\s*none/i.test(attrs)) {
      continue;
    }
    const text = stripHtml(inner).replace(/\s+/g, ' ').trim();
    if (text) {
      return text;
    }
  }
  return undefined;
}

/**
 * 提取 `#Main` 主体卡片内的可见说明文本（用于 V2EX 未渲染 `.problem`/`.message` 且未提供表单时的实际页面提示）。
 */
export function parseMainNoticeFromHtml(html: string): string | undefined {
  // 首页或节点列表页包含 #Tabs / .item_title，不能把导航标签或帖子标题当成登录报错
  if (/id=["']Tabs["']/i.test(html) || /class=["'][^"']*\bitem_title\b/i.test(html)) {
    return undefined;
  }

  const mainStart = html.search(/<div[^>]+id=["']Main["'][^>]*>/i);
  if (mainStart < 0) return undefined;
  const tail = html.slice(mainStart);
  const bottomIdx = tail.search(/<div[^>]+id=["'](?:Bottom|Rightbar)["'][^>]*>/i);
  let section = bottomIdx > 0 ? tail.slice(0, bottomIdx) : tail;

  section = section
    .replace(/<script\b[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[\s\S]*?<\/style>/gi, '')
    .replace(/<form\b[\s\S]*?<\/form>/gi, '')
    .replace(/<div[^>]+class=["'][^"']*\bheader\b[^"']*["'][^>]*>[\s\S]*?<\/div>/gi, '');

  const text = stripHtml(section).replace(/\s+/g, ' ').trim();
  if (!text) return undefined;
  return text.length > 240 ? `${text.slice(0, 240).trim()}…` : text;
}

export interface ParsedSigninForm {
  isRateLimited: boolean;
  formUnavailable: boolean;
  alreadyLoggedIn?: {
    username?: string;
    avatar?: string;
    once?: string;
  };
  captchaPath?: string;
  once?: string;
  next: string;
  usernameField?: string;
  passwordField?: string;
  codeField?: string;
  problem?: string;
}

/**
 * 解析 V2EX `/signin` 表单中的动态字段名、once、验证码图片路径及页面提示
 * （参考 liaoliao666/v2ex servicies/auth.ts signinInfo）
 */
export function parseSigninFormHtml(html: string): ParsedSigninForm {
  const problem = parseProblemFromHtml(html) ?? parseMessageFromHtml(html);
  const formMatch = html.match(/<form[^>]+action=["']\/signin["'][^>]*>([\s\S]*?)<\/form>/i);

  if (!formMatch && (html.includes('/signout') || html.includes('登出'))) {
    return {
      isRateLimited: false,
      formUnavailable: false,
      alreadyLoggedIn: parseWebUserFromHtml(html),
      next: '/',
      problem,
    };
  }

  const formHtml = formMatch ? formMatch[1] : html;

  let captchaPath: string | undefined;
  const captchaTagMatch = formHtml.match(/<[^>]+id=["']captcha-image["'][^>]*>/i);
  if (captchaTagMatch) {
    const tag = captchaTagMatch[0];
    const srcMatch = tag.match(/\bsrc=["']([^"']+)["']/i);
    const bgMatch = tag.match(/url\(\s*['"]?([^'")]+)['"]?\s*\)/i);
    captchaPath = srcMatch?.[1] ?? bgMatch?.[1];
  }
  if (!captchaPath) {
    const fallbackMatch = formHtml.match(/(\/_captcha(?:\?[^"'\s)]*)?)/i);
    captchaPath = fallbackMatch?.[1];
  }
  if (captchaPath) {
    captchaPath = decodeHtmlEntities(captchaPath);
  }

  const once = parseOnceFromHtml(formHtml) ?? parseOnceFromHtml(html);

  const nextMatch =
    formHtml.match(/<input[^>]+name=["']next["'][^>]+value=["']([^"']*)["']/i) ||
    formHtml.match(/<input[^>]+value=["']([^"']*)["'][^>]+name=["']next["']/i);
  const next = nextMatch ? decodeHtmlEntities(nextMatch[1]) || '/' : '/';

  const visibleInputs: { type: string; name: string }[] = [];
  const inputRegex = /<input\b[^>]*>/gi;
  let match: RegExpExecArray | null;
  while ((match = inputRegex.exec(formHtml)) !== null) {
    const tag = match[0];
    const nameMatch = tag.match(/\bname=["']([^"']+)["']/i);
    if (!nameMatch) continue;
    const typeMatch = tag.match(/\btype=["']([^"']+)["']/i);
    const type = (typeMatch?.[1] ?? 'text').toLowerCase();
    if (type === 'hidden' || type === 'submit' || type === 'button' || type === 'checkbox') {
      continue;
    }
    visibleInputs.push({ type, name: nameMatch[1] });
  }

  const passwordIndex = visibleInputs.findIndex((item) => item.type === 'password');
  const passwordField = passwordIndex >= 0 ? visibleInputs[passwordIndex].name : undefined;
  const usernameField =
    passwordIndex > 0
      ? visibleInputs
          .slice(0, passwordIndex)
          .find((item) => item.type === 'text' || item.type === 'email')?.name
      : visibleInputs[0]?.name;
  const codeField =
    passwordIndex >= 0
      ? visibleInputs.slice(passwordIndex + 1).find((item) => item.type === 'text')?.name
      : undefined;

  const isRateLimited = html.includes('登录尝试次数太多') || /too many/i.test(html);
  const formUnavailable = isRateLimited || !captchaPath || !usernameField || !passwordField;
  const resolvedProblem = problem ?? (formUnavailable ? parseMainNoticeFromHtml(html) : undefined);

  return {
    isRateLimited,
    formUnavailable,
    captchaPath,
    once,
    next,
    usernameField,
    passwordField,
    codeField,
    problem: resolvedProblem,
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

/**
 * 方案 A：解析公开个人回复页 `/member/<username>/replies?p=<page>`
 * 若用户设置了隐藏公开回复且当前无对应网页会话，返回 `isPrivate: true` 供 UI 优雅降级。
 */
export function parseMemberRepliesHtml(html: string, page: number): MemberRepliesResult {
  const isPrivate =
    html.includes('回复列表被隐藏') ||
    (html.includes('根据') && html.includes('的设置') && html.includes('隐藏')) ||
    (!html.includes('topic_content') && !html.includes('dock_area') && html.includes('登录'));

  const items: MemberReplyItem[] = [];
  const blockRegex =
    /<div class="dock_area">([\s\S]*?)<\/div>\s*<div class="(?:inner|cell)">\s*<div class="reply_content">([\s\S]*?)<\/div>\s*<\/div>/gi;

  let match: RegExpExecArray | null;
  let index = 0;
  while ((match = blockRegex.exec(html)) !== null) {
    const dockHtml = match[1];
    const replyHtml = match[2];

    const timeMatch = dockHtml.match(/<span class="fade">([\s\S]*?)<\/span>/i);
    const timeText = timeMatch ? stripHtml(timeMatch[1]) : '';

    const topicMatch = dockHtml.match(/href="\/t\/(\d+)[^"]*"[^>]*>([\s\S]*?)<\/a>/i);
    if (!topicMatch) continue;

    const topicId = Number(topicMatch[1]);
    const topicTitle = stripHtml(topicMatch[2]);

    const authorMatch = dockHtml.match(/href="\/member\/([^"#?]+)"/i);
    const topicAuthor = authorMatch?.[1];

    const nodeMatch = dockHtml.match(/href="\/go\/([^"#?]+)"[^>]*>([\s\S]*?)<\/a>/i);
    const nodeName = nodeMatch?.[1];
    const nodeTitle = nodeMatch ? stripHtml(nodeMatch[2]) : undefined;

    const content = stripHtml(replyHtml);
    items.push({
      id: `${topicId}-${page}-${index}`,
      topicId,
      topicTitle,
      topicAuthor,
      nodeName,
      nodeTitle,
      content,
      timeText,
    });
    index += 1;
  }

  const nextPageRegex = new RegExp(`[?&]p=${page + 1}(?:["'&]|\\b)`, 'i');
  const hasMore = items.length > 0 && nextPageRegex.test(html);

  return {
    items,
    isPrivate: items.length === 0 && isPrivate,
    page,
    hasMore,
  };
}

/**
 * 解析 V2EX 网页主题列表（适用于 `/?tab=<tab>`、`/recent?p=<page>`、`/go/<node>?p=<page>`、`/member/<username>/topics?p=<page>`），
 * 让无 API v2 Token 时也能支持完整的上滑无限滚动分页及网页首页标签页（如 `hot`、`all`）解析。
 */
export function parseWebTopicsHtml(
  html: string,
  page: number,
  defaultNode?: { name: string; title?: string },
): PaginatedResult<TopicSummary> {
  const items: TopicSummary[] = [];
  const seen = new Set<number>();

  const blacklist = parseWebBlacklistFromHtml(html);
  const blockedSet = new Set(blacklist.blockedMemberIds);
  const ignoredSet = new Set(blacklist.ignoredTopicIds);

  // Match topic cell containers (<div class="cell item"...> or <div class="cell from_<id> item"...>)
  const cellRegex =
    /<div\b[^>]*class=["']([^"']*\bcell\b[^"']*(?:\bitem\b|\bfrom_\d+\b)[^"']*)["'][^>]*>/gi;
  const starts: { index: number; endOfTag: number; memberId?: number }[] = [];
  let cellMatch: RegExpExecArray | null;
  while ((cellMatch = cellRegex.exec(html)) !== null) {
    const classAttr = cellMatch[1] ?? '';
    const fromMatch = classAttr.match(/\bfrom_(\d+)\b/i);
    const memberId = fromMatch ? Number(fromMatch[1]) : undefined;
    starts.push({
      index: cellMatch.index,
      endOfTag: cellMatch.index + cellMatch[0].length,
      memberId: memberId && Number.isFinite(memberId) && memberId > 0 ? memberId : undefined,
    });
  }

  for (let i = 0; i < starts.length; i += 1) {
    const { endOfTag, memberId } = starts[i];
    const nextStart = i + 1 < starts.length ? starts[i + 1].index : html.length;
    const rawChunk = html.slice(endOfTag, nextStart);
    // Limit chunk to before the next non-topic section if any
    const chunk = rawChunk.split(/<div class="inner"[^>]*>/i)[0] ?? rawChunk;

    const titleMatch = chunk.match(
      /<span class="item_title"[^>]*>[\s\S]*?<a[^>]+href="\/t\/(\d+)(?:#reply(\d+))?"[^>]*>([\s\S]*?)<\/a>/i,
    );
    if (!titleMatch) continue;

    const id = Number(titleMatch[1]);
    if (!id || seen.has(id)) continue;
    seen.add(id);

    if (blacklist.hasBlacklistMarker) {
      if (ignoredSet.has(id)) continue;
      if (memberId && blockedSet.has(memberId)) continue;
    }

    const title = stripHtml(titleMatch[3]);
    const repliesFromHash = titleMatch[2] ? Number(titleMatch[2]) : 0;
    const countMatch = chunk.match(/class="count_(?:livid|orange)"[^>]*>(\d+)<\/a>/i);
    const replies = countMatch ? Number(countMatch[1]) : repliesFromHash;

    const avatarTagMatch = chunk.match(/<img\b[^>]*\bclass=["'][^"']*\bavatar\b[^"']*["'][^>]*>/i);
    const avatarSrcMatch =
      avatarTagMatch?.[0].match(/\b(?:data-src|src)=["']([^"']+)["']/i) ??
      chunk.match(/<img[^>]+src="([^"]+)"[^>]*class="avatar"/i);
    const avatar = normalizeAvatarUrl(avatarSrcMatch?.[1]);

    const memberMatch =
      chunk.match(/<strong>\s*<a[^>]+href="\/member\/([^"#?]+)"/i) ||
      chunk.match(/href="\/member\/([^"#?]+)"/i);
    const username = memberMatch?.[1];
    const isPro = /\bclass=["'][^"']*\bbadge\b[^"']*\bpro\b[^"']*["']/i.test(chunk);

    const nodeMatch = chunk.match(
      /<a[^>]+class="node"[^>]+href="\/go\/([^"#?]+)"[^>]*>([\s\S]*?)<\/a>/i,
    );
    const nodeName = nodeMatch?.[1] ?? defaultNode?.name;
    const nodeTitle = nodeMatch
      ? stripHtml(nodeMatch[2])
      : (defaultNode?.title ?? defaultNode?.name);

    const lastReplyMatch = chunk.match(
      /(?:最后回复来自|last reply from)\s*<strong>\s*<a[^>]+href=["']\/member\/([^"'#?]+)["']/i,
    );
    const lastReplyBy = lastReplyMatch?.[1];

    // Parse timestamp from <span title="2026-12-03 18:20:00 +08:00">
    const timeTitleMatch = chunk.match(
      /<span[^>]+title="(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}[^"]*)"/i,
    );
    let created = 0;
    if (timeTitleMatch?.[1]) {
      const parsed = Date.parse(
        timeTitleMatch[1].replace(' ', 'T').replace(' +', '+').replace(' -', '-'),
      );
      if (!Number.isNaN(parsed)) {
        created = Math.floor(parsed / 1000);
      }
    }

    items.push({
      id,
      title,
      replies,
      created,
      lastTouched: created || undefined,
      lastReplyBy,
      member: username ? { id: memberId, username, avatar, isPro: isPro || undefined } : undefined,
      node: nodeName ? { name: nodeName, title: nodeTitle || nodeName } : undefined,
    });
  }

  const nextPageRegex = new RegExp(`[?&]p=${page + 1}(?:["'&]|\\b)`, 'i');
  const hasMore = items.length > 0 && nextPageRegex.test(html);

  return {
    items,
    page,
    hasMore,
    source: 'web',
  };
}

/**
 * 网页端「我收藏的节点」解析：`/my/nodes`
 */
export function parseMyNodesHtml(html: string): NodeSummary[] {
  const containerMatch = html.match(
    /id=["']my-nodes["'][^>]*>([\s\S]*?)(?:<\/div>\s*<\/div>|<div class=["'](?:inner|cell|box)["']|$)/i,
  );
  const scope = containerMatch?.[1] ?? html;

  const anchorRegex = /<a[^>]+href=["']\/go\/([^"'#?]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  const seen = new Set<string>();
  const nodes: NodeSummary[] = [];

  let match: RegExpExecArray | null;
  while ((match = anchorRegex.exec(scope)) !== null) {
    const name = match[1].trim();
    if (!name || seen.has(name)) continue;
    seen.add(name);

    const innerHtml = match[2];
    const imgMatch = innerHtml.match(/<img[^>]+src=["']([^"']+)["']/i);
    const avatar = normalizeAvatarUrl(imgMatch?.[1]);

    const countMatch =
      innerHtml.match(
        /<span[^>]+class=["'][^"']*fav-node-count[^"']*["'][^>]*>([\s\S]*?)<\/span>/i,
      ) || innerHtml.match(/<span[^>]+class=["'][^"']*fade[^"']*["'][^>]*>([\s\S]*?)<\/span>/i);
    const countText = countMatch ? stripHtml(countMatch[1]).replace(/[^\d]/g, '') : '';
    const topics = countText ? Number(countText) : undefined;

    const titleOnlyHtml = innerHtml
      .replace(
        /<span[^>]+class=["'][^"']*(?:fav-node-count|fade)[^"']*["'][^>]*>[\s\S]*?<\/span>/gi,
        '',
      )
      .replace(/<img[^>]*>/gi, '');
    const title = stripHtml(titleOnlyHtml).replace(/\s+/g, ' ').trim() || name;

    nodes.push({
      name,
      title,
      avatar,
      topics,
    });
  }

  return nodes;
}

export interface BalanceInfo {
  gold: number;
  silver: number;
  bronze: number;
  unreadNotifications?: number;
}

export interface DailyCheckinStatus {
  checkedIn: boolean;
  redeemPath?: string;
  streakDays?: number;
}

export interface DailyCheckinResult {
  checkedIn: boolean;
  alreadyCheckedIn: boolean;
  amount: number;
  streakDays?: number;
  balance?: BalanceInfo | null;
}

/**
 * 解析 `/mission/daily` 页面：提取领取路径、是否已签到及连续登录天数
 * 参考 liaoliao666/v2ex servicies/member.ts checkin
 */
export function parseDailyMissionHtml(html: string): DailyCheckinStatus {
  let redeemPath: string | undefined;

  const inputTagRegex = /<input\b[^>]*>/gi;
  let inputMatch: RegExpExecArray | null;
  while ((inputMatch = inputTagRegex.exec(html)) !== null) {
    const tag = inputMatch[0];
    if (/\bvalue=["']领取[^"']*["']/i.test(tag)) {
      const linkMatch = tag.match(/\/mission\/daily\/redeem\?once=\d+/i);
      if (linkMatch?.[0]) {
        redeemPath = linkMatch[0];
        break;
      }
    }
  }

  if (!redeemPath) {
    redeemPath = html.match(/\/mission\/daily\/redeem\?once=\d+/i)?.[0];
  }

  const hasOkSign =
    /<(?:li|i|span)\b[^>]*class=["'][^"']*\bfa-ok-sign\b[^"']*["'][^>]*>/i.test(html) ||
    /每日登录奖励已领取|已成功领取每日登录奖励/.test(html);

  const streakMatch =
    html.match(/已连续登录\s*(?:<[^>]+>\s*)*(\d+)(?:\s*<\/[^>]+>)*\s*天/) ||
    html.match(/(\d+)\s*consecutive\s*days/i);
  const streakDays = streakMatch ? Number(streakMatch[1]) : undefined;

  return {
    checkedIn: !redeemPath && hasOkSign,
    redeemPath,
    streakDays: streakDays !== undefined && Number.isFinite(streakDays) ? streakDays : undefined,
  };
}

/**
 * 解析 `/balance` 账单表格中最近一条「每日登录」奖励的铜币数额
 * 对应 liaoliao666/v2ex: `table>tbody>tr:contains("每日登录"):first>td:nth(2)`
 */
export function parseDailyCheckinAmountFromBalanceHtml(html: string): number {
  const rowRegex = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
  let rowMatch: RegExpExecArray | null;
  while ((rowMatch = rowRegex.exec(html)) !== null) {
    const rowHtml = rowMatch[1];
    if (!rowHtml.includes('每日登录') && !/daily\s+login/i.test(rowHtml)) continue;

    const tdRegex = /<td\b[^>]*>([\s\S]*?)<\/td>/gi;
    const cells: string[] = [];
    let tdMatch: RegExpExecArray | null;
    while ((tdMatch = tdRegex.exec(rowHtml)) !== null) {
      cells.push(stripHtml(tdMatch[1]).replace(/\s+/g, ' ').trim());
    }

    if (cells.length >= 3) {
      const amountMatch = cells[2].match(/\d+/);
      if (amountMatch) {
        const parsed = Number(amountMatch[0]);
        if (Number.isFinite(parsed) && parsed > 0) {
          return parsed;
        }
      }
    }

    const descMatch = stripHtml(rowHtml).match(/每日登录奖励\s*(\d+)\s*铜币/);
    if (descMatch) {
      const parsed = Number(descMatch[1]);
      if (Number.isFinite(parsed) && parsed > 0) {
        return parsed;
      }
    }

    break;
  }

  return 0;
}

export function parseUnreadNotificationsFromHtml(html: string): number | undefined {
  const match = html.match(/<a[^>]+href=["'][^"']*\/notifications["'][^>]*>([\s\S]*?)<\/a>/i);
  if (!match?.[1]) return undefined;
  const text = stripHtml(match[1]).trim();
  const numMatch = text.match(/(\d+)/);
  return numMatch ? Number(numMatch[1]) : 0;
}

/**
 * 从桌面版 V2EX HTML 的 `.balance_area` / `#money` 解析金、银、铜币余额及未读提醒数
 */
export function parseBalanceFromHtml(html: string): BalanceInfo | null {
  const areaMatch =
    html.match(/class=["'][^"']*balance_area[^"']*["'][^>]*>([\s\S]*?)<\/(?:a|div|span)>/i) ||
    html.match(/id=["']money["'][^>]*>([\s\S]*?)<\/div>/i);
  const scope = areaMatch?.[1] ?? html;

  const goldMatch = scope.match(/(\d+)\s*<img[^>]+src=["'][^"']*\/static\/img\/gold/i);
  const silverMatch = scope.match(/(\d+)\s*<img[^>]+src=["'][^"']*\/static\/img\/silver/i);
  const bronzeMatch = scope.match(/(\d+)\s*<img[^>]+src=["'][^"']*\/static\/img\/bronze/i);

  if (!goldMatch && !silverMatch && !bronzeMatch) {
    return null;
  }

  return {
    gold: goldMatch ? Number(goldMatch[1]) : 0,
    silver: silverMatch ? Number(silverMatch[1]) : 0,
    bronze: bronzeMatch ? Number(bronzeMatch[1]) : 0,
    unreadNotifications: parseUnreadNotificationsFromHtml(html),
  };
}

/**
 * 按 V2EX 1 金 = 100 银 = 10000 铜的汇率本地扣减铜币余额，避免感谢等操作后额外拉取整页首页。
 */
export function deductBalanceBronze(
  balance: BalanceInfo | null | undefined,
  bronzeCost: number,
): BalanceInfo | null | undefined {
  if (!balance || bronzeCost <= 0) return balance;
  const total = balance.gold * 10_000 + balance.silver * 100 + balance.bronze;
  const next = Math.max(0, total - bronzeCost);
  return {
    ...balance,
    gold: Math.floor(next / 10_000),
    silver: Math.floor((next % 10_000) / 100),
    bronze: next % 100,
  };
}

function parseV2exTimestamp(titleText?: string): number {
  if (!titleText) return 0;
  const normalized = titleText.trim().replace(' ', 'T').replace(' +', '+').replace(' -', '-');
  const parsed = Date.parse(normalized);
  return Number.isNaN(parsed) ? 0 : Math.floor(parsed / 1000);
}

/** 只读取附言容器内的 topic_content，正文也使用相同的 class。 */
export function parseTopicSupplementsHtml(html: string): TopicSupplement[] {
  const supplements: TopicSupplement[] = [];
  if (!html.includes('subtle')) return supplements;

  // 按 div 层级配对，避免 Markdown 内嵌的 div 截断附言或把相邻回复拼进来。
  const tags = /<\/?div\b[^>]*>/gi;
  let depth = 0;
  let headerStart = 0;
  let contentStart = 0;
  let header = '';
  let match: RegExpExecArray | null;
  while ((match = tags.exec(html))) {
    const tag = match[0];
    if (/\sid=["']r_\d+["']/i.test(tag)) break;
    if (tag.startsWith('</')) {
      if (!depth) continue;
      depth--;
      if (depth === 1 && contentStart) {
        const rendered = html.slice(contentStart, match.index).trim();
        contentStart = 0;
        const content = stripHtml(rendered);
        if (!content && !/<img\b/i.test(rendered)) continue;

        const timestamp = header.match(
          /\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}\s*(?:[+-]\d{2}:?\d{2}|Z)/,
        )?.[0];
        const created = parseV2exTimestamp(timestamp);
        const createdText = created ? undefined : stripHtml(header).split('·')[1]?.trim();
        supplements.push({
          id: supplements.length + 1,
          content,
          content_rendered: rendered,
          created,
          createdText,
        });
      }
      continue;
    }

    const classes = tag.match(/\sclass\s*=\s*["']([^"']*)["']/i)?.[1]?.split(/\s+/);
    if (classes?.includes('subtle')) {
      depth = 1;
      headerStart = tags.lastIndex;
      contentStart = 0;
    } else if (depth) {
      if (depth === 1 && classes?.includes('topic_content')) {
        header = html.slice(headerStart, match.index);
        contentStart = tags.lastIndex;
      }
      depth++;
    }
  }
  return supplements;
}

export interface ParsedAppendTopicForm {
  hasForm: boolean;
  once?: string;
  syntaxFieldMode: 'none' | 'numeric' | 'named';
  problem?: string;
  message?: string;
}

/** 判断主题详情页 HTML 是否包含当前用户的「添加附言」入口链接 */
export function parseCanAppendFromTopicHtml(html: string, topicId: number): boolean {
  if (!Number.isInteger(topicId) || topicId <= 0) return false;
  return new RegExp(
    `href=["'](?:https?:\\/\\/[^"']+)?\\/append\\/topic\\/${topicId}(?:[?"'#]|["'])`,
    'i',
  ).test(html);
}

/** 解析 `/append/topic/:topicId` 页面中的附言表单、once 凭证、syntax 字段格式与页面提示 */
export function parseAppendTopicFormHtml(html: string, topicId: number): ParsedAppendTopicForm {
  const problem = parseProblemFromHtml(html);
  const message = parseMessageFromHtml(html);

  if (!Number.isInteger(topicId) || topicId <= 0) {
    return {
      hasForm: false,
      syntaxFieldMode: 'none',
      problem,
      message,
    };
  }

  const formRegex = new RegExp(
    `<form\\b[^>]*\\baction=["'][^"']*\\/append\\/topic\\/${topicId}(?:[?"'#][^"']*)?["'][^>]*>([\\s\\S]*?)<\\/form>`,
    'i',
  );
  const formMatch = html.match(formRegex);
  if (!formMatch) {
    return {
      hasForm: false,
      syntaxFieldMode: 'none',
      problem,
      message,
    };
  }

  const formHtml = formMatch[1] ?? '';
  let once: string | undefined;
  const onceInputMatch = formHtml.match(/<input\b[^>]*\bname=["']once["'][^>]*>/i);
  if (onceInputMatch?.[0]) {
    const valMatch = onceInputMatch[0].match(/\bvalue=["']([^"']+)["']/i);
    if (valMatch?.[1]) {
      once = valMatch[1].trim();
    }
  }
  if (!once) {
    once = parseOnceFromHtml(formHtml) ?? parseOnceFromHtml(html);
  }

  let syntaxFieldMode: ParsedAppendTopicForm['syntaxFieldMode'] = 'none';
  const selectMatch = formHtml.match(
    /<select\b[^>]*\bname=["']syntax["'][^>]*>([\s\S]*?)<\/select>/i,
  );
  if (selectMatch) {
    const selectInner = selectMatch[1] ?? '';
    const optionValues: string[] = [];
    const optionValueRegex = /<option\b[^>]*\bvalue=["']([^"']*)["'][^>]*>/gi;
    let optMatch: RegExpExecArray | null;
    while ((optMatch = optionValueRegex.exec(selectInner)) !== null) {
      optionValues.push(optMatch[1].trim().toLowerCase());
    }
    if (optionValues.includes('0') || optionValues.includes('1')) {
      syntaxFieldMode = 'numeric';
    } else if (optionValues.includes('default') || optionValues.includes('markdown')) {
      syntaxFieldMode = 'named';
    } else {
      syntaxFieldMode = 'numeric';
    }
  } else if (/\bname=["']syntax["']/i.test(formHtml)) {
    syntaxFieldMode = 'numeric';
  }

  return {
    hasForm: true,
    once,
    syntaxFieldMode,
    problem,
    message,
  };
}

interface BalancedTagSpan {
  openStart: number;
  openEnd: number;
  closeStart: number;
  closeEnd: number;
  openTag: string;
  innerHtml: string;
}

const MAX_DYNAMIC_REGEX_CACHE_SIZE = 256;
const balancedTagRegexCache = new Map<string, RegExp>();
const cssClassRegexCache = new Map<string, RegExp>();
const classOpenTagRegexCache = new Map<string, RegExp>();
const htmlAttrRegexCache = new Map<string, RegExp>();

function getCachedRegex(cache: Map<string, RegExp>, key: string, pattern: string, flags: string): RegExp {
  let regex = cache.get(key);
  if (!regex) {
    regex = new RegExp(pattern, flags);
    if (cache.size < MAX_DYNAMIC_REGEX_CACHE_SIZE) {
      cache.set(key, regex);
    }
  }
  return regex;
}

function getBalancedTagRegex(tagName: string): RegExp {
  return getCachedRegex(balancedTagRegexCache, tagName, `<\\/?${tagName}\\b[^>]*>`, 'gi');
}

function getCssClassRegex(className: string): RegExp {
  return getCachedRegex(cssClassRegexCache, className, `(?:^|\\s)${className}(?:\\s|$)`, 'i');
}

function getClassOpenTagRegex(tagPattern: string, className: string): RegExp {
  return getCachedRegex(
    classOpenTagRegexCache,
    `${tagPattern}\0${className}`,
    `<(${tagPattern})\\b[^>]*\\bclass=["'](?:[^"']*\\s)?${className}(?:\\s[^"']*)?["'][^>]*>`,
    'gi',
  );
}

function getHtmlAttrRegex(attrName: string): RegExp {
  return getCachedRegex(
    htmlAttrRegexCache,
    attrName,
    `\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`,
    'i',
  );
}

/**
 * 从指定开标签结束位置 `openEnd` 起，按嵌套深度配对寻找同标签的闭合位置。
 */
function findBalancedTagEnd(
  html: string,
  openEnd: number,
  tagName: string,
): { closeStart: number; closeEnd: number } | null {
  const regex = getBalancedTagRegex(tagName);
  regex.lastIndex = openEnd;
  let depth = 1;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(html)) !== null) {
    const tag = match[0];
    if (tag.startsWith('</')) {
      depth -= 1;
      if (depth === 0) {
        return {
          closeStart: match.index,
          closeEnd: regex.lastIndex,
        };
      }
      continue;
    }
    if (!tag.endsWith('/>')) {
      depth += 1;
    }
  }
  return null;
}

function hasCssClass(classAttr: string | undefined, className: string): boolean {
  if (!classAttr) return false;
  return getCssClassRegex(className).test(classAttr);
}

function findBalancedElementByClass(
  html: string,
  tagName: string,
  className: string,
  fromIndex = 0,
): BalancedTagSpan | null {
  const openRegex = getClassOpenTagRegex(tagName, className);
  openRegex.lastIndex = fromIndex;
  const match = openRegex.exec(html);
  if (!match) return null;
  const openStart = match.index;
  const openEnd = openRegex.lastIndex;
  const closed = findBalancedTagEnd(html, openEnd, tagName);
  if (!closed) {
    return {
      openStart,
      openEnd,
      closeStart: html.length,
      closeEnd: html.length,
      openTag: match[0],
      innerHtml: html.slice(openEnd),
    };
  }
  return {
    openStart,
    openEnd,
    closeStart: closed.closeStart,
    closeEnd: closed.closeEnd,
    openTag: match[0],
    innerHtml: html.slice(openEnd, closed.closeStart),
  };
}

function findBalancedElementByClassAnyTag(
  html: string,
  tagNames: readonly string[],
  className: string,
  fromIndex = 0,
): BalancedTagSpan | null {
  const tagPattern = tagNames.join('|');
  const openRegex = getClassOpenTagRegex(tagPattern, className);
  openRegex.lastIndex = fromIndex;
  const match = openRegex.exec(html);
  if (!match) return null;
  const tagName = match[1];
  const openStart = match.index;
  const openEnd = openRegex.lastIndex;
  const closed = findBalancedTagEnd(html, openEnd, tagName);
  if (!closed) {
    return {
      openStart,
      openEnd,
      closeStart: html.length,
      closeEnd: html.length,
      openTag: match[0],
      innerHtml: html.slice(openEnd),
    };
  }
  return {
    openStart,
    openEnd,
    closeStart: closed.closeStart,
    closeEnd: closed.closeEnd,
    openTag: match[0],
    innerHtml: html.slice(openEnd, closed.closeStart),
  };
}

function removeBalancedElementsByClass(html: string, tagName: string, className: string): string {
  let result = html;
  for (let guard = 0; guard < 64; guard += 1) {
    const span = findBalancedElementByClass(result, tagName, className, 0);
    if (!span) break;
    result = `${result.slice(0, span.openStart)}${result.slice(span.closeEnd)}`;
  }
  return result;
}

function extractHtmlAttribute(tag: string, attrName: string): string | undefined {
  const regex = getHtmlAttrRegex(attrName);
  const match = tag.match(regex);
  const raw = match?.[1] ?? match?.[2];
  return raw !== undefined ? decodeHtmlEntities(raw) : undefined;
}

function parseReplyLinkHref(rawHref?: string): { targetReplyId?: number; targetPage?: number } {
  if (!rawHref) return {};
  const href = decodeHtmlEntities(rawHref);
  const replyMatch = href.match(/#r_(\d+)/i);
  const pageMatch = href.match(/[?&]p=(\d+)/i);
  const targetReplyId = replyMatch ? Number(replyMatch[1]) : undefined;
  const targetPage = pageMatch ? Number(pageMatch[1]) : undefined;
  return {
    targetReplyId:
      targetReplyId && Number.isSafeInteger(targetReplyId) && targetReplyId > 0
        ? targetReplyId
        : undefined,
    targetPage:
      targetPage && Number.isSafeInteger(targetPage) && targetPage > 0 ? targetPage : undefined,
  };
}

function stripReplyAtPrefix(contentRendered: string): {
  contentWithoutReplyAt?: string;
  contentRenderedWithoutReplyAt?: string;
} {
  const span = findBalancedElementByClass(contentRendered, 'span', 'reply-at', 0);
  if (!span) return {};
  const before = contentRendered.slice(0, span.openStart);
  let after = contentRendered.slice(span.closeEnd);
  after = after.replace(/^(?:&nbsp;|[ \t]|<br\s*\/?>)+/i, '');
  const strippedHtml = `${before}${after}`.trim();
  return {
    contentRenderedWithoutReplyAt: strippedHtml,
    contentWithoutReplyAt: stripHtml(strippedHtml),
  };
}

function extractQuotedUsername(headHtml: string): string {
  const memberMatch = headHtml.match(
    /<a\b[^>]*href=["'](?:https?:\/\/[^"']+)?\/(?:member|u)\/([^"'#?]+)["'][^>]*>([\s\S]*?)<\/a>/i,
  );
  if (memberMatch) {
    const inner = stripHtml(memberMatch[2]).trim();
    if (inner) return inner;
    try {
      const decoded = decodeURIComponent(memberMatch[1]).trim();
      if (decoded) return decoded;
    } catch {
      if (memberMatch[1].trim()) return memberMatch[1].trim();
    }
  }

  const darkLinkMatch = headHtml.match(
    /<a\b[^>]*\bclass=["'](?:[^"']*\s)?dark(?:\s[^"']*)?["'][^>]*>([\s\S]*?)<\/a>/i,
  );
  if (darkLinkMatch) {
    const text = stripHtml(darkLinkMatch[1]).trim();
    if (text) return text;
  }

  const strongMatch = headHtml.match(/<strong\b[^>]*>([\s\S]*?)<\/strong>/i);
  if (strongMatch) {
    const text = stripHtml(strongMatch[1]).trim();
    if (text) return text;
  }

  const anchorRegex = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  let anchorMatch: RegExpExecArray | null;
  while ((anchorMatch = anchorRegex.exec(headHtml)) !== null) {
    const attrs = anchorMatch[1] ?? '';
    const cls = extractHtmlAttribute(attrs, 'class');
    if (hasCssClass(cls, 'reply-quote-no') || hasCssClass(cls, 'reply-quote-up')) continue;
    const text = stripHtml(anchorMatch[2]).trim();
    if (text && !/^#\d+$/.test(text)) {
      return text;
    }
  }

  const cleanedHead = headHtml
    .replace(
      /<(?:span|a|div)\b[^>]*\bclass=["'](?:[^"']*\s)?(?:reply-quote-mark|reply-quote-no|reply-quote-time|reply-quote-up)(?:\s[^"']*)?["'][^>]*>[\s\S]*?<\/(?:span|a|div)>/gi,
      ' ',
    )
    .replace(/[“”"]/g, ' ');
  const plainFallback = stripHtml(cleanedHead).replace(/\s+/g, ' ').trim();
  return plainFallback || '未知用户';
}

function parseReplyQuoteBlock(quoteInnerHtml: string): ReplyQuoteNode | undefined {
  let working = quoteInnerHtml;
  let collapsedParent: ReplyQuoteNode | undefined;
  let crossPageParent: ReplyQuoteNode['crossPageParent'];

  const detailsSpan = findBalancedElementByClass(working, 'details', 'reply-quote-up', 0);
  if (detailsSpan) {
    const innerQuoteSpan = findBalancedElementByClassAnyTag(
      detailsSpan.innerHtml,
      ['div', 'blockquote'],
      'reply-quote',
      0,
    );
    if (innerQuoteSpan) {
      collapsedParent = parseReplyQuoteBlock(innerQuoteSpan.innerHtml);
    }
    working = `${working.slice(0, detailsSpan.openStart)}${working.slice(detailsSpan.closeEnd)}`;
  } else {
    const crossLinkMatch = working.match(
      /<a\b([^>]*\bclass=["'](?:[^"']*\s)?reply-quote-up(?:\s[^"']*)?["'][^>]*)>([\s\S]*?)<\/a>/i,
    );
    if (crossLinkMatch) {
      const href = extractHtmlAttribute(crossLinkMatch[1], 'href');
      const linkMeta = parseReplyLinkHref(href);
      crossPageParent = {
        label: stripHtml(crossLinkMatch[2]).replace(/\s+/g, ' ').trim() || '查看更早的上文',
        replyId: linkMeta.targetReplyId,
        page: linkMeta.targetPage,
      };
      working = working.replace(crossLinkMatch[0], '');
    }
  }

  // 若直接包含嵌套 .reply-quote（无 <details> 包装），同样提取并剥离
  const directNestedSpan = findBalancedElementByClassAnyTag(
    working,
    ['div', 'blockquote'],
    'reply-quote',
    0,
  );
  if (directNestedSpan) {
    if (!collapsedParent) {
      collapsedParent = parseReplyQuoteBlock(directNestedSpan.innerHtml);
    }
    working = `${working.slice(0, directNestedSpan.openStart)}${working.slice(directNestedSpan.closeEnd)}`;
  }

  const headSpan = findBalancedElementByClassAnyTag(
    working,
    ['div', 'header', 'p', 'span'],
    'reply-quote-head',
    0,
  );
  const textSpan = findBalancedElementByClassAnyTag(
    working,
    ['div', 'p', 'span'],
    'reply-quote-text',
    0,
  );
  const headHtml =
    headSpan?.innerHtml ?? (textSpan ? working.slice(0, textSpan.openStart) : working);

  const username = extractQuotedUsername(headHtml);

  const floorMatch =
    headHtml.match(
      /\bclass=["'](?:[^"']*\s)?reply-quote-no(?:\s[^"']*)?["'][^>]*>([\s\S]*?)<\/(?:a|span)>/i,
    ) || headHtml.match(/#(\d+)/);
  const floorNum = floorMatch ? Number(stripHtml(floorMatch[1]).replace(/[^\d]/g, '')) : undefined;
  const floor = floorNum && Number.isFinite(floorNum) && floorNum > 0 ? floorNum : undefined;

  const linkMatch = headHtml.match(/<a\b[^>]*href=["']([^"']*#r_\d+[^"']*)["'][^>]*>/i);
  const linkMeta = parseReplyLinkHref(linkMatch?.[1]);

  const timeMatch = headHtml.match(
    /<span\b[^>]*\bclass=["'](?:[^"']*\s)?reply-quote-time(?:\s[^"']*)?["'][^>]*>([\s\S]*?)<\/span>/i,
  );
  const timeText = timeMatch ? stripHtml(timeMatch[1]).trim() || undefined : undefined;

  const contentRendered = textSpan
    ? textSpan.innerHtml.trim()
    : headSpan
      ? `${working.slice(0, headSpan.openStart)}${working.slice(headSpan.closeEnd)}`.trim()
      : working.trim();
  const content = stripHtml(contentRendered);

  if (!username && !content && !contentRendered) return undefined;

  return {
    replyId: linkMeta.targetReplyId,
    page: linkMeta.targetPage,
    username,
    floor,
    timeText,
    content,
    contentRendered: contentRendered || undefined,
    collapsedParent,
    crossPageParent,
  };
}

function parseChipRefsFromHtml(scopeHtml: string): ReplyChipRef[] {
  const chips: ReplyChipRef[] = [];
  const chipRegex =
    /<a\b([^>]*\bclass=["'](?:[^"']*\s)?reply-chip(?:\s[^"']*)?["'][^>]*)>([\s\S]*?)<\/a>/gi;
  let match: RegExpExecArray | null;
  while ((match = chipRegex.exec(scopeHtml)) !== null) {
    const attrs = match[1];
    const label = stripHtml(match[2]).replace(/\s+/g, ' ').trim();
    const previewAttr = extractHtmlAttribute(attrs, 'data-reply-preview');
    const hrefAttr = extractHtmlAttribute(attrs, 'href');
    const hrefMeta = parseReplyLinkHref(hrefAttr);
    const targetReplyId =
      (previewAttr && Number(previewAttr) > 0 ? Number(previewAttr) : undefined) ??
      hrefMeta.targetReplyId;
    if (!targetReplyId) continue;
    const floorMatch = label.match(/#(\d+)/);
    const floor = floorMatch ? Number(floorMatch[1]) : undefined;
    chips.push({
      targetReplyId,
      targetPage: hrefMeta.targetPage,
      label: label || `#${floor ?? targetReplyId}`,
      floor: floor && Number.isFinite(floor) && floor > 0 ? floor : undefined,
    });
  }
  return chips;
}

function parseReplyPreviewsFromHtml(html: string): Record<number, ReplyPreviewData> | undefined {
  const previews: Record<number, ReplyPreviewData> = {};
  let count = 0;
  const tplRegex = /<template\b[^>]*\bid=["']reply-preview-(\d+)["'][^>]*>([\s\S]*?)<\/template>/gi;
  let match: RegExpExecArray | null;
  while ((match = tplRegex.exec(html)) !== null) {
    const id = Number(match[1]);
    if (!Number.isSafeInteger(id) || id <= 0) continue;
    const inner = match[2];

    const avatarMatch =
      inner.match(/<img\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/i) ||
      inner.match(/<img\b[^>]*\bdata-src=["']([^"']+)["'][^>]*>/i);
    const avatar = normalizeAvatarUrl(avatarMatch?.[1]);

    const memberMatch =
      inner.match(
        /<a\b[^>]*href=["'](?:https?:\/\/[^"']+)?\/(?:member|u)\/([^"'#?]+)["'][^>]*>([\s\S]*?)<\/a>/i,
      ) ||
      inner.match(
        /<a\b[^>]*\bclass=["'](?:[^"']*\s)?dark(?:\s[^"']*)?["'][^>]*>([\s\S]*?)<\/a>/i,
      ) ||
      inner.match(/<strong[^>]*>([\s\S]*?)<\/strong>/i);
    const username = memberMatch
      ? decodeHtmlEntities(stripHtml(memberMatch[2] ?? memberMatch[1])).trim() || '未知用户'
      : '未知用户';

    const floorMatch =
      inner.match(
        /\bclass=["'](?:[^"']*\s)?reply-quote-no(?:\s[^"']*)?["'][^>]*>([\s\S]*?)<\/span>/i,
      ) ||
      inner.match(/\bclass=["'](?:[^"']*\s)?no(?:\s[^"']*)?["'][^>]*>([\s\S]*?)<\/span>/i) ||
      inner.match(/#(\d+)/);
    const floorNum = floorMatch
      ? Number(stripHtml(floorMatch[1]).replace(/[^\d]/g, ''))
      : undefined;
    const floor = floorNum && Number.isFinite(floorNum) && floorNum > 0 ? floorNum : undefined;

    const agoMatch = inner.match(
      /<span\b[^>]*class=["'][^"']*\bago\b[^"']*["'][^>]*>([\s\S]*?)<\/span>/i,
    );
    const createdText = agoMatch ? stripHtml(agoMatch[1]).trim() || undefined : undefined;

    const contentSpan = findBalancedElementByClass(inner, 'div', 'reply_content', 0);
    const contentRendered = contentSpan ? contentSpan.innerHtml.trim() : '';
    const content = stripHtml(contentRendered);

    previews[id] = {
      id,
      username,
      avatar,
      floor,
      createdText,
      content,
      contentRendered: contentRendered || undefined,
    };
    count += 1;
  }
  return count > 0 ? previews : undefined;
}

function detectReplyThreadStyle(
  containerOpenTag: string | undefined,
  containerInnerHtml: string,
): ReplyThreadStyle | undefined {
  if (containerOpenTag) {
    const classAttr = extractHtmlAttribute(containerOpenTag, 'class') ?? '';
    if (hasCssClass(classAttr, 'reply-threads-off')) return 'off';
    if (hasCssClass(classAttr, 'reply-threads-a')) return 'strip';
    if (hasCssClass(classAttr, 'reply-threads-b')) return 'badge';
    if (hasCssClass(classAttr, 'reply-threads-c')) return 'nested';
    if (hasCssClass(classAttr, 'reply-threads-d')) return 'tree';
    if (hasCssClass(classAttr, 'reply-threads-f')) return 'lines';
    if (hasCssClass(classAttr, 'reply-threads-e') || hasCssClass(classAttr, 'reply-threads-g')) {
      return 'quote';
    }
  }

  const hasReplyGroups = /\bclass=["'](?:[^"']*\s)?reply-group(?:\s[^"']*)?["']/i.test(
    containerInnerHtml,
  );
  if (hasReplyGroups) return 'nested';
  if (/\bdata-depth=["']\d+["']/i.test(containerInnerHtml)) return 'tree';
  if (/\bclass=["'](?:[^"']*\s)?reply-quote(?:\s[^"']*)?["']/i.test(containerInnerHtml)) {
    return 'quote';
  }
  if (
    /\bdata-reply-preview=["']\d+["']/i.test(containerInnerHtml) ||
    /\bclass=["'](?:[^"']*\s)?reply-answered(?:\s[^"']*)?["']/i.test(containerInnerHtml)
  ) {
    return 'badge';
  }
  if (/\bclass=["'](?:[^"']*\s)?reply-line-to(?:\s[^"']*)?["']/i.test(containerInnerHtml)) {
    return 'lines';
  }
  if (
    /\bdata-parent-id=["']\d+["']/i.test(containerInnerHtml) &&
    !/\bclass=["'](?:[^"']*\s)?reply-strip(?:\s[^"']*)?["']/i.test(containerInnerHtml)
  ) {
    return 'lines';
  }
  if (/\bclass=["'](?:[^"']*\s)?reply-strip(?:\s[^"']*)?["']/i.test(containerInnerHtml)) {
    return 'strip';
  }
  if (containerOpenTag) return 'off';
  return undefined;
}

function parseSingleReplyBlock(
  id: number,
  openTag: string,
  innerBlock: string,
): Reply {
  const fromMatch = openTag.match(/\bfrom_(\d+)\b/i);
  const parsedMemberId = fromMatch ? Number(fromMatch[1]) : undefined;
  let memberId =
    parsedMemberId && Number.isSafeInteger(parsedMemberId) && parsedMemberId > 0
      ? parsedMemberId
      : undefined;

  const parentAttr = extractHtmlAttribute(openTag, 'data-parent-id');
  let parentId =
    parentAttr && Number.isSafeInteger(Number(parentAttr)) && Number(parentAttr) > 0
      ? Number(parentAttr)
      : undefined;

  const depthAttr = extractHtmlAttribute(openTag, 'data-depth');
  const threadDepth =
    depthAttr !== undefined && /^\d+$/.test(depthAttr.trim()) ? Number(depthAttr) : undefined;

  const contentSpan = findBalancedElementByClass(innerBlock, 'div', 'reply_content', 0);
  const contentRendered = contentSpan ? contentSpan.innerHtml.trim() : '';
  const content = stripHtml(contentRendered);
  const { contentWithoutReplyAt, contentRenderedWithoutReplyAt } = contentRendered
    ? stripReplyAtPrefix(contentRendered)
    : {};

  const preContentScope = contentSpan ? innerBlock.slice(0, contentSpan.openStart) : innerBlock;
  const postContentScope = contentSpan ? innerBlock.slice(contentSpan.closeEnd) : '';

  // 在剥离 .reply-quote / .reply-strip / .reply-to 之前提取各楼中楼元数据
  let replyStrip: ReplyStripMeta | undefined;
  const stripMatch = preContentScope.match(
    /<a\b([^>]*\bclass=["'](?:[^"']*\s)?reply-strip(?:\s[^"']*)?["'][^>]*)>([\s\S]*?)<\/a>/i,
  );
  if (stripMatch) {
    const stripHref = extractHtmlAttribute(stripMatch[1], 'href');
    const stripHrefMeta = parseReplyLinkHref(stripHref);
    const stripInner = stripMatch[2];
    const whoMatch = stripInner.match(
      /<span\b[^>]*\bclass=["'](?:[^"']*\s)?reply-strip-who(?:\s[^"']*)?["'][^>]*>([\s\S]*?)<\/span>/i,
    );
    const textMatch = stripInner.match(
      /<span\b[^>]*\bclass=["'](?:[^"']*\s)?reply-strip-text(?:\s[^"']*)?["'][^>]*>([\s\S]*?)<\/span>/i,
    );
    const whoRaw = whoMatch ? stripHtml(whoMatch[1]).replace(/\s+/g, ' ').trim() : '';
    const floorMatch = whoRaw.match(/#(\d+)/) || stripInner.match(/#(\d+)/);
    const floorNum = floorMatch ? Number(floorMatch[1]) : undefined;
    const whoClean = whoRaw.replace(/\s*#\d+.*$/, '').trim() || whoRaw;
    const text = textMatch ? stripHtml(textMatch[1]).replace(/\s+/g, ' ').trim() : '';
    replyStrip = {
      targetReplyId: stripHrefMeta.targetReplyId,
      targetPage: stripHrefMeta.targetPage,
      who: whoClean,
      text,
      floor: floorNum && Number.isFinite(floorNum) && floorNum > 0 ? floorNum : undefined,
    };
    parentId ??= stripHrefMeta.targetReplyId;
  }

  let replyQuote: ReplyQuoteNode | undefined;
  const quoteSpan = findBalancedElementByClassAnyTag(
    preContentScope,
    ['div', 'blockquote'],
    'reply-quote',
    0,
  );
  if (quoteSpan) {
    replyQuote = parseReplyQuoteBlock(quoteSpan.innerHtml);
    if (replyQuote?.replyId) {
      parentId ??= replyQuote.replyId;
    }
  }

  let replyToLabel: ReplyToLabel | undefined;
  const replyToSpan = findBalancedElementByClass(preContentScope, 'div', 'reply-to', 0);
  if (replyToSpan) {
    const linkMatch = replyToSpan.innerHtml.match(/<a\b[^>]*href=["']([^"']*#r_\d+[^"']*)["'][^>]*>/i);
    const linkMeta = parseReplyLinkHref(linkMatch?.[1]);
    const text = stripHtml(replyToSpan.innerHtml).replace(/\s+/g, ' ').trim();
    const floorMatch = text.match(/#(\d+)/);
    const floorNum = floorMatch ? Number(floorMatch[1]) : undefined;
    if (text) {
      replyToLabel = {
        targetReplyId: linkMeta.targetReplyId,
        targetPage: linkMeta.targetPage,
        text,
        floor: floorNum && Number.isFinite(floorNum) && floorNum > 0 ? floorNum : undefined,
      };
      parentId ??= linkMeta.targetReplyId;
    }
  }

  // 剥离引用块后再解析本条回复自身的头像、作者、时间、楼层与感谢，防止误取引用对象的信息
  let headerScope = removeBalancedElementsByClass(preContentScope, 'div', 'reply-quote');
  headerScope = removeBalancedElementsByClass(headerScope, 'blockquote', 'reply-quote');
  headerScope = removeBalancedElementsByClass(headerScope, 'div', 'reply-to');
  headerScope = headerScope.replace(
    /<a\b[^>]*\bclass=["'](?:[^"']*\s)?reply-strip(?:\s[^"']*)?["'][^>]*>[\s\S]*?<\/a>/gi,
    '',
  );

  const headerChips = parseChipRefsFromHtml(headerScope);
  const replyChip = headerChips[0];
  if (replyChip) {
    parentId ??= replyChip.targetReplyId;
  }

  let replyLineTo: ReplyChipRef | undefined;
  const lineToMatch = headerScope.match(
    /<a\b([^>]*\bclass=["'](?:[^"']*\s)?reply-line-to(?:\s[^"']*)?["'][^>]*)>([\s\S]*?)<\/a>/i,
  );
  if (lineToMatch) {
    const hrefMeta = parseReplyLinkHref(extractHtmlAttribute(lineToMatch[1], 'href'));
    const label = stripHtml(lineToMatch[2]).replace(/\s+/g, ' ').trim();
    const floorMatch = label.match(/#(\d+)/);
    const floorNum = floorMatch ? Number(floorMatch[1]) : undefined;
    const targetReplyId = hrefMeta.targetReplyId ?? parentId;
    if (targetReplyId) {
      replyLineTo = {
        targetReplyId,
        targetPage: hrefMeta.targetPage,
        label: label || `#${floorNum ?? targetReplyId}`,
        floor: floorNum && Number.isFinite(floorNum) && floorNum > 0 ? floorNum : undefined,
      };
      parentId ??= targetReplyId;
    }
  }

  const answeredSpan = findBalancedElementByClass(postContentScope, 'div', 'reply-answered', 0);
  const answeredBy = answeredSpan ? parseChipRefsFromHtml(answeredSpan.innerHtml) : undefined;

  const avatarTagMatch = headerScope.match(
    /<img\b[^>]*\bclass=["'][^"']*\bavatar\b[^"']*["'][^>]*>/i,
  );
  const avatarSrcMatch = avatarTagMatch?.[0].match(/\b(?:data-src|src)=["']([^"']+)["']/i);
  const avatar = normalizeAvatarUrl(avatarSrcMatch?.[1]);
  if (!memberId && avatarTagMatch?.[0]) {
    const uidAttr = extractHtmlAttribute(avatarTagMatch[0], 'data-uid');
    if (uidAttr && /^\d+$/.test(uidAttr) && Number(uidAttr) > 0) {
      memberId = Number(uidAttr);
    }
  }

  const memberMatch =
    headerScope.match(/<strong>\s*<a[^>]+href=["']\/member\/([^"'#?]+)["'][^>]*>/i) ||
    headerScope.match(/href=["']\/member\/([^"'#?]+)["']/i);
  const username = memberMatch?.[1] ?? '未知用户';

  const isPro =
    /class=["'][^"']*(?:\bbadge[-_]?pro\b|\bbadge\b[^"']*\bpro\b)[^"']*["']/i.test(headerScope) ||
    />PRO<\/span>/i.test(headerScope);

  const agoMatch = headerScope.match(
    /<span([^>]*class=["'][^"']*\bago\b[^"']*["'][^>]*)>([\s\S]*?)<\/span>/i,
  );
  const titleAttrMatch = agoMatch?.[1]?.match(/title=["']([^"']+)["']/i);
  const created = parseV2exTimestamp(titleAttrMatch?.[1]);
  const createdText = agoMatch?.[2] ? stripHtml(agoMatch[2]).trim() || undefined : undefined;

  const floorMatch = headerScope.match(
    /<span[^>]+class=["'][^"']*\bno\b[^"']*["'][^>]*>(\d+)<\/span>/i,
  );
  const floor = floorMatch ? Number(floorMatch[1]) : undefined;

  const thanked = /class=["'][^"']*\bthanked\b[^"']*["']/i.test(headerScope);
  const thanksSpanMatch = headerScope.match(
    /<span[^>]+class=["'][^"']*\bsmall\b[^"']*\bfade\b[^"']*["'][^>]*>([\s\S]*?)<\/span>/i,
  );
  const thanksNumMatch = thanksSpanMatch?.[1] ? stripHtml(thanksSpanMatch[1]).match(/(\d+)/) : null;
  const thanks = thanksNumMatch ? Number(thanksNumMatch[1]) : undefined;

  const isTreeStraight = /\bclass=["'](?:[^"']*\s)?reply-tree-straight(?:\s[^"']*)?["']/i.test(
    preContentScope,
  );
  const treeMoreMatch = postContentScope.match(
    /<button\b[^>]*\bclass=["'](?:[^"']*\s)?reply-tree-more(?:\s[^"']*)?["'][^>]*>([\s\S]*?)<\/button>/i,
  );
  const treeMoreLabel = treeMoreMatch
    ? stripHtml(treeMoreMatch[1]).replace(/\s+/g, ' ').trim() || undefined
    : undefined;

  return {
    id,
    content,
    contentRendered: contentRendered || undefined,
    created,
    createdText,
    floor,
    thanks,
    thanked,
    member: {
      id: memberId,
      username,
      avatar,
      isPro: isPro || undefined,
    },
    parentId,
    threadDepth,
    isTreeStraight: isTreeStraight || undefined,
    treeMoreLabel,
    replyStrip,
    replyChip,
    replyLineTo,
    answeredBy: answeredBy && answeredBy.length > 0 ? answeredBy : undefined,
    replyQuote,
    replyToLabel,
    contentWithoutReplyAt,
    contentRenderedWithoutReplyAt,
  };
}

function parseGroupChildren(
  groupInnerHtml: string,
  rootId: number,
  isOrphan: boolean,
  seen: Set<number>,
  out: Reply[],
): void {
  const childRegex = /<div\b[^>]*\bid=["']r_(\d+)["'][^>]*>/gi;
  childRegex.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = childRegex.exec(groupInnerHtml)) !== null) {
    const id = Number(match[1]);
    const openEnd = childRegex.lastIndex;
    const closed = findBalancedTagEnd(groupInnerHtml, openEnd, 'div');
    const blockEnd = closed ? closed.closeEnd : groupInnerHtml.length;
    const inner = groupInnerHtml.slice(openEnd, closed ? closed.closeStart : groupInnerHtml.length);
    childRegex.lastIndex = blockEnd;

    if (!id || seen.has(id)) continue;
    seen.add(id);

    const parsed = parseSingleReplyBlock(id, match[0], inner);
    out.push({
      ...parsed,
      threadGroupRootId: rootId,
      threadGroupOrphan: isOrphan || undefined,
      threadDepth: 1,
      parentId: parsed.parentId ?? (isOrphan ? undefined : rootId),
    });
  }
}

interface TopicRepliesParseCacheEntry {
  html: string;
  page: number;
  result: PaginatedResult<Reply>;
}

const MAX_REPLIES_PARSE_CACHE_SIZE = 2;
const topicRepliesParseCache: TopicRepliesParseCacheEntry[] = [];

/**
 * 解析 V2EX 主题详情页 HTML 中的回复列表（`/t/:topicId?p=:page`），
 * 支持经典平铺及 V2EX 全部 6 种官方楼中楼样式，同时兼容 API v1 / v2 基础字段。
 */
export function parseTopicRepliesHtml(html: string, page = 1): PaginatedResult<Reply> {
  for (let i = 0; i < topicRepliesParseCache.length; i += 1) {
    const entry = topicRepliesParseCache[i];
    if (entry.html === html && entry.page === page) {
      return {
        ...entry.result,
        items: [...entry.result.items],
      };
    }
  }

  const items: Reply[] = [];
  const seen = new Set<number>();

  const replyPreviews = parseReplyPreviewsFromHtml(html);
  const parentInputMatch = html.match(/<input\b[^>]*\bid=["']reply_parent_id["'][^>]*>/i);
  const replyParentFieldName = parentInputMatch
    ? extractHtmlAttribute(parentInputMatch[0], 'name')?.trim() || undefined
    : undefined;

  const containerSpan = findBalancedElementByClass(html, 'div', 'reply-threads', 0);
  const scope = containerSpan ? containerSpan.innerHtml : html;
  const replyThreadStyle = detectReplyThreadStyle(containerSpan?.openTag, scope);

  const divRegex = /<div\b[^>]*>/gi;
  let orphanSeq = 0;
  let match: RegExpExecArray | null;

  while ((match = divRegex.exec(scope)) !== null) {
    const openTag = match[0];
    const idMatch = openTag.match(/\bid=["']r_(\d+)["']/i);
    if (idMatch) {
      const id = Number(idMatch[1]);
      const openEnd = divRegex.lastIndex;
      const closed = findBalancedTagEnd(scope, openEnd, 'div');
      const closeStart = closed ? closed.closeStart : scope.length;
      const closeEnd = closed ? closed.closeEnd : scope.length;
      divRegex.lastIndex = closeEnd;

      if (!id || seen.has(id)) continue;
      seen.add(id);

      const rawInner = scope.slice(openEnd, closeStart);
      const groupInners: string[] = [];
      let parentInner = rawInner;

      for (let guard = 0; guard < 16; guard += 1) {
        const groupSpan = findBalancedElementByClass(parentInner, 'div', 'reply-group', 0);
        if (!groupSpan) break;
        groupInners.push(groupSpan.innerHtml);
        parentInner = `${parentInner.slice(0, groupSpan.openStart)}${parentInner.slice(groupSpan.closeEnd)}`;
      }

      const parentReply = parseSingleReplyBlock(id, openTag, parentInner);
      items.push(parentReply);

      for (const groupHtml of groupInners) {
        parseGroupChildren(groupHtml, id, false, seen, items);
      }
      continue;
    }

    const classAttr = extractHtmlAttribute(openTag, 'class') ?? '';
    if (hasCssClass(classAttr, 'reply-group')) {
      const openEnd = divRegex.lastIndex;
      const closed = findBalancedTagEnd(scope, openEnd, 'div');
      const closeStart = closed ? closed.closeStart : scope.length;
      const closeEnd = closed ? closed.closeEnd : scope.length;
      divRegex.lastIndex = closeEnd;

      orphanSeq += 1;
      const orphanRootId = -orphanSeq;
      parseGroupChildren(scope.slice(openEnd, closeStart), orphanRootId, true, seen, items);
    }
  }

  const nextPageRegex = new RegExp(`[?&]p=${page + 1}(?:["'&#]|\\b)`, 'i');
  const maxPageMatch =
    html.match(/<input[^>]+class=["'][^"']*page_input[^"']*["'][^>]+max=["'](\d+)["']/i) ||
    html.match(/<input[^>]+max=["'](\d+)["'][^>]+class=["'][^"']*page_input[^"']*["']/i);
  const maxPage = maxPageMatch ? Number(maxPageMatch[1]) : page;
  const hasMore = items.length > 0 && (nextPageRegex.test(html) || maxPage > page);

  const result: PaginatedResult<Reply> = {
    items,
    page,
    hasMore,
    source: 'web',
    replyThreadStyle,
    replyPreviews,
    replyParentFieldName,
  };

  if (topicRepliesParseCache.length >= MAX_REPLIES_PARSE_CACHE_SIZE) {
    topicRepliesParseCache.shift();
  }
  topicRepliesParseCache.push({ html, page, result });

  return {
    ...result,
    items: [...result.items],
  };
}

function mapSettingsOptionToStyle(value: string, label: string): ReplyThreadStyle | undefined {
  const val = value.trim().toLowerCase();
  if (val === 'off' || val === '0' || val === '') {
    if (!val && label && !/平铺|默认|classic|off|flat/i.test(label)) {
      // Fall through to label check when value is empty and label is specific
    } else {
      return 'off';
    }
  }
  if (val === 'a' || val === 'strip') return 'strip';
  if (val === 'b' || val === 'badge' || val === 'chip') return 'badge';
  if (val === 'c' || val === 'nested' || val === 'group') return 'nested';
  if (val === 'd' || val === 'tree') return 'tree';
  if (val === 'f' || val === 'lines' || val === 'line' || val === 'metro') return 'lines';
  if (val === 'e' || val === 'g' || val === 'quote') return 'quote';

  const normalizedLabel = label.trim();
  if (/经典|平铺|classic|flat/i.test(normalizedLabel)) return 'off';
  if (/引用条|strip/i.test(normalizedLabel)) return 'strip';
  if (/角标|悬浮|preview|badge/i.test(normalizedLabel)) return 'badge';
  if (/楼中楼|nested/i.test(normalizedLabel)) return 'nested';
  if (/树形|缩进|tree/i.test(normalizedLabel)) return 'tree';
  if (/对话连线|连线|lines/i.test(normalizedLabel)) return 'lines';
  if (/引用楼层|引用原文|quote/i.test(normalizedLabel)) return 'quote';
  return undefined;
}

/**
 * 解析 V2EX `/settings` 页面中的楼中楼显示样式单选组及其所在 `<form>` 的全部现有字段，
 * 确保提交修改楼中楼样式时完整保留用户在网页端的其他个人资料与设置。
 */
export function parseReplyThreadSettingsHtml(html: string): ReplyThreadSettingsInfo | null {
  if (!html) return null;

  const formRegex = /<form\b([^>]*)>([\s\S]*?)<\/form>/gi;
  let targetFormAttrs = '';
  let targetFormInner = '';
  let formMatch: RegExpExecArray | null;

  while ((formMatch = formRegex.exec(html)) !== null) {
    const inner = formMatch[2] ?? '';
    if (
      /\brt-picker\b/i.test(inner) ||
      /\breply_thread_style\b/i.test(inner) ||
      /\brt-pick\b/i.test(inner)
    ) {
      targetFormAttrs = formMatch[1] ?? '';
      targetFormInner = inner;
      break;
    }
  }

  if (!targetFormInner) {
    return null;
  }

  const formActionRaw = extractHtmlAttribute(targetFormAttrs, 'action')?.trim() || '/settings';
  const formAction = formActionRaw.startsWith('http')
    ? new URL(formActionRaw).pathname || '/settings'
    : formActionRaw;

  const options: ReplyThreadSettingsOption[] = [];
  const seenStyles = new Set<ReplyThreadStyle>();
  let fieldName = '';
  let currentStyle: ReplyThreadStyle = 'off';

  const labelRegex =
    /<label\b([^>]*\bclass=["'](?:[^"']*\s)?rt-pick(?:\s[^"']*)?["'][^>]*)>([\s\S]*?)<\/label>/gi;
  let labelMatch: RegExpExecArray | null;
  while ((labelMatch = labelRegex.exec(targetFormInner)) !== null) {
    const labelInner = labelMatch[2] ?? '';
    const inputMatch = labelInner.match(/<input\b[^>]*type=["']radio["'][^>]*>/i);
    if (!inputMatch) continue;
    const inputTag = inputMatch[0];
    const name = extractHtmlAttribute(inputTag, 'name')?.trim();
    const value = extractHtmlAttribute(inputTag, 'value') ?? '';
    const isChecked = /\bchecked(?:\s*=|\b)/i.test(inputTag);
    if (name && !fieldName) fieldName = name;

    const nameSpanMatch = labelInner.match(
      /<span\b[^>]*\bclass=["'](?:[^"']*\s)?rt-pick-name(?:\s[^"']*)?["'][^>]*>([\s\S]*?)<\/span>/i,
    );
    const labelText = nameSpanMatch
      ? stripHtml(nameSpanMatch[1]).replace(/\s+/g, ' ').trim()
      : stripHtml(labelInner).replace(/\s+/g, ' ').trim();
    const style = mapSettingsOptionToStyle(value, labelText);
    if (!style || seenStyles.has(style)) continue;

    seenStyles.add(style);
    options.push({ style, value, label: labelText || style });
    if (isChecked) {
      currentStyle = style;
    }
  }

  // 兜底：若不使用 .rt-pick 包装，直接扫描 reply_thread 相关 radio
  if (options.length === 0) {
    const radioRegex = /<input\b[^>]*type=["']radio["'][^>]*>/gi;
    let rMatch: RegExpExecArray | null;
    while ((rMatch = radioRegex.exec(targetFormInner)) !== null) {
      const tag = rMatch[0];
      const name = extractHtmlAttribute(tag, 'name')?.trim() ?? '';
      if (!/reply_thread/i.test(name)) continue;
      if (!fieldName) fieldName = name;
      const value = extractHtmlAttribute(tag, 'value') ?? '';
      const isChecked = /\bchecked(?:\s*=|\b)/i.test(tag);
      const style = mapSettingsOptionToStyle(value, value);
      if (!style || seenStyles.has(style)) continue;
      seenStyles.add(style);
      options.push({ style, value, label: value });
      if (isChecked) {
        currentStyle = style;
      }
    }
  }

  if (!fieldName || options.length === 0) {
    return null;
  }

  const baseFields: [string, string][] = [];
  let hasOnce = false;

  const inputRegex = /<input\b[^>]*>/gi;
  let inputMatch: RegExpExecArray | null;
  while ((inputMatch = inputRegex.exec(targetFormInner)) !== null) {
    const tag = inputMatch[0];
    if (/\bdisabled(?:\s*=|\b)/i.test(tag)) continue;
    const name = extractHtmlAttribute(tag, 'name')?.trim();
    if (!name || name === fieldName) continue;
    const type = (extractHtmlAttribute(tag, 'type') ?? 'text').trim().toLowerCase();
    if (
      type === 'submit' ||
      type === 'button' ||
      type === 'reset' ||
      type === 'image' ||
      type === 'file'
    ) {
      continue;
    }
    if ((type === 'checkbox' || type === 'radio') && !/\bchecked(?:\s*=|\b)/i.test(tag)) {
      continue;
    }
    const value = extractHtmlAttribute(tag, 'value') ?? (type === 'checkbox' ? 'on' : '');
    if (name === 'once') hasOnce = true;
    baseFields.push([name, value]);
  }

  const textareaRegex = /<textarea\b([^>]*)>([\s\S]*?)<\/textarea>/gi;
  let taMatch: RegExpExecArray | null;
  while ((taMatch = textareaRegex.exec(targetFormInner)) !== null) {
    const attrs = taMatch[1] ?? '';
    if (/\bdisabled(?:\s*=|\b)/i.test(attrs)) continue;
    const name = extractHtmlAttribute(attrs, 'name')?.trim();
    if (!name || name === fieldName) continue;
    baseFields.push([name, decodeHtmlEntities(taMatch[2] ?? '')]);
  }

  const selectRegex = /<select\b([^>]*)>([\s\S]*?)<\/select>/gi;
  let selMatch: RegExpExecArray | null;
  while ((selMatch = selectRegex.exec(targetFormInner)) !== null) {
    const attrs = selMatch[1] ?? '';
    if (/\bdisabled(?:\s*=|\b)/i.test(attrs)) continue;
    const name = extractHtmlAttribute(attrs, 'name')?.trim();
    if (!name || name === fieldName) continue;
    const inner = selMatch[2] ?? '';
    const optRegex = /<option\b([^>]*)>([\s\S]*?)<\/option>/gi;
    let optMatch: RegExpExecArray | null;
    let firstVal: string | undefined;
    const selectedVals: string[] = [];
    while ((optMatch = optRegex.exec(inner)) !== null) {
      const optAttrs = optMatch[1] ?? '';
      if (/\bdisabled(?:\s*=|\b)/i.test(optAttrs)) continue;
      const optVal =
        extractHtmlAttribute(optAttrs, 'value') ?? stripHtml(optMatch[2] ?? '').trim();
      if (firstVal === undefined) firstVal = optVal;
      if (/\bselected(?:\s*=|\b)/i.test(optAttrs)) {
        selectedVals.push(optVal);
      }
    }
    if (selectedVals.length > 0) {
      for (const v of selectedVals) {
        baseFields.push([name, v]);
      }
    } else if (firstVal !== undefined) {
      baseFields.push([name, firstVal]);
    }
  }

  if (!hasOnce) {
    const fallbackOnce = parseOnceFromHtml(targetFormInner) ?? parseOnceFromHtml(html);
    if (fallbackOnce) {
      baseFields.push(['once', fallbackOnce]);
    }
  }

  return {
    currentStyle,
    fieldName,
    options,
    formAction,
    baseFields,
  };
}

/**
 * 解析 V2EX 主题详情页 HTML（`/t/:topicId`）中的主题标题、正文、节点、作者、发布时间、回复数与附言。
 * 若页面并非对应主题页（如首页、404 或未匹配到主题标题）则返回 `null`。
 */
export function parseTopicDetailHtml(html: string, topicId: number): TopicDetail | null {
  if (!Number.isInteger(topicId) || topicId <= 0 || !html) {
    return null;
  }

  const canonicalMatch =
    html.match(/<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)["']/i) ||
    html.match(/<link[^>]+href=["']([^"']+)["'][^>]+rel=["']canonical["']/i);
  if (canonicalMatch?.[1]) {
    const canonicalTopicMatch = canonicalMatch[1].match(/\/t\/(\d+)(?:[/?#]|$)/i);
    if (!canonicalTopicMatch || Number(canonicalTopicMatch[1]) !== topicId) {
      return null;
    }
  }

  const divTags = /<\/?div\b[^>]*>/gi;
  let headerDepth = 0;
  let headerStart = 0;
  let headerHtml = '';
  let headerEndIdx = -1;
  let title = '';

  let tagMatch: RegExpExecArray | null;
  while ((tagMatch = divTags.exec(html)) !== null) {
    const tag = tagMatch[0];
    if (tag.startsWith('</')) {
      if (headerDepth === 0) continue;
      headerDepth -= 1;
      if (headerDepth === 0) {
        const candidate = html.slice(headerStart, tagMatch.index);
        const h1Match = candidate.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i);
        if (h1Match) {
          const parsedTitle = stripHtml(h1Match[1]).trim();
          if (parsedTitle) {
            headerHtml = candidate;
            headerEndIdx = divTags.lastIndex;
            title = parsedTitle;
            break;
          }
        }
      }
      continue;
    }

    if (headerDepth > 0) {
      headerDepth += 1;
      continue;
    }

    const classes = tag.match(/\sclass\s*=\s*["']([^"']*)["']/i)?.[1]?.split(/\s+/);
    if (classes?.includes('header')) {
      headerDepth = 1;
      headerStart = divTags.lastIndex;
    }
  }

  if (!title || headerEndIdx < 0) {
    return null;
  }

  const nodeMatch = headerHtml.match(/<a[^>]+href=["']\/go\/([^"'#?]+)["'][^>]*>([\s\S]*?)<\/a>/i);
  let nodeName = nodeMatch?.[1];
  if (nodeName) {
    try {
      nodeName = decodeURIComponent(nodeName);
    } catch {
      // keep raw node name
    }
  }
  const nodeTitle = nodeMatch ? stripHtml(nodeMatch[2]).trim() || nodeName : undefined;

  const memberMatch =
    headerHtml.match(
      /<small[^>]*class=["'][^"']*\bgray\b[^"']*["'][^>]*>[\s\S]*?<a[^>]+href=["']\/member\/([^"'#?]+)["']/i,
    ) || headerHtml.match(/<a[^>]+href=["']\/member\/([^"'#?]+)["']/i);
  const username = memberMatch?.[1];

  const avatarTagMatch = headerHtml.match(
    /<img\b[^>]*\bclass=["'][^"']*\bavatar\b[^"']*["'][^>]*>/i,
  );
  const avatarSrcMatch = avatarTagMatch?.[0].match(/\b(?:data-src|src)=["']([^"']+)["']/i);
  const avatar = normalizeAvatarUrl(avatarSrcMatch?.[1]);

  const isPro =
    /class=["'][^"']*(?:\bbadge[-_]?pro\b|\bbadge\b[^"']*\bpro\b)[^"']*["']/i.test(headerHtml) ||
    />PRO<\/span>/i.test(headerHtml);

  const timeTitleMatch = headerHtml.match(
    /<span[^>]+title=["'](\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}\s*(?:[+-]\d{2}:?\d{2}|Z)?)["']/i,
  );
  const created = parseV2exTimestamp(timeTitleMatch?.[1]);

  const bodyTags = /<\/?div\b[^>]*>/gi;
  bodyTags.lastIndex = headerEndIdx;
  let bodyDepth = 0;
  let bodyStart = 0;
  let contentRendered = '';

  while ((tagMatch = bodyTags.exec(html)) !== null) {
    const tag = tagMatch[0];
    if (tag.startsWith('</')) {
      if (bodyDepth === 0) continue;
      bodyDepth -= 1;
      if (bodyDepth === 0) {
        contentRendered = html.slice(bodyStart, tagMatch.index).trim();
        break;
      }
      continue;
    }

    if (bodyDepth > 0) {
      bodyDepth += 1;
      continue;
    }

    if (/\sid=["']r_\d+["']/i.test(tag)) {
      break;
    }
    const classes = tag.match(/\sclass\s*=\s*["']([^"']*)["']/i)?.[1]?.split(/\s+/);
    if (classes?.includes('subtle') || classes?.includes('topic_buttons')) {
      break;
    }
    if (classes?.includes('topic_content')) {
      bodyDepth = 1;
      bodyStart = bodyTags.lastIndex;
    }
  }

  const content = stripHtml(contentRendered);
  const supplements = parseTopicSupplementsHtml(html);

  const postHeaderHtml = html.slice(headerEndIdx);
  const repliesGrayMatch = postHeaderHtml.match(
    /<span\b[^>]*class=["'][^"']*\bgray\b[^"']*["'][^>]*>[^<]*?(\d+)\s*(?:条回复|repl(?:y|ies))/i,
  );
  const replies = repliesGrayMatch ? Number(repliesGrayMatch[1]) : 0;

  return {
    id: topicId,
    title,
    content,
    contentRendered: contentRendered || undefined,
    url: `https://www.v2ex.com/t/${topicId}`,
    replies,
    created,
    member: username ? { username, avatar, isPro: isPro || undefined } : undefined,
    node: nodeName ? { name: nodeName, title: nodeTitle || nodeName } : undefined,
    supplements: supplements.length > 0 ? supplements : undefined,
  };
}
