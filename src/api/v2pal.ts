import { Platform } from 'react-native';

import { V2exApiError } from '@/api/client';
import {
  V2PAL_API_HOST,
  WEEKLY_HOT_DEFAULT_LIMIT,
  WEEKLY_HOT_MAX_LIMIT,
  WEEKLY_HOT_MAX_PAGE,
} from '@/api/config';
import { normalizeTopic, type RawTopic } from '@/api/normalizers';
import { parseContentLength, startRequestDebugLog } from '@/api/requestDebugLogger';
import type { TopicSummary, WeeklyHotTopic, WeeklyHotTopicsPage } from '@/api/types';
import { normalizeAvatarUrl } from '@/utils/format';

const REQUEST_TIMEOUT_MS = 12_000;
const DAILY_HOT_TIMEOUT_MS = 6_000;
const PUSH_SUBSCRIPTION_TIMEOUT_MS = 8_000;
const NO_STORE_HEADERS = {
  'Cache-Control': 'no-cache, no-store, max-age=0',
  Pragma: 'no-cache',
} as const;

export interface PushQuietHoursPayload {
  enabled: boolean;
  startMinutes: number;
  endMinutes: number;
}

export interface HotTopicPushSubscriptionPayload {
  token: string;
  platform: 'ios' | 'android';
  channel: 'hot_topics';
  enabled: boolean;
  timezone: string;
  quietHours: PushQuietHoursPayload;
  cooldownMinutes?: number | null;
  appVersion?: string;
}

export interface PushSubscriptionMutationResponse {
  ok: boolean;
  updatedAt?: string;
}

export function hasV2palHost(): boolean {
  return Boolean(V2PAL_API_HOST);
}

interface DailyHotTopicRaw extends RawTopic {
  status?: string | null;
  image_url?: string | null;
  thumbhash?: string | null;
  version?: number | null;
}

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

