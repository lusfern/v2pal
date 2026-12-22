import { decodeHtmlEntities } from '@/api';

const RICH_HTML_TAG_REGEX =
  /<(?:h[1-6]|pre|code|blockquote|ul|ol|li|table|thead|tbody|tr|th|td|strong|b|em|i|del|s|strike|hr)\b/i;

const VOID_TAGS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
]);

const SKIP_CONTENT_TAGS = new Set(['script', 'style']);

const BLOCK_TAGS = new Set([
  'address',
  'article',
  'aside',
  'blockquote',
  'dd',
  'details',
  'div',
  'dl',
  'dt',
  'fieldset',
  'figcaption',
  'figure',
  'footer',
  'form',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'header',
  'hr',
  'li',
  'main',
  'nav',
  'ol',
  'p',
  'pre',
  'section',
  'table',
  'tbody',
  'td',
  'tfoot',
  'th',
  'thead',
  'tr',
  'ul',
]);

interface TextNode {
  type: 'text';
  value: string;
}

interface ElementNode {
  type: 'element';
  tag: string;
  attrs: string;
  children: HtmlNode[];
}

type HtmlNode = TextNode | ElementNode;

export interface HtmlToMarkdownHelpers {
  extractHtmlAttr: (tagOrAttrs: string, attrName: string) => string;
  resolveUrl: (rawSrc: string) => string;
  isValidAutolinkUrl: (url: string) => boolean;
  isRedundantImageLink: (imgUrl: string, linkUrl: string) => boolean;
  formatMarkdownImage: (alt: string, url: string) => string;
  formatMarkdownLink: (label: string, url: string) => string;
  sanitizeAutolinkUrl: (url: string) => string;
}

export function hasRichMarkdownHtml(html: string): boolean {
  return RICH_HTML_TAG_REGEX.test(html);
}

/** Find the closing `>` of an HTML tag while respecting quoted attribute values. */
function findTagEnd(html: string, start: number): number {
  let quote: '"' | "'" | null = null;
  for (let i = start; i < html.length; i += 1) {
    const ch = html[i];
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '>') {
      return i;
    }
  }
  return -1;
}

function autoCloseBeforeOpen(stack: ElementNode[], nextTag: string): void {
  const top = stack[stack.length - 1];
  if (!top) return;

  if (nextTag === 'p' && top.tag === 'p') {
    stack.pop();
    return;
  }
  if (nextTag === 'li') {
    for (let i = stack.length - 1; i >= 1; i -= 1) {
      const t = stack[i].tag;
      if (t === 'ul' || t === 'ol') break;
      if (t === 'li') {
        stack.length = i;
        break;
      }
    }
    return;
  }
  if (nextTag === 'td' || nextTag === 'th') {
    for (let i = stack.length - 1; i >= 1; i -= 1) {
      const t = stack[i].tag;
      if (t === 'tr' || t === 'table') break;
      if (t === 'td' || t === 'th') {
        stack.length = i;
        break;
      }
    }
    return;
  }
  if (nextTag === 'tr') {
    for (let i = stack.length - 1; i >= 1; i -= 1) {
      const t = stack[i].tag;
      if (t === 'table' || t === 'thead' || t === 'tbody' || t === 'tfoot') break;
      if (t === 'tr') {
        stack.length = i;
        break;
      }
    }
  }
}

const MAX_HTML_NESTING_DEPTH = 64;

