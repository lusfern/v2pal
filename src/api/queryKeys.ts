export const v2exKeys = {
  all: ['v2ex'] as const,
  token: () => [...v2exKeys.all, 'token'] as const,
  me: () => [...v2exKeys.all, 'me'] as const,
  feeds: () => [...v2exKeys.all, 'feed'] as const,
  feed: (feedKey: string, isAuthenticated: boolean, accountKey: string) =>
    [...v2exKeys.feeds(), feedKey, isAuthenticated ? 'v2' : 'v1', accountKey] as const,
  sectionTabs: () => [...v2exKeys.feeds(), 'tab'] as const,
  sectionTab: (tabName: string) => [...v2exKeys.feeds(), 'tab', tabName] as const,
  hotApi: () => [...v2exKeys.feeds(), 'hot', 'api'] as const,
  hotWeb: () => [...v2exKeys.feeds(), 'hot', 'web'] as const,
  hotWeekly: (limit = 20) => [...v2exKeys.feeds(), 'hot', 'weekly', limit] as const,
  hotWeeklyRanking: (limit = 20) => [...v2exKeys.feeds(), 'hot', 'weekly-ranking', limit] as const,
  hotMonthlyRanking: (limit = 20) =>
    [...v2exKeys.feeds(), 'hot', 'monthly-ranking', limit] as const,
  nodes: () => [...v2exKeys.all, 'node'] as const,
  allNodes: () => [...v2exKeys.nodes(), 'all'] as const,
  node: (nodeName: string) => [...v2exKeys.nodes(), nodeName] as const,
  nodeDetail: (nodeName: string, hasToken: boolean, accountKey: string) =>
    [...v2exKeys.node(nodeName), 'detail', hasToken ? 'v2' : 'v1', accountKey] as const,
  nodeActionState: (nodeName: string) => [...v2exKeys.nodes(), nodeName, 'actionState'] as const,
  nodeTopics: (nodeName: string, isAuthenticated: boolean, accountKey: string) =>
    [...v2exKeys.nodes(), nodeName, 'topics', isAuthenticated ? 'v2' : 'v1', accountKey] as const,
  topics: () => [...v2exKeys.all, 'topic'] as const,
  topic: (topicId: number, hasToken: boolean, accountKey: string) =>
    [...v2exKeys.topics(), topicId, 'detail', hasToken ? 'v2' : 'v1', accountKey] as const,
  topicPreview: (topicId: number, hasToken: boolean, accountKey: string) =>
    [...v2exKeys.topics(), topicId, 'preview', hasToken ? 'v2' : 'v1', accountKey] as const,
  topicActionState: (topicId: number, webUsername: string | undefined) =>
    [...v2exKeys.topics(), topicId, 'actionState', webUsername] as const,
  topicTags: (topicId: number) => [...v2exKeys.topics(), topicId, 'tags'] as const,
  tagTopics: (tagName: string, webUsername?: string) =>
    [...v2exKeys.all, 'tag', tagName, 'topics', webUsername ?? 'guest'] as const,
  topicReplies: (
    topicId: number,
    isAuthenticated: boolean,
    accountKey: string,
    webUsername?: string,
  ) =>
    [
      ...v2exKeys.topics(),
      topicId,
      'replies',
      webUsername ? `web:${webUsername.toLowerCase()}` : isAuthenticated ? 'v2' : 'v1',
      accountKey,
    ] as const,
  topicRepliesLatest: (
    topicId: number,
    isAuthenticated: boolean,
    accountKey: string,
    webUsername?: string,
  ) =>
    [
      ...v2exKeys.topics(),
      topicId,
      'replies-latest',
      webUsername ? `web:${webUsername.toLowerCase()}` : isAuthenticated ? 'v2' : 'v1',
      accountKey,
    ] as const,
  replyThreadStyle: (webUsername?: string) =>
    [
      ...v2exKeys.all,
      'settings',
      'replyThreadStyle',
      webUsername ? webUsername.toLowerCase() : 'guest',
    ] as const,
  notifications: () => [...v2exKeys.all, 'notifications'] as const,
  member: (username: string) => [...v2exKeys.all, 'member', username] as const,
  memberActionState: (username: string) =>
    [...v2exKeys.all, 'member', username, 'actionState'] as const,
  memberProfileMeta: (username: string) =>
    [...v2exKeys.all, 'member', username, 'profileMeta'] as const,
  memberTopics: (username: string) => [...v2exKeys.all, 'member', username, 'topics'] as const,
  memberReplies: (username: string) => [...v2exKeys.all, 'member', username, 'replies'] as const,
  favoriteTopics: () => [...v2exKeys.all, 'my', 'favoriteTopics'] as const,
  favoriteNodes: () => [...v2exKeys.all, 'my', 'favoriteNodes'] as const,
  balance: () => [...v2exKeys.all, 'my', 'balance'] as const,
  checkinStatus: () => [...v2exKeys.all, 'my', 'checkinStatus'] as const,
  searchTopics: (query: string, sort: 'sumup' | 'created') =>
    [...v2exKeys.all, 'search', query, sort] as const,
} as const;
