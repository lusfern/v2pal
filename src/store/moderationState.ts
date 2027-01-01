export interface BlockedUserRecord {
  username: string;
  blockedAt: number;
}

export interface HiddenTopicRecord {
  id: number;
  title?: string;
  hiddenAt: number;
}

export interface SyncedBlockedMemberProfile {
  id: number;
  username: string;
  avatar?: string;
  resolvedAt: number;
}

export interface SyncedBlacklistState {
  blockedMemberIds: number[];
  ignoredTopicIds: number[];
  syncedAt: number | null;
}

export interface ModerationState {
  blockedUsers: BlockedUserRecord[];
  hiddenTopics: HiddenTopicRecord[];
  hiddenReplyIds: number[];
}

export interface CombinedModerationSnapshot {
  usernames: Set<string>;
  memberIds: Set<number>;
  topicIds: Set<number>;
}

export const EMPTY_STATE: ModerationState = {
  blockedUsers: [],
  hiddenTopics: [],
  hiddenReplyIds: [],
};

export const EMPTY_SYNCED_BLACKLIST: SyncedBlacklistState = {
  blockedMemberIds: [],
  ignoredTopicIds: [],
  syncedAt: null,
};

export function areSameNumberSets(a: readonly number[], b: readonly number[]): boolean {
  if (a.length !== b.length) return false;
  if (a.length === 0) return true;
  let allMatch = true;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) {
      allMatch = false;
      break;
    }
  }
  if (allMatch) return true;
  const setA = new Set(a);
  if (setA.size !== b.length) return false;
  for (let i = 0; i < b.length; i += 1) {
    if (!setA.has(b[i])) return false;
  }
  return true;
}

export function buildCombinedSnapshot(
  local: ModerationState,
  synced: SyncedBlacklistState,
  profiles: Record<number, SyncedBlockedMemberProfile>,
): CombinedModerationSnapshot {
  const usernames = new Set(local.blockedUsers.map((u) => u.username.toLowerCase()));
  const memberIds = new Set<number>();

  for (const id of synced.blockedMemberIds) {
    if (id > 0) {
      memberIds.add(id);
      const profile = profiles[id];
      if (profile?.username) {
        usernames.add(profile.username.toLowerCase());
      }
    }
  }

  const topicIds = new Set(local.hiddenTopics.map((t) => t.id));
  for (const topicId of synced.ignoredTopicIds) {
    if (topicId > 0) {
      topicIds.add(topicId);
    }
  }

  return { usernames, memberIds, topicIds };
}

export function matchesModeratedTopic(
  snapshot: CombinedModerationSnapshot,
  topicId: number,
  authorUsername?: string | null,
  authorMemberId?: number | null,
): boolean {
  if (snapshot.topicIds.has(topicId)) return true;
  if (authorMemberId && snapshot.memberIds.has(authorMemberId)) return true;
  if (authorUsername && snapshot.usernames.has(authorUsername.trim().toLowerCase())) {
    return true;
  }
  return false;
}

export function sanitizeState(raw: unknown): ModerationState {
  if (!raw || typeof raw !== 'object') return EMPTY_STATE;
  const data = raw as Partial<ModerationState>;

  const seenUsers = new Set<string>();
  const blockedUsers: BlockedUserRecord[] = [];
  if (Array.isArray(data.blockedUsers)) {
    for (const item of data.blockedUsers) {
      if (!item || typeof item !== 'object') continue;
      const username = typeof item.username === 'string' ? item.username.trim() : '';
      if (!username) continue;
      const key = username.toLowerCase();
      if (seenUsers.has(key)) continue;
      seenUsers.add(key);
      blockedUsers.push({
        username,
        blockedAt: typeof item.blockedAt === 'number' ? item.blockedAt : Date.now(),
      });
    }
  }

  const seenTopics = new Set<number>();
  const hiddenTopics: HiddenTopicRecord[] = [];
  if (Array.isArray(data.hiddenTopics)) {
    for (const item of data.hiddenTopics) {
      if (!item || typeof item !== 'object') continue;
      const id = typeof item.id === 'number' ? item.id : 0;
      if (id <= 0 || seenTopics.has(id)) continue;
      seenTopics.add(id);
      hiddenTopics.push({
        id,
        title: typeof item.title === 'string' ? item.title : undefined,
        hiddenAt: typeof item.hiddenAt === 'number' ? item.hiddenAt : Date.now(),
      });
    }
  }

  const hiddenReplyIds = Array.isArray(data.hiddenReplyIds)
    ? Array.from(
        new Set(data.hiddenReplyIds.filter((id): id is number => typeof id === 'number' && id > 0)),
      )
    : [];

  return { blockedUsers, hiddenTopics, hiddenReplyIds };
}

export function sanitizePositiveIdArray(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<number>();
  const result: number[] = [];
  for (const item of raw) {
    const id = typeof item === 'number' ? item : Number(item);
    if (Number.isInteger(id) && id > 0 && !seen.has(id)) {
      seen.add(id);
      result.push(id);
    }
  }
  return result;
}

export function sanitizeSyncedBlacklist(raw: unknown): SyncedBlacklistState {
  if (!raw || typeof raw !== 'object') return EMPTY_SYNCED_BLACKLIST;
  const data = raw as Partial<SyncedBlacklistState>;
  return {
    blockedMemberIds: sanitizePositiveIdArray(data.blockedMemberIds),
    ignoredTopicIds: sanitizePositiveIdArray(data.ignoredTopicIds),
    syncedAt: typeof data.syncedAt === 'number' && data.syncedAt > 0 ? data.syncedAt : null,
  };
}

export function sanitizeMemberProfiles(raw: unknown): Record<number, SyncedBlockedMemberProfile> {
  if (!raw || typeof raw !== 'object') return {};
  const result: Record<number, SyncedBlockedMemberProfile> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!value || typeof value !== 'object') continue;
    const candidate = value as Partial<SyncedBlockedMemberProfile>;
    const id = typeof candidate.id === 'number' ? candidate.id : Number(key);
    const username = typeof candidate.username === 'string' ? candidate.username.trim() : '';
    if (!Number.isInteger(id) || id <= 0 || !username) continue;
    result[id] = {
      id,
      username,
      avatar: typeof candidate.avatar === 'string' ? candidate.avatar : undefined,
      resolvedAt: typeof candidate.resolvedAt === 'number' ? candidate.resolvedAt : Date.now(),
    };
  }
  return result;
}

/**
 * All sign-in screens display SigninLegalFooter ("继续登录即表示你已阅读并同意《用户协议与社区规范》与《隐私政策》"),
 * so a signed-in session already implies EULA acceptance without prompting again on reply/post.
 */
export function resolveEffectiveEulaAccepted(
  storedAccepted: boolean,
  auth: { hasWebSession: boolean; hasToken: boolean },
): boolean {
  return storedAccepted || auth.hasWebSession || auth.hasToken;
}
