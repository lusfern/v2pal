import { decodeHtmlEntities } from '@/api/parsers/common';

export interface BalancedTagSpan {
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

function getCachedRegex(
  cache: Map<string, RegExp>,
  key: string,
  pattern: string,
  flags: string,
): RegExp {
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
export function findBalancedTagEnd(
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

export function hasCssClass(classAttr: string | undefined, className: string): boolean {
  if (!classAttr) return false;
  return getCssClassRegex(className).test(classAttr);
}

export function findBalancedElementByClass(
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

export function findBalancedElementByClassAnyTag(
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

export function removeBalancedElementsByClass(
  html: string,
  tagName: string,
  className: string,
): string {
  let result = html;
  for (let guard = 0; guard < 64; guard += 1) {
    const span = findBalancedElementByClass(result, tagName, className, 0);
    if (!span) break;
    result = `${result.slice(0, span.openStart)}${result.slice(span.closeEnd)}`;
  }
  return result;
}

export function extractHtmlAttribute(tag: string, attrName: string): string | undefined {
  const regex = getHtmlAttrRegex(attrName);
  const match = tag.match(regex);
  const raw = match?.[1] ?? match?.[2];
  return raw !== undefined ? decodeHtmlEntities(raw) : undefined;
}
