export const DEFAULT_API_HOST = 'https://www.v2ex.com' as const;

export type ApiHost = typeof DEFAULT_API_HOST;

export const V2EX_TOKEN_SETTINGS_URL = 'https://www.v2ex.com/settings/tokens';

/** 临时功能开关：多账号切换（下版本开启） */
export const ENABLE_MULTI_ACCOUNT = false;

/** 临时功能开关：发帖/回复图片上传（Imgur 图床） */
export const ENABLE_IMAGE_UPLOAD = false;

export interface FeedTabConfig {
  key: string;
  label: string;
  type: 'latest' | 'hot' | 'node';
  nodeName?: string;
}

export const HOME_FEED_TABS: FeedTabConfig[] = [
  { key: 'latest', label: '最新', type: 'latest' },
  { key: 'hot', label: '最热', type: 'hot' },
  { key: 'node:tech', label: '技术', type: 'node', nodeName: 'tech' },
  { key: 'node:create', label: '创意', type: 'node', nodeName: 'create' },
  { key: 'node:apple', label: 'Apple', type: 'node', nodeName: 'apple' },
  { key: 'node:play', label: '好玩', type: 'node', nodeName: 'play' },
  { key: 'node:qna', label: '问与答', type: 'node', nodeName: 'qna' },
  { key: 'node:jobs', label: '酷工作', type: 'node', nodeName: 'jobs' },
  { key: 'node:deals', label: '交易', type: 'node', nodeName: 'deals' },
  { key: 'node:share', label: '分享', type: 'node', nodeName: 'share' },
];

export const QUERY_STALE_TIME = {
  FEED: 2 * 60 * 1000,
  TOPIC_DETAIL: 60 * 1000,
  REPLIES: 60 * 1000,
  NOTIFICATIONS: 60 * 1000,
  MEMBER: 5 * 60 * 1000,
  NODE: 30 * 60 * 1000,
} as const;
