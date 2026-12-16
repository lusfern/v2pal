import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import { members, subscribeWebBlacklist, type WebSession } from '@/api';
import { useAuth } from '@/store/AuthProvider';
import {
  getPrefItem,
  getScopedPrefItem,
  getSecureItem,
  setPrefItem,
  setScopedPrefItem,
  STORAGE_KEYS,
} from '@/store/storage';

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

interface SyncedBlacklistState {
  blockedMemberIds: number[];
  ignoredTopicIds: number[];
  syncedAt: number | null;
}

function areSameNumberSets(a: readonly number[], b: readonly number[]): boolean {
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

interface ModerationState {
  blockedUsers: BlockedUserRecord[];
  hiddenTopics: HiddenTopicRecord[];
  hiddenReplyIds: number[];
}

export interface BlockUserOptions {
  memberId?: number;
  syncRemote?: boolean;
}

export interface UnblockUserOptions {
  memberId?: number;
  syncRemote?: boolean;
}

interface ModerationContextValue {
  blockedUsers: BlockedUserRecord[];
  hiddenTopics: HiddenTopicRecord[];
  hiddenReplyIds: number[];
  syncedBlockedMemberIds: number[];
  syncedIgnoredTopicIds: number[];
  syncedAt: number | null;
  isSyncingRemote: boolean;
  blockedMemberProfiles: Record<number, SyncedBlockedMemberProfile>;
  eulaAccepted: boolean;
  isLoaded: boolean;
  isUserBlocked: (username?: string | null, memberId?: number | null) => boolean;
  isTopicHidden: (topicId: number) => boolean;
  isReplyHidden: (replyId: number) => boolean;
  blockUser: (username: string, options?: BlockUserOptions) => Promise<void>;
  unblockUser: (username?: string, options?: UnblockUserOptions) => Promise<void>;
  hideTopic: (topicId: number, title?: string) => Promise<void>;
  unhideTopic: (topicId: number) => Promise<void>;
  hideReply: (replyId: number) => Promise<void>;
  syncRemoteBlacklist: (options?: { force?: boolean }) => Promise<boolean>;
  resetRemoteBlockedUsers: () => Promise<void>;
  cacheBlockedMemberProfiles: (profiles: SyncedBlockedMemberProfile[]) => Promise<void>;
  markRemoteMemberBlockedState: (
    memberId: number,
    isBlocked: boolean,
    profile?: { username: string; avatar?: string },
  ) => Promise<void>;
  acceptEula: () => Promise<void>;
  clearAllModeration: () => Promise<void>;
}

const EMPTY_STATE: ModerationState = {
  blockedUsers: [],
  hiddenTopics: [],
  hiddenReplyIds: [],
};

const EMPTY_SYNCED_BLACKLIST: SyncedBlacklistState = {
  blockedMemberIds: [],
  ignoredTopicIds: [],
  syncedAt: null,
};

const REMOTE_SYNC_COOLDOWN_MS = 2 * 60 * 1000;
const COLD_START_BLACKLIST_SYNC_DELAY_MS = 1_500;

// Module-level snapshot so non-React consumers (e.g., widget sync) can respect moderation filters.
let blockedUserSnapshot = new Set<string>();
let blockedMemberIdSnapshot = new Set<number>();
let hiddenTopicSnapshot = new Set<number>();

function buildCombinedSnapshot(
  local: ModerationState,
  synced: SyncedBlacklistState,
  profiles: Record<number, SyncedBlockedMemberProfile>,
) {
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

function syncModerationSnapshot(
  local: ModerationState,
  synced: SyncedBlacklistState = EMPTY_SYNCED_BLACKLIST,
  profiles: Record<number, SyncedBlockedMemberProfile> = {},
): void {
  const combined = buildCombinedSnapshot(local, synced, profiles);
  blockedUserSnapshot = combined.usernames;
  blockedMemberIdSnapshot = combined.memberIds;
  hiddenTopicSnapshot = combined.topicIds;
}

export function isTopicModeratedSnapshot(
  topicId: number,
  authorUsername?: string | null,
  authorMemberId?: number | null,
): boolean {
  if (hiddenTopicSnapshot.has(topicId)) return true;
  if (authorMemberId && blockedMemberIdSnapshot.has(authorMemberId)) return true;
  if (authorUsername && blockedUserSnapshot.has(authorUsername.trim().toLowerCase())) {
    return true;
  }
  return false;
}

const ModerationContext = createContext<ModerationContextValue>({
  ...EMPTY_STATE,
  syncedBlockedMemberIds: [],
  syncedIgnoredTopicIds: [],
  syncedAt: null,
  isSyncingRemote: false,
  blockedMemberProfiles: {},
  eulaAccepted: false,
  isLoaded: false,
  isUserBlocked: () => false,
  isTopicHidden: () => false,
  isReplyHidden: () => false,
  blockUser: async () => {},
  unblockUser: async () => {},
  hideTopic: async () => {},
  unhideTopic: async () => {},
  hideReply: async () => {},
  syncRemoteBlacklist: async () => false,
  resetRemoteBlockedUsers: async () => {},
  cacheBlockedMemberProfiles: async () => {},
  markRemoteMemberBlockedState: async () => {},
  acceptEula: async () => {},
  clearAllModeration: async () => {},
});

function sanitizeState(raw: unknown): ModerationState {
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

function sanitizePositiveIdArray(raw: unknown): number[] {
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

function sanitizeSyncedBlacklist(raw: unknown): SyncedBlacklistState {
  if (!raw || typeof raw !== 'object') return EMPTY_SYNCED_BLACKLIST;
  const data = raw as Partial<SyncedBlacklistState>;
  return {
    blockedMemberIds: sanitizePositiveIdArray(data.blockedMemberIds),
    ignoredTopicIds: sanitizePositiveIdArray(data.ignoredTopicIds),
    syncedAt: typeof data.syncedAt === 'number' && data.syncedAt > 0 ? data.syncedAt : null,
  };
}

function sanitizeMemberProfiles(raw: unknown): Record<number, SyncedBlockedMemberProfile> {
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
    if (rawWebSession) {
      try {
        const webSession = JSON.parse(rawWebSession) as Partial<WebSession>;
        if (typeof webSession.username === 'string' && webSession.username.trim()) {
          const accountKey = `user:${webSession.username.trim().toLowerCase()}`;
          const rawSynced = await getScopedPrefItem(STORAGE_KEYS.SYNCED_BLACKLIST, accountKey);
          if (rawSynced) {
            parsedSynced = sanitizeSyncedBlacklist(JSON.parse(rawSynced));
          }
        }
      } catch {
        parsedSynced = EMPTY_SYNCED_BLACKLIST;
      }
    }

    syncModerationSnapshot(parsedMod, parsedSynced, parsedProfiles);
    const combined = buildCombinedSnapshot(parsedMod, parsedSynced, parsedProfiles);
    return {
      blockedUsers: combined.usernames,
      blockedMemberIds: combined.memberIds,
      hiddenTopicIds: combined.topicIds,
    };
  } catch {
    return {
      blockedUsers: new Set(),
      blockedMemberIds: new Set(),
      hiddenTopicIds: new Set(),
    };
  }
}

export function ModerationProvider({ children }: { children: React.ReactNode }) {
  const { accountKey, hasWebSession, webSession, isHydrated } = useAuth();
  const activeSessionKey =
    hasWebSession && accountKey !== 'guest' ? `${accountKey}:${webSession?.loggedInAt ?? 0}` : null;
  const [state, setState] = useState<ModerationState>(EMPTY_STATE);
  const [syncedBlacklistState, setSyncedBlacklistState] = useState<{
    sessionKey: string | null;
    data: SyncedBlacklistState;
  }>({
    sessionKey: null,
    data: EMPTY_SYNCED_BLACKLIST,
  });
  const syncedBlacklist =
    activeSessionKey && syncedBlacklistState.sessionKey === activeSessionKey
      ? syncedBlacklistState.data
      : EMPTY_SYNCED_BLACKLIST;
  const [memberProfiles, setMemberProfiles] = useState<Record<number, SyncedBlockedMemberProfile>>(
    {},
  );
  const [eulaAccepted, setEulaAccepted] = useState(false);
  const [isLoaded, setIsLoaded] = useState(false);
  const [isSyncingRemote, setIsSyncingRemote] = useState(false);

  const stateRef = useRef(state);
  const syncedBlacklistRef = useRef(syncedBlacklist);
  const memberProfilesRef = useRef(memberProfiles);
  const accountKeyRef = useRef(accountKey);
  const activeSessionKeyRef = useRef(activeSessionKey);
  const hasWebSessionRef = useRef(hasWebSession);
  const inFlightSyncRef = useRef<Promise<boolean> | null>(null);
  const lastRemoteSyncAtRef = useRef<number>(0);

  useEffect(() => {
    stateRef.current = state;
    syncedBlacklistRef.current = syncedBlacklist;
    memberProfilesRef.current = memberProfiles;
    accountKeyRef.current = accountKey;
    activeSessionKeyRef.current = activeSessionKey;
    hasWebSessionRef.current = hasWebSession;
  }, [state, syncedBlacklist, memberProfiles, accountKey, activeSessionKey, hasWebSession]);

  useEffect(() => {
    syncModerationSnapshot(state, syncedBlacklist, memberProfiles);
  }, [state, syncedBlacklist, memberProfiles]);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [rawMod, rawEula, rawProfiles] = await Promise.all([
          getPrefItem(STORAGE_KEYS.MODERATION),
          getPrefItem(STORAGE_KEYS.EULA_ACCEPTED),
          getPrefItem(STORAGE_KEYS.BLOCKED_MEMBER_PROFILES),
        ]);
        if (!active) return;

        const parsedMod = rawMod ? sanitizeState(JSON.parse(rawMod)) : EMPTY_STATE;
        const parsedProfiles = rawProfiles ? sanitizeMemberProfiles(JSON.parse(rawProfiles)) : {};

        stateRef.current = parsedMod;
        memberProfilesRef.current = parsedProfiles;
        setState(parsedMod);
        setMemberProfiles(parsedProfiles);
        setEulaAccepted(rawEula === 'true');
      } catch {
        if (active) {
          stateRef.current = EMPTY_STATE;
          memberProfilesRef.current = {};
          setState(EMPTY_STATE);
          setMemberProfiles({});
        }
      } finally {
        if (active) {
          setIsLoaded(true);
        }
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const persistState = useCallback(async (next: ModerationState) => {
    stateRef.current = next;
    setState(next);
    await setPrefItem(STORAGE_KEYS.MODERATION, JSON.stringify(next));
  }, []);

  const persistSyncedBlacklist = useCallback(
    async (next: SyncedBlacklistState, targetAccountKey = accountKeyRef.current) => {
      if (targetAccountKey === accountKeyRef.current) {
        syncedBlacklistRef.current = next;
        setSyncedBlacklistState({
          sessionKey: activeSessionKeyRef.current,
          data: next,
        });
      }
      if (targetAccountKey !== 'guest') {
        await setScopedPrefItem(
          STORAGE_KEYS.SYNCED_BLACKLIST,
          targetAccountKey,
          JSON.stringify(next),
        );
      }
    },
    [],
  );

  const cacheBlockedMemberProfiles = useCallback(async (profiles: SyncedBlockedMemberProfile[]) => {
    if (profiles.length === 0) return;
    let changed = false;
    const next = { ...memberProfilesRef.current };
    for (const profile of profiles) {
      if (!profile.id || profile.id <= 0 || !profile.username.trim()) continue;
      const normalized: SyncedBlockedMemberProfile = {
        id: profile.id,
        username: profile.username.trim(),
        avatar: profile.avatar,
        resolvedAt: profile.resolvedAt || Date.now(),
      };
      const existing = next[profile.id];
      if (
        !existing ||
        existing.username !== normalized.username ||
        existing.avatar !== normalized.avatar
      ) {
        next[profile.id] = normalized;
        changed = true;
      }
    }
    if (!changed) return;
    memberProfilesRef.current = next;
    setMemberProfiles(next);
    await setPrefItem(STORAGE_KEYS.BLOCKED_MEMBER_PROFILES, JSON.stringify(next));
  }, []);

  const syncRemoteBlacklist = useCallback(
    async (options?: { force?: boolean }): Promise<boolean> => {
      if (!hasWebSessionRef.current) return false;
      const force = Boolean(options?.force);

      if (inFlightSyncRef.current) {
        return inFlightSyncRef.current;
      }

      const now = Date.now();
      if (
        !force &&
        lastRemoteSyncAtRef.current > 0 &&
        now - lastRemoteSyncAtRef.current < REMOTE_SYNC_COOLDOWN_MS
      ) {
        return false;
      }

      const targetAccountKey = accountKeyRef.current;
      const task = (async () => {
        setIsSyncingRemote(true);
        try {
          const snapshot = await members.blacklist({ force });
          if (!hasWebSessionRef.current || accountKeyRef.current !== targetAccountKey) {
            return false;
          }
          if (!snapshot.hasBlacklistMarker) {
            return false;
          }

          lastRemoteSyncAtRef.current = Date.now();
          await persistSyncedBlacklist(
            {
              blockedMemberIds: snapshot.blockedMemberIds,
              ignoredTopicIds: snapshot.ignoredTopicIds,
              syncedAt: lastRemoteSyncAtRef.current,
            },
            targetAccountKey,
          );
          return true;
        } catch (err) {
          if (__DEV__) {
            console.warn('[ModerationProvider] Failed to sync remote blacklist:', err);
          }
          return false;
        } finally {
          inFlightSyncRef.current = null;
          setIsSyncingRemote(false);
        }
      })();

      inFlightSyncRef.current = task;
      return task;
    },
    [persistSyncedBlacklist],
  );

  // Passive capture from any logged-in V2EX HTML page parsed in web.ts
  useEffect(() => {
    if (!hasWebSession) return;
    return subscribeWebBlacklist((snapshot) => {
      if (!hasWebSessionRef.current) return;
      const now = Date.now();
      lastRemoteSyncAtRef.current = now;
      const current = syncedBlacklistRef.current;
      if (
        current.syncedAt !== null &&
        areSameNumberSets(current.blockedMemberIds, snapshot.blockedMemberIds) &&
        areSameNumberSets(current.ignoredTopicIds, snapshot.ignoredTopicIds)
      ) {
        return;
      }
      void persistSyncedBlacklist({
        blockedMemberIds: snapshot.blockedMemberIds,
        ignoredTopicIds: snapshot.ignoredTopicIds,
        syncedAt: now,
      });
    });
  }, [hasWebSession, persistSyncedBlacklist]);

  // Hydrate cached synced blacklist for current account and refresh from V2EX web session
  useEffect(() => {
    if (!isHydrated) return;

    if (!activeSessionKey) {
      lastRemoteSyncAtRef.current = 0;
      syncedBlacklistRef.current = EMPTY_SYNCED_BLACKLIST;
      return;
    }

    let active = true;
    let delayTimer: ReturnType<typeof setTimeout> | null = null;
    lastRemoteSyncAtRef.current = 0;

    (async () => {
      try {
        const rawSynced = await getScopedPrefItem(STORAGE_KEYS.SYNCED_BLACKLIST, accountKey);
        if (!active) return;
        if (rawSynced) {
          const parsed = sanitizeSyncedBlacklist(JSON.parse(rawSynced));
          syncedBlacklistRef.current = parsed;
          setSyncedBlacklistState({ sessionKey: activeSessionKey, data: parsed });
        } else {
          syncedBlacklistRef.current = EMPTY_SYNCED_BLACKLIST;
          setSyncedBlacklistState({ sessionKey: activeSessionKey, data: EMPTY_SYNCED_BLACKLIST });
        }
      } catch {
        if (active) {
          syncedBlacklistRef.current = EMPTY_SYNCED_BLACKLIST;
          setSyncedBlacklistState({ sessionKey: activeSessionKey, data: EMPTY_SYNCED_BLACKLIST });
        }
      }

      if (active) {
        delayTimer = setTimeout(() => {
          if (active) {
            void syncRemoteBlacklist({ force: false });
          }
        }, COLD_START_BLACKLIST_SYNC_DELAY_MS);
      }
    })();

    return () => {
      active = false;
      if (delayTimer) {
        clearTimeout(delayTimer);
      }
    };
  }, [isHydrated, activeSessionKey, accountKey, syncRemoteBlacklist]);

  const syncedBlockedMemberIdSet = useMemo(
    () => new Set(syncedBlacklist.blockedMemberIds),
    [syncedBlacklist.blockedMemberIds],
  );

  const syncedIgnoredTopicSet = useMemo(
    () => new Set(syncedBlacklist.ignoredTopicIds),
    [syncedBlacklist.ignoredTopicIds],
  );

  const blockedUserSet = useMemo(() => {
    const set = new Set(state.blockedUsers.map((u) => u.username.toLowerCase()));
    for (const id of syncedBlacklist.blockedMemberIds) {
      const profile = memberProfiles[id];
      if (profile?.username) {
        set.add(profile.username.toLowerCase());
      }
    }
    return set;
  }, [state.blockedUsers, syncedBlacklist.blockedMemberIds, memberProfiles]);

  const hiddenTopicSet = useMemo(() => {
    const set = new Set(state.hiddenTopics.map((t) => t.id));
    for (const id of syncedBlacklist.ignoredTopicIds) {
      set.add(id);
    }
    return set;
  }, [state.hiddenTopics, syncedBlacklist.ignoredTopicIds]);

  const hiddenReplySet = useMemo(() => new Set(state.hiddenReplyIds), [state.hiddenReplyIds]);

  const isUserBlocked = useCallback(
    (username?: string | null, memberId?: number | null) => {
      if (memberId && syncedBlockedMemberIdSet.has(memberId)) return true;
      if (!username) return false;
      return blockedUserSet.has(username.trim().toLowerCase());
    },
    [blockedUserSet, syncedBlockedMemberIdSet],
  );

  const isTopicHidden = useCallback(
    (topicId: number) => hiddenTopicSet.has(topicId),
    [hiddenTopicSet],
  );

  const isReplyHidden = useCallback(
    (replyId: number) => hiddenReplySet.has(replyId),
    [hiddenReplySet],
  );

  const markRemoteMemberBlockedState = useCallback(
    async (
      memberId: number,
      isBlocked: boolean,
      profile?: { username: string; avatar?: string },
    ) => {
      if (!memberId || memberId <= 0) return;

      if (profile?.username) {
        await cacheBlockedMemberProfiles([
          {
            id: memberId,
            username: profile.username,
            avatar: profile.avatar,
            resolvedAt: Date.now(),
          },
        ]);
      }

      if (!hasWebSessionRef.current) return;

      const current = syncedBlacklistRef.current;
      const alreadyPresent = current.blockedMemberIds.includes(memberId);
      if (isBlocked && alreadyPresent) return;
      if (!isBlocked && !alreadyPresent) return;

      const nextIds = isBlocked
        ? [memberId, ...current.blockedMemberIds]
        : current.blockedMemberIds.filter((id) => id !== memberId);

      await persistSyncedBlacklist({
        ...current,
        blockedMemberIds: nextIds,
        syncedAt: Date.now(),
      });
    },
    [cacheBlockedMemberProfiles, persistSyncedBlacklist],
  );

  const blockUser = useCallback(
    async (username: string, options?: BlockUserOptions) => {
      const trimmed = username.trim();
      if (!trimmed) return;
      const lower = trimmed.toLowerCase();
      const current = stateRef.current;

      if (!current.blockedUsers.some((u) => u.username.toLowerCase() === lower)) {
        await persistState({
          ...current,
          blockedUsers: [{ username: trimmed, blockedAt: Date.now() }, ...current.blockedUsers],
        });
      }

      const memberId = options?.memberId;
      if (memberId && memberId > 0) {
        await cacheBlockedMemberProfiles([
          { id: memberId, username: trimmed, resolvedAt: Date.now() },
        ]);
        if (hasWebSessionRef.current) {
          const currentSynced = syncedBlacklistRef.current;
          if (!currentSynced.blockedMemberIds.includes(memberId)) {
            await persistSyncedBlacklist({
              ...currentSynced,
              blockedMemberIds: [memberId, ...currentSynced.blockedMemberIds],
              syncedAt: Date.now(),
            });
          }
        }
      }

      if (hasWebSessionRef.current && options?.syncRemote !== false) {
        try {
          await members.toggleBlock({
            username: trimmed,
            memberId,
            currentlyBlocked: false,
          });
        } catch (err) {
          if (__DEV__) {
            console.warn('[ModerationProvider] Remote block failed (local block kept):', err);
          }
        }
      }
    },
    [cacheBlockedMemberProfiles, persistState, persistSyncedBlacklist],
  );

  const unblockUser = useCallback(
    async (username?: string, options?: UnblockUserOptions) => {
      const trimmed = username?.trim();
      const lower = trimmed?.toLowerCase();

      let targetMemberId = options?.memberId;
      if ((!targetMemberId || targetMemberId <= 0) && lower) {
        const matchedProfile = Object.values(memberProfilesRef.current).find(
          (p) => p.username.toLowerCase() === lower,
        );
        if (matchedProfile) {
          targetMemberId = matchedProfile.id;
        }
      }

      const targetUsername =
        trimmed ||
        (targetMemberId ? memberProfilesRef.current[targetMemberId]?.username : undefined);
      const targetLower = targetUsername?.trim().toLowerCase();

      const isRemotelyBlocked = Boolean(
        targetMemberId && syncedBlacklistRef.current.blockedMemberIds.includes(targetMemberId),
      );

      if (hasWebSessionRef.current && options?.syncRemote !== false && isRemotelyBlocked) {
        await members.toggleBlock({
          username: targetUsername,
          memberId: targetMemberId,
          currentlyBlocked: true,
        });
      }

      if (targetLower) {
        const current = stateRef.current;
        if (current.blockedUsers.some((u) => u.username.toLowerCase() === targetLower)) {
          await persistState({
            ...current,
            blockedUsers: current.blockedUsers.filter(
              (u) => u.username.toLowerCase() !== targetLower,
            ),
          });
        }
      }

      if (targetMemberId && targetMemberId > 0) {
        const currentSynced = syncedBlacklistRef.current;
        if (currentSynced.blockedMemberIds.includes(targetMemberId)) {
          await persistSyncedBlacklist({
            ...currentSynced,
            blockedMemberIds: currentSynced.blockedMemberIds.filter((id) => id !== targetMemberId),
            syncedAt: Date.now(),
          });
        }
      }
    },
    [persistState, persistSyncedBlacklist],
  );

  const hideTopic = useCallback(
    async (topicId: number, title?: string) => {
      if (topicId <= 0) return;
      const current = stateRef.current;
      if (current.hiddenTopics.some((t) => t.id === topicId)) return;
      await persistState({
        ...current,
        hiddenTopics: [{ id: topicId, title, hiddenAt: Date.now() }, ...current.hiddenTopics],
      });
    },
    [persistState],
  );

  const unhideTopic = useCallback(
    async (topicId: number) => {
      const current = stateRef.current;
      await persistState({
        ...current,
        hiddenTopics: current.hiddenTopics.filter((t) => t.id !== topicId),
      });
    },
    [persistState],
  );

  const hideReply = useCallback(
    async (replyId: number) => {
      const current = stateRef.current;
      if (replyId <= 0 || current.hiddenReplyIds.includes(replyId)) return;
      await persistState({
        ...current,
        hiddenReplyIds: [replyId, ...current.hiddenReplyIds],
      });
    },
    [persistState],
  );

  const resetRemoteBlockedUsers = useCallback(async () => {
    await members.resetBlocked();
    const removedUsernames = new Set<string>();
    for (const id of syncedBlacklistRef.current.blockedMemberIds) {
      const profile = memberProfilesRef.current[id];
      if (profile?.username) {
        removedUsernames.add(profile.username.toLowerCase());
      }
    }

    await persistSyncedBlacklist({
      ...syncedBlacklistRef.current,
      blockedMemberIds: [],
      syncedAt: Date.now(),
    });

    if (removedUsernames.size > 0) {
      const current = stateRef.current;
      const remaining = current.blockedUsers.filter(
        (u) => !removedUsernames.has(u.username.toLowerCase()),
      );
      if (remaining.length !== current.blockedUsers.length) {
        await persistState({
          ...current,
          blockedUsers: remaining,
        });
      }
    }
  }, [persistState, persistSyncedBlacklist]);

  const acceptEula = useCallback(async () => {
    setEulaAccepted(true);
    await setPrefItem(STORAGE_KEYS.EULA_ACCEPTED, 'true');
  }, []);

  const clearAllModeration = useCallback(async () => {
    await persistState(EMPTY_STATE);
  }, [persistState]);

  const value = useMemo<ModerationContextValue>(
    () => ({
      blockedUsers: state.blockedUsers,
      hiddenTopics: state.hiddenTopics,
      hiddenReplyIds: state.hiddenReplyIds,
      syncedBlockedMemberIds: syncedBlacklist.blockedMemberIds,
      syncedIgnoredTopicIds: syncedBlacklist.ignoredTopicIds,
      syncedAt: syncedBlacklist.syncedAt,
      isSyncingRemote,
      blockedMemberProfiles: memberProfiles,
      eulaAccepted,
      isLoaded,
      isUserBlocked,
      isTopicHidden,
      isReplyHidden,
      blockUser,
      unblockUser,
      hideTopic,
      unhideTopic,
      hideReply,
      syncRemoteBlacklist,
      resetRemoteBlockedUsers,
      cacheBlockedMemberProfiles,
      markRemoteMemberBlockedState,
      acceptEula,
      clearAllModeration,
    }),
    [
      state.blockedUsers,
      state.hiddenTopics,
      state.hiddenReplyIds,
      syncedBlacklist.blockedMemberIds,
      syncedBlacklist.ignoredTopicIds,
      syncedBlacklist.syncedAt,
      isSyncingRemote,
      memberProfiles,
      eulaAccepted,
      isLoaded,
      isUserBlocked,
      isTopicHidden,
      isReplyHidden,
      blockUser,
      unblockUser,
      hideTopic,
      unhideTopic,
      hideReply,
      syncRemoteBlacklist,
      resetRemoteBlockedUsers,
      cacheBlockedMemberProfiles,
      markRemoteMemberBlockedState,
      acceptEula,
      clearAllModeration,
    ],
  );

  // Keep syncedIgnoredTopicSet referenced cleanly if needed in future expansions
  void syncedIgnoredTopicSet;

  return <ModerationContext.Provider value={value}>{children}</ModerationContext.Provider>;
}

export function useModeration() {
  return useContext(ModerationContext);
}