function parseHtmlTree(html: string): ElementNode {
  const root: ElementNode = { type: 'element', tag: 'root', attrs: '', children: [] };
  const stack: ElementNode[] = [root];
  const len = html.length;
  let pos = 0;

  while (pos < len) {
    const lt = html.indexOf('<', pos);
    if (lt === -1) {
      stack[stack.length - 1].children.push({ type: 'text', value: html.slice(pos) });
      break;
    }

    if (lt > pos) {
      stack[stack.length - 1].children.push({ type: 'text', value: html.slice(pos, lt) });
    }

    // HTML comment <!-- ... -->
    if (html.startsWith('<!--', lt)) {
      const commentEnd = html.indexOf('-->', lt + 4);
      pos = commentEnd === -1 ? len : commentEnd + 3;
      continue;
    }

    const gt = findTagEnd(html, lt + 1);
    if (gt === -1) {
      stack[stack.length - 1].children.push({ type: 'text', value: html.slice(lt) });
      break;
    }

    const rawTag = html.slice(lt + 1, gt).trim();
    pos = gt + 1;

    if (!rawTag) continue;

    // Closing tag </tag>
    if (rawTag.startsWith('/')) {
      const closeName = rawTag.slice(1).trim().toLowerCase().split(/\s+/)[0];
      if (!closeName) continue;
      for (let i = stack.length - 1; i >= 1; i -= 1) {
        if (stack[i].tag === closeName) {
          stack.length = i;
          break;
        }
      }
      continue;
    }

    // Doctype / processing instruction
    if (rawTag.startsWith('!') || rawTag.startsWith('?')) {
      continue;
    }

    const selfClosing = rawTag.endsWith('/');
    const tagBody = selfClosing ? rawTag.slice(0, -1).trimEnd() : rawTag;
    const spaceIdx = tagBody.search(/\s/);
    const tagName = (spaceIdx === -1 ? tagBody : tagBody.slice(0, spaceIdx)).toLowerCase();
    if (!/^[a-z][a-z0-9-]*$/.test(tagName)) {
      stack[stack.length - 1].children.push({ type: 'text', value: html.slice(lt, gt + 1) });
      continue;
    }

    const attrs = spaceIdx === -1 ? '' : tagBody.slice(spaceIdx);

    // Skip script/style contents completely
    if (SKIP_CONTENT_TAGS.has(tagName) && !selfClosing) {
      const closeRe = new RegExp(`</${tagName}\\s*>`, 'i');
      const rest = html.slice(pos);
      const match = closeRe.exec(rest);
      pos = match ? pos + match.index + match[0].length : len;
      continue;
    }

    autoCloseBeforeOpen(stack, tagName);

    const node: ElementNode = {
      type: 'element',
      tag: tagName,
      attrs,
      children: [],
    };
    stack[stack.length - 1].children.push(node);

    if (!selfClosing && !VOID_TAGS.has(tagName) && stack.length < MAX_HTML_NESTING_DEPTH) {
      stack.push(node);
    }
  }

  return root;
}

function extractRawText(nodes: readonly HtmlNode[]): string {
  let out = '';
  for (const node of nodes) {
    if (node.type === 'text') {
      out += node.value;
    } else if (node.tag === 'br') {
      out += '\n';
    } else {
      out += extractRawText(node.children);
    }
  }
  return out;
}

function longestBacktickRun(text: string): number {
  let max = 0;
  let cur = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === '`') {
      cur += 1;
      if (cur > max) max = cur;
    } else {
      cur = 0;
    }
  }
  return max;
}

function wrapInlineCode(rawText: string): string {
  const decoded = decodeHtmlEntities(rawText).replace(/\r\n/g, '\n').replace(/\n/g, ' ');
  if (!decoded) return '';
  const fence = '`'.repeat(longestBacktickRun(decoded) + 1);
  const needsPadding =
    decoded.startsWith('`') ||
    decoded.endsWith('`') ||
    (decoded.length > 1 && decoded.startsWith(' ') && decoded.endsWith(' '));
  return needsPadding ? `${fence} ${decoded} ${fence}` : `${fence}${decoded}${fence}`;
}

function wrapEmphasis(content: string, marker: string): string {
  if (!content.trim()) return content;
  const leadingMatch = content.match(/^\s*/);
  const trailingMatch = content.match(/\s*$/);
  const leading = leadingMatch ? leadingMatch[0] : '';
  const trailing = trailingMatch ? trailingMatch[0] : '';
  const inner = content.slice(leading.length, content.length - trailing.length);
  if (!inner) return content;
  return `${leading}${marker}${inner}${marker}${trailing}`;
}

