import type { MarkdownRange, MarkdownType } from '@expensify/react-native-live-markdown';

const MAX_PARSABLE_LENGTH = 12000;

/**
 * Standard / GFM Markdown parser executed synchronously inside live-markdown's
 * worklet runtime. Keep all helper logic self-contained inside the worklet and
 * avoid JS regex lookbehinds for Hermes compatibility.
 */
export function parseStandardMarkdown(input: string): MarkdownRange[] {
  'worklet';

  if (!input || input.length > MAX_PARSABLE_LENGTH) {
    return [];
  }

  const ranges: MarkdownRange[] = [];
  const excludedSpans: [number, number][] = [];
  const textLen = input.length;

  const pushRange = (type: MarkdownType, start: number, length: number, depth?: number) => {
    if (length <= 0 || start < 0 || start + length > textLen) return;
    if (depth !== undefined) {
      ranges.push({ type, start, length, depth });
    } else {
      ranges.push({ type, start, length });
    }
  };

  const isSpanExcluded = (start: number, end: number): boolean => {
    for (let i = 0; i < excludedSpans.length; i += 1) {
      const span = excludedSpans[i];
      if (span && start < span[1] && end > span[0]) {
        return true;
      }
    }
    return false;
  };

  const isWhitespaceOrStart = (index: number): boolean => {
    if (index <= 0) return true;
    const ch = input.charCodeAt(index - 1);
    // space, tab, \n, \r
    return ch === 32 || ch === 9 || ch === 10 || ch === 13;
  };

  const isWordChar = (code: number): boolean =>
    (code >= 48 && code <= 57) || // 0-9
    (code >= 65 && code <= 90) || // A-Z
    (code >= 97 && code <= 122) || // a-z
    code === 95; // _

  // 1. Line-by-line scan for fenced code blocks, headings, blockquotes, lists, HR
  let pos = 0;
  let inCodeBlock = false;
  let codeBlockStart = 0;
  let codeBlockOpenEnd = 0;
  let codeBlockBodyStart = 0;
  let fenceChar = '';
  let fenceLen = 0;

  while (pos < textLen) {
    const nlIndex = input.indexOf('\n', pos);
    const lineEnd = nlIndex === -1 ? textLen : nlIndex;
    const nextPos = nlIndex === -1 ? textLen : nlIndex + 1;
    const line = input.slice(pos, lineEnd);

    if (!inCodeBlock) {
      const fenceMatch = line.match(/^\s{0,3}(`{3,}|~{3,})([^\n]*)$/);
      if (fenceMatch) {
        const marker = fenceMatch[1] ?? '```';
        const info = fenceMatch[2] ?? '';
        // Info string of backtick fences cannot contain backticks in CommonMark
        if (marker[0] !== '`' || info.indexOf('`') === -1) {
          inCodeBlock = true;
          fenceChar = marker[0] ?? '`';
          fenceLen = marker.length;
          codeBlockStart = pos;
          codeBlockOpenEnd = lineEnd;
          codeBlockBodyStart = nextPos;
          pos = nextPos;
          continue;
        }
      }

      // Headings: # through ###### followed by space
      const headingMatch = line.match(/^(#{1,6}[ \t]+)(.*)$/);
      if (headingMatch) {
        const prefix = headingMatch[1] ?? '';
        const body = headingMatch[2] ?? '';
        pushRange('syntax', pos, prefix.length);
        if (body.length > 0) {
          pushRange('h1', pos + prefix.length, body.length);
        }
        pos = nextPos;
        continue;
      }

      // Blockquotes: > (supports nested > >)
      const quoteMatch = line.match(/^((?:[ \t]{0,3}>[ \t]?)+)/);
      if (quoteMatch) {
        const prefix = quoteMatch[1] ?? '';
        let depth = 0;
        for (let i = 0; i < prefix.length; i += 1) {
          if (prefix[i] === '>') {
            depth += 1;
          }
        }
        pushRange('blockquote', pos, lineEnd - pos, depth);
        pushRange('syntax', pos, prefix.length);
        pos = nextPos;
        continue;
      }

      // Horizontal rules: ---, ***, ___
      if (
        /^[ \t]{0,3}(?:-[ \t]*){3,}$|^[ \t]{0,3}(?:\*[ \t]*){3,}$|^[ \t]{0,3}(?:_[ \t]*){3,}$/.test(
          line,
        )
      ) {
        pushRange('syntax', pos, lineEnd - pos);
        excludedSpans.push([pos, lineEnd]);
        pos = nextPos;
        continue;
      }

      // Unordered / ordered list prefixes
      const listMatch = line.match(/^([ \t]*(?:[-*+]|\d+[.)])[ \t]+)/);
      if (listMatch) {
        const prefix = listMatch[1] ?? '';
        pushRange('syntax', pos, prefix.length);
        // Optional GFM task checkbox: [ ] or [x]
        const rest = line.slice(prefix.length);
        if (/^\[[ xX]\](?:[ \t]|$)/.test(rest)) {
          pushRange('syntax', pos + prefix.length, 3);
        }
      }
    } else {
      const closeTrimmed = line.trim();
      let isClosingFence = closeTrimmed.length >= fenceLen;
      if (isClosingFence) {
        for (let i = 0; i < closeTrimmed.length; i += 1) {
          if (closeTrimmed[i] !== fenceChar) {
            isClosingFence = false;
            break;
          }
        }
      }
      if (isClosingFence) {
        pushRange('codeblock', codeBlockStart, lineEnd - codeBlockStart);
        pushRange('syntax', codeBlockStart, codeBlockOpenEnd - codeBlockStart);
        if (pos > codeBlockBodyStart) {
          const bodyEnd = pos - 1; // exclude newline before closing fence
          if (bodyEnd > codeBlockBodyStart) {
            pushRange('pre', codeBlockBodyStart, bodyEnd - codeBlockBodyStart);
          }
        }
        pushRange('syntax', pos, lineEnd - pos);
        excludedSpans.push([codeBlockStart, lineEnd]);
        inCodeBlock = false;
      }
    }

    pos = nextPos;
  }

  // Unclosed fenced code block still renders cleanly while typing
  if (inCodeBlock) {
    pushRange('codeblock', codeBlockStart, textLen - codeBlockStart);
    pushRange('syntax', codeBlockStart, codeBlockOpenEnd - codeBlockStart);
    if (textLen > codeBlockBodyStart) {
      pushRange('pre', codeBlockBodyStart, textLen - codeBlockBodyStart);
    }
    excludedSpans.push([codeBlockStart, textLen]);
  }

  // 2. Inline code: `code` (single-line)
  const inlineCodeRegex = /`([^`\n]+)`/g;
  let match: RegExpExecArray | null;
  while ((match = inlineCodeRegex.exec(input)) !== null) {
    const start = match.index;
    const end = start + match[0].length;
    if (isSpanExcluded(start, end)) continue;
    const inner = match[1] ?? '';
    pushRange('syntax', start, 1);
    pushRange('code', start + 1, inner.length);
    pushRange('syntax', end - 1, 1);
    excludedSpans.push([start, end]);
  }

  // 3. Markdown images ![alt](url) and links [label](url)
  const mdLinkRegex = /(!?)\[([^\n\]]*)\]\(([^)\s\n]+)\)/g;
  while ((match = mdLinkRegex.exec(input)) !== null) {
    const start = match.index;
    const end = start + match[0].length;
    if (isSpanExcluded(start, end)) continue;
    const bang = match[1] ?? '';
    const label = match[2] ?? '';
    const url = match[3] ?? '';

    if (bang === '!') {
      pushRange('syntax', start, 2 + label.length + 2); // ![alt](
      pushRange('link', start + 2 + label.length + 2, url.length);
      pushRange('syntax', end - 1, 1); // )
    } else {
      pushRange('syntax', start, 1); // [
      if (label.length > 0) {
        pushRange('link', start + 1, label.length);
      }
      pushRange('syntax', start + 1 + label.length, 2 + url.length + 1); // ](url)
    }
    excludedSpans.push([start, end]);
  }

  // 4. Bare URLs
  const bareUrlRegex = /https?:\/\/[^\s<>()[\]]+/g;
  while ((match = bareUrlRegex.exec(input)) !== null) {
    const start = match.index;
    let raw = match[0];
    while (raw.length > 0 && /[.,;:!?'"\u3002\uff0c\uff1b\uff1a]$/.test(raw)) {
      raw = raw.slice(0, -1);
    }
    if (!raw) continue;
    const end = start + raw.length;
    if (isSpanExcluded(start, end)) continue;
    pushRange('link', start, raw.length);
    excludedSpans.push([start, end]);
  }

  // 5. Bold + Italic (***text***), Bold (**text** / __text__), Italic (*text* / _text_), Strikethrough (~~text~~)
  const boldItalicRegex = /\*\*\*([^\n*](?:[^\n]*?[^\n*])?)\*\*\*/g;
  while ((match = boldItalicRegex.exec(input)) !== null) {
    const start = match.index;
    const end = start + match[0].length;
    if (isSpanExcluded(start, end)) continue;
    const inner = match[1] ?? '';
    pushRange('syntax', start, 3);
    pushRange('bold', start + 3, inner.length);
    pushRange('italic', start + 3, inner.length);
    pushRange('syntax', end - 3, 3);
    excludedSpans.push([start, end]);
  }

  const boldRegex = /\*\*([^\n*](?:[^\n]*?[^\n*])?)\*\*/g;
  while ((match = boldRegex.exec(input)) !== null) {
    const start = match.index;
    const end = start + match[0].length;
    if (isSpanExcluded(start, end)) {
      boldRegex.lastIndex = start + 1;
      continue;
    }
    const inner = match[1] ?? '';
    pushRange('syntax', start, 2);
    pushRange('bold', start + 2, inner.length);
    pushRange('syntax', end - 2, 2);
  }

  const underlineBoldRegex = /__([^\n_](?:[^\n]*?[^\n_])?)__/g;
  while ((match = underlineBoldRegex.exec(input)) !== null) {
    const start = match.index;
    const end = start + match[0].length;
    if (
      isSpanExcluded(start, end) ||
      (start > 0 && isWordChar(input.charCodeAt(start - 1))) ||
      (end < textLen && isWordChar(input.charCodeAt(end)))
    ) {
      underlineBoldRegex.lastIndex = start + 1;
      continue;
    }
    const inner = match[1] ?? '';
    pushRange('syntax', start, 2);
    pushRange('bold', start + 2, inner.length);
    pushRange('syntax', end - 2, 2);
  }

  const italicStarRegex = /\*([^\n*](?:[^\n]*?[^\n*])?)\*/g;
  while ((match = italicStarRegex.exec(input)) !== null) {
    const start = match.index;
    const end = start + match[0].length;
    if (
      (start > 0 && input[start - 1] === '*') ||
      (end < textLen && input[end] === '*') ||
      isSpanExcluded(start, end)
    ) {
      italicStarRegex.lastIndex = start + 1;
      continue;
    }
    const inner = match[1] ?? '';
    pushRange('syntax', start, 1);
    pushRange('italic', start + 1, inner.length);
    pushRange('syntax', end - 1, 1);
  }

  const italicUnderscoreRegex = /_([^\n_](?:[^\n]*?[^\n_])?)_/g;
  while ((match = italicUnderscoreRegex.exec(input)) !== null) {
    const start = match.index;
    const end = start + match[0].length;
    if (
      (start > 0 && (input[start - 1] === '_' || isWordChar(input.charCodeAt(start - 1)))) ||
      (end < textLen && (input[end] === '_' || isWordChar(input.charCodeAt(end)))) ||
      isSpanExcluded(start, end)
    ) {
      italicUnderscoreRegex.lastIndex = start + 1;
      continue;
    }
    const inner = match[1] ?? '';
    pushRange('syntax', start, 1);
    pushRange('italic', start + 1, inner.length);
    pushRange('syntax', end - 1, 1);
  }

  const strikeRegex = /~~([^\n~](?:[^\n]*?[^\n~])?)~~/g;
  while ((match = strikeRegex.exec(input)) !== null) {
    const start = match.index;
    const end = start + match[0].length;
    if (isSpanExcluded(start, end)) {
      strikeRegex.lastIndex = start + 1;
      continue;
    }
    const inner = match[1] ?? '';
    pushRange('syntax', start, 2);
    pushRange('strikethrough', start + 2, inner.length);
    pushRange('syntax', end - 2, 2);
  }

  // 6. V2EX mentions (@username)
  const mentionRegex = /@([A-Za-z0-9_]{1,32})/g;
  while ((match = mentionRegex.exec(input)) !== null) {
    const start = match.index;
    const end = start + match[0].length;
    if (!isWhitespaceOrStart(start)) continue;
    if (isSpanExcluded(start, end)) continue;
    pushRange('mention-user', start, match[0].length);
  }

  const getPriority = (type: MarkdownType): number => {
    switch (type) {
      case 'codeblock':
        return 3;
      case 'blockquote':
        return 2;
      case 'h1':
        return 1;
      default:
        return 0;
    }
  };

  ranges.sort(
    (a, b) => a.start - b.start || b.length - a.length || getPriority(b.type) - getPriority(a.type),
  );

  return ranges;
}
