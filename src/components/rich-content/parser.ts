import { decodeHtmlEntities, stripHtml } from '@/api';
import {
  convertRichHtmlToMarkdown,
  hasRichMarkdownHtml,
  type HtmlToMarkdownHelpers,
} from '@/components/rich-content/htmlToMarkdown';
import { upgradeInsecureImageUrl } from '@/components/rich-content/imageUrl';
import { isImgurEmojiUri } from '@/utils/imgurPreview';

const HTML_IMG_TAG_REGEX = /<img\b[^>]*>/gi;
const HTML_LINKED_IMG_TAG_REGEX = /<a\b[^>]*>\s*<img\b[^>]*>\s*<\/a>/gi;
const HTML_ANCHOR_TAG_REGEX = /<a\b[^>]*>([\s\S]*?)<\/a>/gi;
const HTML_ANCHOR_HREF_TEST_REGEX = /<a\b[^>]*\bhref\s*=/i;
const HTML_IFRAME_TAG_REGEX = /<iframe\b[^>]*>(?:[\s\S]*?<\/iframe>)?/gi;
const HTML_IFRAME_SRC_TEST_REGEX = /<iframe\b[^>]*\bsrc\s*=/i;

const IMAGE_EXT_REGEX = /\.(?:png|jpe?g|gif|webp|bmp|avif|heic|heif|svg)(?:[?#][^\s]*|![^\s]*)?$/i;

const TRAILING_PUNCT_REGEX = /[.,;:!?)}\]>，。；：、！？）】》」』”’]+$/;

// Matches a Markdown link/image destination: either <...> or balanced single-level parentheses
const MD_DEST_PATTERN = '(?:<[^<>\\n]+>|(?:[^()\\n]|\\([^()\\n]*\\))+)';
// Matches Markdown image alt text, allowing balanced single-level brackets (e.g. `![[doge]](url)`)
const MD_ALT_PATTERN = '(?:[^\\[\\]\\n]|\\[[^\\[\\]\\n]*\\])*';

// Matches fenced code blocks, inline code, HTML <a><img></a>, raw HTML <img>,
// HTML <a ...>...</a>, other raw HTML tags, linked markdown images [![alt](img)](link),
// markdown images ![alt](img), markdown links [text](url), angle autolinks <https://...>,
// bare http(s) URLs, /go/<node> paths, or /t/<id> topic paths
const PREPROCESS_REGEX = new RegExp(
  [
    '(`{4,}[\\s\\S]*?`{4,}|```[\\s\\S]*?```|~~~[\\s\\S]*?~~~|``[^\\n]+?``|`[^`\\n]+`)',
    '(<a\\b[^>]*>\\s*<img\\b[^>]*>\\s*<\\/a>)',
    '(<img\\b[^>]*>)',
    '(<a\\b[^>]*>(?:(?!<img\\b)[\\s\\S])*?<\\/a>)',
    '(<iframe\\b[^>]*>(?:[\\s\\S]*?<\\/iframe>)?)',
    '(<\\/?[a-zA-Z][a-zA-Z0-9-]*(?:\\s+[^<>\\n]*)?\\/?>)',
    `(\\[!\\[${MD_ALT_PATTERN}\\]\\(${MD_DEST_PATTERN}\\)\\]\\(${MD_DEST_PATTERN}\\))`,
    `(!\\[${MD_ALT_PATTERN}\\]\\(${MD_DEST_PATTERN}\\))`,
    `(\\[(?:\\\\.|[^\\]\\\\])+\\]\\(${MD_DEST_PATTERN}\\))`,
    '(<https?:\\/\\/[^\\s<>]+>)',
    '(https?:\\/\\/[^\\s<>"{}|\\\\^`[\\]，。；：、！？（）【】《》「」『』“”‘’]+)',
    '(\\/go\\/[a-zA-Z0-9_-]+)',
    '(\\/t\\/\\d+(?:\\?p=\\d+)?(?:#(?:r_\\d+|reply\\d+))?)',
  ].join('|'),
  'gi',
);

const LINKED_MD_IMAGE_EXACT_REGEX = new RegExp(
  `^\\[!\\[(${MD_ALT_PATTERN})\\]\\((${MD_DEST_PATTERN})\\)\\]\\((${MD_DEST_PATTERN})\\)$`,
);

const MD_IMAGE_EXACT_REGEX = new RegExp(`^!\\[(${MD_ALT_PATTERN})\\]\\((${MD_DEST_PATTERN})\\)$`);

