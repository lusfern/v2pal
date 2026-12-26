import { useQueryClient } from '@tanstack/react-query';
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { AppState, Platform } from 'react-native';

import { auth, members } from '@/api/api';
import { ensureNativeAuthCookieSynced } from '@/api/authCookie';
import {
  clearNativeCookies,
  configureApiClient,
  getApiToken,
  getWebSession,
  getWebSessionKey,
  isWebSessionExpired,
} from '@/api/client';
import { DEFAULT_API_HOST, type ApiHost } from '@/api/config';
import type { BalanceInfo } from '@/api/parsers';
import { v2exKeys } from '@/api/queryKeys';
import type { AuthMode, Member, RateLimitInfo, WebSession } from '@/api/types';
import {
  clearWebRuntimeCaches,
  invalidateSessionOnce,
  subscribeWebBalance,
  verifyPassiveWebSession,
} from '@/api/web';
import {
  clearNotificationTrackingState,
  disableBackgroundNotifications,
} from '@/services/backgroundNotifications';
import { parseStoredWebSession } from '@/store/sessionStorage';
import {
  clearAllStorage,
  deleteSecureItem,
  getSecureItem,
  persistTokenSession,
  setSecureItem,
  STORAGE_KEYS,
  writeSavedTokenAccounts,
} from '@/store/storage';
import { clearHomeSnapshot } from '@/utils/homeSnapshotCache';
import { closeWorld } from '@/services/world/state';
import { clearUserListsSnapshot } from '@/utils/userListsSnapshotCache';

export interface SavedTokenAccount {
  token: string;
  username: string;
  avatar?: string;
  addedAt: number;
  quickLogin?: boolean;
}

let currentRateLimit: RateLimitInfo | null = null;
const rateLimitListeners = new Set<() => void>();

function setRateLimitStore(next: RateLimitInfo | null): void {
  if (
    currentRateLimit === next ||
    (currentRateLimit !== null &&
      next !== null &&
      currentRateLimit.limit === next.limit &&
      currentRateLimit.remaining === next.remaining &&
      currentRateLimit.reset === next.reset &&
      currentRateLimit.updatedAt === next.updatedAt)
  ) {
    return;
  }
  currentRateLimit = next;
  for (const listener of rateLimitListeners) {
    listener();
  }
}

function subscribeRateLimitStore(listener: () => void): () => void {
  rateLimitListeners.add(listener);
  return () => {
    rateLimitListeners.delete(listener);
  };
}

function getRateLimitSnapshot(): RateLimitInfo | null {
  return currentRateLimit;
}

export function useRateLimit(): RateLimitInfo | null {
  return useSyncExternalStore(subscribeRateLimitStore, getRateLimitSnapshot, getRateLimitSnapshot);
}

interface AuthContextValue {
  token: string | null;
  webSession: WebSession | null;
  savedTokenAccounts: SavedTokenAccount[];
  quickLoginAccount?: SavedTokenAccount;
  accountKey: string;
  hasToken: boolean;
  hasWebSession: boolean;
  webSessionExpired: boolean;
  authMode: AuthMode;
  isAuthenticated: boolean;
  isHydrated: boolean;
  host: ApiHost;
  loginWithToken: (
    rawToken: string,
    expectedAccount?: string,
    isCurrent?: () => boolean,
    isActive?: () => boolean,
  ) => Promise<Member>;
  switchTokenAccount: (account: SavedTokenAccount, isActive?: () => boolean) => Promise<Member>;
  removeSavedTokenAccount: (targetToken: string) => Promise<void>;
  loginWithWebSession: (session: Omit<WebSession, 'loggedInAt'>) => Promise<Member>;
  logout: () => Promise<void>;
  logoutToken: (choice: 'keep' | 'remove') => Promise<void>;
  resetAppAuth: () => Promise<void>;
  setHost: (nextHost: ApiHost) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue>({
  token: null,
  webSession: null,
  savedTokenAccounts: [],
  accountKey: 'guest',
  hasToken: false,
  hasWebSession: false,
  webSessionExpired: false,
  authMode: 'guest',
  isAuthenticated: false,
  isHydrated: false,
  host: DEFAULT_API_HOST,
  loginWithToken: async () => {
    throw new Error('AuthProvider not mounted');
  },
  switchTokenAccount: async () => {
    throw new Error('AuthProvider not mounted');
  },
  removeSavedTokenAccount: async () => {},
  loginWithWebSession: async () => {
    throw new Error('AuthProvider not mounted');
  },
  logout: async () => {},
  logoutToken: async () => {},
  resetAppAuth: async () => {},
  setHost: async () => {},
});

function parseSavedTokenAccounts(raw: string | null): SavedTokenAccount[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const list: SavedTokenAccount[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const candidate = item as Partial<SavedTokenAccount>;
      if (
        typeof candidate.token === 'string' &&
        candidate.token.trim() &&
        typeof candidate.username === 'string' &&
        candidate.username.trim()
      ) {
        if (seen.has(candidate.token)) continue;
        seen.add(candidate.token);
        list.push({
          token: candidate.token,
          username: candidate.username,
          avatar: typeof candidate.avatar === 'string' ? candidate.avatar : undefined,
          quickLogin: candidate.quickLogin === true,
          addedAt: typeof candidate.addedAt === 'number' ? candidate.addedAt : Date.now(),
        });
      }
    }
    return list;
  } catch {
    return [];
  }
}

