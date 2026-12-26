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

/** Match whole class tokens on the PRO badge, ignoring its decorative pro-tN-cap sibling. */
export function parseProBadge(html: string, allowPlainSpan = true) {
  for (const match of html.matchAll(/\sclass\s*=\s*["']([^"']*badge[^"']*)["']/gi)) {
    const classes = match[1].toLowerCase().split(/\s+/);
    const isPro =
      (classes.includes('badge') && classes.includes('pro')) ||
      classes.some((name) => /^badge[-_]?pro$/.test(name));
    if (!isPro) continue;
    const tier = Number(classes.find((name) => /^pro-t[1-9]\d*$/.test(name))?.slice(5));
    return Number.isSafeInteger(tier) ? { isPro: true, proTier: tier } : { isPro: true };
  }
  return allowPlainSpan && /<span\b[^>]*>\s*PRO\s*<\/span>/i.test(html) ? { isPro: true } : {};
}

export function parseV2exTimestamp(titleText?: string): number {
  if (!titleText) return 0;
  const normalized = titleText.trim().replace(' ', 'T').replace(' +', '+').replace(' -', '-');
  const parsed = Date.parse(normalized);
  return Number.isNaN(parsed) ? 0 : Math.floor(parsed / 1000);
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
 * 从 V2EX `/member/:username` 网页 HTML 中提取「今日活跃度排名」（`/top/dau`）。
 * 仅在页面明确包含正整数排名时返回数字，未上榜或缺失时返回 `undefined`。
 */
export function parseMemberDauRankFromHtml(html: string): number | undefined {
  const match =
    html.match(
      /(?:今日活跃度排名|DAU[^<]{0,20})[\s\S]{0,60}?<a\b[^>]*href=["']\/top\/dau["'][^>]*>\s*([\d,]+)\s*<\/a>/i,
    ) ?? html.match(/<a\b[^>]*href=["']\/top\/dau["'][^>]*>\s*([\d,]+)\s*<\/a>/i);
  if (!match?.[1]) return undefined;
  const parsed = Number(match[1].replace(/,/g, ''));
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined;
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