const LINE_IMAGE_TOKEN_REGEX = new RegExp(
  [
    '(`[^`\\n]+`)',
    `(\\[!\\[${MD_ALT_PATTERN}\\]\\(${MD_DEST_PATTERN}\\)\\]\\(${MD_DEST_PATTERN}\\))`,
    `(!\\[${MD_ALT_PATTERN}\\]\\(${MD_DEST_PATTERN}\\))`,
  ].join('|'),
  'g',
);

const EXTRACT_IMAGE_REGEX = new RegExp(
  [
    '(`{4,}[\\s\\S]*?`{4,}|```[\\s\\S]*?```|~~~[\\s\\S]*?~~~|``[^\\n]+?``|`[^`\\n]+`)',
    `!\\[${MD_ALT_PATTERN}\\]\\((${MD_DEST_PATTERN})\\)`,
  ].join('|'),
  'gi',
);

const IMAGE_HOST_VIEWER_DOMAINS = [
  'postimg.cc',
  'postimages.org',
  'ibb.co',
  'imgbb.com',
  'sm.ms',
  'loli.net',
  'imgur.com',
  'imgse.com',
  'imgtu.com',
  'imgloc.com',
  'z4a.net',
  'picui.cn',
  'freeimage.host',
  'iili.io',
  'catbox.moe',
  'imgurl.org',
  'picgo.net',
  'imgchr.com',
  'tuchuang.org',
  'bmp.ovh',
  'sda1.dev',
  'v2ex.com',
  'v2ex.co',
];

const INLINE_EMOJI_PATH_REGEX =
  /(?:^|\/)(?:twemoji|emoji|emojis|emote|emotes|emoticon|emoticons|smiley|smilies|emotions|biaoqing|sticker|stickers)(?:\/|$)/i;

const INLINE_EMOJI_ALT_BRACKET_REGEX = /^\[([^\]\s]{1,12})\]$/;
const INLINE_EMOJI_ALT_BRACKET_NON_EMOJI_REGEX = /^(?:\d+|图\d*|img\d*|image\d*)$/i;
const INLINE_EMOJI_ALT_COLON_REGEX = /^:[a-z0-9_+-]{1,32}:$/i;
const INLINE_EMOJI_ALT_KEYWORD_REGEX = /^(?:emoji|emote|emoticon|smiley|表情)$/i;

const SEPARATOR_ONLY_REGEX = /^[\s,，、;；。.|/·•]+$/;
const INLINE_EMOJI_ANCHOR = '\u2060';
const LEADING_IMAGE_TOKEN_REGEX = new RegExp(
  `^(\\s*)(?:(\\[!\\[${MD_ALT_PATTERN}\\]\\(${MD_DEST_PATTERN}\\)\\]\\(${MD_DEST_PATTERN}\\))|(!\\[${MD_ALT_PATTERN}\\]\\(${MD_DEST_PATTERN}\\)))`,
);

export function isImageUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (IMAGE_EXT_REGEX.test(parsed.pathname)) {
      return true;
    }
    const formatParam = parsed.searchParams.get('format') || parsed.searchParams.get('fm');
    if (formatParam && /^(?:png|jpe?g|gif|webp|avif)$/i.test(formatParam)) {
      return true;
    }
    return false;
  } catch {
    return IMAGE_EXT_REGEX.test(url);
  }
}

function hostMatchesDomain(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}

function isLikelyEmojiAlt(alt?: string): boolean {
  const trimmed = alt?.trim();
  if (!trimmed) return false;
  if (INLINE_EMOJI_ALT_KEYWORD_REGEX.test(trimmed) || INLINE_EMOJI_ALT_COLON_REGEX.test(trimmed)) {
    return true;
  }
  const bracketMatch = trimmed.match(INLINE_EMOJI_ALT_BRACKET_REGEX);
  if (bracketMatch && !INLINE_EMOJI_ALT_BRACKET_NON_EMOJI_REGEX.test(bracketMatch[1])) {
    return true;
  }
  return false;
}

