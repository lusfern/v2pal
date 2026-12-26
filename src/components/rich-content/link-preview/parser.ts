import { parseV2exInternalLink } from '@/components/rich-content/v2exLink';

export type LinkPreviewKind =
  | 'v2ex_topic'
  | 'v2ex_node'
  | 'youtube'
  | 'twitter'
  | 'github'
  | 'bilibili'
  | 'appstore';

export interface V2exTopicPreviewTarget {
  kind: 'v2ex_topic';
  key: string;
  url: string;
  topicId: number;
  replyId?: number;
  page?: number;
}

export interface V2exNodePreviewTarget {
  kind: 'v2ex_node';
  key: string;
  url: string;
  nodeName: string;
}

export interface YouTubePreviewTarget {
  kind: 'youtube';
  key: string;
  url: string;
  videoId: string;
}

export interface TwitterPreviewTarget {
  kind: 'twitter';
  key: string;
  url: string;
  username: string;
  tweetId: string;
}

export type GitHubPreviewSubType = 'repo' | 'issue' | 'pr' | 'release';

export interface GitHubPreviewTarget {
  kind: 'github';
  key: string;
  url: string;
  owner: string;
  repo: string;
  subType: GitHubPreviewSubType;
  number?: number;
  tag?: string;
}

export interface BilibiliPreviewTarget {
  kind: 'bilibili';
  key: string;
  url: string;
  bvid?: string;
  aid?: string;
}

export interface AppStorePreviewTarget {
  kind: 'appstore';
  key: string;
  url: string;
  trackId: string;
  country: string;
}

export type ParsedLinkPreview =
  | V2exTopicPreviewTarget
  | V2exNodePreviewTarget
  | YouTubePreviewTarget
  | TwitterPreviewTarget
  | GitHubPreviewTarget
  | BilibiliPreviewTarget
  | AppStorePreviewTarget;

export interface ExtractLinkPreviewsOptions {
  maxCount?: number;
  currentTopicId?: number;
}

export const MAX_LINK_PREVIEWS = 6;

const EMPTY_LINKS: readonly ParsedLinkPreview[] = Object.freeze([]);

const YOUTUBE_VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const TWEET_ID_RE = /^\d{5,25}$/;
const TWITTER_USER_RE = /^[A-Za-z0-9_]{1,20}$/;
const GITHUB_OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const GITHUB_REPO_RE = /^[A-Za-z0-9._-]{1,100}$/;
const BILIBILI_BVID_RE = /^BV[0-9A-Za-z]{10,}$/;
const BILIBILI_AV_RE = /^av(\d+)$/i;
const COUNTRY_CODE_RE = /^[a-z]{2}$/i;

const GITHUB_RESERVED_OWNERS = new Set([
  'about',
  'account',
  'apps',
  'blog',
  'codespaces',
  'collections',
  'contact',
  'copilot',
  'customer-stories',
  'dashboard',
  'discussions',
  'enterprise',
  'events',
  'explore',
  'features',
  'gist',
  'gists',
  'issues',
  'join',
  'login',
  'logout',
  'marketplace',
  'new',
  'notifications',
  'organizations',
  'orgs',
  'pricing',
  'pulls',
  'readme',
  'releases',
  'search',
  'security',
  'sessions',
  'settings',
  'signup',
  'site',
  'sponsors',
  'stars',
  'team',
  'topics',
  'trending',
  'users',
  'watching',
]);

