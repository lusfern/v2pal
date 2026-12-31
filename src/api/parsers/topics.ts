import {
  parseMessageFromHtml,
  parseOnceFromHtml,
  parseProBadge,
  parseProblemFromHtml,
  parseV2exTimestamp,
  parseWebBlacklistFromHtml,
  stripHtml,
} from '@/api/parsers/common';
import type {
  MemberRepliesResult,
  MemberReplyItem,
  NodeSummary,
  PaginatedResult,
  TopicDetail,
  TopicSummary,
  TopicSupplement,
} from '@/api/types';
import { normalizeAvatarUrl } from '@/utils/format';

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

// 节点页的可见时间是最近活动时间，真正的发帖时间在 JSON-LD 中。
export function parseNodeTopicPublishedTimes(html: string): Map<number, number> {
  const times = new Map<number, number>();
  const scripts = /<script\b[^>]*\btype=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  for (const [, json] of html.matchAll(scripts)) {
    let entries;
    try {
      entries = JSON.parse(json)?.mainEntity?.itemListElement;
    } catch {
      continue;
    }
    if (!Array.isArray(entries)) continue;
    for (const entry of entries) {
      const url = entry?.item?.url ?? entry?.url;
      const published = entry?.item?.datePublished;
      if (typeof url !== 'string' || typeof published !== 'string') continue;
      const id = Number(url.match(/\/t\/(\d+)\/?$/)?.[1]);
      const created = parseV2exTimestamp(published);
      if (id > 0 && created > 0) times.set(id, created);
    }
  }
  return times;
}

