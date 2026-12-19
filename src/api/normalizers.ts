import { stripHtml } from '@/api/parsers';
import type { Member, NodeSummary, Reply, TopicDetail, TopicSummary } from '@/api/types';
import { normalizeAvatarUrl } from '@/utils/format';

export interface RawMember {
  id?: number;
  username: string;
  url?: string;
  website?: string;
  twitter?: string;
  github?: string;
  bio?: string;
  tagline?: string;
  avatar?: string;
  avatar_large?: string;
  avatar_normal?: string;
  avatar_mini?: string;
  created?: number;
  pro?: number | boolean;
  pro_tier?: number;
}

export interface RawNode {
  id?: number;
  name: string;
  title: string;
  header?: string;
  footer?: string;
  avatar?: string;
  avatar_large?: string;
  avatar_normal?: string;
  topics?: number;
  stars?: number;
  url?: string;
  parent_node_name?: string;
}

export interface RawTopic {
  id: number;
  title: string;
  content?: string;
  content_rendered?: string;
  url?: string;
  replies?: number;
  created: number;
  last_modified?: number;
  last_touched?: number;
  last_reply_by?: string;
  member?: RawMember;
  node?: RawNode;
  supplements?: {
    id: number;
    content: string;
    content_rendered?: string;
    created: number;
  }[];
}

export interface RawReply {
  id: number;
  content: string;
  content_rendered?: string;
  created: number;
  thanks?: number;
  member?: RawMember;
}

function pickAvatar(m?: RawMember | RawNode): string | undefined {
  if (!m) return undefined;
  return normalizeAvatarUrl(m.avatar_large || m.avatar || m.avatar_normal);
}

function resolvePro(member?: RawMember) {
  const tier = member?.pro_tier;
  if (typeof tier === 'number' && Number.isSafeInteger(tier) && tier > 0) {
    return { isPro: true, proTier: tier };
  }
  const pro = member?.pro;
  return { isPro: pro === true || (typeof pro === 'number' && pro > 0) };
}

export function normalizeMember(raw: RawMember): Member {
  return {
    id: raw.id ?? 0,
    username: raw.username,
    url: raw.url,
    website: raw.website,
    twitter: raw.twitter,
    github: raw.github,
    bio: raw.bio,
    tagline: raw.tagline,
    avatar: pickAvatar(raw),
    created: raw.created,
    ...resolvePro(raw),
  };
}

export function normalizeNode(raw: RawNode): NodeSummary {
  return {
    id: raw.id,
    name: raw.name,
    title: typeof raw.title === 'string' && raw.title.trim() ? raw.title : raw.name,
    header: raw.header ? stripHtml(raw.header) : undefined,
    footer: raw.footer ? stripHtml(raw.footer) : undefined,
    avatar: pickAvatar(raw),
    topics: raw.topics,
    stars: raw.stars,
    url: raw.url,
    parentNodeName: typeof raw.parent_node_name === 'string' ? raw.parent_node_name : undefined,
  };
}

export function normalizeTopic(raw: RawTopic): TopicSummary {
  return {
    id: raw.id,
    title: raw.title,
    content: raw.content,
    contentRendered: raw.content_rendered,
    url: raw.url,
    replies: raw.replies ?? 0,
    created: raw.created,
    lastModified: raw.last_modified,
    lastTouched: raw.last_touched,
    lastReplyBy: raw.last_reply_by,
    member: raw.member
      ? {
          id: raw.member.id,
          username: raw.member.username,
          avatar: pickAvatar(raw.member),
          ...resolvePro(raw.member),
        }
      : undefined,
    node: raw.node
      ? {
          name: raw.node.name,
          title: raw.node.title,
          avatar: pickAvatar(raw.node),
        }
      : undefined,
  };
}

export function normalizeTopicDetail(raw: RawTopic): TopicDetail {
  return {
    ...normalizeTopic(raw),
    supplements: raw.supplements,
  };
}

export function normalizeReply(raw: RawReply): Reply {
  return {
    id: raw.id,
    content: raw.content || stripHtml(raw.content_rendered),
    contentRendered: raw.content_rendered,
    created: raw.created,
    thanks: raw.thanks,
    member: {
      id: raw.member?.id,
      username: raw.member?.username ?? '未知用户',
      avatar: pickAvatar(raw.member),
      ...resolvePro(raw.member),
    },
  };
}
