import type { MemberSummary, Reply } from '@/api/types';

export interface MentionReplySnippet {
  floor?: number;
  text: string;
}

export interface MentionCandidate extends Omit<MemberSummary, 'id'> {
  isOp: boolean;
  floors: number[];
  replyCount: number;
  latestReplyText: string;
  replySnippets: MentionReplySnippet[];
}

const MD_IMAGE_REGEX = /!\[[^\]]*\]\((?:<[^<>\n]+>|(?:[^()\n]|\([^()\n]*\))+)\)/g;
const HTML_IMG_REGEX = /<img\b[^>]*>/gi;

function stripHtmlTagsAndDecode(html: string): string {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");
}

/**
 * Extract a compact single-line preview of a reply for the mention picker.
 */
export function extractReplyPreviewText(reply: Pick<Reply, 'content' | 'contentRendered'>): string {
  const trimmedContent = reply.content?.trim() ?? '';
  const source = trimmedContent
    ? trimmedContent.replace(MD_IMAGE_REGEX, '[图片]').replace(HTML_IMG_REGEX, '[图片]')
    : stripHtmlTagsAndDecode(
        (reply.contentRendered ?? '').replace(HTML_IMG_REGEX, ' [图片] '),
      ).replace(MD_IMAGE_REGEX, '[图片]');

  const collapsed = source.replace(/\s+/g, ' ').trim();
  if (collapsed) {
    return collapsed;
  }

  if (reply.contentRendered && /<img\b[^>]*>/i.test(reply.contentRendered)) {
    return '[图片]';
  }

  return '';
}

/**
 * Collect unique repliers from loaded topic replies in order of first appearance.
 */
export function collectReplyMentionCandidates(
  replies: readonly Reply[],
  options?: { opUsername?: string },
): MentionCandidate[] {
  const opKey = options?.opUsername?.trim().toLowerCase() ?? '';
  const byKey = new Map<string, { candidate: MentionCandidate; floorSet: Set<number> }>();

  for (const reply of replies) {
    const rawUsername = reply.member?.username?.trim();
    if (!rawUsername) continue;

    const key = rawUsername.toLowerCase();
    const floor =
      typeof reply.floor === 'number' && Number.isInteger(reply.floor) && reply.floor > 0
        ? reply.floor
        : null;

    let entry = byKey.get(key);
    if (!entry) {
      entry = {
        candidate: {
          username: rawUsername,
          avatar: reply.member.avatar || undefined,
          isPro: Boolean(reply.member.isPro) || undefined,
          isOp: Boolean(opKey && key === opKey),
          floors: [],
          replyCount: 0,
          latestReplyText: '',
          replySnippets: [],
        },
        floorSet: new Set<number>(),
      };
      byKey.set(key, entry);
    }

    entry.candidate.replyCount += 1;
    if (!entry.candidate.avatar && reply.member.avatar) {
      entry.candidate.avatar = reply.member.avatar;
    }
    if (reply.member.isPro) {
      entry.candidate.isPro = true;
      if (reply.member.proTier !== undefined) entry.candidate.proTier = reply.member.proTier;
    }
    if (floor !== null && !entry.floorSet.has(floor)) {
      entry.floorSet.add(floor);
      entry.candidate.floors.push(floor);
    }
    const preview = extractReplyPreviewText(reply);
    if (preview) {
      entry.candidate.replySnippets.push({
        floor: floor ?? undefined,
        text: preview,
      });
      entry.candidate.latestReplyText = preview;
    }
  }

  const results: MentionCandidate[] = [];
  for (const { candidate } of byKey.values()) {
    if (candidate.floors.length > 1) {
      candidate.floors.sort((a, b) => a - b);
    }
    results.push(candidate);
  }
  return results;
}

/**
 * Filter and rank mention candidates by username or `#floor` / `floor`.
 */
