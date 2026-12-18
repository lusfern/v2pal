import { Platform } from 'react-native';

import { V2exApiError } from '@/api/client';
import {
  V2PAL_API_HOST,
  WEEKLY_HOT_DEFAULT_LIMIT,
  WEEKLY_HOT_MAX_LIMIT,
  WEEKLY_HOT_MAX_PAGE,
} from '@/api/config';
import { parseContentLength, startRequestDebugLog } from '@/api/requestDebugLogger';
import type { WeeklyHotTopic, WeeklyHotTopicsPage } from '@/api/types';
import { normalizeAvatarUrl } from '@/utils/format';

const REQUEST_TIMEOUT_MS = 12_000;
const NO_STORE_HEADERS = {
  'Cache-Control': 'no-cache, no-store, max-age=0',
  Pragma: 'no-cache',
} as const;

interface WeeklyHotTopicRaw {
  rank?: number;
  id: number;
  title: string;
  status?: string | null;
  image_url?: string | null;
  thumbhash?: string | null;
  content?: string | null;
  url?: string | null;
  node?: {
    name: string;
    title?: string | null;
  } | null;
  author?: string | null;
  avatar?: string | null;
  topic_created_at?: string | null;
  replies?: number | null;
  first_hot_at?: string | null;
  last_hot_at?: string | null;
}

interface WeeklyHotTopicsResponseRaw {
  period?: string;
  window_days?: number;
  sort?: string;
  since?: string;
  until?: string;
  page?: number;
  limit?: number;
  has_more?: boolean;
  next_page?: number | null;
  topics?: WeeklyHotTopicRaw[];
}

function parseIsoTimestampSeconds(value?: string | null): number | undefined {
  if (!value) return undefined;
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return undefined;
  return Math.floor(ms / 1000);
}

function resolveImageUrl(rawUrl?: string | null, status?: string | null): string | undefined {
  if (status && status !== 'ready') return undefined;
  const trimmed = rawUrl?.trim();
  if (!trimmed) return undefined;
  const protocolOk =
    Platform.OS === 'ios' ? /^https:\/\//i.test(trimmed) : /^https?:\/\//i.test(trimmed);
  return protocolOk ? trimmed : undefined;
}

function resolveThumbhash(rawThumbhash?: string | null, imageUrl?: string): string | undefined {
  if (!imageUrl) return undefined;
  const trimmed = rawThumbhash?.trim();
  if (!trimmed || trimmed.length > 256) return undefined;
  return trimmed;
}

function mapWeeklyErrorMessage(errorCode?: string): string | undefined {
  if (errorCode === 'invalid_page') return '分页参数无效';
  if (errorCode === 'invalid_limit') return '每页条数参数无效';
  return undefined;
}

export function clampWeeklyHotPage(page: number): number {
  const truncated = Number.isFinite(page) ? Math.trunc(page) : 1;
  return Math.min(WEEKLY_HOT_MAX_PAGE, Math.max(1, truncated));
}

export function clampWeeklyHotLimit(limit: number): number {
  const truncated = Number.isFinite(limit) ? Math.trunc(limit) : WEEKLY_HOT_DEFAULT_LIMIT;
  return Math.min(WEEKLY_HOT_MAX_LIMIT, Math.max(1, truncated));
}

function normalizeWeeklyHotTopic(
  raw: WeeklyHotTopicRaw,
  index: number,
  page: number,
  limit: number,
): WeeklyHotTopic {
  const fallbackRank = (page - 1) * limit + index + 1;
  const rank =
    typeof raw.rank === 'number' && Number.isFinite(raw.rank) && raw.rank > 0
      ? raw.rank
      : fallbackRank;
  const created = parseIsoTimestampSeconds(raw.topic_created_at) ?? 0;

  const imageUrl = resolveImageUrl(raw.image_url, raw.status);
  const thumbhash = resolveThumbhash(raw.thumbhash, imageUrl);

  return {
    id: raw.id,
    rank,
    title: raw.title,
    content: raw.content?.trim() || undefined,
    url: raw.url || `https://www.v2ex.com/t/${raw.id}`,
    replies: typeof raw.replies === 'number' && Number.isFinite(raw.replies) ? raw.replies : 0,
    created,
    member: raw.author
      ? {
          username: raw.author,
          avatar: normalizeAvatarUrl(raw.avatar),
        }
      : undefined,
    node: raw.node?.name
      ? {
          name: raw.node.name,
          title: raw.node.title || raw.node.name,
        }
      : undefined,
    imageUrl,
    imageStatus: raw.status ?? undefined,
    ...(thumbhash ? { thumbhash } : {}),
    firstHotAt: parseIsoTimestampSeconds(raw.first_hot_at),
    lastHotAt: parseIsoTimestampSeconds(raw.last_hot_at),
  };
}

