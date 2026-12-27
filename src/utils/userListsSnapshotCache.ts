import AsyncStorage from '@react-native-async-storage/async-storage';
import type { InfiniteData, QueryClient, QueryKey } from '@tanstack/react-query';

import type { BalanceInfo } from '@/api/parsers';
import type {
  Member,
  MemberRepliesResult,
  MemberReplyItem,
  NodeSummary,
  NotificationItem,
  NotificationKind,
  NotificationTargetKind,
  PaginatedResult,
  TopicSummary,
} from '@/api/types';
import { trimTopicForSnapshot } from '@/utils/homeSnapshotCache';

export const USER_LISTS_SNAPSHOT_STORAGE_KEY = 'v2pal_user_lists_snapshot_v1';
export const USER_LISTS_SNAPSHOT_VERSION = 1 as const;
export const USER_LISTS_SNAPSHOT_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
export const USER_LISTS_STALE_UPDATED_AT = 1;

export const MAX_MEMBER_TOPICS_SNAPSHOT_ITEMS = 30;
export const MAX_MEMBER_REPLIES_SNAPSHOT_ITEMS = 30;
export const MAX_FAVORITE_TOPICS_SNAPSHOT_ITEMS = 30;
export const MAX_FAVORITE_NODES_SNAPSHOT_ITEMS = 120;
export const MAX_NOTIFICATIONS_SNAPSHOT_ITEMS = 50;
export const MAX_REPLY_CONTENT_CHARS = 500;
export const MAX_NOTIFICATION_PAYLOAD_CHARS = 500;
export const MAX_MEMBER_TAGLINE_CHARS = 200;
export const MAX_MEMBER_BIO_CHARS = 500;
export const MAX_MEMBER_URL_CHARS = 300;
export const SAVE_DEBOUNCE_MS = 1_000;
export const SAVE_TOUCH_INTERVAL_MS = 60 * 60 * 1000;

const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;
const VALID_NOTIFICATION_KINDS = new Set<NotificationKind>([
  'reply',
  'mention',
  'collect',
  'thank',
  'other',
]);

export interface UserListsSnapshotScope {
  accountKey: string;
  username?: string;
  hasWebSession: boolean;
}

export interface UserListsSnapshotV1 {
  version: 1;
  savedAt: number;
  accountKey: string;
  username?: string;
  member?: Member;
  balance?: BalanceInfo;
  memberTopics?: PaginatedResult<TopicSummary>;
  memberReplies?: MemberRepliesResult;
  favoriteTopics?: PaginatedResult<TopicSummary>;
  favoriteNodes?: NodeSummary[];
  notifications?: PaginatedResult<NotificationItem>;
}

export interface UserListsSnapshotKeyBuilders {
  meKey?: QueryKey;
  memberTopicsKey: (username: string) => QueryKey;
  memberRepliesKey: (username: string) => QueryKey;
  favoriteTopicsKey: QueryKey;
  favoriteNodesKey: QueryKey;
  notificationsKey: QueryKey;
}

export interface SeedUserListsSnapshotOutcome {
  seededMember: boolean;
  seededMemberTopics: boolean;
  seededMemberReplies: boolean;
  seededFavoriteTopics: boolean;
  seededFavoriteNodes: boolean;
  seededNotifications: boolean;
}

function optionalNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

function optionalPositiveSafeInt(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

function optionalNonNegativeSafeInt(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
    ? value
    : undefined;
}

function optionalNonNegativeFiniteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
}

function clipText(value: unknown, maxChars: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return trimmed.slice(0, maxChars);
}

function resolvePaginatedSource(source: unknown): PaginatedResult<unknown>['source'] {
  return source === 'v2' || source === 'v1' || source === 'web' ? source : 'web';
}

/** Validate, deduplicate, and cap a topic-based first page (allows legitimate empty lists). */
export function trimTopicPageForUserLists(
  raw: unknown,
  maxItems: number,
): PaginatedResult<TopicSummary> | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Partial<PaginatedResult<TopicSummary>>;
  if (!Array.isArray(candidate.items)) {
    return null;
  }

  const seen = new Set<number>();
  const items: TopicSummary[] = [];
  for (const entry of candidate.items) {
    const trimmed = trimTopicForSnapshot(entry);
    if (!trimmed || seen.has(trimmed.id)) continue;
    seen.add(trimmed.id);
    items.push(trimmed);
    if (items.length >= maxItems) break;
  }

  return {
    items,
    page: 1,
    hasMore: Boolean(candidate.hasMore),
    source: resolvePaginatedSource(candidate.source),
  };
}

