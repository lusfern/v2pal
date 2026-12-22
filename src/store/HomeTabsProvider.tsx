import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

import {
  DEFAULT_HOME_TAB_KEY,
  getDefaultHomeTabs,
  HOME_FEED_TABS,
  LATEST_FEED_TAB,
  V2EX_SECTION_TAB_NAMES,
  type FeedTabConfig,
  type V2exSectionTabName,
} from '@/api';
import { useAuth } from '@/store/AuthProvider';
import { useCloudRevision } from '@/store/cloudEvents';
import { getScopedPrefItems, saveHomeTabs, STORAGE_KEYS } from '@/store/storage';

interface HomeTabsContextValue {
  tabs: FeedTabConfig[];
  defaultTabKey: string;
  isLoaded: boolean;
  saveTabs: (nextTabs: FeedTabConfig[], nextDefaultTabKey?: string) => Promise<void>;
  resetTabs: () => Promise<void>;
}

const HomeTabsContext = createContext<HomeTabsContextValue>({
  tabs: HOME_FEED_TABS,
  defaultTabKey: DEFAULT_HOME_TAB_KEY,
  isLoaded: false,
  saveTabs: async () => {},
  resetTabs: async () => {},
});

export function resolveDefaultTabKey(
  tabs: readonly FeedTabConfig[],
  candidate?: string | null,
): string {
  if (candidate && tabs.some((t) => t.key === candidate)) {
    return candidate;
  }
  if (tabs.some((t) => t.key === DEFAULT_HOME_TAB_KEY)) {
    return DEFAULT_HOME_TAB_KEY;
  }
  return tabs[0]?.key ?? LATEST_FEED_TAB.key;
}

function ensurePinnedLatestTab(list: FeedTabConfig[]): FeedTabConfig[] {
  return [
    LATEST_FEED_TAB,
    ...list.filter((item) => item.key !== LATEST_FEED_TAB.key && item.type !== 'latest'),
  ];
}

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
    const rawType = candidate.type as string | undefined;

    if (rawType === 'latest') {
      const key = 'latest';
      if (seen.has(key)) continue;
      seen.add(key);
      valid.push({
        key,
        label: candidate.label,
        type: 'latest',
      });
      continue;
    }

    if (rawType === 'hot') {
      const key = 'hot';
      if (seen.has(key)) continue;
      seen.add(key);
      valid.push({
        key,
        label: candidate.label,
        type: 'hot',
        tabName: 'hot',
      });
      continue;
    }

    if (rawType === 'all' || rawType === 'tab') {
      const rawTabName =
        rawType === 'all'
          ? 'all'
          : typeof candidate.tabName === 'string' && candidate.tabName.trim()
            ? candidate.tabName.trim()
            : candidate.key.startsWith('tab:')
              ? candidate.key.slice(4).trim()
              : '';
      if (!V2EX_SECTION_TAB_NAMES.has(rawTabName)) {
        continue;
      }
      if (rawTabName === 'hot') {
        const key = 'hot';
        if (seen.has(key)) continue;
        seen.add(key);
        valid.push({
          key,
          label: candidate.label,
          type: 'hot',
          tabName: 'hot',
        });
        continue;
      }
      const key = `tab:${rawTabName}`;
      if (seen.has(key)) continue;
      seen.add(key);
      valid.push({
        key,
        label: candidate.label,
        type: 'tab',
        tabName: rawTabName as V2exSectionTabName,
      });
      continue;
    }

    if (rawType !== 'node') {
      continue;
    }
    if (
      !candidate.nodeName ||
      typeof candidate.nodeName !== 'string' ||
      !candidate.nodeName.trim()
    ) {
      continue;
    }
    // 旧版本误把网站分类标识 creative 当作节点名；分享创造的节点名是 create。
    const isLegacyCreative = candidate.key === 'node:creative' || candidate.nodeName === 'creative';
    const nodeName = isLegacyCreative ? 'create' : candidate.nodeName.trim();
    const key = `node:${nodeName}`;
    if (seen.has(key)) continue;
    seen.add(key);

    valid.push({
      key,
      label: candidate.label,
      type: 'node',
      nodeName,
    });
  }

  return valid.length > 0 ? ensurePinnedLatestTab(valid) : null;
}

export function resolveHomeTabs(saved: string | null, accountKey?: string | null): FeedTabConfig[] {
  const fallback = getDefaultHomeTabs(accountKey);
  if (!saved) return fallback;
  try {
    return sanitizeTabs(JSON.parse(saved)) ?? fallback;
  } catch {
    return fallback;
  }
}

export function HomeTabsProvider({ children }: { children: React.ReactNode }) {
  const { accountKey, isHydrated } = useAuth();
  const [tabs, setTabs] = useState<FeedTabConfig[]>(() => getDefaultHomeTabs(accountKey));
  const [defaultTabKey, setDefaultTabKey] = useState<string>(DEFAULT_HOME_TAB_KEY);
  const [isLoaded, setIsLoaded] = useState(false);

  const cloudRevision = useCloudRevision('tabs');
  useEffect(() => {
    if (!isHydrated) return;
    let active = true;
    (async () => {
      try {
        const prefs = await getScopedPrefItems(
          [STORAGE_KEYS.HOME_TABS, STORAGE_KEYS.HOME_DEFAULT_TAB],
          accountKey,
        );
        const saved = prefs.get(STORAGE_KEYS.HOME_TABS) ?? null;
        const savedDefault = prefs.get(STORAGE_KEYS.HOME_DEFAULT_TAB) ?? null;
        if (!active) return;
        const nextTabs = resolveHomeTabs(saved, accountKey);
        setTabs(nextTabs);
        setDefaultTabKey(resolveDefaultTabKey(nextTabs, savedDefault));
      } catch {
        if (active) {
          setTabs(getDefaultHomeTabs(accountKey));
          setDefaultTabKey(DEFAULT_HOME_TAB_KEY);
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
  }, [accountKey, isHydrated, cloudRevision]);

  const saveTabs = useCallback(
    async (nextTabs: FeedTabConfig[], nextDefaultTabKey?: string) => {
      const sanitized = sanitizeTabs(nextTabs) ?? getDefaultHomeTabs(accountKey);
      const resolvedDefault = resolveDefaultTabKey(sanitized, nextDefaultTabKey ?? defaultTabKey);
      await saveHomeTabs(accountKey, JSON.stringify(sanitized), resolvedDefault);
      setTabs(sanitized);
      setDefaultTabKey(resolvedDefault);
    },
    [accountKey, defaultTabKey],
  );

  const resetTabs = useCallback(async () => {
    const nextTabs = getDefaultHomeTabs(accountKey);
    setTabs(nextTabs);
    setDefaultTabKey(DEFAULT_HOME_TAB_KEY);
    await saveHomeTabs(accountKey, JSON.stringify(nextTabs), DEFAULT_HOME_TAB_KEY);
  }, [accountKey]);

  const value = useMemo<HomeTabsContextValue>(
    () => ({
      tabs,
      defaultTabKey,
      isLoaded,
      saveTabs,
      resetTabs,
    }),
    [tabs, defaultTabKey, isLoaded, saveTabs, resetTabs],
  );

  return <HomeTabsContext.Provider value={value}>{children}</HomeTabsContext.Provider>;
}

export function useHomeTabs() {
  return useContext(HomeTabsContext);
}
