import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

import { HOME_FEED_TABS, type FeedTabConfig } from '@/api';
import { useAuth } from '@/store/AuthProvider';
import { getScopedPrefItem, setScopedPrefItem, STORAGE_KEYS } from '@/store/storage';

interface HomeTabsContextValue {
  tabs: FeedTabConfig[];
  isLoaded: boolean;
  saveTabs: (nextTabs: FeedTabConfig[]) => Promise<void>;
  resetTabs: () => Promise<void>;
}

const HomeTabsContext = createContext<HomeTabsContextValue>({
  tabs: HOME_FEED_TABS,
  isLoaded: false,
  saveTabs: async () => {},
  resetTabs: async () => {},
});

function sanitizeTabs(raw: unknown): FeedTabConfig[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;

  const seen = new Set<string>();
  const valid: FeedTabConfig[] = [];

  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const candidate = item as Partial<FeedTabConfig>;
    if (
      typeof candidate.key !== 'string' ||
      !candidate.key.trim() ||
      typeof candidate.label !== 'string' ||
      !candidate.label.trim()
    ) {
      continue;
    }
    if (candidate.type !== 'latest' && candidate.type !== 'hot' && candidate.type !== 'node') {
      continue;
    }
    if (
      candidate.type === 'node' &&
      (!candidate.nodeName || typeof candidate.nodeName !== 'string')
    ) {
      continue;
    }
    // 旧版本误把网站分类标识 creative 当作节点名；分享创造的节点名是 create。
    const isLegacyCreative =
      candidate.type === 'node' &&
      (candidate.key === 'node:creative' || candidate.nodeName === 'creative');
    const key = isLegacyCreative ? 'node:create' : candidate.key;
    const nodeName = isLegacyCreative ? 'create' : candidate.nodeName;
    if (seen.has(key)) continue;
    seen.add(key);

    valid.push({
      key,
      label: candidate.label,
      type: candidate.type,
      nodeName: candidate.type === 'node' ? nodeName : undefined,
    });
  }

  return valid.length > 0 ? valid : null;
}

export function HomeTabsProvider({ children }: { children: React.ReactNode }) {
  const { accountKey, isHydrated } = useAuth();
  const [tabs, setTabs] = useState<FeedTabConfig[]>(HOME_FEED_TABS);
  const [isLoaded, setIsLoaded] = useState(false);

  useEffect(() => {
    if (!isHydrated) return;
    let active = true;
    (async () => {
      try {
        const saved = await getScopedPrefItem(STORAGE_KEYS.HOME_TABS, accountKey);
        if (!active) return;
        if (saved) {
          const parsed = sanitizeTabs(JSON.parse(saved));
          setTabs(parsed ?? HOME_FEED_TABS);
        } else {
          setTabs(HOME_FEED_TABS);
        }
      } catch {
        if (active) {
          setTabs(HOME_FEED_TABS);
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
  }, [accountKey, isHydrated]);

  const saveTabs = useCallback(
    async (nextTabs: FeedTabConfig[]) => {
      const sanitized = sanitizeTabs(nextTabs) ?? HOME_FEED_TABS;
      setTabs(sanitized);
      await setScopedPrefItem(STORAGE_KEYS.HOME_TABS, accountKey, JSON.stringify(sanitized));
    },
    [accountKey],
  );

  const resetTabs = useCallback(async () => {
    setTabs(HOME_FEED_TABS);
    await setScopedPrefItem(STORAGE_KEYS.HOME_TABS, accountKey, JSON.stringify(HOME_FEED_TABS));
  }, [accountKey]);

  const value = useMemo<HomeTabsContextValue>(
    () => ({
      tabs,
      isLoaded,
      saveTabs,
      resetTabs,
    }),
    [tabs, isLoaded, saveTabs, resetTabs],
  );

  return <HomeTabsContext.Provider value={value}>{children}</HomeTabsContext.Provider>;
}

export function useHomeTabs() {
  return useContext(HomeTabsContext);
}