function trimMemberReplyItem(raw: unknown): MemberReplyItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Partial<MemberReplyItem>;
  const id = optionalNonEmptyString(candidate.id);
  const topicId = optionalPositiveSafeInt(candidate.topicId);
  const topicTitle = optionalNonEmptyString(candidate.topicTitle);
  if (!id || topicId === undefined || !topicTitle || typeof candidate.content !== 'string') {
    return null;
  }

  const topicAuthor = optionalNonEmptyString(candidate.topicAuthor);
  const nodeName = optionalNonEmptyString(candidate.nodeName);
  const nodeTitle = optionalNonEmptyString(candidate.nodeTitle);
  const timeText = typeof candidate.timeText === 'string' ? candidate.timeText.trim() : '';

  return {
    id,
    topicId,
    topicTitle,
    ...(topicAuthor ? { topicAuthor } : {}),
    ...(nodeName ? { nodeName } : {}),
    ...(nodeTitle ? { nodeTitle } : {}),
    content: candidate.content.slice(0, MAX_REPLY_CONTENT_CHARS),
    timeText,
  };
}

/** Validate, deduplicate, and cap a first-page MemberRepliesResult (allows empty/private lists). */
export function trimMemberRepliesPageForSnapshot(
  raw: unknown,
  maxItems = MAX_MEMBER_REPLIES_SNAPSHOT_ITEMS,
): MemberRepliesResult | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Partial<MemberRepliesResult>;
  if (!Array.isArray(candidate.items)) {
    return null;
  }

  const seen = new Set<string>();
  const items: MemberReplyItem[] = [];
  for (const entry of candidate.items) {
    const trimmed = trimMemberReplyItem(entry);
    if (!trimmed || seen.has(trimmed.id)) continue;
    seen.add(trimmed.id);
    items.push(trimmed);
    if (items.length >= maxItems) break;
  }

  return {
    items,
    isPrivate: Boolean(candidate.isPrivate),
    page: 1,
    hasMore: Boolean(candidate.hasMore),
  };
}

/** Validate, deduplicate, and cap favorite NodeSummary items (allows empty lists). */
export function trimFavoriteNodesForSnapshot(
  raw: unknown,
  maxItems = MAX_FAVORITE_NODES_SNAPSHOT_ITEMS,
): NodeSummary[] | null {
  if (!Array.isArray(raw)) return null;

  const seen = new Set<string>();
  const items: NodeSummary[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const candidate = entry as Partial<NodeSummary>;
    const name = optionalNonEmptyString(candidate.name);
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const title = optionalNonEmptyString(candidate.title) ?? name;
    const avatar = optionalNonEmptyString(candidate.avatar);
    const topics = optionalNonNegativeFiniteNumber(candidate.topics);

    items.push({
      name,
      title,
      ...(avatar ? { avatar } : {}),
      ...(topics !== undefined ? { topics } : {}),
    });
    if (items.length >= maxItems) break;
  }

  return items;
}

/** Trim a NotificationItem for disk persistence, intentionally stripping ephemeral `once` CSRF tokens. */
export function trimNotificationItemForSnapshot(raw: unknown): NotificationItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Partial<NotificationItem>;
  const id = optionalPositiveSafeInt(candidate.id);
  const kind = candidate.kind;
  const actorUsername = optionalNonEmptyString(candidate.actorUsername);
  if (
    id === undefined ||
    typeof kind !== 'string' ||
    !VALID_NOTIFICATION_KINDS.has(kind as NotificationKind) ||
    !actorUsername ||
    typeof candidate.summary !== 'string' ||
    typeof candidate.rawText !== 'string'
  ) {
    return null;
  }

  const actorMemberId = optionalPositiveSafeInt(candidate.actorMemberId);
  const targetKind: NotificationTargetKind | undefined =
    candidate.targetKind === 'topic' || candidate.targetKind === 'reply'
      ? candidate.targetKind
      : undefined;
  const actorAvatar = optionalNonEmptyString(candidate.actorAvatar);
  const topicId = optionalPositiveSafeInt(candidate.topicId);
  const topicTitle = optionalNonEmptyString(candidate.topicTitle);
  const payload = clipText(candidate.payload, MAX_NOTIFICATION_PAYLOAD_CHARS);
  const created = optionalNonNegativeFiniteNumber(candidate.created) ?? 0;
  const timeText = optionalNonEmptyString(candidate.timeText);

  return {
    id,
    kind: kind as NotificationKind,
    ...(targetKind ? { targetKind } : {}),
    actorUsername,
    ...(actorMemberId !== undefined ? { actorMemberId } : {}),
    ...(actorAvatar ? { actorAvatar } : {}),
    ...(topicId !== undefined ? { topicId } : {}),
    ...(topicTitle ? { topicTitle } : {}),
    summary: candidate.summary,
    ...(payload ? { payload } : {}),
    created,
    rawText: candidate.rawText.slice(0, MAX_NOTIFICATION_PAYLOAD_CHARS),
    ...(timeText ? { timeText } : {}),
  };
}