const TRAILING_PUNCT_RE = /[.,;:!?'"`~，。；：、！？）】》」』”’]+$/;

function hasPotentialPreviewLink(markdown: string): boolean {
  if (!markdown || markdown.length < 4) return false;
  if (
    markdown.includes('://') ||
    markdown.includes('(/t/') ||
    markdown.includes('(/go/') ||
    markdown.includes('v2ex.') ||
    markdown.includes('youtu') ||
    markdown.includes('github.com') ||
    markdown.includes('bilibili.com') ||
    markdown.includes('twitter.com') ||
    markdown.includes('x.com') ||
    markdown.includes('apps.apple.com') ||
    markdown.includes('itunes.apple.com')
  ) {
    return true;
  }
  return false;
}

/**
 * Strip fenced code blocks (``` / ~~~) and inline code spans (`...`) in linear time.
 */
function stripCodeFromMarkdown(markdown: string): string {
  const lines = markdown.split('\n');
  const keptLines: string[] = [];
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;

  for (const line of lines) {
    const trimmedStart = line.trimStart();
    if (!inFence) {
      const first = trimmedStart[0];
      if (first === '`' || first === '~') {
        let count = 0;
        while (count < trimmedStart.length && trimmedStart[count] === first) {
          count += 1;
        }
        if (count >= 3 && (first === '~' || !trimmedStart.slice(count).includes('`'))) {
          inFence = true;
          fenceChar = first;
          fenceLen = count;
          keptLines.push('');
          continue;
        }
      }
      keptLines.push(stripInlineCode(line));
    } else {
      let count = 0;
      while (count < trimmedStart.length && trimmedStart[count] === fenceChar) {
        count += 1;
      }
      if (count >= fenceLen && trimmedStart.slice(count).trim() === '') {
        inFence = false;
        fenceChar = '';
        fenceLen = 0;
      }
      keptLines.push('');
    }
  }

  return keptLines.join('\n');
}

function stripInlineCode(line: string): string {
  if (!line.includes('`')) return line;
  let out = '';
  let i = 0;
  const n = line.length;

  while (i < n) {
    if (line[i] !== '`') {
      out += line[i];
      i += 1;
      continue;
    }

    let ticks = 0;
    while (i + ticks < n && line[i + ticks] === '`') {
      ticks += 1;
    }

    // Search for a matching closing sequence of the exact same length.
    let searchIdx = i + ticks;
    let foundClose = -1;
    while (searchIdx < n) {
      const nextTick = line.indexOf('`', searchIdx);
      if (nextTick === -1) break;
      let closeTicks = 0;
      while (nextTick + closeTicks < n && line[nextTick + closeTicks] === '`') {
        closeTicks += 1;
      }
      if (closeTicks === ticks) {
        foundClose = nextTick + closeTicks;
        break;
      }
      searchIdx = nextTick + closeTicks;
    }

    if (foundClose !== -1) {
      out += ' ';
      i = foundClose;
    } else {
      // Unmatched backticks: keep literal text and advance past ticks.
      out += line.slice(i, i + ticks);
      i += ticks;
    }
  }

  return out;
}

function cleanBareUrl(raw: string): string {
  let url = raw.trim();
  // Strip trailing unmatched closing brackets/parens and punctuation
  let changed = true;
  while (changed && url.length > 0) {
    changed = false;
    const stripped = url.replace(TRAILING_PUNCT_RE, '');
    if (stripped !== url) {
      url = stripped;
      changed = true;
    }
    const last = url[url.length - 1];
    if (last === ')') {
      const opens = (url.match(/\(/g) ?? []).length;
      const closes = (url.match(/\)/g) ?? []).length;
      if (closes > opens) {
        url = url.slice(0, -1);
        changed = true;
      }
    } else if (last === ']') {
      const opens = (url.match(/\[/g) ?? []).length;
      const closes = (url.match(/\]/g) ?? []).length;
      if (closes > opens) {
        url = url.slice(0, -1);
        changed = true;
      }
    } else if (last === '>' || last === '}') {
      url = url.slice(0, -1);
      changed = true;
    }
  }
  return url;
}

function extractRawUrlsFromMarkdown(cleaned: string): string[] {
  const urls: string[] = [];
  const n = cleaned.length;
  let i = 0;

  while (i < n) {
    const ch = cleaned[i];

    // Skip markdown images: ![alt](url)
    if (ch === '!' && cleaned[i + 1] === '[') {
      const closeBracket = cleaned.indexOf(']', i + 2);
      if (closeBracket !== -1 && cleaned[closeBracket + 1] === '(') {
        const endParen = findMatchingParen(cleaned, closeBracket + 1);
        if (endParen !== -1) {
          i = endParen + 1;
          continue;
        }
      }
    }

    // Markdown link: [label](url)
    if (ch === '[') {
      const closeBracket = cleaned.indexOf(']', i + 1);
      if (closeBracket !== -1 && cleaned[closeBracket + 1] === '(') {
        const endParen = findMatchingParen(cleaned, closeBracket + 1);
        if (endParen !== -1) {
          let dest = cleaned.slice(closeBracket + 2, endParen).trim();
          // Strip optional title: [label](url "title")
          if (dest.startsWith('<')) {
            const closeAngle = dest.indexOf('>');
            if (closeAngle > 1) {
              dest = dest.slice(1, closeAngle).trim();
            }
          } else {
            const spaceIdx = dest.search(/\s/);
            if (spaceIdx > 0) {
              dest = dest.slice(0, spaceIdx);
            }
          }
          if (dest) {
            urls.push(dest);
          }
          i = endParen + 1;
          continue;
        }
      }
    }

    // Autolink: <https://...>
    if (ch === '<' && /^https?:\/\//i.test(cleaned.slice(i + 1, i + 10))) {
      const closeAngle = cleaned.indexOf('>', i + 1);
      if (closeAngle !== -1) {
        const candidate = cleaned.slice(i + 1, closeAngle).trim();
        if (candidate && !/\s/.test(candidate)) {
          urls.push(candidate);
          i = closeAngle + 1;
          continue;
        }
      }
    }

    // Bare URL: http://... or https://...
    if (
      (ch === 'h' || ch === 'H') &&
      /^https?:\/\//i.test(cleaned.slice(i, i + 8))
    ) {
      let end = i + 7;
      while (end < n && !/[\s<>"'`\u3000-\u303F\uFF00-\uFFEF]/.test(cleaned[end])) {
        end += 1;
      }
      const candidate = cleanBareUrl(cleaned.slice(i, end));
      if (candidate.length > 8) {
        urls.push(candidate);
      }
      i = end;
      continue;
    }

    i += 1;
  }

  return urls;
}

function findMatchingParen(text: string, openIdx: number): number {
  let depth = 0;
  for (let i = openIdx; i < text.length; i += 1) {
    const c = text[i];
    if (c === '\\' && i + 1 < text.length) {
      i += 1;
      continue;
    }
    if (c === '(') {
      depth += 1;
    } else if (c === ')') {
      depth -= 1;
      if (depth === 0) return i;
    } else if (c === '\n') {
      return -1;
    }
  }
  return -1;
}

function safeParseUrl(rawUrl: string): URL | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  const candidate = trimmed.startsWith('//') ? `https:${trimmed}` : trimmed;
  if (!/^https?:\/\//i.test(candidate)) return null;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed;
  } catch {
    return null;
  }
}

function parseYouTubeUrl(parsed: URL, originalUrl: string): YouTubePreviewTarget | null {
  const host = parsed.hostname.toLowerCase();
  const segments = parsed.pathname.split('/').filter(Boolean);
  let videoId: string | null = null;

  if (host === 'youtu.be' || host === 'www.youtu.be') {
    videoId = segments[0] ?? null;
  } else if (
    host === 'youtube.com' ||
    host === 'www.youtube.com' ||
    host === 'm.youtube.com' ||
    host === 'music.youtube.com' ||
    host === 'youtube-nocookie.com' ||
    host === 'www.youtube-nocookie.com'
  ) {
    if (segments[0] === 'watch') {
      videoId = parsed.searchParams.get('v');
    } else if (
      (segments[0] === 'shorts' || segments[0] === 'live' || segments[0] === 'embed') &&
      segments[1]
    ) {
      videoId = segments[1];
    }
  }

  if (!videoId || !YOUTUBE_VIDEO_ID_RE.test(videoId)) return null;

  const isEmbed = segments[0] === 'embed';
  return {
    kind: 'youtube',
    key: `youtube:${videoId}`,
    url: isEmbed ? `https://www.youtube.com/watch?v=${videoId}` : originalUrl,
    videoId,
  };
}

function parseTwitterUrl(parsed: URL, originalUrl: string): TwitterPreviewTarget | null {
  const host = parsed.hostname.toLowerCase();
  if (
    host !== 'twitter.com' &&
    host !== 'www.twitter.com' &&
    host !== 'mobile.twitter.com' &&
    host !== 'x.com' &&
    host !== 'www.x.com' &&
    host !== 'mobile.x.com' &&
    host !== 'fxtwitter.com' &&
    host !== 'www.fxtwitter.com' &&
    host !== 'vxtwitter.com' &&
    host !== 'www.vxtwitter.com' &&
    host !== 'fixupx.com' &&
    host !== 'www.fixupx.com'
  ) {
    return null;
  }

  const segments = parsed.pathname.split('/').filter(Boolean);
  // /:user/status/:id or /:user/statuses/:id
  if (segments.length < 3) return null;
  const [username, kindSeg, tweetId] = segments;
  if (kindSeg !== 'status' && kindSeg !== 'statuses') return null;
  if (!TWITTER_USER_RE.test(username) || !TWEET_ID_RE.test(tweetId)) return null;

  return {
    kind: 'twitter',
    key: `twitter:${tweetId}`,
    url: originalUrl,
    username,
    tweetId,
  };
}

function parseGitHubUrl(parsed: URL, originalUrl: string): GitHubPreviewTarget | null {
  const host = parsed.hostname.toLowerCase();
  if (host !== 'github.com' && host !== 'www.github.com') return null;

  const segments = parsed.pathname.split('/').filter(Boolean);
  if (segments.length < 2) return null;

  const owner = segments[0];
  let repo = segments[1];
  if (repo.endsWith('.git')) {
    repo = repo.slice(0, -4);
  }

  if (
    !GITHUB_OWNER_RE.test(owner) ||
    !GITHUB_REPO_RE.test(repo) ||
    GITHUB_RESERVED_OWNERS.has(owner.toLowerCase())
  ) {
    return null;
  }

  const lowerKeyBase = `${owner.toLowerCase()}/${repo.toLowerCase()}`;

  // Repo root: /owner/repo
  if (segments.length === 2) {
    return {
      kind: 'github',
      key: `github:repo:${lowerKeyBase}`,
      url: originalUrl,
      owner,
      repo,
      subType: 'repo',
    };
  }

  // Issue: /owner/repo/issues/:number
  if (segments[2] === 'issues' && segments[3] && /^\d+$/.test(segments[3])) {
    const number = Number(segments[3]);
    if (Number.isSafeInteger(number) && number > 0) {
      return {
        kind: 'github',
        key: `github:issue:${lowerKeyBase}:${number}`,
        url: originalUrl,
        owner,
        repo,
        subType: 'issue',
        number,
      };
    }
  }

  // PR: /owner/repo/pull/:number
  if (segments[2] === 'pull' && segments[3] && /^\d+$/.test(segments[3])) {
    const number = Number(segments[3]);
    if (Number.isSafeInteger(number) && number > 0) {
      return {
        kind: 'github',
        key: `github:pr:${lowerKeyBase}:${number}`,
        url: originalUrl,
        owner,
        repo,
        subType: 'pr',
        number,
      };
    }
  }

  // Release: /owner/repo/releases/tag/:tag
  if (segments[2] === 'releases' && segments[3] === 'tag' && segments[4]) {
    let tag: string;
    try {
      tag = decodeURIComponent(segments.slice(4).join('/'));
    } catch {
      tag = segments.slice(4).join('/');
    }
    if (tag) {
      return {
        kind: 'github',
        key: `github:release:${lowerKeyBase}:${tag}`,
        url: originalUrl,
        owner,
        repo,
        subType: 'release',
        tag,
      };
    }
  }

  return null;
}

function parseBilibiliUrl(parsed: URL, originalUrl: string): BilibiliPreviewTarget | null {
  const host = parsed.hostname.toLowerCase();

  // Support Bilibili embedded player iframe URLs: player.bilibili.com/player.html?bvid=...&aid=...
  if (host === 'player.bilibili.com') {
    const bvid = parsed.searchParams.get('bvid');
    if (bvid && BILIBILI_BVID_RE.test(bvid)) {
      return {
        kind: 'bilibili',
        key: `bilibili:${bvid}`,
        url: `https://www.bilibili.com/video/${bvid}`,
        bvid,
      };
    }
    const aid = parsed.searchParams.get('aid');
    if (aid && /^\d+$/.test(aid)) {
      return {
        kind: 'bilibili',
        key: `bilibili:av${aid}`,
        url: `https://www.bilibili.com/video/av${aid}`,
        aid,
      };
    }
    return null;
  }

  if (
    host !== 'bilibili.com' &&
    host !== 'www.bilibili.com' &&
    host !== 'm.bilibili.com'
  ) {
    return null;
  }

  const segments = parsed.pathname.split('/').filter(Boolean);
  if (segments[0] !== 'video' || !segments[1]) return null;
  const videoSeg = segments[1];
  if (BILIBILI_BVID_RE.test(videoSeg)) {
    return {
      kind: 'bilibili',
      key: `bilibili:${videoSeg}`,
      url: originalUrl,
      bvid: videoSeg,
    };
  }

  const avMatch = videoSeg.match(BILIBILI_AV_RE);
  if (avMatch) {
    const aid = avMatch[1];
    return {
      kind: 'bilibili',
      key: `bilibili:av${aid}`,
      url: originalUrl,
      aid,
    };
  }

  return null;
}

function parseAppStoreUrl(parsed: URL, originalUrl: string): AppStorePreviewTarget | null {
  const host = parsed.hostname.toLowerCase();
  if (host !== 'apps.apple.com' && host !== 'itunes.apple.com') return null;

  const segments = parsed.pathname.split('/').filter(Boolean);
  let trackId: string | null = null;
  for (let idx = segments.length - 1; idx >= 0; idx -= 1) {
    const match = segments[idx].match(/^id(\d+)$/i);
    if (match) {
      trackId = match[1];
      break;
    }
  }
  if (!trackId) return null;

  const first = segments[0];
  const country =
    first && COUNTRY_CODE_RE.test(first) && first.toLowerCase() !== 'id'
      ? first.toLowerCase()
      : 'cn';

  return {
    kind: 'appstore',
    key: `appstore:${trackId}`,
    url: originalUrl,
    trackId,
    country,
  };
}

export function parseLinkPreviewUrl(
  rawUrl: string,
  options?: { currentTopicId?: number },
): ParsedLinkPreview | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  // 1. V2EX internal links (topic & node) via shared parseV2exInternalLink
  const v2ex = parseV2exInternalLink(trimmed);
  if (v2ex) {
    if (v2ex.type === 'topic') {
      const topicId = Number(v2ex.topicId);
      if (!Number.isSafeInteger(topicId) || topicId <= 0) return null;
      if (options?.currentTopicId && topicId === options.currentTopicId) {
        return null;
      }
      const canonicalUrl = trimmed.startsWith('/')
        ? `https://www.v2ex.com${trimmed}`
        : trimmed;
      return {
        kind: 'v2ex_topic',
        key: `v2ex_topic:${topicId}`,
        url: canonicalUrl,
        topicId,
        ...(v2ex.replyId !== undefined ? { replyId: v2ex.replyId } : {}),
        ...(v2ex.page !== undefined ? { page: v2ex.page } : {}),
      };
    }
    if (v2ex.type === 'node') {
      const canonicalUrl = trimmed.startsWith('/')
        ? `https://www.v2ex.com${trimmed}`
        : trimmed;
      return {
        kind: 'v2ex_node',
        key: `v2ex_node:${v2ex.name.toLowerCase()}`,
        url: canonicalUrl,
        nodeName: v2ex.name,
      };
    }
    return null;
  }

  const parsed = safeParseUrl(trimmed);
  if (!parsed) return null;

  return (
    parseYouTubeUrl(parsed, trimmed) ??
    parseTwitterUrl(parsed, trimmed) ??
    parseGitHubUrl(parsed, trimmed) ??
    parseBilibiliUrl(parsed, trimmed) ??
    parseAppStoreUrl(parsed, trimmed)
  );
}

