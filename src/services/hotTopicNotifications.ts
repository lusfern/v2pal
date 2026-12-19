import type { TopicSummary } from '@/api/types';

export const HOT_TOPIC_COOLDOWN_MINUTES = 180;
export const HOT_TOPIC_COOLDOWN_MIN_MINUTES = 30;
export const HOT_TOPIC_COOLDOWN_MAX_MINUTES = 1440;
export const HOT_TOPIC_COOLDOWN_PRESETS = [
  { minutes: 60, label: '1 小时' },
  { minutes: 120, label: '2 小时' },
  { minutes: 180, label: '3 小时' },
  { minutes: 360, label: '6 小时' },
  { minutes: 720, label: '12 小时' },
  { minutes: 1440, label: '24 小时' },
] as const;
export const MAX_SEEN_HOT_TOPIC_IDS = 120;

export function normalizeHotTopicCooldownMinutes(
  value: unknown,
  fallback = HOT_TOPIC_COOLDOWN_MINUTES,
): number {
  const num =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim() !== ''
        ? Number(value.trim())
        : Number.NaN;
  if (
    !Number.isInteger(num) ||
    num < HOT_TOPIC_COOLDOWN_MIN_MINUTES ||
    num > HOT_TOPIC_COOLDOWN_MAX_MINUTES
  ) {
    return fallback;
  }
  return num;
}

export function parseHotTopicCooldownMinutes(
  raw: string | null,
  fallback = HOT_TOPIC_COOLDOWN_MINUTES,
): number {
  if (raw === null) return fallback;
  return normalizeHotTopicCooldownMinutes(raw, fallback);
}

export function formatHotTopicCooldown(minutes: number): string {
  const normalized = normalizeHotTopicCooldownMinutes(minutes);
  if (normalized % 60 === 0) {
    return `${normalized / 60} 小时`;
  }
  return `${normalized} 分钟`;
}

export interface HotTopicModerationSnapshot {
  blockedUsers: ReadonlySet<string>;
  blockedMemberIds: ReadonlySet<number>;
  hiddenTopicIds: ReadonlySet<number>;
}

export interface FormattedHotTopicNotification {
  title: string;
  body: string;
  route: string;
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
  const nodeTitle = first.node?.title?.trim() || first.node?.name?.trim();
  const title = nodeTitle ? `正在热议 · ${nodeTitle}` : '正在热议';
  const topicTitle = first.title.trim();
  const body = first.replies > 0 ? `${topicTitle}（${first.replies} 条回复）` : topicTitle;
  return {
    title,
    body,
    route: `/topic/${first.id}`,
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
  cooldownMinutes?: number;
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
    cooldownMinutes = HOT_TOPIC_COOLDOWN_MINUTES,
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

  if (!ignoreRateLimits && isWithinCooldown(now.getTime(), lastNotifiedAt, cooldownMinutes)) {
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