export function filterMentionCandidates(
  candidates: readonly MentionCandidate[],
  rawQuery: string,
): MentionCandidate[] {
  const trimmed = rawQuery.trim();
  if (!trimmed) {
    return candidates.slice();
  }

  const query = trimmed.toLowerCase();
  const usernameQuery = query.replace(/^@+/, '');
  const floorMatch = /^#?(\d+)$/.exec(query);
  const floorNumber = floorMatch ? Number(floorMatch[1]) : null;
  const validFloor =
    floorNumber !== null && Number.isInteger(floorNumber) && floorNumber > 0 ? floorNumber : null;
  const isHashFloorQuery = query.startsWith('#');

  const ranked: { candidate: MentionCandidate; tier: number; index: number }[] = [];

  for (let index = 0; index < candidates.length; index += 1) {
    const candidate = candidates[index];
    const lowerUsername = candidate.username.toLowerCase();
    const matchesUsername = usernameQuery.length > 0 && lowerUsername.includes(usernameQuery);
    const matchesFloor = validFloor !== null && candidate.floors.includes(validFloor);
    const matchesContent =
      query.length > 0 &&
      !isHashFloorQuery &&
      candidate.replySnippets.some((snippet) => snippet.text.toLowerCase().includes(query));

    if (!matchesUsername && !matchesFloor && !matchesContent) {
      continue;
    }

    let tier = 4;
    if (
      (usernameQuery.length > 0 && lowerUsername === usernameQuery) ||
      (isHashFloorQuery && matchesFloor)
    ) {
      tier = 0;
    } else if (usernameQuery.length > 0 && lowerUsername.startsWith(usernameQuery)) {
      tier = 1;
    } else if (matchesFloor) {
      tier = 2;
    } else if (matchesUsername) {
      tier = 3;
    }

    ranked.push({ candidate, tier, index });
  }

  ranked.sort((a, b) => a.tier - b.tier || a.index - b.index);
  return ranked.map((item) => item.candidate);
}

/**
 * Pick the most relevant reply snippet to show for a candidate given the active search query.
 */
export function getMentionDisplaySnippet(
  candidate: Pick<MentionCandidate, 'latestReplyText' | 'replySnippets'>,
  rawQuery?: string,
): string {
  const trimmed = rawQuery?.trim() ?? '';
  if (!trimmed) {
    return candidate.latestReplyText;
  }

  const query = trimmed.toLowerCase();
  const floorMatch = /^#?(\d+)$/.exec(query);
  const floorNumber = floorMatch ? Number(floorMatch[1]) : null;
  if (floorNumber !== null && Number.isInteger(floorNumber) && floorNumber > 0) {
    const floorSnippet = candidate.replySnippets.find((snippet) => snippet.floor === floorNumber);
    if (floorSnippet) {
      return floorSnippet.text;
    }
  }

  for (let i = candidate.replySnippets.length - 1; i >= 0; i -= 1) {
    const snippet = candidate.replySnippets[i];
    if (snippet.text.toLowerCase().includes(query)) {
      if (candidate.replySnippets.length > 1 && snippet.floor) {
        return `#${snippet.floor}: ${snippet.text}`;
      }
      return snippet.text;
    }
  }

  return candidate.latestReplyText;
}

/**
 * Format floor summary text for a mention candidate row.
 */
export function formatMentionFloors(floors: readonly number[], replyCount: number): string {
  if (floors.length === 0) {
    return replyCount > 1 ? `${replyCount} 条回复` : '';
  }
  if (floors.length <= 3) {
    const joined = floors.map((floor) => `#${floor}`).join('、');
    return replyCount > floors.length ? `${joined} · 共 ${replyCount} 条` : joined;
  }
  const preview = floors
    .slice(0, 3)
    .map((floor) => `#${floor}`)
    .join('、');
  return `${preview} 等 ${replyCount} 条`;
}

/**
 * Extract lowercased `@username` tokens currently present in a reply draft.
 */
export function extractMentionedUsernames(text: string): Set<string> {
  return new Set((text.match(/@[\w-]+/g) || []).map((at) => at.slice(1).toLowerCase()));
}

/**
 * Insert mentions in selection order at the active selection (or end of draft), skipping duplicates.
 */