function withAccount(accounts: SavedTokenAccount[], next: SavedTokenAccount) {
  return [
    next,
    ...accounts.filter(
      (item) =>
        item.token !== next.token && item.username.toLowerCase() !== next.username.toLowerCase(),
    ),
  ];
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();
  const [token, setToken] = useState<string | null>(null);
  const [webSession, setWebSession] = useState<WebSession | null>(null);
  const webSessionRef = useRef<WebSession | null>(null);
  const [webSessionExpired, setWebSessionExpired] = useState(false);
  const [savedTokenAccounts, setSavedTokenAccounts] = useState<SavedTokenAccount[]>([]);
  const savedTokenAccountsRef = useRef<SavedTokenAccount[]>([]);
  const tokenLoginVersion = useRef(0);
  const tokenWriteRef = useRef<Promise<void> | null>(null);
  const loggingOutRef = useRef<Promise<void> | null>(null);
  const [host, setHostState] = useState<ApiHost>(DEFAULT_API_HOST);
  const [isHydrated, setIsHydrated] = useState(false);

  const upsertSavedAccount = useCallback(async (nextAccount: SavedTokenAccount) => {
    const updated = withAccount(savedTokenAccountsRef.current, nextAccount);
    savedTokenAccountsRef.current = updated;
    setSavedTokenAccounts(updated);
    await setSecureItem(STORAGE_KEYS.SAVED_TOKEN_ACCOUNTS, JSON.stringify(updated));
  }, []);

  const deactivateToken = useCallback(() => {
    setToken(null);
    setRateLimitStore(null);
    configureApiClient({ token: null });
    queryClient.removeQueries?.({ queryKey: v2exKeys.me() });
    queryClient.removeQueries?.({ queryKey: v2exKeys.token() });
    void queryClient.invalidateQueries();
  }, [queryClient]);

  const persistWebSessionCookie = useCallback(
    async (cookie: string, expectedSessionKey?: string) => {
      const current = webSessionRef.current;
      if (!current || loggingOutRef.current || current.cookie === cookie) {
        return;
      }
      if (expectedSessionKey && getWebSessionKey(current) !== expectedSessionKey) {
        return;
      }

      const updated: WebSession = {
        ...current,
        cookie,
      };

      const stillCurrent = () => {
        const active = webSessionRef.current;
        return (
          !loggingOutRef.current &&
          Boolean(active) &&
          active?.username.toLowerCase() === current.username.toLowerCase() &&
          active?.loggedInAt === current.loggedInAt
        );
      };

      if (!stillCurrent()) return;
      webSessionRef.current = updated;
      setWebSession(updated);
      configureApiClient({ webSession: updated });
      await setSecureItem(STORAGE_KEYS.WEB_SESSION, JSON.stringify(updated));
    },
    [],
  );

  const logoutToken = useCallback(
    async (choice: 'keep' | 'remove') => {
      if (!token || token !== getApiToken() || loggingOutRef.current) {
        throw new Error('账号已切换');
      }
      if (tokenWriteRef.current) throw new Error('正在切换账号，请稍后重试');
      tokenLoginVersion.current += 1;
      const current = token;
      const task = (async () => {
        let account = savedTokenAccountsRef.current.find((item) => item.token === current);
        if (choice === 'keep' && !account) {
          // Older installations may only have the active key.
          const member = await auth.me(current);
          account = {
            token: current,
            username: member.username,
            avatar: member.avatar,
            addedAt: Date.now(),
          };
        }
        const previous = savedTokenAccountsRef.current;
        const next =
          choice === 'keep' && account
            ? withAccount(previous, { ...account, quickLogin: true })
            : previous.filter((item) => item.token !== current);
        const valid = () => getApiToken() === current && savedTokenAccountsRef.current === previous;
        await persistTokenSession(null, next.length ? JSON.stringify(next) : null, valid);
        if (!valid()) throw new Error('账号已切换');
        savedTokenAccountsRef.current = next;
        setSavedTokenAccounts(next);
        deactivateToken();
      })();
      loggingOutRef.current = task;
      try {
        await task;
      } finally {
        loggingOutRef.current = null;
      }
    },
    [token, deactivateToken],
  );

  const logout = useCallback(async () => {
    if (loggingOutRef.current) {
      return loggingOutRef.current;
    }

    const hadWebSession = Boolean(webSession);
    tokenLoginVersion.current += 1;
    const cachedOnce = webSession?.once;

    const task = (async () => {
      try {
        await tokenWriteRef.current?.catch(() => {});
        await queryClient.cancelQueries();
        if (hadWebSession) {
          await auth.signout(cachedOnce);
        } else {
          await clearNativeCookies();
        }
      } catch {
        // Best-effort remote signout; always clear local credentials below
      } finally {
        await Promise.allSettled([
          deleteSecureItem(STORAGE_KEYS.TOKEN),
          deleteSecureItem(STORAGE_KEYS.WEB_SESSION),
          clearNotificationTrackingState(),
          clearHomeSnapshot(),
          clearUserListsSnapshot(),
        ]);
        setToken(null);
        webSessionRef.current = null;
        setWebSession(null);
        setWebSessionExpired(false);
        setRateLimitStore(null);
        configureApiClient({ token: null, webSession: null });
        clearWebRuntimeCaches();
        closeWorld();
        queryClient.clear();
        loggingOutRef.current = null;
      }
    })();

    loggingOutRef.current = task;
    return task;
  }, [queryClient, webSession]);

  useEffect(() => {
    let active = true;

    configureApiClient({
      onRateLimit: (info) => setRateLimitStore(info),
      onUnauthorized: () => {
        deactivateToken();
        void deleteSecureItem(STORAGE_KEYS.TOKEN);
      },
      onWebSessionExpired: () => {
        setWebSessionExpired(true);
      },
      onWebSessionActive: () => {
        setWebSessionExpired(false);
        void queryClient.invalidateQueries({ queryKey: v2exKeys.checkinStatus() });
        void queryClient.invalidateQueries({ queryKey: v2exKeys.balance() });
      },
      onWebSessionCookieUpdated: (cookie, expectedSessionKey) => {
        void persistWebSessionCookie(cookie, expectedSessionKey);
      },
    });

    (async () => {
      try {
        const [savedToken, savedAccountsRaw, savedWebJson] = await Promise.all([
          getSecureItem(STORAGE_KEYS.TOKEN),
          getSecureItem(STORAGE_KEYS.SAVED_TOKEN_ACCOUNTS),
          getSecureItem(STORAGE_KEYS.WEB_SESSION),
        ]);
        if (!active) return;

        let parsedWebSession = parseStoredWebSession(savedWebJson);
        if (parsedWebSession) {
          let backfilledCookie: string | undefined;
          await ensureNativeAuthCookieSynced(parsedWebSession, {
            reason: 'cold_start',
            onBackfillCookie: (cookie) => {
              backfilledCookie = cookie;
            },
          });
          if (!active) return;
          if (backfilledCookie && backfilledCookie !== parsedWebSession.cookie) {
            parsedWebSession = {
              ...parsedWebSession,
              cookie: backfilledCookie,
            };
            void setSecureItem(STORAGE_KEYS.WEB_SESSION, JSON.stringify(parsedWebSession));
          }
        }

        const parsedAccounts = parseSavedTokenAccounts(savedAccountsRaw);

        configureApiClient({
          token: savedToken,
          webSession: parsedWebSession,
          host: DEFAULT_API_HOST,
        });
        setWebSessionExpired(isWebSessionExpired());

        setToken(savedToken);
        savedTokenAccountsRef.current = parsedAccounts;
        setSavedTokenAccounts(parsedAccounts);
        webSessionRef.current = parsedWebSession;
        setWebSession(parsedWebSession);
        setHostState(DEFAULT_API_HOST);

        // Backfill active token into saved accounts list if it was added before multi-account support
        if (savedToken && !parsedAccounts.some((acc) => acc.token === savedToken)) {
          void auth
            .me(savedToken)
            .then((member) => {
              if (!active || loggingOutRef.current || getApiToken() !== savedToken) return;
              return upsertSavedAccount({
                token: savedToken,
                username: member.username,
                avatar: member.avatar,
                addedAt: Date.now(),
              });
            })
            .catch(() => {
              // ignore backfill errors
            });
        }
      } catch (err) {
        console.warn('[AuthProvider] Failed to hydrate auth state:', err);
      } finally {
        if (active) {
          setIsHydrated(true);
        }
      }
    })();

    return () => {
      active = false;
    };
  }, [deactivateToken, persistWebSessionCookie, queryClient, upsertSavedAccount]);

  const loginWithToken = useCallback(
    async (
      rawToken: string,
      expectedAccount?: string,
      isCurrent?: () => boolean,
      isActive?: () => boolean,
    ): Promise<Member> => {
      if (loggingOutRef.current) {
        await loggingOutRef.current;
      }

      const trimmed = rawToken.trim();
      if (!trimmed) {
        throw new Error('请输入有效的 Personal Access Token');
      }

      const version = ++tokenLoginVersion.current;
      const [tokenInfo, member] = await Promise.all([auth.tokenInfo(trimmed), auth.me(trimmed)]);

      // A newer attempt may supersede verification, but credential writes must not overlap.
      if (tokenWriteRef.current) await tokenWriteRef.current.catch(() => {});
      if (
        version !== tokenLoginVersion.current ||
        loggingOutRef.current ||
        isActive?.() === false ||
        isCurrent?.() === false
      ) {
        throw new Error('账号已切换');
      }

      if (expectedAccount && member.username.toLowerCase() !== expectedAccount.toLowerCase()) {
        throw new Error('Token 与所选账号不匹配');
      }

      const entry = {
        token: trimmed,
        username: member.username,
        avatar: member.avatar,
        addedAt: Date.now(),
      };
      const previous = savedTokenAccountsRef.current;
      const updated = withAccount(previous, entry);
      // Finish both writes even if the panel closes. Logout waits for this write.
      const valid = () => previous === savedTokenAccountsRef.current && (isCurrent?.() ?? true);
      const write = persistTokenSession(trimmed, JSON.stringify(updated), valid);
      tokenWriteRef.current = write;
      try {
        await write;
      } finally {
        tokenWriteRef.current = null;
      }
      if (!valid()) throw new Error('账号已切换');
      savedTokenAccountsRef.current = updated;
      setSavedTokenAccounts(updated);
      if (loggingOutRef.current) throw new Error('账号已切换');
      setRateLimitStore(null);
      configureApiClient({ token: trimmed });
      setToken(trimmed);

      queryClient.setQueryData(v2exKeys.token(), tokenInfo);
      queryClient.setQueryData(v2exKeys.me(), member);
      void queryClient.invalidateQueries({ queryKey: v2exKeys.feeds() });
      void queryClient.invalidateQueries({ queryKey: v2exKeys.notifications() });

      return member;
    },
    [queryClient],
  );

  const switchTokenAccount = useCallback(
    async (account: SavedTokenAccount, isActive?: () => boolean): Promise<Member> => {
      if (!account.quickLogin) return loginWithToken(account.token, undefined, undefined, isActive);
      const isCurrent = () => {
        const username = getWebSession()?.username;
        return (
          !getApiToken() &&
          savedTokenAccountsRef.current.includes(account) &&
          (!username || username.toLowerCase() === account.username.toLowerCase())
        );
      };
      if (!isCurrent()) throw new Error('账号已切换');
      return loginWithToken(account.token, account.username, isCurrent, isActive);
    },
    [loginWithToken],
  );

  const removeSavedTokenAccount = useCallback(
    async (targetToken: string) => {
      if (token === targetToken) return logoutToken('remove');
      if (tokenWriteRef.current || loggingOutRef.current)
        throw new Error('正在切换账号，请稍后重试');
      const next = savedTokenAccountsRef.current.filter((item) => item.token !== targetToken);
      await writeSavedTokenAccounts(next.length ? JSON.stringify(next) : null);
      savedTokenAccountsRef.current = next;
      setSavedTokenAccounts(next);
    },
    [token, logoutToken],
  );

  const loginWithWebSession = useCallback(
    async (input: Omit<WebSession, 'loggedInAt'>): Promise<Member> => {
      if (loggingOutRef.current) {
        await loggingOutRef.current;
      }

      const nextSession: WebSession = {
        ...input,
        loggedInAt: Date.now(),
      };

      await setSecureItem(STORAGE_KEYS.WEB_SESSION, JSON.stringify(nextSession));
      configureApiClient({ webSession: nextSession });
      webSessionRef.current = nextSession;
      setWebSession(nextSession);
      setWebSessionExpired(false);

      let member: Member;
      try {
        member = await members.get(nextSession.username);
      } catch {
        member = {
          id: 0,
          username: nextSession.username,
          avatar: nextSession.avatar,
        };
      }

      queryClient.setQueryData(v2exKeys.me(), member);
      void queryClient.invalidateQueries({ queryKey: v2exKeys.notifications() });
      void queryClient.invalidateQueries({ queryKey: v2exKeys.balance() });
      void queryClient.invalidateQueries({ queryKey: v2exKeys.checkinStatus() });
      void queryClient.invalidateQueries({
        queryKey: v2exKeys.memberTopics(nextSession.username),
      });
      void queryClient.invalidateQueries({
        queryKey: v2exKeys.memberReplies(nextSession.username),
      });

      return member;
    },
    [queryClient],
  );

  const resetAppAuth = useCallback(async () => {
    if (loggingOutRef.current) {
      await loggingOutRef.current;
    }

    tokenLoginVersion.current += 1;
    const cachedOnce = webSession?.once;
    const task = (async () => {
      try {
        await tokenWriteRef.current?.catch(() => {});
        await queryClient.cancelQueries();
        await auth.signout(cachedOnce);
      } catch {
        // Ignore network errors when clearing server/webview cookies
      } finally {
        await Promise.allSettled([
          disableBackgroundNotifications(),
          clearAllStorage(),
          clearHomeSnapshot(),
          clearUserListsSnapshot(),
        ]);
        configureApiClient({
          token: null,
          webSession: null,
          host: DEFAULT_API_HOST,
        });
        setToken(null);
        webSessionRef.current = null;
        setWebSession(null);
        setWebSessionExpired(false);
        savedTokenAccountsRef.current = [];
        setSavedTokenAccounts([]);
        setHostState(DEFAULT_API_HOST);
        setRateLimitStore(null);
        clearWebRuntimeCaches();
        closeWorld();
        queryClient.clear();
        loggingOutRef.current = null;
      }
    })();

    loggingOutRef.current = task;
    return task;
  }, [queryClient, webSession]);

  const setHost = useCallback(
    async (_nextHost: ApiHost) => {
      setHostState(DEFAULT_API_HOST);
      configureApiClient({ host: DEFAULT_API_HOST });
      void queryClient.invalidateQueries();
    },
    [queryClient],
  );

  const hasToken = Boolean(token);
  const hasWeb = Boolean(webSession?.username);
  const authMode: AuthMode =
    hasToken && hasWeb ? 'hybrid' : hasToken ? 'token' : hasWeb ? 'web' : 'guest';

  useEffect(() => {
    if (!hasWeb || Platform.OS === 'web') return;

    const FOREGROUND_SESSION_VERIFY_MIN_BG_MS = 10 * 60 * 1000;
    let prevState = AppState.currentState;
    let backgroundedAt: number | null = prevState === 'background' ? Date.now() : null;
    const sub = AppState.addEventListener('change', (nextState) => {
      const wasInactive = prevState === 'background' || prevState === 'inactive';
      prevState = nextState;
      if (nextState === 'background') {
        backgroundedAt = Date.now();
        return;
      }
      if (nextState === 'active' && wasInactive) {
        const bgElapsedMs = backgroundedAt !== null ? Date.now() - backgroundedAt : 0;
        backgroundedAt = null;
        if (bgElapsedMs >= 60_000) {
          invalidateSessionOnce();
        }
        const clientSession = getWebSession();
        const resumeSession = clientSession ?? (!loggingOutRef.current ? webSessionRef.current : null);
        if (!clientSession && resumeSession) {
          configureApiClient({ webSession: resumeSession });
        }
        const resumeSessionKey = getWebSessionKey(resumeSession);
        void ensureNativeAuthCookieSynced(resumeSession, {
          reason: 'foreground_resume',
          onBackfillCookie: (cookie) =>
            persistWebSessionCookie(cookie, resumeSessionKey ?? undefined),
        }).then(() => {
          if (bgElapsedMs >= FOREGROUND_SESSION_VERIFY_MIN_BG_MS && !isWebSessionExpired()) {
            return verifyPassiveWebSession({ reason: 'foreground_resume' });
          }
          return undefined;
        });
      }
    });

    return () => {
      sub.remove();
    };
  }, [hasWeb, persistWebSessionCookie]);

  useEffect(() => {
    if (!hasWeb) return;
    return subscribeWebBalance((next) => {
      queryClient.setQueryData<BalanceInfo | null>(v2exKeys.balance(), (prev) => {
        const merged: BalanceInfo =
          next.diamond === undefined && prev?.diamond
            ? { ...next, diamond: prev.diamond }
            : next;
        if (
          prev &&
          prev.diamond === merged.diamond &&
          prev.gold === merged.gold &&
          prev.silver === merged.silver &&
          prev.bronze === merged.bronze &&
          prev.unreadNotifications === merged.unreadNotifications
        ) {
          return prev;
        }
        return merged;
      });
    });
  }, [hasWeb, queryClient]);

  useEffect(() => {
    const queryCache = queryClient.getQueryCache?.();
    if (!queryCache) return;
    const meKey = v2exKeys.me();
    return queryCache.subscribe((event) => {
      const eventKey = event.query.queryKey;
      if (
        loggingOutRef.current ||
        event.type !== 'updated' ||
        event.action.type !== 'success' ||
        eventKey.length !== meKey.length ||
        eventKey[0] !== meKey[0] ||
        eventKey[1] !== meKey[1]
      ) {
        return;
      }

      const member = event.query.state.data as Member | undefined;
      if (!member?.username || !member.avatar) return;
      const memberUsernameLower = member.username.toLowerCase();

      const currentWeb = webSessionRef.current;
      if (
        currentWeb &&
        currentWeb.username.toLowerCase() === memberUsernameLower &&
        currentWeb.avatar !== member.avatar
      ) {
        const updatedWeb: WebSession = { ...currentWeb, avatar: member.avatar };
        webSessionRef.current = updatedWeb;
        setWebSession(updatedWeb);
        configureApiClient({ webSession: updatedWeb });
        void setSecureItem(STORAGE_KEYS.WEB_SESSION, JSON.stringify(updatedWeb));
      }

      const activeToken = getApiToken();
      if (activeToken && !tokenWriteRef.current) {
        const accounts = savedTokenAccountsRef.current;
        const idx = accounts.findIndex(
          (item) =>
            item.token === activeToken && item.username.toLowerCase() === memberUsernameLower,
        );
        if (idx >= 0 && accounts[idx].avatar !== member.avatar) {
          const updatedAccounts = accounts.map((item, i) =>
            i === idx ? { ...item, avatar: member.avatar } : item,
          );
          savedTokenAccountsRef.current = updatedAccounts;
          setSavedTokenAccounts(updatedAccounts);
          void writeSavedTokenAccounts(JSON.stringify(updatedAccounts));
        }
      }
    });
  }, [queryClient]);

  const activeTokenAccount = token
    ? savedTokenAccounts.find((acc) => acc.token === token)
    : undefined;
  // Never offer accounts that were cached before the user explicitly opted in.
  const quickLoginAccount = !token
    ? savedTokenAccounts.find(
        (item) =>
          item.quickLogin &&
          (!webSession?.username ||
            item.username.toLowerCase() === webSession.username.toLowerCase()),
      )
    : undefined;
  const activeUsername = activeTokenAccount?.username ?? webSession?.username;
  const accountKey = activeUsername ? `user:${activeUsername.toLowerCase()}` : 'guest';

  const value = useMemo<AuthContextValue>(
    () => ({
      token,
      webSession,
      savedTokenAccounts,
      quickLoginAccount,
      accountKey,
      hasToken,
      hasWebSession: hasWeb,
      webSessionExpired: hasWeb && webSessionExpired,
      authMode,
      isAuthenticated: hasToken || hasWeb,
      isHydrated,
      host,
      loginWithToken,
      switchTokenAccount,
      removeSavedTokenAccount,
      loginWithWebSession,
      logout,
      logoutToken,
      resetAppAuth,
      setHost,
    }),
    [
      token,
      webSession,
      savedTokenAccounts,
      quickLoginAccount,
      accountKey,
      hasToken,
      hasWeb,
      webSessionExpired,
      authMode,
      isHydrated,
      host,
      loginWithToken,
      switchTokenAccount,
      removeSavedTokenAccount,
      loginWithWebSession,
      logout,
      logoutToken,
      resetAppAuth,
      setHost,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  return useContext(AuthContext);
}
