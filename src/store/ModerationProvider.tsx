import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

import { getPrefItem, setPrefItem, STORAGE_KEYS } from '@/store/storage';

export interface BlockedUserRecord {
  username: string;
  blockedAt: number;
}

export interface HiddenTopicRecord {
  id: number;
  title?: string;
  hiddenAt: number;
}

interface ModerationState {
  blockedUsers: BlockedUserRecord[];
  hiddenTopics: HiddenTopicRecord[];
  hiddenReplyIds: number[];
}

interface ModerationContextValue {
  blockedUsers: BlockedUserRecord[];
  hiddenTopics: HiddenTopicRecord[];
  hiddenReplyIds: number[];
  eulaAccepted: boolean;
  isLoaded: boolean;
  isUserBlocked: (username?: string | null) => boolean;
  isTopicHidden: (topicId: number) => boolean;
  isReplyHidden: (replyId: number) => boolean;
  blockUser: (username: string) => Promise<void>;
  unblockUser: (username: string) => Promise<void>;
  hideTopic: (topicId: number, title?: string) => Promise<void>;
  unhideTopic: (topicId: number) => Promise<void>;
  hideReply: (replyId: number) => Promise<void>;
  acceptEula: () => Promise<void>;
  clearAllModeration: () => Promise<void>;
}

const EMPTY_STATE: ModerationState = {
  blockedUsers: [],
  hiddenTopics: [],
  hiddenReplyIds: [],
};

// Module-level snapshot so non-React consumers (e.g., widget sync) can respect moderation filters.
let blockedUserSnapshot = new Set<string>();
let hiddenTopicSnapshot = new Set<number>();

function syncModerationSnapshot(next: ModerationState): void {
  blockedUserSnapshot = new Set(next.blockedUsers.map((u) => u.username.toLowerCase()));
  hiddenTopicSnapshot = new Set(next.hiddenTopics.map((t) => t.id));
}

export function isTopicModeratedSnapshot(
  topicId: number,
  authorUsername?: string | null,
): boolean {
  if (hiddenTopicSnapshot.has(topicId)) return true;
  if (authorUsername && blockedUserSnapshot.has(authorUsername.trim().toLowerCase())) {
    return true;
  }
  return false;
}

const ModerationContext = createContext<ModerationContextValue>({
  ...EMPTY_STATE,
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
        new Set(
          data.hiddenReplyIds.filter((id): id is number => typeof id === 'number' && id > 0),
        ),
      )
    : [];

  return { blockedUsers, hiddenTopics, hiddenReplyIds };
}

/**
 * Load moderation filters directly from storage for non-React consumers (e.g., background tasks).
 */
export async function loadModerationSnapshot(): Promise<{
  blockedUsers: Set<string>;
  hiddenTopicIds: Set<number>;
}> {
  try {
    const rawMod = await getPrefItem(STORAGE_KEYS.MODERATION);
    if (!rawMod) {
      return { blockedUsers: new Set(), hiddenTopicIds: new Set() };
    }
    const parsed = sanitizeState(JSON.parse(rawMod));
    syncModerationSnapshot(parsed);
    return {
      blockedUsers: new Set(parsed.blockedUsers.map((u) => u.username.toLowerCase())),
      hiddenTopicIds: new Set(parsed.hiddenTopics.map((t) => t.id)),
    };
  } catch {
    return { blockedUsers: new Set(), hiddenTopicIds: new Set() };
  }
}

export function ModerationProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<ModerationState>(EMPTY_STATE);
  const [eulaAccepted, setEulaAccepted] = useState(false);
  const [isLoaded, setIsLoaded] = useState(false);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [rawMod, rawEula] = await Promise.all([
          getPrefItem(STORAGE_KEYS.MODERATION),
          getPrefItem(STORAGE_KEYS.EULA_ACCEPTED),
        ]);
        if (!active) return;
        if (rawMod) {
          const parsed = sanitizeState(JSON.parse(rawMod));
          syncModerationSnapshot(parsed);
          setState(parsed);
        } else {
          syncModerationSnapshot(EMPTY_STATE);
        }
        setEulaAccepted(rawEula === 'true');
      } catch {
        if (active) {
          syncModerationSnapshot(EMPTY_STATE);
          setState(EMPTY_STATE);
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
    syncModerationSnapshot(next);
    setState(next);
    await setPrefItem(STORAGE_KEYS.MODERATION, JSON.stringify(next));
  }, []);

  const blockedUserSet = useMemo(
    () => new Set(state.blockedUsers.map((u) => u.username.toLowerCase())),
    [state.blockedUsers],
  );

  const hiddenTopicSet = useMemo(
    () => new Set(state.hiddenTopics.map((t) => t.id)),
    [state.hiddenTopics],
  );

  const hiddenReplySet = useMemo(
    () => new Set(state.hiddenReplyIds),
    [state.hiddenReplyIds],
  );

  const isUserBlocked = useCallback(
    (username?: string | null) => {
      if (!username) return false;
      return blockedUserSet.has(username.trim().toLowerCase());
    },
    [blockedUserSet],
  );

  const isTopicHidden = useCallback(
    (topicId: number) => hiddenTopicSet.has(topicId),
    [hiddenTopicSet],
  );

  const isReplyHidden = useCallback(
    (replyId: number) => hiddenReplySet.has(replyId),
    [hiddenReplySet],
  );

  const blockUser = useCallback(
    async (username: string) => {
      const trimmed = username.trim();
      if (!trimmed) return;
      const lower = trimmed.toLowerCase();
      if (state.blockedUsers.some((u) => u.username.toLowerCase() === lower)) return;
      await persistState({
        ...state,
        blockedUsers: [{ username: trimmed, blockedAt: Date.now() }, ...state.blockedUsers],
      });
    },
    [state, persistState],
  );

  const unblockUser = useCallback(
    async (username: string) => {
      const lower = username.trim().toLowerCase();
      await persistState({
        ...state,
        blockedUsers: state.blockedUsers.filter((u) => u.username.toLowerCase() !== lower),
      });
    },
    [state, persistState],
  );

  const hideTopic = useCallback(
    async (topicId: number, title?: string) => {
      if (topicId <= 0) return;
      if (state.hiddenTopics.some((t) => t.id === topicId)) return;
      await persistState({
        ...state,
        hiddenTopics: [{ id: topicId, title, hiddenAt: Date.now() }, ...state.hiddenTopics],
      });
    },
    [state, persistState],
  );

  const unhideTopic = useCallback(
    async (topicId: number) => {
      await persistState({
        ...state,
        hiddenTopics: state.hiddenTopics.filter((t) => t.id !== topicId),
      });
    },
    [state, persistState],
  );

  const hideReply = useCallback(
    async (replyId: number) => {
      if (replyId <= 0 || state.hiddenReplyIds.includes(replyId)) return;
      await persistState({
        ...state,
        hiddenReplyIds: [replyId, ...state.hiddenReplyIds],
      });
    },
    [state, persistState],
  );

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
      acceptEula,
      clearAllModeration,
    }),
    [
      state.blockedUsers,
      state.hiddenTopics,
      state.hiddenReplyIds,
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
      acceptEula,
      clearAllModeration,
    ],
  );

  return <ModerationContext.Provider value={value}>{children}</ModerationContext.Provider>;
}

export function useModeration() {
  return useContext(ModerationContext);
}
