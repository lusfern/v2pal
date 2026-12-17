import { requestV1, V2exApiError } from '@/api/client';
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

const HOT_TOPICS_MEMORY_TTL_MS = 30 * 1000;

let hotInFlight: Promise<TopicSummary[]> | null = null;
let hotCache: { items: TopicSummary[]; fetchedAt: number } | null = null;

/**
 * V2EX 官方 API v1（公开接口，无需 Token）
 * 参考 isaced/V2exAPI 的 V1 端点划分，跨平台纯 TypeScript 实现。
 */
export const v1 = {
  topics: {
    /** GET /api/topics/hot.json（内置在途请求合并与 30s 短时缓存） */
    async hot(options?: { force?: boolean }): Promise<TopicSummary[]> {
      if (
        !options?.force &&
        hotCache &&
        Date.now() - hotCache.fetchedAt < HOT_TOPICS_MEMORY_TTL_MS
      ) {
        return hotCache.items;
      }

      if (hotInFlight) {
        return hotInFlight;
      }

      const task = requestV1<RawTopic[]>('/topics/hot.json')
        .then((rawList) => {
          const items = (rawList ?? []).map(normalizeTopic);
          if (items.length > 0) {
            hotCache = { items, fetchedAt: Date.now() };
          }
          return items;
        })
        .finally(() => {
          if (hotInFlight === task) {
            hotInFlight = null;
          }
        });

      hotInFlight = task;
      return task;
    },

    /** GET /api/topics/latest.json */
    async latest(options?: { timeoutMs?: number }): Promise<TopicSummary[]> {
      const rawList = await requestV1<RawTopic[]>('/topics/latest.json', options);
      return (rawList ?? []).map(normalizeTopic);
    },

    /** GET /api/topics/show.json?id=:topicId */
    async get(topicId: number, options?: { timeoutMs?: number }): Promise<TopicDetail> {
      const rawList = await requestV1<RawTopic[]>(`/topics/show.json?id=${topicId}`, options);
      const first = Array.isArray(rawList) ? rawList[0] : (rawList as unknown as RawTopic);
      if (first?.id !== topicId || !first.title) {
        throw new V2exApiError('未找到该主题', 404, 'API_ERROR');
      }
      return normalizeTopicDetail(first);
    },

    /** GET /api/topics/show.json?node_name=:nodeName */
    async byNode(nodeName: string, options?: { timeoutMs?: number }): Promise<TopicSummary[]> {
      const rawList = await requestV1<RawTopic[]>(
        `/topics/show.json?node_name=${encodeURIComponent(nodeName)}`,
        options,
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
      return (rawList ?? [])
        .filter((node) => typeof node?.name === 'string' && node.name.trim().length > 0)
        .map(normalizeNode)
        .sort((a, b) => (b.topics ?? 0) - (a.topics ?? 0));
    },

    /** GET /api/nodes/show.json?name=:nodeName */
    async get(nodeName: string, options?: { timeoutMs?: number }): Promise<NodeSummary> {
      const raw = await requestV1<RawNode>(
        `/nodes/show.json?name=${encodeURIComponent(nodeName)}`,
        options,
      );
      if (!raw?.name || !raw.title) throw new V2exApiError('未找到该节点', 404, 'API_ERROR');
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