export function insertMentionsIntoText(
  text: string,
  usernames: readonly string[],
  selection?: { start: number; end: number } | null,
): { text: string; inserted: boolean; cursor: number } {
  const seen = extractMentionedUsernames(text);
  const mentions: string[] = [];
  for (const username of usernames) {
    const key = username.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    mentions.push(`@${username}`);
  }
  if (!mentions.length) {
    const fallbackCursor =
      selection && selection.end >= 0 && selection.end <= text.length ? selection.end : text.length;
    return { text, inserted: false, cursor: fallbackCursor };
  }

  const hasValidSelection =
    selection != null &&
    selection.start >= 0 &&
    selection.end >= selection.start &&
    selection.end <= text.length;

  const start = hasValidSelection ? selection.start : text.length;
  const end = hasValidSelection ? selection.end : text.length;

  const before = text.slice(0, start);
  const after = text.slice(end);

  const needsLeadingSpace = before.length > 0 && !/\s$/.test(before);
  const needsTrailingSpace = after.length === 0 || !/^\s/.test(after);
  const token = `${needsLeadingSpace ? ' ' : ''}${mentions.join(' ')}${needsTrailingSpace ? ' ' : ''}`;

  return {
    text: `${before}${token}${after}`,
    inserted: true,
    cursor: before.length + token.length,
  };
}

/** Only usernames added through the composer are interactive. */
export function replyMentionRanges(text: string, usernames: readonly string[]) {
  'worklet';
  const ranges: { type: 'mention-user'; start: number; length: number }[] = [];
  if (!usernames.length || !text.includes('@')) return ranges;

  const pattern = /@[\w-]+/g;
  let match;
  while ((match = pattern.exec(text)) !== null) {
    if (match.index && /[\w.+-]/.test(text[match.index - 1])) continue;
    if (usernames.includes(match[0].slice(1))) {
      ranges.push({ type: 'mention-user', start: match.index, length: match[0].length });
    }
  }
  return ranges;
}

export type ReplyMentionRange = ReturnType<typeof replyMentionRanges>[number];

export function removeReplyMention(text: string, range: ReplyMentionRange) {
  const end = range.start + range.length;
  const after = end + (text[end] === ' ' ? 1 : 0);
  // Keep the separator after a preceding mention so typing won't extend its username.
  const before = text.slice(0, range.start);
  const trimSpace = after === text.length && before.endsWith(' ') && !/@[\w-]+ $/.test(before);
  const start = trimSpace ? range.start - 1 : range.start;
  return { text: text.slice(0, start) + text.slice(after), cursor: start };
}

/** Check the actual edit, since keyboard selection events can arrive before or after it. */
export function deletedReplyMention(
  previous: string,
  next: string,
  ranges: readonly ReplyMentionRange[],
) {
  if (!ranges.length || previous.length !== next.length + 1) return;
  let index = 0;
  while (index < next.length && previous[index] === next[index]) index++;
  if (previous.slice(index + 1) !== next.slice(index)) return;
  return ranges.find(({ start, length }) => {
    const end = start + length;
    return index >= start && (index < end || (index === end && previous[end] === ' '));
  });
}

/** Widen existing separators in the editor without shifting UTF-16 selection offsets. */
export function formatReplyMentionSpacing(text: string, ranges: readonly ReplyMentionRange[]) {
  if (!ranges.length) return text;
  const chars = text.split('');
  for (const { start, length } of ranges) {
    const end = start + length;
    if (text[start - 1] === ' ') {
      chars[start - 1] = chars[start - 1] === '\u2002' ? '\u2003' : '\u2002';
    }
    if (text[end] === ' ') chars[end] = '\u2002';
  }
  return chars.join('');
}

/** Apply only the native edit to the plain draft, preserving any pasted whitespace. */
export function applyReplyInputEdit(draft: string, displayed: string, next: string) {
  if (draft === displayed) return next;
  const limit = Math.min(displayed.length, next.length);
  let start = 0;
  while (start < limit && displayed[start] === next[start]) start++;
  let suffix = 0;
  while (
    suffix < limit - start &&
    displayed[displayed.length - 1 - suffix] === next[next.length - 1 - suffix]
  ) {
    suffix++;
  }
  return (
    draft.slice(0, start) +
    next.slice(start, next.length - suffix) +
    draft.slice(draft.length - suffix)
  );
}
