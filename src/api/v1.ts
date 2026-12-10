import { requestV1 } from '@/api/client';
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
import type { Member, NodeSummary, Reply, TopicDetail, TopicSummary } from '@/api/types';

/**
 * V2EX 官方 API v1（公开接口，无需 Token）
 * 参考 isaced/V2exAPI 的 V1 端点划分，跨平台纯 TypeScript 实现。
 */
export const v1 = {
  topics: {
    /** GET /api/topics/hot.json */
    async hot(): Promise<TopicSummary[]> {
      const rawList = await requestV1<RawTopic[]>('/topics/hot.json');
      return (rawList ?? []).map(normalizeTopic);
    },

    /** GET /api/topics/latest.json */
    async latest(): Promise<TopicSummary[]> {
      const rawList = await requestV1<RawTopic[]>('/topics/latest.json');
      return (rawList ?? []).map(normalizeTopic);
    },

    /** GET /api/topics/show.json?id=:topicId */
    async get(topicId: number): Promise<TopicDetail> {
      const rawList = await requestV1<RawTopic[]>(`/topics/show.json?id=${topicId}`);
      const first = Array.isArray(rawList) ? rawList[0] : (rawList as unknown as RawTopic);
      if (!first) {
        throw new Error('未找到该主题');
      }
      return normalizeTopicDetail(first);
    },

    /** GET /api/topics/show.json?node_name=:nodeName */
    async byNode(nodeName: string): Promise<TopicSummary[]> {
      const rawList = await requestV1<RawTopic[]>(
        `/topics/show.json?node_name=${encodeURIComponent(nodeName)}`,
      );
      return (rawList ?? []).map(normalizeTopic);
    },

    /** GET /api/topics/show.json?username=:username */
    async byUsername(username: string): Promise<TopicSummary[]> {
      const rawList = await requestV1<RawTopic[]>(
        `/topics/show.json?username=${encodeURIComponent(username)}`,
      );
      return (rawList ?? []).map(normalizeTopic);
    },
  },

  replies: {
    /** GET /api/replies/show.json?topic_id=:topicId */
    async list(topicId: number, options?: { timeoutMs?: number }): Promise<Reply[]> {
      const rawList = await requestV1<RawReply[]>(
        `/replies/show.json?topic_id=${topicId}`,
        options,
      );
      return (rawList ?? []).map(normalizeReply);
    },
  },

  nodes: {
    /** GET /api/nodes/all.json */
    async list(): Promise<NodeSummary[]> {
      const rawList = await requestV1<RawNode[]>('/nodes/all.json');
      return (rawList ?? []).map(normalizeNode).sort((a, b) => (b.topics ?? 0) - (a.topics ?? 0));
    },

    /** GET /api/nodes/show.json?name=:nodeName */
    async get(nodeName: string): Promise<NodeSummary> {
      const raw = await requestV1<RawNode>(`/nodes/show.json?name=${encodeURIComponent(nodeName)}`);
      return normalizeNode(raw);
    },
  },

  members: {
    /** GET /api/members/show.json?username=:username */
    async get(username: string): Promise<Member> {
      const raw = await requestV1<RawMember>(
        `/members/show.json?username=${encodeURIComponent(username)}`,
      );
      return normalizeMember(raw);
    },

    /** GET /api/members/show.json?id=:id */
    async getById(id: number): Promise<Member> {
      const raw = await requestV1<RawMember>(
        `/members/show.json?id=${encodeURIComponent(String(id))}`,
      );
      return normalizeMember(raw);
    },
  },
} as const;