export function isLikelyInlineEmoji(url: string, alt?: string): boolean {
  if (isImgurEmojiUri(url) || isLikelyEmojiAlt(alt)) {
    return true;
  }
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    const pathname = parsed.pathname.toLowerCase();

    if (hostMatchesDomain(host, 'v2ex.com') && pathname.startsWith('/static/img/')) {
      return true;
    }
    if (host === 'img.shields.io' || host === 'badgen.net' || host === 'badge.fury.io') {
      return true;
    }
    if (host === 'face.t.sinajs.cn') {
      return true;
    }
    if (host === 'img.t.sinajs.cn' && pathname.includes('/expression/')) {
      return true;
    }
    if (host === 'abs.twimg.com' && pathname.startsWith('/emoji/')) {
      return true;
    }
    if (
      hostMatchesDomain(host, 'hdslb.com') &&
      (pathname.startsWith('/bfs/emote/') || pathname.startsWith('/bfs/garb/'))
    ) {
      return true;
    }
    if (
      (host === 'github.githubassets.com' || host === 'assets-cdn.github.com') &&
      pathname.includes('/images/icons/emoji/')
    ) {
      return true;
    }
    return INLINE_EMOJI_PATH_REGEX.test(pathname);
  } catch {
    return false;
  }
}

function isRedundantImageLink(imgUrl: string, linkUrl: string): boolean {
  if (!linkUrl) return true;
  if (linkUrl === imgUrl || upgradeInsecureImageUrl(linkUrl) === upgradeInsecureImageUrl(imgUrl)) {
    return true;
  }
  if (isImageUrl(linkUrl)) return true;

  try {
    const host = new URL(linkUrl).hostname.toLowerCase();
    return IMAGE_HOST_VIEWER_DOMAINS.some((domain) => hostMatchesDomain(host, domain));
  } catch {
    return false;
  }
}

function stripTrailingPunct(raw: string): { url: string; trailing: string } {
  let url = raw;
  let trailing = '';

  const match = url.match(TRAILING_PUNCT_REGEX);
  if (match) {
    let suffix = match[0];
    while (suffix.startsWith(')')) {
      const openCount = (url.slice(0, url.length - suffix.length).match(/\(/g) ?? []).length;
      const closeCount = (url.slice(0, url.length - suffix.length).match(/\)/g) ?? []).length;
      if (openCount > closeCount) {
        suffix = suffix.slice(1);
      } else {
        break;
      }
    }
    if (suffix.length > 0) {
      url = url.slice(0, url.length - suffix.length);
      trailing = suffix;
    }
  }

  return { url, trailing };
}

function resolveUrl(rawSrc: string): string {
  const decoded = decodeHtmlEntities(rawSrc.trim());
  if (!decoded) return '';
  if (decoded.startsWith('//')) return `https:${decoded}`;
  if (decoded.startsWith('/')) return `https://www.v2ex.com${decoded}`;
  return decoded;
}

function parseMarkdownDestination(rawDest: string): string {
  const trimmed = rawDest.trim();
  if (!trimmed) return '';

  let rawUrl = trimmed;
  if (trimmed.startsWith('<')) {
    const closeIdx = trimmed.indexOf('>');
    if (closeIdx > 1) {
      rawUrl = trimmed.slice(1, closeIdx).trim();
    }
  } else {
    const spaceIdx = trimmed.search(/\s/);
    if (spaceIdx > 0) {
      rawUrl = trimmed.slice(0, spaceIdx);
    }
  }

  const resolved = resolveUrl(rawUrl).replace(/ /g, '%20');
  return /^https?:\/\//i.test(resolved) ? resolved : '';
}

function formatMarkdownImage(alt: string, url: string): string {
  const trimmedAlt = alt.replace(/[\r\n]+/g, ' ').trim();
  const safeAlt = INLINE_EMOJI_ALT_BRACKET_REGEX.test(trimmedAlt)
    ? trimmedAlt
    : trimmedAlt.replace(/[[\]]/g, '').trim();
  return `![${safeAlt}](${upgradeInsecureImageUrl(url)})`;
}

function extractHtmlAttr(tag: string, attrName: string): string {
  const regex = new RegExp(
    `\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>` + '`]+))',
    'i',
  );
  const match = tag.match(regex);
  return match?.[1] ?? match?.[2] ?? match?.[3] ?? '';
}

function isValidAutolinkUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    const host = parsed.hostname;
    return Boolean(host) && (host.includes('.') || host === 'localhost' || host.startsWith('['));
  } catch {
    return false;
  }
}

function sanitizeAutolinkUrl(url: string): string {
  return url.replace(/ /g, '%20').replace(/</g, '%3C').replace(/>/g, '%3E');
}

function escapeMarkdownLinkText(text: string): string {
  return text
    .replace(/[\r\n]+/g, ' ')
    .replace(/([\\[\]])/g, '\\$1')
    .trim();
}

