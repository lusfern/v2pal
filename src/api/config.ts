export const DEFAULT_API_HOST = 'https://www.v2ex.com' as const;
export const EDGE_API_HOST = 'https://edge.v2ex.com' as const;

export type ApiHost = typeof DEFAULT_API_HOST;

export const V2PAL_API_HOST = (process.env.EXPO_PUBLIC_V2PAL_HOST ?? '').trim().replace(/\/+$/, '');

export const WEEKLY_HOT_DEFAULT_LIMIT = 20;
export const WEEKLY_HOT_MAX_LIMIT = 20;
export const WEEKLY_HOT_MAX_PAGE = 1000;

export const V2EX_TOKEN_SETTINGS_URL = 'https://www.v2ex.com/settings/tokens';

/** 临时功能开关：多账号切换（下版本开启） */
export const ENABLE_MULTI_ACCOUNT = false;

/** 功能开关：发帖/回复图片上传（Imgur 图床） */
export const ENABLE_IMAGE_UPLOAD = true;

export type V2exSectionTabName =
  | 'tech'
  | 'creative'
  | 'play'
  | 'apple'
  | 'jobs'
  | 'deals'
  | 'city'
  | 'hot'
  | 'all'
  | 'r2'
  | 'nodes'
  | 'members';

export const V2EX_SECTION_TAB_NAMES: ReadonlySet<string> = new Set<V2exSectionTabName>([
  'tech',
  'creative',
  'play',
  'apple',
  'jobs',
  'deals',
  'city',
  'hot',
  'all',
  'r2',
  'nodes',
  'members',
]);

export interface FeedTabConfig {
  key: string;
  label: string;
  type: 'latest' | 'hot' | 'tab' | 'node';
  tabName?: V2exSectionTabName;
  nodeName?: string;
}

export const LATEST_FEED_TAB: FeedTabConfig = {
  key: 'latest',
  label: '最新',
  type: 'latest',
};

export const FOLLOWING_FEED_TAB: FeedTabConfig = {
  key: 'tab:members',
  label: '关注',
  type: 'tab',
  tabName: 'members',
};

export const DEFAULT_HOME_TAB_KEY = 'tab:all';

/** V2EX 网页端首页板块（通过 HTML /?tab=<tabName> 获取；最热优先合并 API v1） */
export const V2EX_SECTION_TABS: FeedTabConfig[] = [
  { key: 'tab:all', label: '全部', type: 'tab', tabName: 'all' },
  { key: 'hot', label: '最热', type: 'hot', tabName: 'hot' },
  { key: 'tab:tech', label: '技术', type: 'tab', tabName: 'tech' },
  { key: 'tab:creative', label: '创意', type: 'tab', tabName: 'creative' },
  { key: 'tab:play', label: '好玩', type: 'tab', tabName: 'play' },
  { key: 'tab:apple', label: 'Apple', type: 'tab', tabName: 'apple' },
  { key: 'tab:jobs', label: '酷工作', type: 'tab', tabName: 'jobs' },
  { key: 'tab:deals', label: '交易', type: 'tab', tabName: 'deals' },
  { key: 'tab:city', label: '城市', type: 'tab', tabName: 'city' },
  { key: 'tab:r2', label: 'R2', type: 'tab', tabName: 'r2' },
  { key: 'tab:nodes', label: '节点', type: 'tab', tabName: 'nodes' },
  FOLLOWING_FEED_TAB,
];

export const HOME_FEED_TABS: FeedTabConfig[] = [
  LATEST_FEED_TAB,
  { key: 'tab:all', label: '全部', type: 'tab', tabName: 'all' },
  { key: 'hot', label: '最热', type: 'hot', tabName: 'hot' },
  { key: 'tab:tech', label: '技术', type: 'tab', tabName: 'tech' },
  { key: 'tab:creative', label: '创意', type: 'tab', tabName: 'creative' },
  { key: 'tab:play', label: '好玩', type: 'tab', tabName: 'play' },
  { key: 'tab:apple', label: 'Apple', type: 'tab', tabName: 'apple' },
  { key: 'tab:jobs', label: '酷工作', type: 'tab', tabName: 'jobs' },
  { key: 'tab:deals', label: '交易', type: 'tab', tabName: 'deals' },
  { key: 'tab:city', label: '城市', type: 'tab', tabName: 'city' },
  { key: 'node:qna', label: '问与答', type: 'node', nodeName: 'qna' },
];

export const AUTHENTICATED_HOME_FEED_TABS: FeedTabConfig[] = [
  ...HOME_FEED_TABS,
  FOLLOWING_FEED_TAB,
];

export function getDefaultHomeTabs(accountKey?: string | null): FeedTabConfig[] {
  return accountKey && accountKey !== 'guest' ? AUTHENTICATED_HOME_FEED_TABS : HOME_FEED_TABS;
}

export const QUERY_STALE_TIME = {
  FEED: 2 * 60 * 1000,
  WEEKLY_HOT: 60 * 60 * 1000,
  TOPIC_DETAIL: 60 * 1000,
  REPLIES: 60 * 1000,
  NOTIFICATIONS: 60 * 1000,
  MEMBER: 5 * 60 * 1000,
  NODE: 30 * 60 * 1000,
} as const;