const MAX_LINK_PREVIEW_CACHE_SIZE = 1000;
const extractLinkPreviewsCache = new Map<string, readonly ParsedLinkPreview[]>();

function getCachedLinkPreviews(key: string): readonly ParsedLinkPreview[] | undefined {
  const cached = extractLinkPreviewsCache.get(key);
  if (cached === undefined) return undefined;
  extractLinkPreviewsCache.delete(key);
  extractLinkPreviewsCache.set(key, cached);
  return cached;
}

function setCachedLinkPreviews(key: string, value: readonly ParsedLinkPreview[]): void {
  if (extractLinkPreviewsCache.has(key)) {
    extractLinkPreviewsCache.delete(key);
  } else if (extractLinkPreviewsCache.size >= MAX_LINK_PREVIEW_CACHE_SIZE) {
    const oldestKey = extractLinkPreviewsCache.keys().next().value;
    if (oldestKey !== undefined) {
      extractLinkPreviewsCache.delete(oldestKey);
    }
  }
  extractLinkPreviewsCache.set(key, value);
}

/**
 * Extract deduplicated, supported link preview targets from prepared markdown.
 * Short-circuits immediately for plain text without link signals, skips code blocks
 * and inline code, ignores markdown images, and caps output at maxCount (default 3).
 */