function formatMarkdownLink(label: string, url: string): string {
  const safeUrl = sanitizeAutolinkUrl(url);
  const trimmedLabel = label.trim();
  if (!trimmedLabel || trimmedLabel === url || trimmedLabel === safeUrl) {
    return `<${safeUrl}>`;
  }
  const safeLabel = escapeMarkdownLinkText(trimmedLabel);
  if (!safeLabel) {
    return `<${safeUrl}>`;
  }
  return `[${safeLabel}](<${safeUrl}>)`;
}

function convertHtmlImgTag(tag: string): string {
  const src = resolveUrl(extractHtmlAttr(tag, 'src'));
  if (!src || !/^https?:\/\//i.test(src)) return '';
  const alt = decodeHtmlEntities(extractHtmlAttr(tag, 'alt'));
  return formatMarkdownImage(alt, src);
}

function convertHtmlLinkedImgTag(tag: string): string {
  const imgTagMatch = tag.match(/<img\b[^>]*>/i);
  const mdImage = imgTagMatch ? convertHtmlImgTag(imgTagMatch[0]) : '';
  if (!mdImage) return '';

  const href = resolveUrl(extractHtmlAttr(tag, 'href'));
  const imgSrc = imgTagMatch ? resolveUrl(extractHtmlAttr(imgTagMatch[0], 'src')) : '';
  if (!href || !isValidAutolinkUrl(href) || isRedundantImageLink(imgSrc, href)) {
    return mdImage;
  }
  return `[${mdImage}](<${sanitizeAutolinkUrl(href)}>)`;
}

function convertHtmlAnchorTag(tag: string, innerHtml: string): string | null {
  const href = resolveUrl(extractHtmlAttr(tag, 'href'));
  if (!href || !isValidAutolinkUrl(href)) return null;
  const label = stripHtml(innerHtml).trim();
  return formatMarkdownLink(label, href);
}

function convertHtmlIframeTag(tag: string): string | null {
  const src = resolveUrl(extractHtmlAttr(tag, 'src'));
  if (!src || !isValidAutolinkUrl(src)) return null;
  return formatMarkdownLink('', src);
}

const HTML_TO_MD_HELPERS: HtmlToMarkdownHelpers = {
  extractHtmlAttr,
  resolveUrl,
  isValidAutolinkUrl,
  isRedundantImageLink,
  formatMarkdownImage,
  formatMarkdownLink,
  sanitizeAutolinkUrl,
};

function htmlToMarkdown(html: string): string {
  if (hasRichMarkdownHtml(html)) {
    return convertRichHtmlToMarkdown(html, HTML_TO_MD_HELPERS);
  }

  const tokens: string[] = [];
  const stash = (md: string): string => {
    if (!md) return '';
    const idx = tokens.length;
    tokens.push(md);
    return `\u0000MD_TOKEN_${idx}\u0000`;
  };

  const withTokens = html
    .replace(HTML_LINKED_IMG_TAG_REGEX, (tag) => stash(convertHtmlLinkedImgTag(tag)))
    .replace(HTML_IMG_TAG_REGEX, (tag) => stash(convertHtmlImgTag(tag)))
    .replace(HTML_ANCHOR_TAG_REGEX, (tag, inner: string) => {
      const converted = convertHtmlAnchorTag(tag, inner);
      return converted ? stash(converted) : inner;
    })
    .replace(HTML_IFRAME_TAG_REGEX, (tag) => {
      const converted = convertHtmlIframeTag(tag);
      return converted ? stash(converted) : '';
    });

  return stripHtml(withTokens).replace(
    /\u0000MD_TOKEN_(\d+)\u0000/g,
    (_, idx: string) => tokens[Number(idx)] ?? '',
  );
}

function extractHtmlImageUris(html: string): string[] {
  const uris: string[] = [];
  const seen = new Set<string>();
  HTML_IMG_TAG_REGEX.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = HTML_IMG_TAG_REGEX.exec(html)) !== null) {
    const resolved = upgradeInsecureImageUrl(resolveUrl(extractHtmlAttr(match[0], 'src')));
    if (resolved && /^https?:\/\//i.test(resolved) && !seen.has(resolved)) {
      seen.add(resolved);
      uris.push(resolved);
    }
  }
  return uris;
}

function sourceContainsImageUri(source: string, uri: string): boolean {
  if (source.includes(uri)) return true;
  const protocolRelative = uri.replace(/^https:/i, '');
  if (protocolRelative !== uri && source.includes(protocolRelative)) return true;
  if (uri.includes('&') && source.includes(uri.replace(/&/g, '&amp;'))) return true;
  return false;
}