function normalizeInlineText(raw: string, afterLineBreak: boolean): string {
  let text = decodeHtmlEntities(raw).replace(/\r\n/g, '\n');
  if (afterLineBreak) {
    text = text.replace(/^[ \t]*\n/, '');
  }
  return text.replace(/[ \t]*\n[ \t]*/g, ' ');
}

function findSingleImgChild(node: ElementNode): ElementNode | null {
  let img: ElementNode | null = null;
  for (const child of node.children) {
    if (child.type === 'text') {
      if (child.value.trim()) return null;
      continue;
    }
    if (child.tag === 'img' && !img) {
      img = child;
      continue;
    }
    return null;
  }
  return img;
}

function hasBlockChild(nodes: readonly HtmlNode[]): boolean {
  for (const child of nodes) {
    if (child.type === 'element' && BLOCK_TAGS.has(child.tag)) {
      return true;
    }
  }
  return false;
}

function extractCodeLanguage(preNode: ElementNode, helpers: HtmlToMarkdownHelpers): string {
  const codeChild = preNode.children.find(
    (c): c is ElementNode => c.type === 'element' && c.tag === 'code',
  );
  const classAttr =
    (codeChild ? helpers.extractHtmlAttr(codeChild.attrs, 'class') : '') ||
    helpers.extractHtmlAttr(preNode.attrs, 'class');
  const match = classAttr.match(/(?:^|\s)(?:language|lang)-([a-zA-Z0-9_+#.-]+)/i);
  return match ? match[1] : '';
}

function extractCellAlignment(
  cell: ElementNode,
  helpers: HtmlToMarkdownHelpers,
): 'left' | 'center' | 'right' | null {
  const alignAttr = helpers.extractHtmlAttr(cell.attrs, 'align').trim().toLowerCase();
  if (alignAttr === 'left' || alignAttr === 'center' || alignAttr === 'right') {
    return alignAttr;
  }
  const styleAttr = helpers.extractHtmlAttr(cell.attrs, 'style');
  const styleMatch = styleAttr.match(/text-align\s*:\s*(left|center|right)/i);
  if (styleMatch) {
    return styleMatch[1].toLowerCase() as 'left' | 'center' | 'right';
  }
  return null;
}

function escapeTableCellPipes(cellText: string): string {
  // Escape unescaped `|` characters while leaving inline code spans intact
  let out = '';
  let i = 0;
  while (i < cellText.length) {
    if (cellText[i] === '`') {
      let tickEnd = i;
      while (tickEnd < cellText.length && cellText[tickEnd] === '`') tickEnd += 1;
      const fence = cellText.slice(i, tickEnd);
      const closeIdx = cellText.indexOf(fence, tickEnd);
      if (closeIdx !== -1) {
        out += cellText.slice(i, closeIdx + fence.length);
        i = closeIdx + fence.length;
        continue;
      }
    }
    if (cellText[i] === '|') {
      out += '\\|';
    } else {
      out += cellText[i];
    }
    i += 1;
  }
  return out;
}

function collectTableRows(tableNode: ElementNode): {
  headerRows: ElementNode[];
  bodyRows: ElementNode[];
} {
  const headerRows: ElementNode[] = [];
  const bodyRows: ElementNode[] = [];

  for (const child of tableNode.children) {
    if (child.type !== 'element') continue;
    if (child.tag === 'thead') {
      for (const row of child.children) {
        if (row.type === 'element' && row.tag === 'tr') headerRows.push(row);
      }
    } else if (child.tag === 'tbody' || child.tag === 'tfoot') {
      for (const row of child.children) {
        if (row.type === 'element' && row.tag === 'tr') bodyRows.push(row);
      }
    } else if (child.tag === 'tr') {
      const allTh =
        child.children.some((c) => c.type === 'element' && c.tag === 'th') &&
        !child.children.some((c) => c.type === 'element' && c.tag === 'td');
      if (allTh && headerRows.length === 0 && bodyRows.length === 0) {
        headerRows.push(child);
      } else {
        bodyRows.push(child);
      }
    }
  }

  return { headerRows, bodyRows };
}

function renderInlineNodes(
  nodes: readonly HtmlNode[],
  helpers: HtmlToMarkdownHelpers,
  options?: { inTableCell?: boolean },
): string {
  let out = '';
  let afterLineBreak = false;

  for (const node of nodes) {
    if (node.type === 'text') {
      const normalized = normalizeInlineText(node.value, afterLineBreak);
      out += options?.inTableCell ? normalized.replace(/\n+/g, ' ') : normalized;
      if (normalized.length > 0) {
        afterLineBreak = false;
      }
      continue;
    }

    const tag = node.tag;
    if (tag === 'br') {
      out += options?.inTableCell ? ' ' : '\n';
      afterLineBreak = true;
      continue;
    }

    afterLineBreak = false;

    if (tag === 'img') {
      const src = helpers.resolveUrl(helpers.extractHtmlAttr(node.attrs, 'src'));
      if (src && /^https?:\/\//i.test(src)) {
        const alt = decodeHtmlEntities(helpers.extractHtmlAttr(node.attrs, 'alt'));
        out += helpers.formatMarkdownImage(alt, src);
      }
      continue;
    }

    if (tag === 'a') {
      const href = helpers.resolveUrl(helpers.extractHtmlAttr(node.attrs, 'href'));
      const singleImg = findSingleImgChild(node);
      if (singleImg) {
        const imgSrc = helpers.resolveUrl(helpers.extractHtmlAttr(singleImg.attrs, 'src'));
        if (imgSrc && /^https?:\/\//i.test(imgSrc)) {
          const alt = decodeHtmlEntities(helpers.extractHtmlAttr(singleImg.attrs, 'alt'));
          const mdImage = helpers.formatMarkdownImage(alt, imgSrc);
          if (
            !href ||
            !helpers.isValidAutolinkUrl(href) ||
            helpers.isRedundantImageLink(imgSrc, href)
          ) {
            out += mdImage;
          } else {
            out += `[${mdImage}](<${helpers.sanitizeAutolinkUrl(href)}>)`;
          }
        }
        continue;
      }

      const inner = renderInlineNodes(node.children, helpers, options);
      if (!href || !helpers.isValidAutolinkUrl(href)) {
        out += inner;
        continue;
      }
      const plainLabel = decodeHtmlEntities(extractRawText(node.children)).trim();
      const trimmedInner = inner.trim();
      if (!trimmedInner || plainLabel === href || plainLabel === helpers.sanitizeAutolinkUrl(href)) {
        out += helpers.formatMarkdownLink(plainLabel, href);
      } else if (trimmedInner === plainLabel) {
        out += helpers.formatMarkdownLink(plainLabel, href);
      } else {
        // Inner contains inline formatting like **bold** or `code`
        out += `[${trimmedInner}](<${helpers.sanitizeAutolinkUrl(href)}>)`;
      }
      continue;
    }

    if (tag === 'code') {
      out += wrapInlineCode(extractRawText(node.children));
      continue;
    }

    if (tag === 'strong' || tag === 'b') {
      out += wrapEmphasis(renderInlineNodes(node.children, helpers, options), '**');
      continue;
    }

    if (tag === 'em' || tag === 'i') {
      out += wrapEmphasis(renderInlineNodes(node.children, helpers, options), '*');
      continue;
    }

    if (tag === 'del' || tag === 's' || tag === 'strike') {
      out += wrapEmphasis(renderInlineNodes(node.children, helpers, options), '~~');
      continue;
    }

    if (tag === 'iframe') {
      const src = helpers.resolveUrl(helpers.extractHtmlAttr(node.attrs, 'src'));
      if (src && helpers.isValidAutolinkUrl(src)) {
        out += helpers.formatMarkdownLink('', src);
      }
      continue;
    }

    if (tag === 'input') {
      const inputType = helpers.extractHtmlAttr(node.attrs, 'type').toLowerCase();
      if (inputType === 'checkbox') {
        const isChecked = /\bchecked\b/i.test(node.attrs);
        out += isChecked ? '[x] ' : '[ ] ';
      }
      continue;
    }

    // Fallback for spans or unexpected nested elements in inline context
    out += renderInlineNodes(node.children, helpers, options);
  }

  return out;
}

function renderTable(tableNode: ElementNode, helpers: HtmlToMarkdownHelpers): string {
  const { headerRows, bodyRows } = collectTableRows(tableNode);
  const allRows = [...headerRows, ...bodyRows];
  if (allRows.length === 0) return '';

  const parsedRows: { cells: string[]; alignments: ('left' | 'center' | 'right' | null)[] }[] = [];
  let colCount = 0;

  for (const row of allRows) {
    const cells: string[] = [];
    const alignments: ('left' | 'center' | 'right' | null)[] = [];
    for (const child of row.children) {
      if (child.type === 'element' && (child.tag === 'th' || child.tag === 'td')) {
        const rendered = renderInlineNodes(child.children, helpers, { inTableCell: true })
          .replace(/\s+/g, ' ')
          .trim();
        cells.push(escapeTableCellPipes(rendered));
        alignments.push(extractCellAlignment(child, helpers));
      }
    }
    if (cells.length > 0) {
      colCount = Math.max(colCount, cells.length);
      parsedRows.push({ cells, alignments });
    }
  }

  if (parsedRows.length === 0 || colCount === 0) return '';

  const headerRow = parsedRows[0];
  const dataRows = parsedRows.slice(1);

  const alignments: ('left' | 'center' | 'right' | null)[] = Array.from(
    { length: colCount },
    (_, colIdx) => {
      if (headerRow.alignments[colIdx]) return headerRow.alignments[colIdx];
      for (const row of dataRows) {
        if (row.alignments[colIdx]) return row.alignments[colIdx];
      }
      return null;
    },
  );

  const formatRow = (cells: string[]): string => {
    const padded = Array.from({ length: colCount }, (_, idx) => cells[idx] ?? '');
    return `| ${padded.join(' | ')} |`;
  };

  const sepCells = alignments.map((align) => {
    if (align === 'left') return ':---';
    if (align === 'center') return ':---:';
    if (align === 'right') return '---:';
    return '---';
  });

  const lines = [formatRow(headerRow.cells), `| ${sepCells.join(' | ')} |`];
  for (const row of dataRows) {
    lines.push(formatRow(row.cells));
  }
  return lines.join('\n');
}

function renderListItemBody(nodes: readonly HtmlNode[], helpers: HtmlToMarkdownHelpers): {
  body: string;
  isLoose: boolean;
} {
  const hasParagraphOrRichBlock = nodes.some(
    (node) =>
      node.type === 'element' &&
      BLOCK_TAGS.has(node.tag) &&
      node.tag !== 'ul' &&
      node.tag !== 'ol',
  );

  if (hasParagraphOrRichBlock) {
    const body = renderBlockChildren(nodes, helpers).trim();
    return { body, isLoose: body.includes('\n\n') };
  }

  // Tight list item: inline text followed by optional nested <ul>/<ol>
  const parts: string[] = [];
  let inlineBuffer: HtmlNode[] = [];
  const flushInline = () => {
    if (inlineBuffer.length === 0) return;
    const rendered = renderInlineNodes(inlineBuffer, helpers)
      .split('\n')
      .map((line) => line.trim())
      .join('\n')
      .trim();
    inlineBuffer = [];
    if (rendered) parts.push(rendered);
  };

  for (const node of nodes) {
    if (node.type === 'element' && (node.tag === 'ul' || node.tag === 'ol')) {
      flushInline();
      const nested = renderList(node, helpers).trim();
      if (nested) parts.push(nested);
    } else {
      inlineBuffer.push(node);
    }
  }
  flushInline();
  return { body: parts.join('\n'), isLoose: false };
}

function renderList(listNode: ElementNode, helpers: HtmlToMarkdownHelpers): string {
  const isOrdered = listNode.tag === 'ol';
  const startAttr = isOrdered ? Number(helpers.extractHtmlAttr(listNode.attrs, 'start')) : NaN;
  let counter = Number.isInteger(startAttr) && startAttr > 0 ? startAttr : 1;

  const items: { text: string; isLoose: boolean }[] = [];

  for (const child of listNode.children) {
    if (child.type !== 'element' || child.tag !== 'li') continue;

    const marker = isOrdered ? `${counter}. ` : '- ';
    counter += 1;

    const indent = ' '.repeat(marker.length);
    const { body, isLoose } = renderListItemBody(child.children, helpers);

    if (!body) {
      items.push({ text: marker.trimEnd(), isLoose: false });
      continue;
    }

    const lines = body.split('\n');
    const formatted = lines
      .map((line, idx) => {
        if (idx === 0) return `${marker}${line}`;
        return line ? `${indent}${line}` : '';
      })
      .join('\n');

    items.push({ text: formatted, isLoose });
  }

  if (items.length === 0) return '';

  const parts: string[] = [];
  for (let i = 0; i < items.length; i += 1) {
    if (i > 0) {
      parts.push(items[i - 1].isLoose || items[i].isLoose ? '\n\n' : '\n');
    }
    parts.push(items[i].text);
  }
  return parts.join('');
}

function renderBlockElement(node: ElementNode, helpers: HtmlToMarkdownHelpers): string {
  const tag = node.tag;

  if (/^h[1-6]$/.test(tag)) {
    const level = Number(tag[1]);
    const text = renderInlineNodes(node.children, helpers)
      .replace(/\s*\n\s*/g, ' ')
      .trim();
    return text ? `${'#'.repeat(level)} ${text}` : '';
  }

  if (tag === 'hr') {
    return '---';
  }

  if (tag === 'pre') {
    const lang = extractCodeLanguage(node, helpers);
    const rawCode = decodeHtmlEntities(extractRawText(node.children))
      .replace(/\r\n/g, '\n')
      .replace(/\n$/, '');
    const fence = '`'.repeat(Math.max(3, longestBacktickRun(rawCode) + 1));
    return `${fence}${lang}\n${rawCode}\n${fence}`;
  }

  if (tag === 'blockquote') {
    const inner = renderBlockChildren(node.children, helpers).trim();
    if (!inner) return '';
    return inner
      .split('\n')
      .map((line) => (line ? `> ${line}` : '>'))
      .join('\n');
  }

  if (tag === 'ul' || tag === 'ol') {
    return renderList(node, helpers);
  }

  if (tag === 'table') {
    return renderTable(node, helpers);
  }

  if (tag === 'p') {
    return renderInlineNodes(node.children, helpers)
      .split('\n')
      .map((line) => line.trim())
      .join('\n')
      .trim();
  }

  // Generic container (div, section, article, etc.)
  if (hasBlockChild(node.children)) {
    return renderBlockChildren(node.children, helpers);
  }

  return renderInlineNodes(node.children, helpers)
    .split('\n')
    .map((line) => line.trim())
    .join('\n')
    .trim();
}

function renderBlockChildren(
  nodes: readonly HtmlNode[],
  helpers: HtmlToMarkdownHelpers,
): string {
  const blocks: string[] = [];
  let inlineBuffer: HtmlNode[] = [];

  const flushInline = () => {
    if (inlineBuffer.length === 0) return;
    const rendered = renderInlineNodes(inlineBuffer, helpers)
      .split('\n')
      .map((line) => line.trim())
      .join('\n')
      .trim();
    inlineBuffer = [];
    if (rendered) {
      blocks.push(rendered);
    }
  };

  for (const node of nodes) {
    if (node.type === 'element' && BLOCK_TAGS.has(node.tag)) {
      flushInline();
      const rendered = renderBlockElement(node, helpers).trim();
      if (rendered) {
        blocks.push(rendered);
      }
    } else {
      inlineBuffer.push(node);
    }
  }

  flushInline();
  return blocks.join('\n\n');
}

/**
 * Convert rich HTML (such as V2EX `<div class="markdown_body">...</div>`) into
 * clean GFM Markdown while preserving headings, emphasis, code blocks, lists,
 * blockquotes, tables (with column alignment), links, and images.
 */
export function convertRichHtmlToMarkdown(
  html: string,
  helpers: HtmlToMarkdownHelpers,
): string {
  const tree = parseHtmlTree(html);
  return renderBlockChildren(tree.children, helpers)
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
