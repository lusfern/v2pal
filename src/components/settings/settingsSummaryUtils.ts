export function computeModerationSummaryCount(params: {
  blockedUsers: readonly { username: string }[];
  hiddenTopics: readonly { id: number }[];
  syncedBlockedMemberIds: readonly number[];
  syncedIgnoredTopicIds: readonly number[];
  blockedMemberProfiles: Readonly<Record<number, { username?: string } | undefined>>;
}): number {
  const {
    blockedUsers,
    hiddenTopics,
    syncedBlockedMemberIds,
    syncedIgnoredTopicIds,
    blockedMemberProfiles,
  } = params;
  const syncedUsernames = new Set(
    syncedBlockedMemberIds
      .map((id) => blockedMemberProfiles[id]?.username?.toLowerCase())
      .filter((name): name is string => Boolean(name)),
  );
  const localOnlyBlockedCount = blockedUsers.filter(
    (u) => !syncedUsernames.has(u.username.toLowerCase()),
  ).length;
  const uniqueHiddenTopicsCount = new Set([
    ...hiddenTopics.map((t) => t.id),
    ...syncedIgnoredTopicIds,
  ]).size;
  return syncedBlockedMemberIds.length + localOnlyBlockedCount + uniqueHiddenTopicsCount;
}

export function formatNotifySummaryLabel(prefs: {
  checkin: boolean;
  reply: boolean;
  collect: boolean;
  hotTopics: boolean;
}): string {
  const active: string[] = [];
  if (prefs.checkin) active.push('签到');
  if (prefs.reply) active.push('回复');
  if (prefs.collect) active.push('收藏');
  if (prefs.hotTopics) active.push('热帖');
  if (active.length === 0) return '已关闭';
  if (active.length === 4) return '已全部开启';
  return active.join(' · ');
}

export function formatImageServiceStatusLabel(params: {
  enabled: boolean;
  useCustomServer: boolean;
  urlTemplate?: string;
  hasBuiltInService: boolean;
}): string {
  if (!params.enabled) return '已关闭';
  if (!params.useCustomServer) {
    return params.hasBuiltInService ? '默认服务' : '纯文字模式';
  }
  return params.urlTemplate ? '自定义' : '自定义 · 未配置';
}

export function formatImgurStatusLabel(params: {
  hasCustomClientId: boolean;
  hasDefaultClientIds: boolean;
}): string {
  if (params.hasCustomClientId) return '已配置';
  return params.hasDefaultClientIds ? '默认图床' : '未配置';
}

export function formatReplySortSummaryLabel(
  defaultSort: 'default' | 'latest' | 'hot',
  scope: 'per_topic' | 'global',
): string {
  const sortLabel =
    defaultSort === 'latest' ? '最新' : defaultSort === 'hot' ? '最热' : '默认';
  const scopeLabel = scope === 'global' ? '全局' : '跟随帖子';
  return `${sortLabel} · ${scopeLabel}`;
}