interface LineSegment {
  type: 'text' | 'image';
  value: string;
}

function splitLineOnPromotableImages(text: string): LineSegment[] | null {
  LINE_IMAGE_TOKEN_REGEX.lastIndex = 0;
  const segments: LineSegment[] = [];
  let lastIndex = 0;
  let hasPromoted = false;

  let match: RegExpExecArray | null;
  while ((match = LINE_IMAGE_TOKEN_REGEX.exec(text)) !== null) {
    const [fullMatch, inlineCode, linkedImg, mdImg] = match;
    if (inlineCode) continue;

    let imgUrl = '';
    let imgAlt = '';
    if (linkedImg) {
      const inner = linkedImg.match(LINKED_MD_IMAGE_EXACT_REGEX);
      imgAlt = inner?.[1] ?? '';
      imgUrl = inner ? parseMarkdownDestination(inner[2]) : '';
    } else if (mdImg) {
      const inner = mdImg.match(MD_IMAGE_EXACT_REGEX);
      imgAlt = inner?.[1] ?? '';
      imgUrl = inner ? parseMarkdownDestination(inner[2]) : '';
    }

    if (!imgUrl) continue;

    const beforeText = text.slice(0, match.index).trim();
    const afterText = text.slice(match.index + fullMatch.length).trim();
    const sharesLineWithText = beforeText.length > 0 || afterText.length > 0;

    // Keep known small emoji / badge images inline when they sit mid-sentence.
    if (sharesLineWithText && isLikelyInlineEmoji(imgUrl, imgAlt)) {
      continue;
    }

    const preceding = text.slice(lastIndex, match.index);
    if (preceding.trim()) {
      segments.push({ type: 'text', value: preceding.trim() });
    }
    segments.push({ type: 'image', value: fullMatch });
    lastIndex = match.index + fullMatch.length;
    hasPromoted = true;
  }

  if (!hasPromoted) return null;

  const tail = text.slice(lastIndex);
  if (tail.trim()) {
    segments.push({ type: 'text', value: tail.trim() });
  }

  // Drop pure-separator glue (like `,` / `、` / `。`) sitting between or after promoted images
  const cleaned: LineSegment[] = [];
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i];
    if (
      seg.type === 'text' &&
      SEPARATOR_ONLY_REGEX.test(seg.value) &&
      (cleaned[cleaned.length - 1]?.type === 'image' || segments[i + 1]?.type === 'image')
    ) {
      continue;
    }
    cleaned.push(seg);
  }

  return cleaned.length > 0 ? cleaned : null;
}

/**
 * In EnrichedMarkdownText's native image renderers (iOS & Android), any non-slot
 * image placed at the start of an output/paragraph or right after `\n` has
 * `isInline === false` and gets rendered as a 340px-tall block image. Prefixing
 * a leading inline emoji with a zero-width Word Joiner (`\u2060`) keeps it
 * inline (24px) whenever it shares a line with text/other images or sits inside
 * a list item (where native never allocates a BlockSlot).
 */
function anchorLeadingInlineEmoji(text: string, options?: { force?: boolean }): string {
  if (!text) return text;
  const match = text.match(LEADING_IMAGE_TOKEN_REGEX);
  if (!match) return text;

  const [fullMatch, leadingWs, linkedImg, mdImg] = match;
  if (leadingWs.includes(INLINE_EMOJI_ANCHOR)) return text;

  let imgUrl = '';
  let imgAlt = '';
  if (linkedImg) {
    const inner = linkedImg.match(LINKED_MD_IMAGE_EXACT_REGEX);
    imgAlt = inner?.[1] ?? '';
    imgUrl = inner ? parseMarkdownDestination(inner[2]) : '';
  } else if (mdImg) {
    const inner = mdImg.match(MD_IMAGE_EXACT_REGEX);
    imgAlt = inner?.[1] ?? '';
    imgUrl = inner ? parseMarkdownDestination(inner[2]) : '';
  }

  if (!imgUrl || !isLikelyInlineEmoji(imgUrl, imgAlt)) {
    return text;
  }

  const trailing = text.slice(fullMatch.length);
  const hasTrailingContent = trailing.trim().length > 0;
  if (!options?.force && !hasTrailingContent) {
    return text;
  }

  return `${leadingWs}${INLINE_EMOJI_ANCHOR}${text.slice(leadingWs.length)}`;
}

