export type AuthMode = 'guest' | 'token' | 'web' | 'hybrid';

export interface WebSession {
  username: string;
  avatar?: string;
  once?: string;
  cookie?: string;
  loggedInAt: number;
}

export interface V2ApiResponse<T> {
  success: boolean;
  message?: string;
  result: T;
}

export interface RateLimitInfo {
  limit: number;
  remaining: number;
  reset: number;
  updatedAt: number;
}

export interface TokenInfo {
  token: string;
  scope: string;
  expiration: number;
  good_for_days: number;
  total_used: number;
  last_used: number;
  created: number;
}

export interface Member {
  id: number;
  username: string;
  url?: string;
  website?: string;
  twitter?: string;
  github?: string;
  bio?: string;
  tagline?: string;
  avatar?: string;
  created?: number;
  isPro?: boolean;
}

export interface NodeSummary {
  id?: number;
  name: string;
  title: string;
  header?: string;
  footer?: string;
  avatar?: string;
  topics?: number;
  stars?: number;
  url?: string;
  parentNodeName?: string;
}

export interface TopicSupplement {
  id: number;
  content: string;
  content_rendered?: string;
  created: number;
  createdText?: string;
}

export interface TopicSummary {
  id: number;
  title: string;
  content?: string;
  contentRendered?: string;
  url?: string;
  replies: number;
  created: number;
  lastModified?: number;
  lastTouched?: number;
  lastReplyBy?: string;
  member?: {
    id?: number;
    username: string;
    avatar?: string;
    isPro?: boolean;
  };
  node?: {
    name: string;
    title: string;
    avatar?: string;
  };
}

export interface TopicDetail extends TopicSummary {
  supplements?: TopicSupplement[];
}

export interface Reply {
  id: number;
  content: string;
  contentRendered?: string;
  created: number;
  createdText?: string;
  floor?: number;
  thanks?: number;
  thanked?: boolean;
  member: {
    id?: number;
    username: string;
    avatar?: string;
    isPro?: boolean;
  };
}

export type NotificationKind = 'reply' | 'mention' | 'collect' | 'thank' | 'other';

export interface RawNotification {
  id: number;
  member_id?: number;
  for_member_id?: number;
  text: string;
  payload?: string | null;
  payload_rendered?: string | null;
  created: number;
  member?: {
    username: string;
    avatar?: string;
  };
}

export interface NotificationItem {
  id: number;
  kind: NotificationKind;
  actorUsername: string;
  actorMemberId?: number;
  actorAvatar?: string;
  topicId?: number;
  topicTitle?: string;
  summary: string;
  payload?: string;
  created: number;
  rawText: string;
  timeText?: string;
  once?: string;
}

export interface MemberReplyItem {
  id: string;
  topicId: number;
  topicTitle: string;
  topicAuthor?: string;
  nodeName?: string;
  nodeTitle?: string;
  content: string;
  timeText: string;
}

export interface MemberRepliesResult {
  items: MemberReplyItem[];
  isPrivate: boolean;
  page: number;
  hasMore: boolean;
}

export interface PaginatedResult<T> {
  items: T[];
  page: number;
  hasMore: boolean;
  source: 'v2' | 'v1' | 'web';
}