/** 从节点页 HTML（/go/:nodeName）中提取节点显示标题，例如「问与答」 */
export function parseNodeTitleFromHtml(html: string): string | undefined {
  const breadcrumbMatch = html.match(
    /<div\b[^>]*class=["'][^"']*\bnode-breadcrumb\b[^"']*["'][^>]*>[\s\S]*?<span\b[^>]*class=["'][^"']*\bchevron\b[^"']*["'][^>]*>[\s\S]*?<\/span>([\s\S]*?)<\/div>/i,
  );
  if (breadcrumbMatch?.[1]) {
    const title = stripHtml(breadcrumbMatch[1]).trim();
    if (title) return title;
  }

  const titleMatch = html.match(/<title>([\s\S]*?)<\/title>/i);
  if (titleMatch?.[1]) {
    const raw = stripHtml(titleMatch[1]).trim();
    const cleaned = raw
      .replace(/^V2EX\s*[›>]\s*/i, '')
      .replace(/\s*[-–—]\s*(?:第\s*\d+\s*页|Page\s*\d+)$/i, '')
      .trim();
    if (cleaned && cleaned.toLowerCase() !== 'v2ex') {
      return cleaned;
    }
  }

  return undefined;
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
  const starts: { index: number; endOfTag: number; memberId?: number; isPinned: boolean }[] = [];
  let cellMatch: RegExpExecArray | null;
  while ((cellMatch = cellRegex.exec(html)) !== null) {
    const classAttr = cellMatch[1] ?? '';
    const fromMatch = classAttr.match(/\bfrom_(\d+)\b/i);
    const memberId = fromMatch ? Number(fromMatch[1]) : undefined;
    const isPinned = /(?:^|\s)item-pinned(?:\s|$)/i.test(classAttr);
    starts.push({
      index: cellMatch.index,
      endOfTag: cellMatch.index + cellMatch[0].length,
      memberId: memberId && Number.isFinite(memberId) && memberId > 0 ? memberId : undefined,
      isPinned,
    });
  }

  for (let i = 0; i < starts.length; i += 1) {
    const { endOfTag, memberId, isPinned } = starts[i];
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
      member: username
        ? { id: memberId, username, avatar, ...parseProBadge(chunk, false) }
        : undefined,
      node: nodeName ? { name: nodeName, title: nodeTitle || nodeName } : undefined,
      ...(isPinned ? { isPinned: true } : {}),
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

/** 从主题详情页 HTML 中提取「放到首页」链接（含 once 参数），若无则返回 undefined */
export function parseBoostHrefFromTopicHtml(html: string, topicId: number): string | undefined {
  if (!Number.isInteger(topicId) || topicId <= 0 || !html) return undefined;
  const hrefMatch = html.match(
    new RegExp(
      `(?:href=|location\\.href\\s*=\\s*)["'](?:https?:\\/\\/[^"']+)?(\\/t\\/${topicId}\\/boost(?:[?#][^"']*)?)["']`,
      'i',
    ),
  );
  const raw = hrefMatch?.[1]?.trim();
  return raw ? raw.replace(/&amp;/g, '&') : undefined;
}

/** 判断主题详情页 HTML 是否包含当前用户的 PRO「放到首页」入口 */
export function parseCanBoostFromTopicHtml(html: string, topicId: number): boolean {
  return Boolean(parseBoostHrefFromTopicHtml(html, topicId));
}

/** 从主题详情页 HTML 中提取「下沉」链接（含 once 参数），若无则返回 undefined */
export function parseFadeHrefFromTopicHtml(html: string, topicId: number): string | undefined {
  if (!Number.isInteger(topicId) || topicId <= 0 || !html) return undefined;
  const hrefMatch = html.match(
    new RegExp(
      `(?:href=|location\\.href\\s*=\\s*)["'](?:https?:\\/\\/[^"']+)?(\\/fade\\/topic\\/${topicId}(?:[?#][^"']*)?)["']`,
      'i',
    ),
  );
  const raw = hrefMatch?.[1]?.trim();
  return raw ? raw.replace(/&amp;/g, '&') : undefined;
}

/** 判断主题详情页 HTML 是否包含当前用户的「下沉」入口 */
export function parseCanFadeFromTopicHtml(html: string, topicId: number): boolean {
  return Boolean(parseFadeHrefFromTopicHtml(html, topicId));
}

/** 从主题详情页 HTML 中提取 PRO「置顶 1 小时」链接（含 once 参数），若无则返回 undefined */
export function parseStickyHrefFromTopicHtml(html: string, topicId: number): string | undefined {
  if (!Number.isInteger(topicId) || topicId <= 0 || !html) return undefined;
  const hrefMatch = html.match(
    new RegExp(
      `(?:href=|location\\.href\\s*=\\s*)["'](?:https?:\\/\\/[^"']+)?(\\/sticky_1hr\\/topic\\/${topicId}(?:[?#][^"']*)?)["']`,
      'i',
    ),
  );
  const raw = hrefMatch?.[1]?.trim();
  return raw ? raw.replace(/&amp;/g, '&') : undefined;
}

/** 判断主题详情页 HTML 是否包含当前用户的 PRO「置顶 1 小时」入口 */
export function parseCanStickyFromTopicHtml(html: string, topicId: number): boolean {
  return Boolean(parseStickyHrefFromTopicHtml(html, topicId));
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

/**
 * 从主题详情页 HTML 的 `#topic-replies` 区域解析主题标签列表（`.tag`）。
 * 兼容有回复时的回复头标签栏（`<a href="/tag/..." class="tag"><li class="fa fa-tag"></li> ...</a>`）
 * 与 0 回复时的底部标签框，并排除回复正文（`#r_<id>`）中的内容。
 */
export function parseTopicTagsFromHtml(html: string): string[] {
  if (!html || !html.includes('topic-replies')) return [];

  const containerMatch = /<div\b[^>]*\bid=["']topic-replies["'][^>]*>/i.exec(html);
  if (!containerMatch) return [];

  const startIdx = containerMatch.index + containerMatch[0].length;
  const divTags = /<\/?div\b[^>]*>/gi;
  divTags.lastIndex = startIdx;

  let depth = 1;
  let endIdx = html.length;
  let replyDepth = 0;
  const nonReplySegments: string[] = [];
  let segmentStart = startIdx;

  let tagMatch: RegExpExecArray | null;
  while ((tagMatch = divTags.exec(html)) !== null) {
    const tag = tagMatch[0];
    if (tag.startsWith('</')) {
      depth -= 1;
      if (replyDepth > 0) {
        replyDepth -= 1;
        if (replyDepth === 0) {
          segmentStart = divTags.lastIndex;
        }
      }
      if (depth === 0) {
        endIdx = tagMatch.index;
        break;
      }
      continue;
    }

    depth += 1;
    if (replyDepth > 0) {
      replyDepth += 1;
      continue;
    }

    if (/\sid=["']r_\d+["']/i.test(tag)) {
      if (tagMatch.index > segmentStart) {
        nonReplySegments.push(html.slice(segmentStart, tagMatch.index));
      }
      replyDepth = 1;
    }
  }

  if (replyDepth === 0 && endIdx > segmentStart) {
    nonReplySegments.push(html.slice(segmentStart, endIdx));
  }

  const scope = nonReplySegments.join('');
  if (!scope || !/\btag\b/i.test(scope)) return [];

  const anchorRegex = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  const tags: string[] = [];
  const seen = new Set<string>();

  let anchorMatch: RegExpExecArray | null;
  while ((anchorMatch = anchorRegex.exec(scope)) !== null) {
    const attrs = anchorMatch[1] ?? '';
    const innerHtml = anchorMatch[2] ?? '';

    const classMatch = attrs.match(/\bclass\s*=\s*["']([^"']*)["']/i);
    const classes = classMatch?.[1]?.split(/\s+/) ?? [];
    if (!classes.some((cls) => cls.toLowerCase() === 'tag')) continue;

    const hrefMatch = attrs.match(/\bhref\s*=\s*["']([^"']+)["']/i);
    const href = hrefMatch?.[1]?.trim() ?? '';
    const tagHrefMatch = href.match(/^(?:https?:\/\/[^/]+)?\/tag\/([^/?#]+)(?:\/|$)/i);
    if (!tagHrefMatch) continue;

    let hrefName = tagHrefMatch[1];
    try {
      hrefName = decodeURIComponent(hrefName);
    } catch {
      // keep raw href segment
    }

    const label = stripHtml(innerHtml).replace(/\s+/g, ' ').trim() || hrefName.trim();
    if (!label || seen.has(label)) continue;
    seen.add(label);
    tags.push(label);
  }

  return tags;
}

/**
 * 解析 V2EX 主题详情页 HTML（`/t/:topicId`）中的主题标题、正文、节点、作者、发布时间、回复数、附言与标签。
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
  const tags = parseTopicTagsFromHtml(html);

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
    member: username ? { username, avatar, ...parseProBadge(headerHtml) } : undefined,
    node: nodeName ? { name: nodeName, title: nodeTitle || nodeName } : undefined,
    supplements: supplements.length > 0 ? supplements : undefined,
    tags: tags.length > 0 ? tags : undefined,
  };
}