async function fetchV2palJson<T>(
  url: string,
  timeoutMs: number,
  labels: {
    requestFailed: string;
    parseFailed: string;
    mapErrorCode?: (errorCode?: string) => string | undefined;
  },
  requestInit?: {
    method?: 'GET' | 'PUT' | 'DELETE';
    body?: unknown;
  },
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const method = requestInit?.method ?? 'GET';
  const reqLog = startRequestDebugLog('V2PAL', method, url);

  let res: Response;
  try {
    const hasBody = requestInit?.body !== undefined;
    res = await fetch(url, {
      method,
      credentials: 'omit',
      headers: {
        Accept: 'application/json',
        ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
        ...NO_STORE_HEADERS,
      },
      ...(hasBody ? { body: JSON.stringify(requestInit.body) } : {}),
      signal: controller.signal,
    });
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      const timeoutErr = new V2exApiError(
        `请求超时（${Math.round(timeoutMs / 1000)}s），请检查网络连接后重试`,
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
    let message = `${labels.requestFailed} (${res.status})`;
    try {
      const errJson = (await res.json()) as { error?: string; message?: string };
      message =
        labels.mapErrorCode?.(errJson?.error) || errJson?.message || errJson?.error || message;
    } catch {
      // ignore non-json error body
    }
    reqLog?.finish({ status: res.status, bytes: headerBytes, note: message });
    throw new V2exApiError(message, res.status, 'API_ERROR');
  }

  if (res.status === 204) {
    reqLog?.finish({ status: res.status, bytes: headerBytes });
    return { ok: true } as T;
  }

  try {
    const json = (await res.json()) as T;
    reqLog?.finish({ status: res.status, bytes: headerBytes });
    return json;
  } catch {
    reqLog?.finish({ status: res.status, bytes: headerBytes, note: 'INVALID_JSON' });
    throw new V2exApiError(labels.parseFailed, 502, 'API_ERROR');
  }
}

async function fetchWeeklyHotPage(
  endpoint: '/api/hot/random' | '/api/hot/weekly' | '/api/hot/monthly',
  page = 1,
  limit = WEEKLY_HOT_DEFAULT_LIMIT,
): Promise<WeeklyHotTopicsPage> {
  if (!V2PAL_API_HOST) {
    throw new V2exApiError('未配置热议服务地址', 0, 'API_ERROR');
  }

  const safePage = clampWeeklyHotPage(page);
  const safeLimit = clampWeeklyHotLimit(limit);
  const url = `${V2PAL_API_HOST}${endpoint}?page=${safePage}&limit=${safeLimit}`;

  const json = await fetchV2palJson<WeeklyHotTopicsResponseRaw>(url, REQUEST_TIMEOUT_MS, {
    requestFailed: '热议接口请求失败',
    parseFailed: '热议接口响应解析失败，请稍后重试',
    mapErrorCode: mapWeeklyErrorMessage,
  });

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

  const isMonthly = endpoint === '/api/hot/monthly';

  return {
    period: json.period || (isMonthly ? 'monthly' : 'weekly'),
    windowDays: typeof json.window_days === 'number' ? json.window_days : isMonthly ? 30 : 7,
    sort: json.sort || 'replies',
    since: json.since,
    until: json.until,
    page: resolvedPage,
    limit: resolvedLimit,
    hasMore,
    nextPage,
    items,
  };
}

export const v2pal = {
  hot: {
    /** GET /api/hot/daily */
    async daily(options?: { timeoutMs?: number }): Promise<TopicSummary[]> {
      if (!V2PAL_API_HOST) {
        throw new V2exApiError('未配置热议服务地址', 0, 'API_ERROR');
      }

      const timeoutMs = options?.timeoutMs ?? DAILY_HOT_TIMEOUT_MS;
      const url = `${V2PAL_API_HOST}/api/hot/daily`;
      const json = await fetchV2palJson<unknown>(url, timeoutMs, {
        requestFailed: '今日热议接口请求失败',
        parseFailed: '今日热议接口响应解析失败，请稍后重试',
      });

      if (!Array.isArray(json)) {
        throw new V2exApiError('今日热议接口响应格式无效', 502, 'API_ERROR');
      }

      const items: TopicSummary[] = [];
      for (const entry of json) {
        if (!entry || typeof entry !== 'object') continue;
        const raw = entry as Partial<DailyHotTopicRaw>;
        if (
          typeof raw.id !== 'number' ||
          !Number.isSafeInteger(raw.id) ||
          raw.id <= 0 ||
          typeof raw.title !== 'string' ||
          !raw.title.trim()
        ) {
          continue;
        }
        const normalized = normalizeTopic({
          ...(raw as DailyHotTopicRaw),
          created:
            typeof raw.created === 'number' && Number.isFinite(raw.created) ? raw.created : 0,
        });
        const imageUrl = resolveImageUrl(raw.image_url, raw.status);
        const imageStatus =
          typeof raw.status === 'string' && raw.status.trim() ? raw.status.trim() : undefined;
        const thumbhash = resolveThumbhash(raw.thumbhash, imageUrl);
        items.push({
          ...normalized,
          ...(imageUrl ? { imageUrl } : {}),
          ...(imageStatus ? { imageStatus } : {}),
          ...(thumbhash ? { thumbhash } : {}),
        });
      }

      if (items.length === 0) {
        throw new V2exApiError('今日热议接口未返回有效主题', 502, 'API_ERROR');
      }

      return items;
    },

    /** GET /api/hot/random?page=:page&limit=:limit */
    weekly(page = 1, limit = WEEKLY_HOT_DEFAULT_LIMIT): Promise<WeeklyHotTopicsPage> {
      return fetchWeeklyHotPage('/api/hot/random', page, limit);
    },

    /** GET /api/hot/weekly?page=:page&limit=:limit */
    weeklyRanking(page = 1, limit = WEEKLY_HOT_DEFAULT_LIMIT): Promise<WeeklyHotTopicsPage> {
      return fetchWeeklyHotPage('/api/hot/weekly', page, limit);
    },

    /** GET /api/hot/monthly?page=:page&limit=:limit */
    monthlyRanking(page = 1, limit = WEEKLY_HOT_DEFAULT_LIMIT): Promise<WeeklyHotTopicsPage> {
      return fetchWeeklyHotPage('/api/hot/monthly', page, limit);
    },
  },

  push: {
    /** PUT /api/push/subscriptions */
    async upsertSubscription(
      payload: HotTopicPushSubscriptionPayload,
      options?: { timeoutMs?: number },
    ): Promise<PushSubscriptionMutationResponse> {
      if (!V2PAL_API_HOST) {
        throw new V2exApiError('未配置推送服务地址', 0, 'API_ERROR');
      }

      const timeoutMs = options?.timeoutMs ?? PUSH_SUBSCRIPTION_TIMEOUT_MS;
      const url = `${V2PAL_API_HOST}/api/push/subscriptions`;
      const json = await fetchV2palJson<Partial<PushSubscriptionMutationResponse>>(
        url,
        timeoutMs,
        {
          requestFailed: '推送订阅同步失败',
          parseFailed: '推送订阅响应解析失败',
          mapErrorCode: (errorCode) =>
            errorCode === 'invalid_cooldown_minutes' ? '推送频率参数无效' : undefined,
        },
        {
          method: 'PUT',
          body: payload,
        },
      );

      return {
        ok: json?.ok !== false,
        ...(typeof json?.updatedAt === 'string' ? { updatedAt: json.updatedAt } : {}),
      };
    },

    /** DELETE /api/push/subscriptions */
    async deleteSubscription(
      payload: { token: string; channel: 'hot_topics' },
      options?: { timeoutMs?: number },
    ): Promise<PushSubscriptionMutationResponse> {
      if (!V2PAL_API_HOST) {
        throw new V2exApiError('未配置推送服务地址', 0, 'API_ERROR');
      }

      const timeoutMs = options?.timeoutMs ?? PUSH_SUBSCRIPTION_TIMEOUT_MS;
      const url = `${V2PAL_API_HOST}/api/push/subscriptions`;
      const json = await fetchV2palJson<Partial<PushSubscriptionMutationResponse>>(
        url,
        timeoutMs,
        {
          requestFailed: '取消推送订阅失败',
          parseFailed: '取消推送订阅响应解析失败',
        },
        {
          method: 'DELETE',
          body: payload,
        },
      );

      return {
        ok: json?.ok !== false,
        ...(typeof json?.updatedAt === 'string' ? { updatedAt: json.updatedAt } : {}),
      };
    },
  },
} as const;
