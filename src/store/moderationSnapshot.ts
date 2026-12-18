import {
  buildCombinedSnapshot,
  type CombinedModerationSnapshot,
  EMPTY_STATE,
  EMPTY_SYNCED_BLACKLIST,
  matchesModeratedTopic,
  type ModerationState,
  sanitizeMemberProfiles,
  sanitizeState,
  sanitizeSyncedBlacklist,
  type SyncedBlacklistState,
  type SyncedBlockedMemberProfile,
} from '@/store/moderationState';
import { parseStoredWebSession, resolveWebSessionAccountKey } from '@/store/sessionStorage';
import { getPrefItem, getScopedPrefItem, getSecureItem, STORAGE_KEYS } from '@/store/storage';

// Module-level snapshot so non-React consumers (e.g., widget sync) can respect moderation filters.
let moderationSnapshot: CombinedModerationSnapshot = {
  usernames: new Set(),
  memberIds: new Set(),
  topicIds: new Set(),
};

export function syncModerationSnapshot(
  local: ModerationState,
  synced: SyncedBlacklistState = EMPTY_SYNCED_BLACKLIST,
  profiles: Record<number, SyncedBlockedMemberProfile> = {},
): void {
  moderationSnapshot = buildCombinedSnapshot(local, synced, profiles);
}

export function isTopicModeratedSnapshot(
  topicId: number,
  authorUsername?: string | null,
  authorMemberId?: number | null,
): boolean {
  return matchesModeratedTopic(moderationSnapshot, topicId, authorUsername, authorMemberId);
}

/**
 * Load moderation filters directly from storage for non-React consumers (e.g., background tasks).
 */
export async function loadModerationSnapshot(): Promise<{
  blockedUsers: Set<string>;
  blockedMemberIds: Set<number>;
  hiddenTopicIds: Set<number>;
}> {
  try {
    const [rawMod, rawWebSession, rawProfiles] = await Promise.all([
      getPrefItem(STORAGE_KEYS.MODERATION),
      getSecureItem(STORAGE_KEYS.WEB_SESSION),
      getPrefItem(STORAGE_KEYS.BLOCKED_MEMBER_PROFILES),
    ]);

    const parsedMod = rawMod ? sanitizeState(JSON.parse(rawMod)) : EMPTY_STATE;
    const parsedProfiles = rawProfiles ? sanitizeMemberProfiles(JSON.parse(rawProfiles)) : {};

    let parsedSynced = EMPTY_SYNCED_BLACKLIST;
    const webSession = parseStoredWebSession(rawWebSession);
    const accountKey = resolveWebSessionAccountKey(webSession);
    if (accountKey) {
      try {
        const rawSynced = await getScopedPrefItem(STORAGE_KEYS.SYNCED_BLACKLIST, accountKey);
        if (rawSynced) {
          parsedSynced = sanitizeSyncedBlacklist(JSON.parse(rawSynced));
        }
      } catch {
        parsedSynced = EMPTY_SYNCED_BLACKLIST;
      }
    }

    syncModerationSnapshot(parsedMod, parsedSynced, parsedProfiles);
    return {
      blockedUsers: moderationSnapshot.usernames,
      blockedMemberIds: moderationSnapshot.memberIds,
      hiddenTopicIds: moderationSnapshot.topicIds,
    };
  } catch {
    return {
      blockedUsers: new Set(),
      blockedMemberIds: new Set(),
      hiddenTopicIds: new Set(),
    };
  }
}