/**
 * In CommonMark/GFM, EnrichedMarkdownText only routes an image to renderers.image
 * (BlockImage) when it is the sole child of a paragraph at root or blockquote level.
 * Any image sharing a line with text, punctuation, or another image falls back to
 * native inlineImage (24x24px). Promote all non-emoji images into standalone blocks
 * while preserving fenced code blocks, tables, blockquotes, and list numbering.
 */
function promoteBlockImages(markdown: string): string {
  const lines = markdown.split('\n');
  const output: string[] = [];

  let fenceChar: '`' | '~' | null = null;
  let fenceLen = 0;
  let inList = false;

  for (const line of lines) {
    // Track fenced code blocks so code examples are never modified
    if (fenceChar) {
      output.push(line);
      const closeMatch = line.match(/^\s{0,3}(`{3,}|~{3,})\s*$/);
      if (closeMatch && closeMatch[1][0] === fenceChar && closeMatch[1].length >= fenceLen) {
        fenceChar = null;
        fenceLen = 0;
      }
      continue;
    }

    const openFence = line.match(/^\s{0,3}(`{3,}|~{3,})(.*)$/);
    if (openFence && !(openFence[1][0] === '`' && openFence[2].includes('`'))) {
      fenceChar = openFence[1][0] as '`' | '~';
      fenceLen = openFence[1].length;
      inList = false;
      output.push(line);
      continue;
    }

    const trimmed = line.trim();
    if (!trimmed) {
      inList = false;
      output.push(line);
      continue;
    }

    // Do not split GFM table rows
    if (/^\s*\|.*\|\s*$/.test(line)) {
      inList = false;
      output.push(line);
      continue;
    }

    // Blockquote lines (`> ...`, `> > ...`)
    const quoteMatch = line.match(/^(\s*(?:>\s*)+)(.*)$/);
    if (quoteMatch) {
      inList = false;
      const quotePrefix = quoteMatch[1];
      const bareQuote = quotePrefix.trimEnd();
      const body = quoteMatch[2];
      const segments = splitLineOnPromotableImages(body);
      if (!segments) {
        output.push(`${quotePrefix}${anchorLeadingInlineEmoji(body)}`);
        continue;
      }

      const prefix = quotePrefix.endsWith(' ') ? quotePrefix : `${quotePrefix} `;
      const joined = segments
        .map((seg) => `${prefix}${seg.type === 'text' ? anchorLeadingInlineEmoji(seg.value) : seg.value}`)
        .join(`\n${bareQuote}\n`);
      const prevLine = output[output.length - 1];
      const prevIsQuoteContent =
        typeof prevLine === 'string' &&
        prevLine.trimStart().startsWith('>') &&
        prevLine.trim() !== bareQuote;
      const leading = segments[0].type === 'image' && prevIsQuoteContent ? `${bareQuote}\n` : '';
      const trailing = segments[segments.length - 1].type === 'image' ? `\n${bareQuote}` : '';
      output.push(`${leading}${joined}${trailing}`);
      continue;
    }

    // List item lines (`- ...`, `* ...`, `1. ...`, `- [ ] ...`)
    const listMatch = line.match(/^( *)((?:[-*+]|\d+[.)]) +(?:\[[ xX]\] +)?)(.*)$/);
    if (listMatch) {
      inList = true;
      const listPrefix = `${listMatch[1]}${listMatch[2]}`;
      const continuationIndent = ' '.repeat(listPrefix.length);
      const body = listMatch[3];
      const segments = splitLineOnPromotableImages(body);
      if (!segments) {
        output.push(`${listPrefix}${anchorLeadingInlineEmoji(body, { force: true })}`);
        continue;
      }

      const rendered = segments
        .map(
          (seg, idx) =>
            `${idx === 0 ? listPrefix : continuationIndent}${anchorLeadingInlineEmoji(seg.value, { force: true })}`,
        )
        .join('\n');
      output.push(rendered);
      continue;
    }

    // Indented continuation line inside an active list item
    const indentMatch = line.match(/^(\s+)(\S.*)$/);
    if (inList && indentMatch) {
      const indent = indentMatch[1];
      const body = indentMatch[2];
      const segments = splitLineOnPromotableImages(body);
      if (!segments) {
        output.push(`${indent}${anchorLeadingInlineEmoji(body, { force: true })}`);
        continue;
      }
      output.push(
        segments
          .map((seg) => `${indent}${anchorLeadingInlineEmoji(seg.value, { force: true })}`)
          .join('\n'),
      );
      continue;
    }

    inList = false;

    const segments = splitLineOnPromotableImages(line);
    if (!segments) {
      output.push(anchorLeadingInlineEmoji(line));
      continue;
    }

    const joined = segments
      .map((seg) => (seg.type === 'text' ? anchorLeadingInlineEmoji(seg.value) : seg.value))
      .join('\n\n');
    const leading = segments[0].type === 'image' ? '\n' : '';
    const trailing = segments[segments.length - 1].type === 'image' ? '\n' : '';
    output.push(`${leading}${joined}${trailing}`);
  }

  return output
    .join('\n')
    .replace(/\n((?:>[ \t]*)+)(?:\n\1)+(?=\n|$)/g, '\n$1')
    .replace(/\n(?:>[ \t]*)+(?=\n(?![ \t]*>)|$)/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const MAX_PARSE_CACHE_SIZE = 1000;
const prepareMarkdownCache = new Map<string, string>();
const extractImageUrisCache = new Map<string, string[]>();
const EMPTY_IMAGE_URIS: string[] = [];

function getLruValue<T>(cache: Map<string, T>, key: string): T | undefined {
  const value = cache.get(key);
  if (value === undefined) return undefined;
  cache.delete(key);
  cache.set(key, value);
  return value;
}

function setLruValue<T>(cache: Map<string, T>, key: string, value: T): void {
  if (cache.has(key)) {
    cache.delete(key);
  } else if (cache.size >= MAX_PARSE_CACHE_SIZE) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) {
      cache.delete(oldestKey);
    }
  }
  cache.set(key, value);
}