/** Validate, deduplicate, and cap a first-page NotificationItem payload (allows empty lists). */
export function trimNotificationsPageForSnapshot(
  raw: unknown,
  maxItems = MAX_NOTIFICATIONS_SNAPSHOT_ITEMS,
): PaginatedResult<NotificationItem> | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Partial<PaginatedResult<NotificationItem>>;
  if (!Array.isArray(candidate.items)) {
    return null;
  }

  const seen = new Set<number>();
  const items: NotificationItem[] = [];
  for (const entry of candidate.items) {
    const trimmed = trimNotificationItemForSnapshot(entry);
    if (!trimmed || seen.has(trimmed.id)) continue;
    seen.add(trimmed.id);
    items.push(trimmed);
    if (items.length >= maxItems) break;
  }

  return {
    items,
    page: 1,
    hasMore: Boolean(candidate.hasMore),
    source: resolvePaginatedSource(candidate.source),
  };
}

/** Validate and cap a Member profile summary for local snapshot persistence. */
export function trimMemberForSnapshot(raw: unknown): Member | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Partial<Member>;
  const id = optionalPositiveSafeInt(candidate.id);
  const username = optionalNonEmptyString(candidate.username);
  if (id === undefined || !username) {
    return null;
  }

  const avatar = optionalNonEmptyString(candidate.avatar);
  const tagline = clipText(candidate.tagline, MAX_MEMBER_TAGLINE_CHARS);
  const bio = clipText(candidate.bio, MAX_MEMBER_BIO_CHARS);
  const url = clipText(candidate.url, MAX_MEMBER_URL_CHARS);
  const website = clipText(candidate.website, MAX_MEMBER_URL_CHARS);
  const twitter = clipText(candidate.twitter, MAX_MEMBER_TAGLINE_CHARS);
  const github = clipText(candidate.github, MAX_MEMBER_TAGLINE_CHARS);
  const created = optionalNonNegativeFiniteNumber(candidate.created);
  const proTier = optionalPositiveSafeInt(candidate.proTier);
  const isPro = candidate.isPro === true || proTier !== undefined;

  return {
    id,
    username,
    ...(avatar ? { avatar } : {}),
    ...(tagline ? { tagline } : {}),
    ...(bio ? { bio } : {}),
    ...(url ? { url } : {}),
    ...(website ? { website } : {}),
    ...(twitter ? { twitter } : {}),
    ...(github ? { github } : {}),
    ...(created !== undefined ? { created } : {}),
    ...(isPro ? { isPro: true } : {}),
    ...(proTier !== undefined ? { proTier } : {}),
  };
}

/** Validate coin balance for display snapshot persistence, stripping ephemeral unreadNotifications. */
export function trimBalanceForSnapshot(raw: unknown): BalanceInfo | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Partial<BalanceInfo>;
  const diamond = optionalNonNegativeFiniteNumber(candidate.diamond);
  const gold = optionalNonNegativeSafeInt(candidate.gold);
  const silver = optionalNonNegativeSafeInt(candidate.silver);
  const bronze = optionalNonNegativeSafeInt(candidate.bronze);
  if (gold === undefined || silver === undefined || bronze === undefined) {
    return null;
  }

  return {
    ...(diamond !== undefined && diamond > 0 ? { diamond } : {}),
    gold,
    silver,
    bronze,
    unreadNotifications: 0,
  };
}

