import { requestV2 } from '@/api/client';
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

/**
 * V2EX 官方 API v2（需要 Personal Access Token）
 * 参考 isaced/V2exAPI 的 V2 端点划分，跨平台纯 TypeScript 实现。
 */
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
      const raw = await requestV2<RawNode>(`/nodes/${encodeURIComponent(nodeName)}`);
      return normalizeNode(raw);
    },

    /** GET /api/v2/nodes/:nodeName/topics?p=:page */
    async topics(nodeName: string, page = 1): Promise<PaginatedResult<TopicSummary>> {
      const rawList = await requestV2<RawTopic[]>(
        `/nodes/${encodeURIComponent(nodeName)}/topics?p=${page}`,
      );
      const items = (rawList ?? []).map(normalizeTopic);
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
      const rawList = await requestV2<RawTopic[]>(`/topics/latest?p=${page}`);
      const items = (rawList ?? []).map(normalizeTopic);
      return {
        items,
        page,
        hasMore: items.length >= 20,
        source: 'v2',
      };
    },

    /** GET /api/v2/topics/:topicId */
    async get(topicId: number): Promise<TopicDetail> {
      const raw = await requestV2<RawTopic>(`/topics/${topicId}`);
      return normalizeTopicDetail(raw);
    },

    /** GET /api/v2/topics/:topicId/replies?p=:page */
    async replies(topicId: number, page = 1): Promise<PaginatedResult<Reply>> {
      const rawList = await requestV2<RawReply[]>(`/topics/${topicId}/replies?p=${page}`);
      const items = (rawList ?? []).map(normalizeReply);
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