/**
 * Prepare V2EX post/reply content for EnrichedMarkdownText:
 * 1. Preserves <img src="..."> from HTML payloads (including web-parsed replies and
 *    raw HTML pasted into Markdown posts) as standard Markdown images.
 * 2. Unwraps image-host linked images ([![alt](img)](viewer)) and normalizes image syntax.
 * 3. Promotes bare image URLs outside code/links into ![](url).
 * 4. Isolates non-emoji images into standalone blocks so they render via BlockImage
 *    instead of shrinking to 24px inlineImages.
 */
export function prepareMarkdownSource(
  content?: string | null,
  contentRendered?: string | null,
): string {
  const cacheKey = `${content ?? ''}\0${contentRendered ?? ''}`;
  const cached = getLruValue(prepareMarkdownCache, cacheKey);
  if (cached !== undefined) {
    return cached;
  }

  const renderedImages = contentRendered ? extractHtmlImageUris(contentRendered) : [];
  const renderedImageSet = new Set(renderedImages);
  const hasRenderedAnchors = contentRendered
    ? HTML_ANCHOR_HREF_TEST_REGEX.test(contentRendered)
    : false;
  const hasRenderedIframes = contentRendered
    ? HTML_IFRAME_SRC_TEST_REGEX.test(contentRendered)
    : false;
  const hasRenderedRichHtml = contentRendered ? hasRichMarkdownHtml(contentRendered) : false;

  let source = (content?.trim() ?? '').replace(/\r\n?/g, '\n');
  if (contentRendered) {
    const safeHtmlToMarkdown = (html: string, fallback: string): string => {
      try {
        return htmlToMarkdown(html);
      } catch {
        return fallback;
      }
    };

    if (!source) {
      source = safeHtmlToMarkdown(contentRendered, stripHtml(contentRendered).replace(/\r\n?/g, '\n'));
    } else if (
      renderedImages.length > 0 ||
      hasRenderedAnchors ||
      hasRenderedIframes ||
      hasRenderedRichHtml
    ) {
      if (source === stripHtml(contentRendered).replace(/\r\n?/g, '\n')) {
        source = safeHtmlToMarkdown(contentRendered, source);
      } else if (renderedImages.length > 0) {
        const missingImages = renderedImages.filter((uri) => !sourceContainsImageUri(source, uri));
        if (missingImages.length > 0) {
          source = `${source}\n\n${missingImages.map((uri) => `![](${uri})`).join('\n\n')}`;
        }
      }
    }
  }

  if (!source) {
    setLruValue(prepareMarkdownCache, cacheKey, '');
    return '';
  }

  const normalized = source.replace(/\r\n/g, '\n');

  const withMarkdownImages = normalized.replace(
    PREPROCESS_REGEX,
    (
      fullMatch,
      codeSegment?: string,
      htmlLinkedImg?: string,
      htmlImg?: string,
      htmlAnchor?: string,
      htmlIframe?: string,
      htmlTag?: string,
      linkedMdImg?: string,
      mdImg?: string,
      mdLink?: string,
      angleAutolink?: string,
      bareUrl?: string,
      goPath?: string,
      topicPath?: string,
      offset?: number,
      fullStr?: string,
    ) => {
      if (codeSegment || htmlTag || mdLink || angleAutolink) {
        return fullMatch;
      }

      if (htmlLinkedImg) {
        return convertHtmlLinkedImgTag(htmlLinkedImg) || fullMatch;
      }

      if (htmlImg) {
        return convertHtmlImgTag(htmlImg) || fullMatch;
      }

      if (htmlAnchor) {
        const inner = htmlAnchor.replace(/^<a\b[^>]*>/i, '').replace(/<\/a>$/i, '');
        return convertHtmlAnchorTag(htmlAnchor, inner) ?? fullMatch;
      }

      if (htmlIframe) {
        return convertHtmlIframeTag(htmlIframe) ?? fullMatch;
      }

      if (linkedMdImg) {
        const parts = linkedMdImg.match(LINKED_MD_IMAGE_EXACT_REGEX);
        if (!parts) return fullMatch;
        const alt = parts[1];
        const imgUrl = parseMarkdownDestination(parts[2]);
        const linkUrl = parseMarkdownDestination(parts[3]);
        if (!imgUrl) return fullMatch;

        const normalizedImg = formatMarkdownImage(alt, imgUrl);
        if (!linkUrl || isRedundantImageLink(imgUrl, linkUrl)) {
          return normalizedImg;
        }
        return `[${normalizedImg}](${linkUrl})`;
      }

      if (mdImg) {
        const parts = mdImg.match(MD_IMAGE_EXACT_REGEX);
        if (!parts) return fullMatch;
        const imgUrl = parseMarkdownDestination(parts[2]);
        return imgUrl ? formatMarkdownImage(parts[1], imgUrl) : fullMatch;
      }

      if (bareUrl) {
        const { url, trailing } = stripTrailingPunct(bareUrl);
        const upgradedUrl = upgradeInsecureImageUrl(url);
        if (isImageUrl(url) || renderedImageSet.has(upgradedUrl)) {
          return `${formatMarkdownImage('', upgradedUrl)}${trailing}`;
        }
        if (isValidAutolinkUrl(url)) {
          return `<${sanitizeAutolinkUrl(url)}>${trailing}`;
        }
        return fullMatch;
      }

      if (goPath) {
        const prevChar =
          typeof offset === 'number' && offset > 0 && fullStr ? fullStr[offset - 1] : '';
        if (prevChar && /[a-zA-Z0-9_./:-]/.test(prevChar)) {
          return fullMatch;
        }
        return `[${goPath}](https://www.v2ex.com${goPath})`;
      }

      if (topicPath) {
        const prevChar =
          typeof offset === 'number' && offset > 0 && fullStr ? fullStr[offset - 1] : '';
        const nextChar =
          typeof offset === 'number' && fullStr ? (fullStr[offset + fullMatch.length] ?? '') : '';
        if (
          (prevChar && /[a-zA-Z0-9_./:-]/.test(prevChar)) ||
          (nextChar && /[a-zA-Z0-9_/.-]/.test(nextChar))
        ) {
          return fullMatch;
        }
        return `[${topicPath}](<https://www.v2ex.com${topicPath}>)`;
      }

      return fullMatch;
    },
  );

  const result = promoteBlockImages(withMarkdownImages);
  setLruValue(prepareMarkdownCache, cacheKey, result);
  return result;
}

/** Extract all unique image URLs in document order for gallery preview */
export function extractMarkdownImageUris(markdown: string): string[] {
  if (!markdown) return EMPTY_IMAGE_URIS;
  const cached = getLruValue(extractImageUrisCache, markdown);
  if (cached !== undefined) {
    return cached;
  }

  const uris: string[] = [];
  const seen = new Set<string>();
  EXTRACT_IMAGE_REGEX.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = EXTRACT_IMAGE_REGEX.exec(markdown)) !== null) {
    if (match[1]) continue; // Skip code blocks & inline code
    const uri = match[2] ? parseMarkdownDestination(match[2]) : '';
    if (uri && !seen.has(uri)) {
      seen.add(uri);
      uris.push(uri);
    }
  }
  setLruValue(extractImageUrisCache, markdown, uris);
  return uris;
}