/** Parse and validate a serialized UserLists snapshot from storage, rejecting stale or malformed payloads. */
export function parseUserListsSnapshot(
  raw: string | null,
  now = Date.now(),
): UserListsSnapshotV1 | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;

  const candidate = parsed as Partial<UserListsSnapshotV1>;
  if (candidate.version !== USER_LISTS_SNAPSHOT_VERSION) return null;

  const accountKey = optionalNonEmptyString(candidate.accountKey);
  if (!accountKey || accountKey === 'guest') return null;

  const savedAt = optionalNonNegativeFiniteNumber(candidate.savedAt);
  if (
    savedAt === undefined ||
    savedAt <= 0 ||
    now - savedAt > USER_LISTS_SNAPSHOT_MAX_AGE_MS ||
    savedAt > now + MAX_FUTURE_SKEW_MS
  ) {
    return null;
  }

  const username = optionalNonEmptyString(candidate.username);
  const rawMember = trimMemberForSnapshot(candidate.member) ?? undefined;
  const member =
    rawMember &&
    (!username || rawMember.username.toLowerCase() === username.toLowerCase()) &&
    `user:${rawMember.username.toLowerCase()}` === accountKey
      ? rawMember
      : undefined;
  const balance = trimBalanceForSnapshot(candidate.balance) ?? undefined;
  const memberTopics =
    trimTopicPageForUserLists(candidate.memberTopics, MAX_MEMBER_TOPICS_SNAPSHOT_ITEMS) ??
    undefined;
  const memberReplies =
    trimMemberRepliesPageForSnapshot(candidate.memberReplies, MAX_MEMBER_REPLIES_SNAPSHOT_ITEMS) ??
    undefined;
  const favoriteTopics =
    trimTopicPageForUserLists(candidate.favoriteTopics, MAX_FAVORITE_TOPICS_SNAPSHOT_ITEMS) ??
    undefined;
  const favoriteNodes =
    trimFavoriteNodesForSnapshot(candidate.favoriteNodes, MAX_FAVORITE_NODES_SNAPSHOT_ITEMS) ??
    undefined;
  const notifications =
    trimNotificationsPageForSnapshot(candidate.notifications, MAX_NOTIFICATIONS_SNAPSHOT_ITEMS) ??
    undefined;

  if (
    !member &&
    !balance &&
    !memberTopics &&
    !memberReplies &&
    !favoriteTopics &&
    !favoriteNodes &&
    !notifications
  ) {
    return null;
  }

  return {
    version: USER_LISTS_SNAPSHOT_VERSION,
    savedAt,
    accountKey,
    ...(username ? { username } : {}),
    ...(member ? { member } : {}),
    ...(balance ? { balance } : {}),
    ...(memberTopics ? { memberTopics } : {}),
    ...(memberReplies ? { memberReplies } : {}),
    ...(favoriteTopics ? { favoriteTopics } : {}),
    ...(favoriteNodes ? { favoriteNodes } : {}),
    ...(notifications ? { notifications } : {}),
  };
}

