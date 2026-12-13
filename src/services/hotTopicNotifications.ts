import type { TopicSummary } from '@/api/types';

export const HOT_TOPIC_COOLDOWN_MINUTES = 120;
export const MAX_SEEN_HOT_TOPIC_IDS = 120;

export interface HotTopicModerationSnapshot {
  blockedUsers: ReadonlySet<string>;
  blockedMemberIds: ReadonlySet<number>;
  hiddenTopicIds: ReadonlySet<number>;
}

export interface FormattedHotTopicNotification {
  title: string;
  body: string;
  route: string;
  homeTab?: 'hot';
}

export type HotTopicEvaluationResult =
  | { action: 'noop' }
  | { action: 'seed_baseline'; nextSeenIds: number[] }
  | { action: 'absorb_foreground'; nextSeenIds: number[]; changed: boolean }
  | { action: 'no_new_topics'; nextSeenIds: number[]; changed: boolean }
  | { action: 'defer_quiet_hours' }
  | { action: 'defer_cooldown' }
  | {
      action: 'notify';
      newTopics: TopicSummary[];
      nextSeenIds: number[];
      notification: FormattedHotTopicNotification;
    };

function sanitizePositiveIntIds(ids: readonly number[]): number[] {
  const seen = new Set<number>();
  const valid: number[] = [];
  for (const id of ids) {
    if (typeof id === 'number' && Number.isSafeInteger(id) && id > 0 && !seen.has(id)) {
      seen.add(id);
      valid.push(id);
    }
  }
  return valid;
}

export function parseSeenHotTopicIds(raw: string | null): number[] | null {
  if (raw === null) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return null;
    return sanitizePositiveIntIds(parsed as number[]);
  } catch {
    return null;
  }
}

export function mergeSeenHotTopicIds(
  existing: readonly number[] | null,
  incomingIds: readonly number[],
  maxSize = MAX_SEEN_HOT_TOPIC_IDS,
): number[] {
  const validIncoming = sanitizePositiveIntIds(incomingIds);
  const incomingSet = new Set(validIncoming);
  const retainedExisting = existing
    ? sanitizePositiveIntIds(existing).filter((id) => !incomingSet.has(id))
    : [];
  const merged = [...retainedExisting, ...validIncoming];
  return merged.length > maxSize ? merged.slice(merged.length - maxSize) : merged;
}

export function hasNewIds(
  existing: readonly number[] | null,
  incomingIds: readonly number[],
): boolean {
  if (existing === null) return true;
  const seenSet = new Set(existing);
  return incomingIds.some(
    (id) => typeof id === 'number' && Number.isSafeInteger(id) && id > 0 && !seenSet.has(id),
  );
}

export function isWithinCooldown(
  nowMs: number,
  lastNotifiedAt: number | null,
  cooldownMinutes = HOT_TOPIC_COOLDOWN_MINUTES,
): boolean {
  if (
    lastNotifiedAt === null ||
    !Number.isFinite(lastNotifiedAt) ||
    lastNotifiedAt <= 0 ||
    cooldownMinutes <= 0
  ) {
    return false;
  }
  return nowMs - lastNotifiedAt < cooldownMinutes * 60 * 1000;
}

export function formatHotTopicNotification(
  items: readonly TopicSummary[],
): FormattedHotTopicNotification {
  const first = items[0];
  if (items.length <= 1) {
    const nodeTitle = first.node?.title?.trim() || first.node?.name?.trim();
    const title = nodeTitle ? `今日新热帖 · ${nodeTitle}` : '今日新热帖';
    const topicTitle = first.title.trim();
    const body = first.replies > 0 ? `${topicTitle}（${first.replies} 条回复）` : topicTitle;
    return {
      title,
      body,
      route: `/topic/${first.id}`,
    };
  }

  return {
    title: `今日新增 ${items.length} 条热帖`,
    body: `「${first.title.trim()}」等 ${items.length} 个热门讨论`,
    route: '/',
    homeTab: 'hot',
  };
}

function isTopicModerated(topic: TopicSummary, moderation?: HotTopicModerationSnapshot): boolean {
  if (!moderation) return false;
  if (moderation.hiddenTopicIds.has(topic.id)) return true;
  if (topic.member?.id && moderation.blockedMemberIds.has(topic.member.id)) return true;
  const username = topic.member?.username?.trim().toLowerCase();
  if (username && moderation.blockedUsers.has(username)) return true;
  return false;
}

export interface EvaluateHotTopicNotificationInput {
  topics: readonly TopicSummary[];
  seenIds: readonly number[] | null;
  moderation?: HotTopicModerationSnapshot;
  now: Date;
  lastNotifiedAt: number | null;
  inQuietHours?: boolean;
  isForeground: boolean;
  ignoreRateLimits?: boolean;
}

export function evaluateHotTopicNotification(
  input: EvaluateHotTopicNotificationInput,
): HotTopicEvaluationResult {
  const {
    topics,
    seenIds,
    moderation,
    now,
    lastNotifiedAt,
    inQuietHours = false,
    isForeground,
    ignoreRateLimits = false,
  } = input;

  const validTopics = topics.filter(
    (topic) => typeof topic.id === 'number' && Number.isSafeInteger(topic.id) && topic.id > 0,
  );
  if (validTopics.length === 0) {
    return { action: 'noop' };
  }

  const allIds = validTopics.map((topic) => topic.id);

  if (seenIds === null) {
    return {
      action: 'seed_baseline',
      nextSeenIds: mergeSeenHotTopicIds(null, allIds),
    };
  }

  if (isForeground && !ignoreRateLimits) {
    const changed = hasNewIds(seenIds, allIds);
    return {
      action: 'absorb_foreground',
      nextSeenIds: changed ? mergeSeenHotTopicIds(seenIds, allIds) : [...seenIds],
      changed,
    };
  }

  const seenSet = new Set(seenIds);
  const visibleNewTopics = validTopics.filter(
    (topic) => !seenSet.has(topic.id) && !isTopicModerated(topic, moderation),
  );

  if (visibleNewTopics.length === 0) {
    const changed = hasNewIds(seenIds, allIds);
    return {
      action: 'no_new_topics',
      nextSeenIds: changed ? mergeSeenHotTopicIds(seenIds, allIds) : [...seenIds],
      changed,
    };
  }

  if (!ignoreRateLimits && inQuietHours) {
    return { action: 'defer_quiet_hours' };
  }

  if (!ignoreRateLimits && isWithinCooldown(now.getTime(), lastNotifiedAt)) {
    return { action: 'defer_cooldown' };
  }

  const sortedNewTopics = visibleNewTopics
    .map((topic, index) => ({ topic, index }))
    .sort((a, b) => (b.topic.replies ?? 0) - (a.topic.replies ?? 0) || a.index - b.index)
    .map((entry) => entry.topic);

  return {
    action: 'notify',
    newTopics: sortedNewTopics,
    nextSeenIds: mergeSeenHotTopicIds(seenIds, allIds),
    notification: formatHotTopicNotification(sortedNewTopics),
  };
}
