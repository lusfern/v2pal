import type { QueryClient } from '@tanstack/react-query';

import { stripHtml } from '@/api/parsers';
import { activeProxy } from '@/api/proxy';
import { v2exKeys } from '@/api/queryKeys';
import type { NodeSummary, TopicSummary } from '@/api/types';
import { v1 } from '@/api/v1';
import type {
  AppStorePreviewTarget,
  BilibiliPreviewTarget,
  GitHubPreviewTarget,
  ParsedLinkPreview,
  TwitterPreviewTarget,
  YouTubePreviewTarget,
} from '@/components/rich-content/link-preview/parser';
import { parseBilibiliPlaybackParams } from '@/components/rich-content/link-preview/videoEmbed';
import { normalizeAvatarUrl } from '@/utils/format';

export interface YouTubePreviewData {
  title?: string;
  authorName?: string;
  thumbnailUrl: string;
}

export interface TwitterPhoto {
  url: string;
  width?: number;
  height?: number;
}

export interface TwitterVideo {
  url: string;
  thumbnailUrl?: string;
  width?: number;
  height?: number;
  durationSec?: number;
  isGif?: boolean;
}

export interface TwitterQuotePreview {
  authorName: string;
  screenName: string;
  text: string;
  thumbnailUrl?: string;
}

export interface TwitterPreviewData {
  authorName: string;
  screenName: string;
  avatarUrl?: string;
  text: string;
  photos: TwitterPhoto[];
  videos: TwitterVideo[];
  quote?: TwitterQuotePreview;
  likes?: number;
  retweets?: number;
  replies?: number;
}

export type GitHubPreviewData =
  | {
      subType: 'repo';
      fullName: string;
      ownerAvatar?: string;
      description?: string;
      language?: string;
      stars: number;
      forks: number;
      license?: string;
    }
  | {
      subType: 'issue' | 'pr';
      fullName: string;
      number: number;
      title: string;
      state: 'open' | 'closed' | 'merged' | 'draft';
      authorLogin?: string;
      authorAvatar?: string;
      comments: number;
    }
  | {
      subType: 'release';
      fullName: string;
      tag: string;
      name: string;
      body?: string;
      authorAvatar?: string;
      prerelease?: boolean;
    };

export interface BilibiliPreviewData {
  bvid?: string;
  aid?: number;
  cid?: number;
  title: string;
  coverUrl: string;
  authorName: string;
  authorAvatar?: string;
  durationSec: number;
  views?: number;
  danmaku?: number;
}

export interface AppStorePreviewData {
  trackId: string;
  name: string;
  developer: string;
  genre?: string;
  iconUrl?: string;
  rating?: number;
  ratingCount?: number;
  priceText: string;
}

export type LinkPreviewDataMap = {
  v2ex_topic: TopicSummary | null;
  v2ex_node: NodeSummary | null;
  youtube: YouTubePreviewData;
  twitter: TwitterPreviewData | null;
  github: GitHubPreviewData | null;
  bilibili: BilibiliPreviewData | null;
  appstore: AppStorePreviewData | null;
};

export const GITHUB_LANGUAGE_COLORS: Record<string, string> = {
  TypeScript: '#3178c6',
  JavaScript: '#f1e05a',
  Python: '#3572A5',
  Swift: '#F05138',
  Rust: '#dea584',
  Go: '#00ADD8',
  Java: '#b07219',
  Kotlin: '#A97BFF',
  C: '#555555',
  'C++': '#f34b7d',
  'C#': '#178600',
  Ruby: '#701516',
  PHP: '#4F5D95',
  Dart: '#00B4AB',
  Shell: '#89e051',
  HTML: '#e34c26',
  CSS: '#563d7c',
  Vue: '#41b883',
  Svelte: '#ff3e00',
  'Objective-C': '#438eff',
  Zig: '#ec915c',
  Elixir: '#6e4a7e',
  Scala: '#c22d40',
  Lua: '#000080',
  SQL: '#e38c00',
  Dockerfile: '#384d54',
};

