import {
  decodeHtmlEntities,
  parseOnceFromHtml,
  parseV2exTimestamp,
  stripHtml,
} from '@/api/parsers/common';
import {
  extractHtmlAttribute,
  findBalancedElementByClass,
  findBalancedElementByClassAnyTag,
  findBalancedTagEnd,
  hasCssClass,
  removeBalancedElementsByClass,
} from '@/api/parsers/dom';
import type {
  PaginatedResult,
  Reply,
  ReplyChipRef,
  ReplyPreviewData,
  ReplyQuoteNode,
  ReplyStripMeta,
  ReplyThreadSettingsInfo,
  ReplyThreadSettingsOption,
  ReplyThreadStyle,
  ReplyToLabel,
} from '@/api/types';
import { normalizeAvatarUrl } from '@/utils/format';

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

function parseSingleReplyBlock(id: number, openTag: string, innerBlock: string): Reply {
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
    const linkMatch = replyToSpan.innerHtml.match(
      /<a\b[^>]*href=["']([^"']*#r_\d+[^"']*)["'][^>]*>/i,
    );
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
      const optVal = extractHtmlAttribute(optAttrs, 'value') ?? stripHtml(optMatch[2] ?? '').trim();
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