/** Build a trimmed snapshot by merging freshly fetched sections with compatible previously cached sections. */
export function buildUserListsSnapshot(input: {
  scope: UserListsSnapshotScope;
  previous?: UserListsSnapshotV1 | null;
  member?: Member;
  balance?: BalanceInfo | null;
  memberTopicsPage?: PaginatedResult<TopicSummary>;
  memberRepliesPage?: MemberRepliesResult;
  favoriteTopicsPage?: PaginatedResult<TopicSummary>;
  favoriteNodes?: NodeSummary[];
  notificationsPage?: PaginatedResult<NotificationItem>;
  now?: number;
}): UserListsSnapshotV1 | null {
  const accountKey = optionalNonEmptyString(input.scope.accountKey);
  if (!accountKey || accountKey === 'guest') return null;

  const prev = input.previous;
  const prevMatchesAccount = Boolean(prev && prev.accountKey === accountKey);
  const scopeUsername = optionalNonEmptyString(input.scope.username);
  const prevUsername = prevMatchesAccount ? optionalNonEmptyString(prev?.username) : undefined;
  const canInheritMemberLists = scopeUsername
    ? Boolean(prevUsername && scopeUsername.toLowerCase() === prevUsername.toLowerCase())
    : Boolean(prevMatchesAccount && prevUsername);
  const resolvedUsername = scopeUsername ?? prevUsername;

  const trimmedInputMember = trimMemberForSnapshot(input.member);
  const validInputMember =
    trimmedInputMember &&
    (!resolvedUsername ||
      trimmedInputMember.username.toLowerCase() === resolvedUsername.toLowerCase()) &&
    `user:${trimmedInputMember.username.toLowerCase()}` === accountKey
      ? trimmedInputMember
      : null;
  const member =
    validInputMember ?? (canInheritMemberLists ? prev?.member : undefined);
  const balance = input.scope.hasWebSession
    ? (trimBalanceForSnapshot(input.balance) ?? (prevMatchesAccount ? prev?.balance : undefined))
    : undefined;

  const memberTopics =
    trimTopicPageForUserLists(input.memberTopicsPage, MAX_MEMBER_TOPICS_SNAPSHOT_ITEMS) ??
    (canInheritMemberLists ? prev?.memberTopics : undefined);
  const memberReplies =
    trimMemberRepliesPageForSnapshot(input.memberRepliesPage, MAX_MEMBER_REPLIES_SNAPSHOT_ITEMS) ??
    (canInheritMemberLists ? prev?.memberReplies : undefined);
  const favoriteTopics =
    trimTopicPageForUserLists(input.favoriteTopicsPage, MAX_FAVORITE_TOPICS_SNAPSHOT_ITEMS) ??
    (prevMatchesAccount ? prev?.favoriteTopics : undefined);
  const favoriteNodes =
    trimFavoriteNodesForSnapshot(input.favoriteNodes, MAX_FAVORITE_NODES_SNAPSHOT_ITEMS) ??
    (prevMatchesAccount ? prev?.favoriteNodes : undefined);
  const notifications =
    trimNotificationsPageForSnapshot(input.notificationsPage, MAX_NOTIFICATIONS_SNAPSHOT_ITEMS) ??
    (prevMatchesAccount ? prev?.notifications : undefined);

  if (
    !member &&
    !balance &&
    !memberTopics &&
    !memberReplies &&
    !favoriteTopics &&
    !favoriteNodes &&
    !notifications
  ) {
    return null;
  }

  return {
    version: USER_LISTS_SNAPSHOT_VERSION,
    savedAt: input.now ?? Date.now(),
    accountKey,
    ...(resolvedUsername ? { username: resolvedUsername } : {}),
    ...(member ? { member } : {}),
    ...(balance ? { balance } : {}),
    ...(memberTopics ? { memberTopics } : {}),
    ...(memberReplies ? { memberReplies } : {}),
    ...(favoriteTopics ? { favoriteTopics } : {}),
    ...(favoriteNodes ? { favoriteNodes } : {}),
    ...(notifications ? { notifications } : {}),
  };
}