export const v2pal = {
  hot: {
    /** GET /api/hot/random?page=:page&limit=:limit */
    async weekly(page = 1, limit = WEEKLY_HOT_DEFAULT_LIMIT): Promise<WeeklyHotTopicsPage> {
      if (!V2PAL_API_HOST) {
        throw new V2exApiError('未配置热议服务地址', 0, 'API_ERROR');
      }

      const safePage = clampWeeklyHotPage(page);
      const safeLimit = clampWeeklyHotLimit(limit);
      const url = `${V2PAL_API_HOST}/api/hot/random?page=${safePage}&limit=${safeLimit}`;

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
      const reqLog = startRequestDebugLog('V2PAL', 'GET', url);

      let res: Response;
      try {
        res = await fetch(url, {
          method: 'GET',
          credentials: 'omit',
          headers: {
            Accept: 'application/json',
            ...NO_STORE_HEADERS,
          },
          signal: controller.signal,
        });
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') {
          const timeoutErr = new V2exApiError(
            `请求超时（${Math.round(REQUEST_TIMEOUT_MS / 1000)}s），请检查网络连接后重试`,
            0,
            'NETWORK_ERROR',
          );
          reqLog?.fail(timeoutErr);
          throw timeoutErr;
        }
        reqLog?.fail(err);
        throw new V2exApiError(
          err instanceof Error ? `网络请求失败：${err.message}` : '网络请求失败，请检查网络连接',
          0,
          'NETWORK_ERROR',
        );
      } finally {
        clearTimeout(timer);
      }

      const headerBytes = parseContentLength(res.headers);

      if (!res.ok) {
        let message = `热议接口请求失败 (${res.status})`;
        try {
          const errJson = (await res.json()) as { error?: string; message?: string };
          message =
            mapWeeklyErrorMessage(errJson?.error) || errJson?.message || errJson?.error || message;
        } catch {
          // ignore non-json error body
        }
        reqLog?.finish({ status: res.status, bytes: headerBytes, note: message });
        throw new V2exApiError(message, res.status, 'API_ERROR');
      }

      let json: WeeklyHotTopicsResponseRaw;
      try {
        json = (await res.json()) as WeeklyHotTopicsResponseRaw;
      } catch {
        reqLog?.finish({ status: res.status, bytes: headerBytes, note: 'INVALID_JSON' });
        throw new V2exApiError('热议接口响应解析失败，请稍后重试', 502, 'API_ERROR');
      }

      reqLog?.finish({ status: res.status, bytes: headerBytes });

      const resolvedPage =
        typeof json.page === 'number' && Number.isInteger(json.page) && json.page >= 1
          ? json.page
          : safePage;
      const resolvedLimit =
        typeof json.limit === 'number' && Number.isInteger(json.limit) && json.limit >= 1
          ? json.limit
          : safeLimit;
      const hasMore = Boolean(json.has_more);
      const nextPage =
        hasMore &&
        typeof json.next_page === 'number' &&
        Number.isInteger(json.next_page) &&
        json.next_page >= 1 &&
        json.next_page <= WEEKLY_HOT_MAX_PAGE
          ? json.next_page
          : null;

      const items = (json.topics ?? [])
        .filter((item): item is WeeklyHotTopicRaw => Boolean(item && typeof item.id === 'number'))
        .map((raw, index) => normalizeWeeklyHotTopic(raw, index, resolvedPage, resolvedLimit));

      return {
        period: json.period || 'weekly',
        windowDays: typeof json.window_days === 'number' ? json.window_days : 7,
        sort: json.sort || 'replies',
        since: json.since,
        until: json.until,
        page: resolvedPage,
        limit: resolvedLimit,
        hasMore,
        nextPage,
        items,
      };
    },
  },
} as const;
