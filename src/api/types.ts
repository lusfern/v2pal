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

export interface MemberSummary {
  id?: number;
  username: string;
  avatar?: string;
  isPro?: boolean;
  proTier?: number;
}

export interface Member extends MemberSummary {
  id: number;
  url?: string;
  website?: string;
  twitter?: string;
  github?: string;
  bio?: string;
  tagline?: string;
  created?: number;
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
  member?: MemberSummary;
  node?: {
    name: string;
    title: string;
    avatar?: string;
  };
  imageUrl?: string;
  imageStatus?: string;
  thumbhash?: string;
  isPinned?: boolean;
}

export interface TopicDetail extends TopicSummary {
  supplements?: TopicSupplement[];
  tags?: string[];
}

export type ReplyThreadStyle =
  | 'off' // 经典平铺 (.reply-threads-off)
  | 'strip' // 引用条 (.reply-threads-a / a.reply-strip)
  | 'badge' // 角标 + 悬浮预览 (.reply-threads-b / a.reply-chip + .reply-answered)
  | 'nested' // 楼中楼 (.reply-threads-c / .reply-group + .reply-group-item)
  | 'tree' // 树形缩进 (.reply-threads-d / [data-depth] + .reply-tree-*)
  | 'lines' // 对话连线 (.reply-threads-f / [data-parent-id] + drawReplyLines)
  | 'quote'; // 引用楼层 (.reply-threads-e / -g / .reply-quote)

export interface ReplyStripMeta {
  targetReplyId?: number;
  targetPage?: number;
  who: string;
  text: string;
  floor?: number;
}

export interface ReplyChipRef {
  targetReplyId: number;
  targetPage?: number;
  label: string;
  floor?: number;
}

export interface ReplyQuoteNode {
  replyId?: number;
  page?: number;
  username: string;
  floor?: number;
  timeText?: string;
  content: string;
  contentRendered?: string;
  collapsedParent?: ReplyQuoteNode;
  crossPageParent?: {
    label: string;
    replyId?: number;
    page?: number;
  };
}

export interface ReplyPreviewData {
  id: number;
  username: string;
  avatar?: string;
  floor?: number;
  createdText?: string;
  content: string;
  contentRendered?: string;
}

export interface ReplyToLabel {
  targetReplyId?: number;
  targetPage?: number;
  text: string;
  floor?: number;
}

export interface ReplyThreadSettingsOption {
  style: ReplyThreadStyle;
  value: string;
  label: string;
}

export interface ReplyThreadSettingsInfo {
  currentStyle: ReplyThreadStyle;
  fieldName: string;
  options: ReplyThreadSettingsOption[];
  formAction: string;
  baseFields: [string, string][];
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
  member: MemberSummary;
  parentId?: number;
  threadDepth?: number;
  threadGroupRootId?: number;
  threadGroupOrphan?: boolean;
  isTreeStraight?: boolean;
  treeMoreLabel?: string;
  replyStrip?: ReplyStripMeta;
  replyChip?: ReplyChipRef;
  replyLineTo?: ReplyChipRef;
  answeredBy?: ReplyChipRef[];
  replyQuote?: ReplyQuoteNode;
  replyToLabel?: ReplyToLabel;
  contentWithoutReplyAt?: string;
  contentRenderedWithoutReplyAt?: string;
}

export type NotificationKind = 'reply' | 'mention' | 'collect' | 'thank' | 'other';
export type NotificationTargetKind = 'topic' | 'reply';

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
  targetKind?: NotificationTargetKind;
  actorUsername: string;
  actorMemberId?: number;
  actorAvatar?: string;
  topicId?: number;
  topicTitle?: string;
  replyId?: number;
  replyFloor?: number;
  replyPage?: number;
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
  replyThreadStyle?: ReplyThreadStyle;
  replyPreviews?: Record<number, ReplyPreviewData>;
  replyParentFieldName?: string;
}

export interface WeeklyHotTopic extends TopicSummary {
  rank: number;
  firstHotAt?: number;
  lastHotAt?: number;
}

export interface WeeklyHotTopicsPage {
  period: string;
  windowDays: number;
  sort: string;
  since?: string;
  until?: string;
  page: number;
  limit: number;
  hasMore: boolean;
  nextPage: number | null;
  items: WeeklyHotTopic[];
}