/** Seed a validated snapshot into TanStack Query with stale timestamps so queries render immediately and still refetch. */
export function seedUserListsSnapshotToQueryClient(
  queryClient: QueryClient,
  snapshot: UserListsSnapshotV1,
  scope: UserListsSnapshotScope,
  keys: UserListsSnapshotKeyBuilders,
): SeedUserListsSnapshotOutcome {
  const outcome: SeedUserListsSnapshotOutcome = {
    seededMember: false,
    seededMemberTopics: false,
    seededMemberReplies: false,
    seededFavoriteTopics: false,
    seededFavoriteNodes: false,
    seededNotifications: false,
  };

  if (scope.accountKey === 'guest' || snapshot.accountKey !== scope.accountKey) {
    return outcome;
  }

  const scopeUsername = optionalNonEmptyString(scope.username);
  const snapshotUsername = optionalNonEmptyString(snapshot.username);
  const usernameMatches = Boolean(
    scopeUsername &&
    snapshotUsername &&
    scopeUsername.toLowerCase() === snapshotUsername.toLowerCase(),
  );

  if (keys.meKey && snapshot.member) {
    const memberMatchesScope = scopeUsername
      ? snapshot.member.username.toLowerCase() === scopeUsername.toLowerCase()
      : `user:${snapshot.member.username.toLowerCase()}` === scope.accountKey;
    if (memberMatchesScope && queryClient.getQueryData(keys.meKey) === undefined) {
      queryClient.setQueryData<Member>(keys.meKey, snapshot.member, {
        updatedAt: USER_LISTS_STALE_UPDATED_AT,
      });
      outcome.seededMember = true;
    }
  }

  if (usernameMatches && snapshot.memberTopics && scopeUsername) {
    const key = keys.memberTopicsKey(scopeUsername);
    if (queryClient.getQueryData(key) === undefined) {
      queryClient.setQueryData<InfiniteData<PaginatedResult<TopicSummary>>>(
        key,
        { pages: [snapshot.memberTopics], pageParams: [1] },
        { updatedAt: USER_LISTS_STALE_UPDATED_AT },
      );
      outcome.seededMemberTopics = true;
    }
  }

  if (usernameMatches && snapshot.memberReplies && scopeUsername) {
    const key = keys.memberRepliesKey(scopeUsername);
    if (queryClient.getQueryData(key) === undefined) {
      queryClient.setQueryData<InfiniteData<MemberRepliesResult>>(
        key,
        { pages: [snapshot.memberReplies], pageParams: [1] },
        { updatedAt: USER_LISTS_STALE_UPDATED_AT },
      );
      outcome.seededMemberReplies = true;
    }
  }

  if (scope.hasWebSession && snapshot.favoriteTopics) {
    if (queryClient.getQueryData(keys.favoriteTopicsKey) === undefined) {
      queryClient.setQueryData<InfiniteData<PaginatedResult<TopicSummary>>>(
        keys.favoriteTopicsKey,
        { pages: [snapshot.favoriteTopics], pageParams: [1] },
        { updatedAt: USER_LISTS_STALE_UPDATED_AT },
      );
      outcome.seededFavoriteTopics = true;
    }
  }

  if (scope.hasWebSession && snapshot.favoriteNodes) {
    if (queryClient.getQueryData(keys.favoriteNodesKey) === undefined) {
      queryClient.setQueryData<NodeSummary[]>(keys.favoriteNodesKey, snapshot.favoriteNodes, {
        updatedAt: USER_LISTS_STALE_UPDATED_AT,
      });
      outcome.seededFavoriteNodes = true;
    }
  }

  if (snapshot.notifications) {
    if (queryClient.getQueryData(keys.notificationsKey) === undefined) {
      queryClient.setQueryData<InfiniteData<PaginatedResult<NotificationItem>>>(
        keys.notificationsKey,
        { pages: [snapshot.notifications], pageParams: [1] },
        { updatedAt: USER_LISTS_STALE_UPDATED_AT },
      );
      outcome.seededNotifications = true;
    }
  }

  return outcome;
}

let preloadPromise: Promise<UserListsSnapshotV1 | null> | null = null;
let loadedSnapshot: UserListsSnapshotV1 | null = null;
let hasPreloaded = false;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let pendingSnapshot: UserListsSnapshotV1 | null = null;
let lastSavedSignature = '';
let lastSavedAt = 0;
let generation = 0;
const snapshotListeners = new Set<() => void>();

function notifySnapshotListeners(): void {
  for (const listener of snapshotListeners) {
    listener();
  }
}

/** Subscribe to preloaded/updated UserLists snapshot changes in memory. */
export function subscribeUserListsSnapshot(listener: () => void): () => void {
  snapshotListeners.add(listener);
  return () => {
    snapshotListeners.delete(listener);
  };
}

/**
 * Read cached coin balance for the active web session without seeding `v2exKeys.balance()`
 * (avoiding stale `unreadNotifications` side effects on foreground notification sync).
 */
export function getCachedSnapshotBalance(
  accountKey: string,
  hasWebSession: boolean,
): BalanceInfo | null {
  if (!hasWebSession || !accountKey || accountKey === 'guest') {
    return null;
  }
  if (!loadedSnapshot || loadedSnapshot.accountKey !== accountKey) {
    return null;
  }
  return loadedSnapshot.balance ?? null;
}

function clearScheduledTimer(): void {
  if (saveTimer !== null) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
}

function buildSnapshotSignature(snapshot: UserListsSnapshotV1): string {
  return JSON.stringify({ ...snapshot, savedAt: 0 });
}

/** Kick off or await the initial AsyncStorage read for the UserLists snapshot. */
export function preloadUserListsSnapshot(): Promise<UserListsSnapshotV1 | null> {
  if (hasPreloaded) {
    return Promise.resolve(loadedSnapshot);
  }
  if (preloadPromise) {
    return preloadPromise;
  }

  const startGeneration = generation;
  let task!: Promise<UserListsSnapshotV1 | null>;
  task = (async () => {
    try {
      const raw = await AsyncStorage?.getItem?.(USER_LISTS_SNAPSHOT_STORAGE_KEY);
      if (generation !== startGeneration) {
        return loadedSnapshot;
      }
      const parsed = parseUserListsSnapshot(raw ?? null);
      loadedSnapshot = parsed;
      hasPreloaded = true;
      notifySnapshotListeners();
      return parsed;
    } catch {
      if (generation === startGeneration) {
        loadedSnapshot = null;
        hasPreloaded = true;
        notifySnapshotListeners();
      }
      return null;
    } finally {
      if (preloadPromise === task) {
        preloadPromise = null;
      }
    }
  })();

  preloadPromise = task;
  return task;
}

