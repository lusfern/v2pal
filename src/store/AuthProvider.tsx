import { useQueryClient } from '@tanstack/react-query';
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import {
  auth,
  clearNativeCookies,
  configureApiClient,
  DEFAULT_API_HOST,
  members,
  v2exKeys,
  type ApiHost,
  type AuthMode,
  type Member,
  type RateLimitInfo,
  type WebSession,
} from '@/api';
import {
  clearNotificationTrackingState,
  disableBackgroundNotifications,
} from '@/services/backgroundNotifications';
import {
  clearAllStorage,
  deleteSecureItem,
  getSecureItem,
  persistCloudLogin,
  setSecureItem,
  STORAGE_KEYS,
} from '@/store/storage';

export interface SavedTokenAccount {
  token: string;
  username: string;
  avatar?: string;
  addedAt: number;
}

interface AuthContextValue {
  token: string | null;
  webSession: WebSession | null;
  savedTokenAccounts: SavedTokenAccount[];
  accountKey: string;
  hasToken: boolean;
  hasWebSession: boolean;
  webSessionExpired: boolean;
  authMode: AuthMode;
  isAuthenticated: boolean;
  isHydrated: boolean;
  host: ApiHost;
  rateLimit: RateLimitInfo | null;
  loginWithToken: (
    rawToken: string,
    expectedAccount?: string,
    isCurrent?: () => boolean,
  ) => Promise<Member>;
  switchTokenAccount: (account: SavedTokenAccount) => Promise<Member>;
  removeSavedTokenAccount: (targetToken: string) => Promise<void>;
  loginWithWebSession: (session: Omit<WebSession, 'loggedInAt'>) => Promise<Member>;
  logout: () => Promise<void>;
  logoutToken: () => Promise<void>;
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
  rateLimit: null,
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
  const [webSessionExpired, setWebSessionExpired] = useState(false);
  const [savedTokenAccounts, setSavedTokenAccounts] = useState<SavedTokenAccount[]>([]);
  const savedTokenAccountsRef = useRef<SavedTokenAccount[]>([]);
  const loggingOutRef = useRef<Promise<void> | null>(null);
  const [host, setHostState] = useState<ApiHost>(DEFAULT_API_HOST);
  const [isHydrated, setIsHydrated] = useState(false);
  const [rateLimit, setRateLimit] = useState<RateLimitInfo | null>(null);

  const persistSavedAccounts = useCallback(async (next: SavedTokenAccount[]) => {
    savedTokenAccountsRef.current = next;
    setSavedTokenAccounts(next);
    if (next.length === 0) {
      await deleteSecureItem(STORAGE_KEYS.SAVED_TOKEN_ACCOUNTS);
    } else {
      await setSecureItem(STORAGE_KEYS.SAVED_TOKEN_ACCOUNTS, JSON.stringify(next));
    }
  }, []);

  const upsertSavedAccount = useCallback(async (nextAccount: SavedTokenAccount) => {
    const updated = withAccount(savedTokenAccountsRef.current, nextAccount);
    savedTokenAccountsRef.current = updated;
    setSavedTokenAccounts(updated);
    await setSecureItem(STORAGE_KEYS.SAVED_TOKEN_ACCOUNTS, JSON.stringify(updated));
  }, []);

  const logoutToken = useCallback(async () => {
    setToken(null);
    setRateLimit(null);
    configureApiClient({ token: null });
    await deleteSecureItem(STORAGE_KEYS.TOKEN);
    void queryClient.invalidateQueries();
  }, [queryClient]);