export function extractLinkPreviews(
  markdown: string,
  options?: ExtractLinkPreviewsOptions,
): readonly ParsedLinkPreview[] {
  if (!hasPotentialPreviewLink(markdown)) {
    return EMPTY_LINKS;
  }

  const maxCount = Math.max(0, options?.maxCount ?? MAX_LINK_PREVIEWS);
  if (maxCount === 0) return EMPTY_LINKS;

  const cacheKey = `${maxCount}\0${options?.currentTopicId ?? ''}\0${markdown}`;
  const cached = getCachedLinkPreviews(cacheKey);
  if (cached !== undefined) {
    return cached;
  }

  const cleaned = stripCodeFromMarkdown(markdown);
  if (!hasPotentialPreviewLink(cleaned)) {
    setCachedLinkPreviews(cacheKey, EMPTY_LINKS);
    return EMPTY_LINKS;
  }

  const rawUrls = extractRawUrlsFromMarkdown(cleaned);
  if (rawUrls.length === 0) {
    setCachedLinkPreviews(cacheKey, EMPTY_LINKS);
    return EMPTY_LINKS;
  }

  const seenKeys = new Set<string>();
  const results: ParsedLinkPreview[] = [];

  for (const rawUrl of rawUrls) {
    const target = parseLinkPreviewUrl(rawUrl, options);
    if (!target || seenKeys.has(target.key)) continue;
    seenKeys.add(target.key);
    results.push(target);
    if (results.length >= maxCount) break;
  }

  const frozen = results.length > 0 ? Object.freeze(results) : EMPTY_LINKS;
  setCachedLinkPreviews(cacheKey, frozen);
  return frozen;
}