/** Synchronously inspect whether the disk snapshot preload has finished. */
export function getPreloadedUserListsSnapshot(): {
  loaded: boolean;
  snapshot: UserListsSnapshotV1 | null;
} {
  return {
    loaded: hasPreloaded,
    snapshot: loadedSnapshot,
  };
}

/** Ensure disk snapshot is preloaded and seeded into TanStack Query for the active account scope. */
export function hydrateUserListsSnapshotIfNeeded(
  queryClient: QueryClient,
  scope: UserListsSnapshotScope,
  keys: UserListsSnapshotKeyBuilders,
): void {
  if (!scope.accountKey || scope.accountKey === 'guest') return;
  const preloaded = getPreloadedUserListsSnapshot();
  if (preloaded.loaded) {
    if (preloaded.snapshot) {
      seedUserListsSnapshotToQueryClient(queryClient, preloaded.snapshot, scope, keys);
    }
    return;
  }

  void preloadUserListsSnapshot().then((snapshot) => {
    if (snapshot) {
      seedUserListsSnapshotToQueryClient(queryClient, snapshot, scope, keys);
    }
  });
}

/** Debounce persistence of the latest UserLists snapshot to AsyncStorage. */
export function scheduleUserListsSnapshotSave(
  snapshot: UserListsSnapshotV1,
  delayMs = SAVE_DEBOUNCE_MS,
): void {
  const prevBalance = loadedSnapshot?.balance;
  const prevAccountKey = loadedSnapshot?.accountKey;
  pendingSnapshot = snapshot;
  loadedSnapshot = snapshot;
  hasPreloaded = true;
  if (prevAccountKey !== snapshot.accountKey || prevBalance !== snapshot.balance) {
    notifySnapshotListeners();
  }
  clearScheduledTimer();
  saveTimer = setTimeout(() => {
    saveTimer = null;
    void flushUserListsSnapshotSave();
  }, delayMs);
}

/** Immediately flush any pending UserLists snapshot write to AsyncStorage. */
export async function flushUserListsSnapshotSave(): Promise<void> {
  clearScheduledTimer();
  const snapshot = pendingSnapshot;
  pendingSnapshot = null;
  if (!snapshot) return;

  const signature = buildSnapshotSignature(snapshot);
  if (signature === lastSavedSignature && snapshot.savedAt - lastSavedAt < SAVE_TOUCH_INTERVAL_MS) {
    return;
  }

  const writeGeneration = generation;
  try {
    await AsyncStorage?.setItem?.(USER_LISTS_SNAPSHOT_STORAGE_KEY, JSON.stringify(snapshot));
    if (generation === writeGeneration) {
      lastSavedSignature = signature;
      lastSavedAt = snapshot.savedAt;
    }
  } catch {
    // Best-effort local snapshot persistence
  }
}

/** Cancel pending snapshot writes and remove the cached UserLists snapshot from memory and disk. */
export async function clearUserListsSnapshot(): Promise<void> {
  generation += 1;
  clearScheduledTimer();
  const hadSnapshot = loadedSnapshot !== null;
  pendingSnapshot = null;
  loadedSnapshot = null;
  hasPreloaded = true;
  preloadPromise = null;
  lastSavedSignature = '';
  lastSavedAt = 0;
  if (hadSnapshot) {
    notifySnapshotListeners();
  }

  try {
    await AsyncStorage?.removeItem?.(USER_LISTS_SNAPSHOT_STORAGE_KEY);
  } catch {
    // Ignore storage removal failures
  }
}

/** Reset module-level snapshot state (for unit tests only). */
export function resetUserListsSnapshotCacheForTests(): void {
  generation += 1;
  clearScheduledTimer();
  pendingSnapshot = null;
  loadedSnapshot = null;
  hasPreloaded = false;
  preloadPromise = null;
  lastSavedSignature = '';
  lastSavedAt = 0;
  snapshotListeners.clear();
}