  const logout = useCallback(async () => {
    if (loggingOutRef.current) {
      return loggingOutRef.current;
    }

    const hadWebSession = Boolean(webSession);
    const cachedOnce = webSession?.once;

    const task = (async () => {
      try {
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
        ]);
        setToken(null);
        setWebSession(null);
        setWebSessionExpired(false);
        configureApiClient({ token: null, webSession: null });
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
      onRateLimit: (info) => setRateLimit(info),
      onUnauthorized: () => {
        void logoutToken();
      },
      onWebSessionExpired: () => {
        setWebSessionExpired(true);
      },
      onWebSessionActive: () => {
        setWebSessionExpired(false);
        void queryClient.invalidateQueries({ queryKey: v2exKeys.checkinStatus() });
        void queryClient.invalidateQueries({ queryKey: v2exKeys.balance() });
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

        let parsedWebSession: WebSession | null = null;
        if (savedWebJson) {
          try {
            parsedWebSession = JSON.parse(savedWebJson) as WebSession;
          } catch {
            parsedWebSession = null;
          }
        }

        const parsedAccounts = parseSavedTokenAccounts(savedAccountsRaw);

        configureApiClient({
          token: savedToken,
          webSession: parsedWebSession,
          host: DEFAULT_API_HOST,
        });

        setToken(savedToken);
        savedTokenAccountsRef.current = parsedAccounts;
        setSavedTokenAccounts(parsedAccounts);
        setWebSession(parsedWebSession);
        setHostState(DEFAULT_API_HOST);

        // Backfill active token into saved accounts list if it was added before multi-account support
        if (savedToken && !parsedAccounts.some((acc) => acc.token === savedToken)) {
          void auth
            .me(savedToken)
            .then((member) => {
              if (!active) return;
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
  }, [logoutToken, queryClient, upsertSavedAccount]);

  const loginWithToken = useCallback(
    async (
      rawToken: string,
      expectedAccount?: string,
      isCurrent?: () => boolean,
    ): Promise<Member> => {
      if (loggingOutRef.current) {
        await loggingOutRef.current;
      }

      const trimmed = rawToken.trim();
      if (!trimmed) {
        throw new Error('请输入有效的 Personal Access Token');
      }

      const [tokenInfo, member] = await Promise.all([auth.tokenInfo(trimmed), auth.me(trimmed)]);

      if (expectedAccount && member.username.toLowerCase() !== expectedAccount.toLowerCase()) {
        throw new Error('Token 与所选账号不匹配');
      }

      const entry = {
        token: trimmed,
        username: member.username,
        avatar: member.avatar,
        addedAt: Date.now(),
      };
      if (expectedAccount) {
        const previous = savedTokenAccountsRef.current;
        const updated = withAccount(previous, entry);
        const valid = () =>
          !loggingOutRef.current &&
          previous === savedTokenAccountsRef.current &&
          (isCurrent?.() ?? true);
        await persistCloudLogin(trimmed, JSON.stringify(updated), valid);
        if (!valid()) throw new Error('账号已切换');
        savedTokenAccountsRef.current = updated;
        setSavedTokenAccounts(updated);
      } else {
        await setSecureItem(STORAGE_KEYS.TOKEN, trimmed);
      }
      setRateLimit(null);
      configureApiClient({ token: trimmed });
      setToken(trimmed);
      if (!expectedAccount) await upsertSavedAccount(entry);

      queryClient.setQueryData(v2exKeys.token(), tokenInfo);
      queryClient.setQueryData(v2exKeys.me(), member);
      void queryClient.invalidateQueries({ queryKey: v2exKeys.feeds() });
      void queryClient.invalidateQueries({ queryKey: v2exKeys.notifications() });

      return member;
    },
    [queryClient, upsertSavedAccount],
  );

  const switchTokenAccount = useCallback(
    async (account: SavedTokenAccount): Promise<Member> => {
      return loginWithToken(account.token);
    },
    [loginWithToken],
  );

  const removeSavedTokenAccount = useCallback(
    async (targetToken: string) => {
      const next = savedTokenAccountsRef.current.filter((item) => item.token !== targetToken);
      await persistSavedAccounts(next);
      if (token === targetToken) {
        await logoutToken();
      }
    },
    [persistSavedAccounts, token, logoutToken],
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

    const cachedOnce = webSession?.once;
    const task = (async () => {
      try {
        await queryClient.cancelQueries();
        await auth.signout(cachedOnce);
      } catch {
        // Ignore network errors when clearing server/webview cookies
      } finally {
        await Promise.allSettled([disableBackgroundNotifications(), clearAllStorage()]);
        configureApiClient({
          token: null,
          webSession: null,
          host: DEFAULT_API_HOST,
        });
        setToken(null);
        setWebSession(null);
        setWebSessionExpired(false);
        savedTokenAccountsRef.current = [];
        setSavedTokenAccounts([]);
        setHostState(DEFAULT_API_HOST);
        setRateLimit(null);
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

  const activeTokenAccount = token
    ? savedTokenAccounts.find((acc) => acc.token === token)
    : undefined;
  const activeUsername = activeTokenAccount?.username ?? webSession?.username;
  const accountKey = activeUsername ? `user:${activeUsername.toLowerCase()}` : 'guest';

  const value = useMemo<AuthContextValue>(
    () => ({
      token,
      webSession,
      savedTokenAccounts,
      accountKey,
      hasToken,
      hasWebSession: hasWeb,
      webSessionExpired: hasWeb && webSessionExpired,
      authMode,
      isAuthenticated: hasToken || hasWeb,
      isHydrated,
      host,
      rateLimit,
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
      accountKey,
      hasToken,
      hasWeb,
      webSessionExpired,
      authMode,
      isHydrated,
      host,
      rateLimit,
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