export function formatVideoDuration(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) return '';
  const sec = Math.floor(totalSeconds);
  const hours = Math.floor(sec / 3600);
  const minutes = Math.floor((sec % 3600) / 60);
  const seconds = sec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${minutes}:${pad(seconds)}`;
}

function normalizeHttpsUrl(url?: string | null): string | undefined {
  if (!url) return undefined;
  const trimmed = url.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith('//')) return `https:${trimmed}`;
  if (trimmed.startsWith('http://')) return `https://${trimmed.slice(7)}`;
  return trimmed;
}

class LinkPreviewTransientError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LinkPreviewTransientError';
  }
}

function createAbortError(): Error {
  const err = new Error('Link preview request aborted');
  err.name = 'AbortError';
  return err;
}

let githubRateLimitedUntil = 0;

export function resetGitHubPreviewRateLimitForTest(): void {
  githubRateLimitedUntil = 0;
}

interface JsonFetchResult<T> {
  status: number;
  data: T | null;
  transientError: boolean;
  rateLimitResetMs?: number;
}

async function fetchJsonWithTimeout<T>(
  url: string,
  options?: { headers?: Record<string, string>; signal?: AbortSignal; timeoutMs?: number },
): Promise<JsonFetchResult<T>> {
  const timeoutMs = options?.timeoutMs ?? 8000;
  const controller = new AbortController();
  const externalSignal = options?.signal;

  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      throw createAbortError();
    }
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }

  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  try {
    const proxy = activeProxy();
    if (proxy) {
      const proxied = proxy.request({
        url,
        method: 'GET',
        headers: {
          Accept: 'application/json',
          ...options?.headers,
        },
        withCredentials: false,
        signal: controller.signal,
        timeoutMs,
        allowAnyHost: true,
      });
      if (proxied) {
        const res = await proxied;
        const resetHeader = res.headers['x-ratelimit-reset'];
        const resetSec = resetHeader ? Number.parseInt(resetHeader, 10) : Number.NaN;
        const rateLimitResetMs =
          Number.isFinite(resetSec) && resetSec > 0 ? resetSec * 1000 : undefined;

        if (res.status < 200 || res.status >= 300) {
          return {
            status: res.status,
            data: null,
            transientError: res.status >= 500 || res.status === 408 || res.status === 429,
            rateLimitResetMs,
          };
        }
        const data = JSON.parse(res.data) as T;
        return { status: res.status, data, transientError: false, rateLimitResetMs };
      }
    }

    const res = await fetch(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        ...options?.headers,
      },
      signal: controller.signal,
    });
    const resetHeader = res.headers?.get?.('x-ratelimit-reset');
    const resetSec = resetHeader ? Number.parseInt(resetHeader, 10) : Number.NaN;
    const rateLimitResetMs =
      Number.isFinite(resetSec) && resetSec > 0 ? resetSec * 1000 : undefined;

    if (!res.ok) {
      return {
        status: res.status,
        data: null,
        transientError: res.status >= 500 || res.status === 408 || res.status === 429,
        rateLimitResetMs,
      };
    }
    const data = (await res.json()) as T;
    return { status: res.status, data, transientError: false, rateLimitResetMs };
  } catch (err) {
    if (externalSignal?.aborted) {
      throw createAbortError();
    }
    if (timedOut) {
      return { status: 0, data: null, transientError: true };
    }
    if (err instanceof Error && err.name === 'AbortError') {
      throw err;
    }
    return { status: 0, data: null, transientError: true };
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

export function findCachedV2exTopic(
  queryClient: QueryClient,
  topicId: number,
): TopicSummary | undefined {
  // 1. Check topic detail / preview queries
  const topicEntries = queryClient.getQueriesData<TopicSummary>({ queryKey: v2exKeys.topics() });
  for (const [, data] of topicEntries) {
    if (data && typeof data === 'object' && 'id' in data && data.id === topicId && data.title) {
      return data;
    }
  }

  // 2. Check feed lists (array or infinite query pages)
  const feedEntries = queryClient.getQueriesData<unknown>({ queryKey: v2exKeys.feeds() });
  for (const [, data] of feedEntries) {
    if (!data) continue;
    if (Array.isArray(data)) {
      const hit = data.find(
        (item): item is TopicSummary =>
          Boolean(item) && typeof item === 'object' && (item as TopicSummary).id === topicId,
      );
      if (hit?.title) return hit;
    } else if (typeof data === 'object' && 'pages' in data && Array.isArray((data as { pages: unknown[] }).pages)) {
      for (const page of (data as { pages: { items?: TopicSummary[] }[] }).pages) {
        const hit = page?.items?.find((item) => item.id === topicId);
        if (hit?.title) return hit;
      }
    }
  }

  return undefined;
}

export function findCachedV2exNode(
  queryClient: QueryClient,
  nodeName: string,
): NodeSummary | undefined {
  const lower = nodeName.toLowerCase();
  const allNodes = queryClient.getQueryData<NodeSummary[]>(v2exKeys.allNodes());
  if (Array.isArray(allNodes)) {
    const hit = allNodes.find((n) => n.name.toLowerCase() === lower);
    if (hit) return hit;
  }

  const nodeEntries = queryClient.getQueriesData<NodeSummary>({ queryKey: v2exKeys.node(nodeName) });
  for (const [, data] of nodeEntries) {
    if (data && typeof data === 'object' && 'name' in data && data.title) {
      return data;
    }
  }

  return undefined;
}

export function getYouTubeThumbnailUrl(videoId: string): string {
  return `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
}

async function fetchYouTubePreview(
  target: YouTubePreviewTarget,
  signal?: AbortSignal,
): Promise<YouTubePreviewData> {
  const thumbnailUrl = getYouTubeThumbnailUrl(target.videoId);
  const watchUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(target.videoId)}`;
  const res = await fetchJsonWithTimeout<{
    title?: string;
    author_name?: string;
    thumbnail_url?: string;
  }>(`https://www.youtube.com/oembed?url=${encodeURIComponent(watchUrl)}&format=json`, {
    signal,
  });

  if (res.transientError) {
    throw new LinkPreviewTransientError('YouTube oEmbed fetch failed transiently');
  }

  return {
    title: res.data?.title?.trim() || undefined,
    authorName: res.data?.author_name?.trim() || undefined,
    thumbnailUrl,
  };
}

interface FxTwitterMediaVideo {
  url?: string;
  thumbnail_url?: string;
  width?: number;
  height?: number;
  duration?: number;
  type?: string;
}

interface FxTwitterTweet {
  text?: string;
  likes?: number;
  retweets?: number;
  replies?: number;
  author?: {
    name?: string;
    screen_name?: string;
    avatar_url?: string;
  };
  media?: {
    photos?: {
      url?: string;
      width?: number;
      height?: number;
    }[];
    videos?: FxTwitterMediaVideo[];
  };
  quote?: FxTwitterTweet;
  article?: {
    title?: string;
    preview_text?: string;
  };
}

interface FxTwitterResponse {
  code?: number;
  tweet?: FxTwitterTweet;
}

interface TwitterOEmbedResponse {
  author_name?: string;
  author_url?: string;
  html?: string;
}

async function fetchTwitterPreview(
  target: TwitterPreviewTarget,
  signal?: AbortSignal,
): Promise<TwitterPreviewData | null> {
  const fxUrl = `https://api.fxtwitter.com/${encodeURIComponent(target.username)}/status/${encodeURIComponent(target.tweetId)}`;
  const fx = await fetchJsonWithTimeout<FxTwitterResponse>(fxUrl, {
    headers: {
      'User-Agent': 'V2Pal/1.0 (https://www.v2ex.com)',
    },
    signal,
  });
  const tweet = fx.data?.tweet;

  if (
    tweet &&
    (tweet.text ||
      tweet.media?.photos?.length ||
      tweet.media?.videos?.length ||
      tweet.quote ||
      tweet.article?.title)
  ) {
    const photos: TwitterPhoto[] = (tweet.media?.photos ?? [])
      .filter((p): p is { url: string; width?: number; height?: number } => Boolean(p?.url))
      .slice(0, 4)
      .map((p) => ({
        url: normalizeHttpsUrl(p.url) ?? p.url,
        width: p.width,
        height: p.height,
      }));

    const videos: TwitterVideo[] = (tweet.media?.videos ?? [])
      .filter((v): v is FxTwitterMediaVideo & { url: string } => Boolean(v?.url))
      .slice(0, 2)
      .map((v) => ({
        url: normalizeHttpsUrl(v.url) ?? v.url,
        thumbnailUrl: normalizeHttpsUrl(v.thumbnail_url),
        width: v.width,
        height: v.height,
        durationSec: typeof v.duration === 'number' ? v.duration : undefined,
        isGif: v.type === 'gif',
      }));

    const quoteTweet = tweet.quote;
    const quote: TwitterQuotePreview | undefined = quoteTweet
      ? {
          authorName: quoteTweet.author?.name?.trim() || quoteTweet.author?.screen_name || 'X',
          screenName: quoteTweet.author?.screen_name?.trim() || '',
          text: (quoteTweet.text || quoteTweet.article?.title || '').trim(),
          thumbnailUrl: normalizeHttpsUrl(
            quoteTweet.media?.photos?.[0]?.url || quoteTweet.media?.videos?.[0]?.thumbnail_url,
          ),
        }
      : undefined;

    const mainText = (
      tweet.text?.trim() ||
      [tweet.article?.title?.trim(), tweet.article?.preview_text?.trim()].filter(Boolean).join('\n')
    ).trim();

    return {
      authorName: tweet.author?.name?.trim() || target.username,
      screenName: tweet.author?.screen_name?.trim() || target.username,
      avatarUrl: normalizeHttpsUrl(tweet.author?.avatar_url),
      text: mainText,
      photos,
      videos,
      quote,
      likes: typeof tweet.likes === 'number' ? tweet.likes : undefined,
      retweets: typeof tweet.retweets === 'number' ? tweet.retweets : undefined,
      replies: typeof tweet.replies === 'number' ? tweet.replies : undefined,
    };
  }

  // Fallback to publish.twitter.com/oembed
  if (signal?.aborted) {
    throw createAbortError();
  }
  const canonicalUrl = `https://twitter.com/${encodeURIComponent(target.username)}/status/${encodeURIComponent(target.tweetId)}`;
  const oembed = await fetchJsonWithTimeout<TwitterOEmbedResponse>(
    `https://publish.twitter.com/oembed?url=${encodeURIComponent(canonicalUrl)}&omit_script=true`,
    { signal },
  );

  if (!oembed.data?.html) {
    if (fx.transientError || oembed.transientError) {
      throw new LinkPreviewTransientError('Twitter preview fetch failed transiently');
    }
    return null;
  }
  const text = stripHtml(oembed.data.html).replace(/\s+/g, ' ').trim();
  if (!text) return null;

  return {
    authorName: oembed.data.author_name?.trim() || target.username,
    screenName: target.username,
    text,
    photos: [],
    videos: [],
  };
}

interface GitHubRepoApi {
  full_name?: string;
  description?: string | null;
  language?: string | null;
  stargazers_count?: number;
  forks_count?: number;
  owner?: { avatar_url?: string };
  license?: { spdx_id?: string | null; name?: string | null } | null;
}

interface GitHubIssueApi {
  number?: number;
  title?: string;
  state?: string;
  draft?: boolean;
  merged?: boolean;
  merged_at?: string | null;
  comments?: number;
  user?: { login?: string; avatar_url?: string };
}

interface GitHubReleaseApi {
  tag_name?: string;
  name?: string | null;
  body?: string | null;
  prerelease?: boolean;
  author?: { avatar_url?: string };
}

function recordGitHubRateLimit(resetMs?: number): void {
  const now = Date.now();
  const defaultUntil = now + 5 * 60 * 1000;
  const maxUntil = now + 15 * 60 * 1000;
  githubRateLimitedUntil =
    resetMs && resetMs > now ? Math.min(resetMs, maxUntil) : defaultUntil;
}

async function fetchGitHubPreview(
  target: GitHubPreviewTarget,
  signal?: AbortSignal,
): Promise<GitHubPreviewData | null> {
  if (Date.now() < githubRateLimitedUntil) {
    throw new LinkPreviewTransientError('GitHub API rate limited');
  }
  const headers = { Accept: 'application/vnd.github+json' };
  const base = `https://api.github.com/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}`;

  if (target.subType === 'repo') {
    const res = await fetchJsonWithTimeout<GitHubRepoApi>(base, { headers, signal });
    if (res.status === 403 || res.status === 429) {
      recordGitHubRateLimit(res.rateLimitResetMs);
      throw new LinkPreviewTransientError(`GitHub API HTTP ${res.status}`);
    }
    if (res.transientError) {
      throw new LinkPreviewTransientError('GitHub repo preview fetch failed transiently');
    }
    if (!res.data?.full_name) {
      return null;
    }
    const license =
      res.data.license?.spdx_id && res.data.license.spdx_id !== 'NOASSERTION'
        ? res.data.license.spdx_id
        : undefined;
    return {
      subType: 'repo',
      fullName: res.data.full_name,
      ownerAvatar: normalizeHttpsUrl(res.data.owner?.avatar_url),
      description: res.data.description?.trim() || undefined,
      language: res.data.language?.trim() || undefined,
      stars: res.data.stargazers_count ?? 0,
      forks: res.data.forks_count ?? 0,
      license,
    };
  }

  if (target.subType === 'issue' || target.subType === 'pr') {
    const endpoint =
      target.subType === 'pr'
        ? `${base}/pulls/${target.number}`
        : `${base}/issues/${target.number}`;
    const res = await fetchJsonWithTimeout<GitHubIssueApi>(endpoint, { headers, signal });
    if (res.status === 403 || res.status === 429) {
      recordGitHubRateLimit(res.rateLimitResetMs);
      throw new LinkPreviewTransientError(`GitHub API HTTP ${res.status}`);
    }
    if (res.transientError) {
      throw new LinkPreviewTransientError('GitHub issue preview fetch failed transiently');
    }
    if (!res.data?.title) {
      return null;
    }
    let state: 'open' | 'closed' | 'merged' | 'draft' =
      res.data.state === 'closed' ? 'closed' : 'open';
    if (target.subType === 'pr') {
      if (res.data.merged || res.data.merged_at) {
        state = 'merged';
      } else if (res.data.draft) {
        state = 'draft';
      }
    }
    return {
      subType: target.subType,
      fullName: `${target.owner}/${target.repo}`,
      number: res.data.number ?? target.number ?? 0,
      title: res.data.title.trim(),
      state,
      authorLogin: res.data.user?.login,
      authorAvatar: normalizeHttpsUrl(res.data.user?.avatar_url),
      comments: res.data.comments ?? 0,
    };
  }

  // Release
  const res = await fetchJsonWithTimeout<GitHubReleaseApi>(
    `${base}/releases/tags/${encodeURIComponent(target.tag ?? '')}`,
    { headers, signal },
  );
  if (res.status === 403 || res.status === 429) {
    recordGitHubRateLimit(res.rateLimitResetMs);
    throw new LinkPreviewTransientError(`GitHub API HTTP ${res.status}`);
  }
  if (res.transientError) {
    throw new LinkPreviewTransientError('GitHub release preview fetch failed transiently');
  }
  if (!res.data?.tag_name) {
    return null;
  }
  return {
    subType: 'release',
    fullName: `${target.owner}/${target.repo}`,
    tag: res.data.tag_name,
    name: res.data.name?.trim() || res.data.tag_name,
    body: res.data.body?.replace(/\s+/g, ' ').trim() || undefined,
    authorAvatar: normalizeHttpsUrl(res.data.author?.avatar_url),
    prerelease: Boolean(res.data.prerelease),
  };
}

interface BilibiliViewResponse {
  code?: number;
  data?: {
    bvid?: string;
    aid?: number;
    cid?: number;
    pages?: {
      page?: number;
      cid?: number;
    }[];
    title?: string;
    pic?: string;
    duration?: number;
    owner?: {
      name?: string;
      face?: string;
    };
    stat?: {
      view?: number;
      danmaku?: number;
    };
  };
}

async function fetchBilibiliPreview(
  target: BilibiliPreviewTarget,
  signal?: AbortSignal,
): Promise<BilibiliPreviewData | null> {
  const query = target.bvid
    ? `bvid=${encodeURIComponent(target.bvid)}`
    : target.aid
      ? `aid=${encodeURIComponent(target.aid)}`
      : null;
  if (!query) return null;

  const res = await fetchJsonWithTimeout<BilibiliViewResponse>(
    `https://api.bilibili.com/x/web-interface/view?${query}`,
    {
      headers: {
        Referer: 'https://www.bilibili.com',
      },
      signal,
    },
  );

  if (res.transientError) {
    throw new LinkPreviewTransientError('Bilibili preview fetch failed transiently');
  }
  const d = res.data?.code === 0 ? res.data.data : undefined;
  if (!d?.title || !d.pic) return null;

  const { page } = parseBilibiliPlaybackParams(target.url);
  let resolvedCid: number | undefined;
  if (page > 1 && Array.isArray(d.pages)) {
    const matched = d.pages.find((entry) => entry?.page === page);
    if (typeof matched?.cid === 'number' && matched.cid > 0) {
      resolvedCid = matched.cid;
    }
  } else if (typeof d.cid === 'number' && d.cid > 0) {
    resolvedCid = d.cid;
  }

  return {
    bvid: d.bvid || target.bvid,
    aid: typeof d.aid === 'number' ? d.aid : target.aid ? Number(target.aid) : undefined,
    cid: resolvedCid,
    title: d.title.trim(),
    coverUrl: normalizeHttpsUrl(d.pic) ?? d.pic,
    authorName: d.owner?.name?.trim() || 'UP 主',
    authorAvatar: normalizeHttpsUrl(d.owner?.face),
    durationSec: typeof d.duration === 'number' ? d.duration : 0,
    views: typeof d.stat?.view === 'number' ? d.stat.view : undefined,
    danmaku: typeof d.stat?.danmaku === 'number' ? d.stat.danmaku : undefined,
  };
}

interface ItunesLookupResponse {
  resultCount?: number;
  results?: {
    trackId?: number;
    trackName?: string;
    artistName?: string;
    primaryGenreName?: string;
    artworkUrl100?: string;
    artworkUrl512?: string;
    averageUserRating?: number;
    userRatingCount?: number;
    formattedPrice?: string;
    price?: number;
  }[];
}

async function fetchAppStorePreview(
  target: AppStorePreviewTarget,
  signal?: AbortSignal,
): Promise<AppStorePreviewData | null> {
  const lookup = async (country: string) =>
    fetchJsonWithTimeout<ItunesLookupResponse>(
      `https://itunes.apple.com/lookup?id=${encodeURIComponent(target.trackId)}&country=${encodeURIComponent(country)}`,
      { signal },
    );

  let res = await lookup(target.country || 'cn');
  let app = res.data?.results?.[0];
  let hadTransientError = res.transientError;

  // Fallback to US storefront if not found in CN
  if (!app && !res.transientError && (target.country || 'cn') === 'cn') {
    if (signal?.aborted) {
      throw createAbortError();
    }
    res = await lookup('us');
    app = res.data?.results?.[0];
    hadTransientError = hadTransientError || res.transientError;
  }

  if (!app?.trackName) {
    if (hadTransientError) {
      throw new LinkPreviewTransientError('App Store preview fetch failed transiently');
    }
    return null;
  }

  const priceText =
    app.price === 0
      ? '免费'
      : app.formattedPrice?.trim() || (typeof app.price === 'number' ? `$${app.price}` : '获取');

  return {
    trackId: String(app.trackId ?? target.trackId),
    name: app.trackName.trim(),
    developer: app.artistName?.trim() || 'App Store',
    genre: app.primaryGenreName?.trim() || undefined,
    iconUrl: normalizeHttpsUrl(app.artworkUrl100 || app.artworkUrl512),
    rating:
      typeof app.averageUserRating === 'number' && app.averageUserRating > 0
        ? app.averageUserRating
        : undefined,
    ratingCount: typeof app.userRatingCount === 'number' ? app.userRatingCount : undefined,
    priceText,
  };
}

export async function fetchLinkPreviewData<T extends ParsedLinkPreview>(
  target: T,
  queryClient: QueryClient,
  signal?: AbortSignal,
): Promise<LinkPreviewDataMap[T['kind']]> {
  switch (target.kind) {
    case 'v2ex_topic': {
      const cached = findCachedV2exTopic(queryClient, target.topicId);
      if (cached) return cached as LinkPreviewDataMap[T['kind']];
      if (signal?.aborted) throw createAbortError();
      try {
        const topic = await v1.topics.get(target.topicId, { timeoutMs: 8000 });
        return {
          ...topic,
          member: topic.member
            ? { ...topic.member, avatar: normalizeAvatarUrl(topic.member.avatar) }
            : undefined,
        } as LinkPreviewDataMap[T['kind']];
      } catch (err) {
        const status =
          typeof (err as { status?: unknown })?.status === 'number'
            ? (err as { status: number }).status
            : undefined;
        if (status === 404 || status === 410) {
          return null as LinkPreviewDataMap[T['kind']];
        }
        throw err;
      }
    }
    case 'v2ex_node': {
      const cached = findCachedV2exNode(queryClient, target.nodeName);
      if (cached) return cached as LinkPreviewDataMap[T['kind']];
      if (signal?.aborted) throw createAbortError();
      try {
        const node = await v1.nodes.get(target.nodeName, { timeoutMs: 8000 });
        return {
          ...node,
          avatar: normalizeAvatarUrl(node.avatar),
        } as LinkPreviewDataMap[T['kind']];
      } catch (err) {
        const status =
          typeof (err as { status?: unknown })?.status === 'number'
            ? (err as { status: number }).status
            : undefined;
        if (status === 404 || status === 410) {
          return null as LinkPreviewDataMap[T['kind']];
        }
        throw err;
      }
    }
    case 'youtube':
      return (await fetchYouTubePreview(target, signal)) as LinkPreviewDataMap[T['kind']];
    case 'twitter':
      return (await fetchTwitterPreview(target, signal)) as LinkPreviewDataMap[T['kind']];
    case 'github':
      return (await fetchGitHubPreview(target, signal)) as LinkPreviewDataMap[T['kind']];
    case 'bilibili':
      return (await fetchBilibiliPreview(target, signal)) as LinkPreviewDataMap[T['kind']];
    case 'appstore':
      return (await fetchAppStorePreview(target, signal)) as LinkPreviewDataMap[T['kind']];
  }
}
