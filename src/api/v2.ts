import { requestV2, V2exApiError } from '@/api/client';
import { EDGE_API_HOST } from '@/api/config';
import {
  normalizeMember,
  normalizeNode,
  normalizeReply,
  normalizeTopic,
  normalizeTopicDetail,
  type RawMember,
  type RawNode,
  type RawReply,
  type RawTopic,
} from '@/api/normalizers';
import { parseNotification } from '@/api/parsers';
import { READ_TIMEOUT_MS } from '@/api/readPolicy';
import type {
  Member,
  NodeSummary,
  NotificationItem,
  PaginatedResult,
  RawNotification,
  Reply,
  TokenInfo,
  TopicDetail,
  TopicSummary,
} from '@/api/types';

// Keep time for a fallback without shortening authentication or write timeouts.
const publicOptions = { publicRead: true };
const paginationOptions = { publicRead: true, timeoutMs: READ_TIMEOUT_MS.v2Pagination };

function invalidData(): never {
  throw new V2exApiError('V2 接口返回了不完整的数据', 502, 'API_ERROR');
}

function checkedRows<T extends { id: number }>(rows: T[]): T[] {
  if (
    !Array.isArray(rows) ||
    rows.some((row) => !row || !Number.isSafeInteger(row.id) || row.id <= 0)
  )
    invalidData();
  return rows;
}

// V2EX 官方 API v2（需要 Personal Access Token）
export const v2 = {
  auth: {
    /** GET /api/v2/token */
    async tokenInfo(tokenOverride?: string): Promise<TokenInfo> {
      return requestV2<TokenInfo>('/token', {
        tokenOverride,
        skipAuthCallback: Boolean(tokenOverride),
      });
    },

    /** GET /api/v2/member */
    async me(tokenOverride?: string): Promise<Member> {
      const raw = await requestV2<RawMember>('/member', {
        tokenOverride,
        skipAuthCallback: Boolean(tokenOverride),
      });
      return normalizeMember(raw);
    },
  },

  nodes: {
    /** GET /api/v2/nodes/:nodeName */
    async get(nodeName: string): Promise<NodeSummary> {
      const raw = await requestV2<RawNode>(`/nodes/${encodeURIComponent(nodeName)}`, publicOptions);
      if (!raw?.name || !raw.title) invalidData();
      return normalizeNode(raw);
    },

    /** GET https://edge.v2ex.com/api/v2/nodes/:nodeName/topics?p=:page（edge 域名返回完整 member 头像与用户名） */
    async topics(nodeName: string, page = 1): Promise<PaginatedResult<TopicSummary>> {
      const baseOptions = page > 1 ? paginationOptions : publicOptions;
      const rawList = await requestV2<RawTopic[]>(
        `/nodes/${encodeURIComponent(nodeName)}/topics?p=${page}`,
        { ...baseOptions, hostOverride: EDGE_API_HOST },
      );
      const items = checkedRows(rawList).map(normalizeTopic);
      return {
        items,
        page,
        hasMore: items.length >= 20,
        source: 'v2',
      };
    },
  },

  topics: {
    /** GET /api/v2/topics/latest?p=:page */
    async latest(page = 1): Promise<PaginatedResult<TopicSummary>> {
      const rawList = await requestV2<RawTopic[]>(
        `/topics/latest?p=${page}`,
        page > 1 ? paginationOptions : publicOptions,
      );
      const items = checkedRows(rawList).map(normalizeTopic);
      if (page === 1 && !items.length) invalidData();
      return {
        items,
        page,
        hasMore: items.length >= 20,
        source: 'v2',
      };
    },

    /** GET /api/v2/topics/:topicId */
    async get(topicId: number): Promise<TopicDetail> {
      const raw = await requestV2<RawTopic>(`/topics/${topicId}`, publicOptions);
      if (raw?.id !== topicId || !raw.title) invalidData();
      return normalizeTopicDetail(raw);
    },

    /** GET /api/v2/topics/:topicId/replies?p=:page */
    async replies(topicId: number, page = 1): Promise<PaginatedResult<Reply>> {
      const rawList = await requestV2<RawReply[]>(
        `/topics/${topicId}/replies?p=${page}`,
        page > 1 ? paginationOptions : publicOptions,
      );
      const items = checkedRows(rawList).map(normalizeReply);
      return {
        items,
        page,
        hasMore: items.length >= 20,
        source: 'v2',
      };
    },

    /** POST /api/v2/topics/:topicId/replies */
    async reply(topicId: number, content: string): Promise<Reply> {
      const raw = await requestV2<RawReply>(`/topics/${topicId}/replies`, {
        method: 'POST',
        body: { content },
      });
      return normalizeReply(raw);
    },
  },

  notifications: {
    /** GET /api/v2/notifications?p=:page */
    async list(page = 1): Promise<PaginatedResult<NotificationItem>> {
      const rawList = await requestV2<RawNotification[]>(`/notifications?p=${page}`);
      const items = (rawList ?? []).map(parseNotification);
      return {
        items,
        page,
        hasMore: items.length >= 20,
        source: 'v2',
      };
    },

    /** DELETE /api/v2/notifications/:notificationId */
    async remove(notificationId: number): Promise<void> {
      await requestV2<void>(`/notifications/${notificationId}`, {
        method: 'DELETE',
      });
    },
  },
} as const;
