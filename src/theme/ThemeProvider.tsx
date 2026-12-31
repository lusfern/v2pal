import AsyncStorage from '@react-native-async-storage/async-storage';
import React, {
  createContext,
  startTransition,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Platform, useColorScheme } from 'react-native';

import type { ReplySortOrder } from '@/api/replySortUtils';
import { resetSplitMode, useDefaultViewMode } from '@/hooks/useDeviceLayout';
import {
  deleteCustomFont,
  ensureCustomFontLoaded,
  hydrateCustomFontsState,
  listCustomFonts,
  setActiveCustomFontId,
  type CustomFontEntry,
} from '@/services/customFonts';
import { useCloudRevision } from '@/store/cloudEvents';
import { useAuth } from '@/store/AuthProvider';
import { scopedPrefKey, setPrefItem, STORAGE_KEYS } from '@/store/storage';
import {
  darkColors,
  FONT_SIZE_SCALE,
  getScaledTypography,
  isPresetAccentKey,
  lightColors,
  normalizeHexColor,
  resolveAccentColors,
  typography as baseTypography,
  type AccentColorKey,
  type AccentColorValue,
  type AppColors,
  type AppTypography,
  type FontSizeMode,
} from '@/theme/tokens';

import { setRuntimeExternalLinkMode, type ExternalLinkMode } from '@/utils/externalLink';
import { parseHapticsEnabled, setRuntimeHapticsEnabled } from '@/utils/haptics';
import {
  DEFAULT_HOME_HEADER_ACTIONS,
  normalizeHomeHeaderActions,
  parseHomeHeaderActions,
  serializeHomeHeaderActions,
  type HomeHeaderActionId,
} from '@/utils/homeHeaderActions';
import {
  DEFAULT_TAB_BAR_ITEMS,
  isSearchTabPositionLocked,
  normalizeTabBarItems,
  parseTabBarItems,
  serializeTabBarItems,
  type TabBarItemId,
} from '@/utils/tabBarConfig';
import { setRuntimeTabBarItems } from '@/utils/tabBarNavigation';
import {
  parseReplySortOrder,
  parseReplySortScope,
  type ReplySortScope,
} from '@/utils/topicReplySortState';
import {
  subscribeGlobalReplySortChange,
  syncTopicReplySortPrefs,
} from '@/utils/topicReplySortStore';

export type ThemeMode = 'system' | 'light' | 'dark';
export type ViewMode = 'card' | 'classic';
export type LinkPreviewMode = 'off' | 'topic_only' | 'all';
export type {
  AccentColorKey,
  AccentColorValue,
  ExternalLinkMode,
  FontSizeMode,
  HomeHeaderActionId,
  ReplySortOrder,
  ReplySortScope,
};

interface AppThemeContextValue {
  colors: AppColors;
  typography: AppTypography;
  isHydrated: boolean;
  fontScale: number;
  fontSizeMode: FontSizeMode;
  setFontSizeMode: (mode: FontSizeMode) => void;
  customFonts: CustomFontEntry[];
  activeCustomFont: CustomFontEntry | null;
  selectCustomFont: (id: string | null) => Promise<boolean>;
  refreshCustomFonts: () => Promise<CustomFontEntry[]>;
  removeCustomFont: (id: string) => Promise<void>;
  accentColor: AccentColorValue;
  setAccentColor: (value: AccentColorValue) => void;
  themeMode: ThemeMode;
  setThemeMode: (mode: ThemeMode) => void;
  viewMode: ViewMode;
  setViewMode: (mode: ViewMode) => void;
  showTopicPreview: boolean;
  setShowTopicPreview: (enabled: boolean) => void;
  showHotTopics: boolean;
  setShowHotTopics: (enabled: boolean) => void;
  homeFeedUpdatePrompt: boolean;
  setHomeFeedUpdatePrompt: (enabled: boolean) => void;
  homeHeaderActions: HomeHeaderActionId[];
  setHomeHeaderActions: (actions: HomeHeaderActionId[]) => void;
  tabBarItems: TabBarItemId[];
  setTabBarItems: (items: TabBarItemId[]) => void;
  fullWidthImages: boolean;
  setFullWidthImages: (enabled: boolean) => void;
  linkPreviewMode: LinkPreviewMode;
  setLinkPreviewMode: (mode: LinkPreviewMode) => void;
  replyQuoteMode: boolean;
  setReplyQuoteMode: (enabled: boolean) => void;
  replyQuickScrubber: boolean;
  setReplyQuickScrubber: (enabled: boolean) => void;
  replyDefaultSort: ReplySortOrder;
  setReplyDefaultSort: (sortOrder: ReplySortOrder) => void;
  replySortScope: ReplySortScope;
  setReplySortScope: (scope: ReplySortScope) => void;
  externalLinkMode: ExternalLinkMode;
  setExternalLinkMode: (mode: ExternalLinkMode) => void;
  hapticsEnabled: boolean;
  setHapticsEnabled: (enabled: boolean) => void;
  resetTheme: () => void;
}

const AppThemeContext = createContext<AppThemeContextValue>({
  colors: lightColors,
  typography: baseTypography,
  isHydrated: false,
  fontScale: 1,
  fontSizeMode: 'standard',
  setFontSizeMode: () => {},
  customFonts: [],
  activeCustomFont: null,
  selectCustomFont: async () => false,
  refreshCustomFonts: async () => [],
  removeCustomFont: async () => {},
  accentColor: 'v2ex',
  setAccentColor: () => {},
  themeMode: 'system',
  setThemeMode: () => {},
  viewMode: 'card',
  setViewMode: () => {},
  showTopicPreview: false,
  setShowTopicPreview: () => {},
  showHotTopics: true,
  setShowHotTopics: () => {},
  homeFeedUpdatePrompt: true,
  setHomeFeedUpdatePrompt: () => {},
  homeHeaderActions: [...DEFAULT_HOME_HEADER_ACTIONS],
  setHomeHeaderActions: () => {},
  tabBarItems: [...DEFAULT_TAB_BAR_ITEMS],
  setTabBarItems: () => {},
  fullWidthImages: false,
  setFullWidthImages: () => {},
  linkPreviewMode: 'all',
  setLinkPreviewMode: () => {},
  replyQuoteMode: true,
  setReplyQuoteMode: () => {},
  replyQuickScrubber: true,
  setReplyQuickScrubber: () => {},
  replyDefaultSort: 'default',
  setReplyDefaultSort: () => {},
  replySortScope: 'per_topic',
  setReplySortScope: () => {},
  externalLinkMode: 'in_app',
  setExternalLinkMode: () => {},
  hapticsEnabled: true,
  setHapticsEnabled: () => {},
  resetTheme: () => {},
});

const THEME_LEGACY_MIGRATED_PREFIX = 'v2pal_meta_theme_legacy_migrated_v1';
const MIGRATABLE_THEME_KEYS = [
  STORAGE_KEYS.THEME_MODE,
  STORAGE_KEYS.VIEW_MODE,
  STORAGE_KEYS.REPLY_QUOTE_MODE,
  STORAGE_KEYS.FONT_SIZE,
  STORAGE_KEYS.ACCENT_COLOR,
  STORAGE_KEYS.EXTERNAL_LINK_MODE,
  STORAGE_KEYS.HAPTICS_ENABLED,
] as const;

const DEVICE_THEME_KEYS = [
  STORAGE_KEYS.THEME_MODE,
  STORAGE_KEYS.VIEW_MODE,
  STORAGE_KEYS.SHOW_TOPIC_PREVIEW,
  STORAGE_KEYS.SHOW_HOT_TOPICS,
  STORAGE_KEYS.HOME_FEED_UPDATE_PROMPT,
  STORAGE_KEYS.HOME_HEADER_ACTIONS,
  STORAGE_KEYS.TAB_BAR_ITEMS,
  STORAGE_KEYS.FULL_WIDTH_IMAGES,
  STORAGE_KEYS.LINK_PREVIEW_MODE,
  STORAGE_KEYS.REPLY_QUOTE_MODE,
  STORAGE_KEYS.REPLY_QUICK_SCRUBBER,
  STORAGE_KEYS.REPLY_DEFAULT_SORT,
  STORAGE_KEYS.REPLY_SORT_SCOPE,
  STORAGE_KEYS.FONT_SIZE,
  STORAGE_KEYS.ACCENT_COLOR,
  STORAGE_KEYS.EXTERNAL_LINK_MODE,
  STORAGE_KEYS.HAPTICS_ENABLED,
] as const;

/**
 * 批量读取设备级外观偏好（不依赖账号水合状态，首帧即可与 Keychain 并行启动）。
 */
async function loadDeviceThemePrefs(): Promise<Map<string, string | null>> {
  const pairs = await AsyncStorage.multiGet([...DEVICE_THEME_KEYS]);
  return new Map<string, string | null>(pairs);
}

/**
 * 若当前 accountKey 尚未完成旧版按账号隔离的外观键迁移，则在 Auth 水合后异步补偿迁移到设备级键。
 * 若实际迁移了数据则返回刷新后的设备级偏好 Map；无需迁移或无旧数据时返回 null。
 */
async function migrateLegacyAccountThemePrefs(
  accountKey: string,
): Promise<Map<string, string | null> | null> {
  const migratedFlagKey = `${THEME_LEGACY_MIGRATED_PREFIX}::${accountKey}`;
  const migratedFlag = await AsyncStorage.getItem(migratedFlagKey);
  if (migratedFlag === '1') {
    return null;
  }

  const legacyKeyGroups = MIGRATABLE_THEME_KEYS.map((baseKey) => ({
    baseKey,
    candidates:
      accountKey !== 'guest'
        ? [scopedPrefKey(baseKey, accountKey), scopedPrefKey(baseKey, 'guest')]
        : [scopedPrefKey(baseKey, 'guest')],
  }));

  const flatLegacyKeys = legacyKeyGroups.flatMap((group) => group.candidates);
  const legacyPairs = await AsyncStorage.multiGet(flatLegacyKeys);
  const legacyValues = new Map<string, string | null>(legacyPairs);

  const keysToRemove: string[] = [];
  const migrations: Promise<void>[] = [];

  for (const { baseKey, candidates } of legacyKeyGroups) {
    let migratedValue: string | null = null;
    for (const candidate of candidates) {
      const val = legacyValues.get(candidate) ?? null;
      if (val !== null) {
        if (migratedValue === null) {
          migratedValue = val;
        }
        keysToRemove.push(candidate);
      }
    }
    if (migratedValue !== null) {
      migrations.push(setPrefItem(baseKey, migratedValue));
    }
  }

  if (migrations.length > 0) {
    await Promise.all(migrations);
  }
  let cleanupSucceeded = true;
  if (keysToRemove.length > 0) {
    try {
      await AsyncStorage.multiRemove(keysToRemove);
    } catch {
      cleanupSucceeded = false;
    }
  }
  if (cleanupSucceeded) {
    await AsyncStorage.setItem(migratedFlagKey, '1').catch(() => {});
  }

  return migrations.length > 0 ? loadDeviceThemePrefs() : null;
}

export function AppThemeProvider({ children }: { children: React.ReactNode }) {
  const systemScheme = useColorScheme();
  const defaultViewMode = useDefaultViewMode();
  const { accountKey, isHydrated: isAuthHydrated } = useAuth();
  const [isThemeHydrated, setIsThemeHydrated] = useState(false);
  const appearanceRevision = useCloudRevision('appearance');
  const fontRevision = useCloudRevision('font');
  const revision = appearanceRevision + fontRevision;
  const hydratedRevision = useRef(-1);
  const [themeMode, setThemeModeState] = useState<ThemeMode>('system');
  const [preferredViewMode, setViewModeState] = useState<ViewMode | null>(null);
  const viewMode = preferredViewMode ?? defaultViewMode;
  const [showTopicPreview, setShowTopicPreviewState] = useState(false);
  const [showHotTopics, setShowHotTopicsState] = useState(true);
  const [homeFeedUpdatePrompt, setHomeFeedUpdatePromptState] = useState(true);
  const [homeHeaderActions, setHomeHeaderActionsState] = useState<HomeHeaderActionId[]>(() => [
    ...DEFAULT_HOME_HEADER_ACTIONS,
  ]);
  const [tabBarItems, setTabBarItemsState] = useState<TabBarItemId[]>(() =>
    normalizeTabBarItems(DEFAULT_TAB_BAR_ITEMS, {
      pinSearchLast: isSearchTabPositionLocked(Platform.OS),
    }),
  );
  const [fullWidthImages, setFullWidthImagesState] = useState(false);
  const [linkPreviewMode, setLinkPreviewModeState] = useState<LinkPreviewMode>('all');
  const [replyQuoteMode, setReplyQuoteModeState] = useState<boolean>(true);
  const [replyQuickScrubber, setReplyQuickScrubberState] = useState<boolean>(true);
  const [replyDefaultSort, setReplyDefaultSortState] = useState<ReplySortOrder>('default');
  const [replySortScope, setReplySortScopeState] = useState<ReplySortScope>('per_topic');
  const [fontSizeMode, setFontSizeModeState] = useState<FontSizeMode>('standard');
  const [customFonts, setCustomFontsState] = useState<CustomFontEntry[]>([]);
  const [activeCustomFont, setActiveCustomFontState] = useState<CustomFontEntry | null>(null);
  const customFontsRef = useRef<CustomFontEntry[]>([]);
  const [accentColor, setAccentColorState] = useState<AccentColorValue>('v2ex');
  const [externalLinkMode, setExternalLinkModeState] = useState<ExternalLinkMode>('in_app');
  const [hapticsEnabled, setHapticsEnabledState] = useState<boolean>(true);

  const applyDeviceThemePrefs = useCallback((prefs: Map<string, string | null>) => {
    const savedTheme = prefs.get(STORAGE_KEYS.THEME_MODE) ?? null;
    const savedView = prefs.get(STORAGE_KEYS.VIEW_MODE) ?? null;
    const savedTopicPreview = prefs.get(STORAGE_KEYS.SHOW_TOPIC_PREVIEW);
    const savedShowHotTopics = prefs.get(STORAGE_KEYS.SHOW_HOT_TOPICS) ?? null;
    const savedHomeFeedUpdatePrompt = prefs.get(STORAGE_KEYS.HOME_FEED_UPDATE_PROMPT) ?? null;
    const savedHomeHeaderActions = prefs.get(STORAGE_KEYS.HOME_HEADER_ACTIONS) ?? null;
    const savedTabBarItems = prefs.get(STORAGE_KEYS.TAB_BAR_ITEMS) ?? null;
    const savedFullWidthImages = prefs.get(STORAGE_KEYS.FULL_WIDTH_IMAGES) ?? null;
    const savedLinkPreviewMode = prefs.get(STORAGE_KEYS.LINK_PREVIEW_MODE) ?? null;
    const savedReplyQuoteMode = prefs.get(STORAGE_KEYS.REPLY_QUOTE_MODE) ?? null;
    const savedReplyQuickScrubber = prefs.get(STORAGE_KEYS.REPLY_QUICK_SCRUBBER) ?? null;
    const savedReplyDefaultSort = prefs.get(STORAGE_KEYS.REPLY_DEFAULT_SORT) ?? null;
    const savedReplySortScope = prefs.get(STORAGE_KEYS.REPLY_SORT_SCOPE) ?? null;
    const savedFontSize = prefs.get(STORAGE_KEYS.FONT_SIZE) ?? null;
    const savedAccent = prefs.get(STORAGE_KEYS.ACCENT_COLOR) ?? null;
    const savedExternalLink = prefs.get(STORAGE_KEYS.EXTERNAL_LINK_MODE) ?? null;
    const savedHapticsEnabled = prefs.get(STORAGE_KEYS.HAPTICS_ENABLED) ?? null;

    setThemeModeState(
      savedTheme === 'system' || savedTheme === 'light' || savedTheme === 'dark'
        ? savedTheme
        : 'system',
    );
    setViewModeState(savedView === 'card' || savedView === 'classic' ? savedView : null);
    setShowTopicPreviewState(savedTopicPreview === '1');
    setShowHotTopicsState(savedShowHotTopics !== '0');
    setHomeFeedUpdatePromptState(savedHomeFeedUpdatePrompt !== '0');
    setHomeHeaderActionsState(parseHomeHeaderActions(savedHomeHeaderActions));
    const resolvedTabBarItems = parseTabBarItems(savedTabBarItems, {
      pinSearchLast: isSearchTabPositionLocked(Platform.OS),
    });
    setTabBarItemsState(resolvedTabBarItems);
    setRuntimeTabBarItems(resolvedTabBarItems);
    setFullWidthImagesState(savedFullWidthImages === '1');
    setLinkPreviewModeState(
      savedLinkPreviewMode === 'off' ||
        savedLinkPreviewMode === 'topic_only' ||
        savedLinkPreviewMode === 'all'
        ? savedLinkPreviewMode
        : 'all',
    );
    setReplyQuoteModeState(savedReplyQuoteMode !== 'flat' && savedReplyQuoteMode !== '0');
    setReplyQuickScrubberState(savedReplyQuickScrubber !== '0');
    const resolvedReplyDefaultSort = parseReplySortOrder(savedReplyDefaultSort);
    const resolvedReplySortScope = parseReplySortScope(savedReplySortScope);
    setReplyDefaultSortState(resolvedReplyDefaultSort);
    setReplySortScopeState(resolvedReplySortScope);
    syncTopicReplySortPrefs({
      defaultSortOrder: resolvedReplyDefaultSort,
      scope: resolvedReplySortScope,
    });
    setFontSizeModeState(
      savedFontSize === 'small' ||
        savedFontSize === 'standard' ||
        savedFontSize === 'large' ||
        savedFontSize === 'xlarge'
        ? savedFontSize
        : 'standard',
    );

    if (savedAccent && isPresetAccentKey(savedAccent)) {
      setAccentColorState(savedAccent);
    } else if (savedAccent) {
      setAccentColorState(normalizeHexColor(savedAccent) ?? 'v2ex');
    } else {
      setAccentColorState('v2ex');
    }

    const resolvedLinkMode: ExternalLinkMode =
      savedExternalLink === 'external' ? 'external' : 'in_app';
    setExternalLinkModeState(resolvedLinkMode);
    setRuntimeExternalLinkMode(resolvedLinkMode);

    const resolvedHapticsEnabled = parseHapticsEnabled(savedHapticsEnabled);
    setHapticsEnabledState(resolvedHapticsEnabled);
    setRuntimeHapticsEnabled(resolvedHapticsEnabled);
  }, []);

  useEffect(() => {
    if (hydratedRevision.current === revision) return;
    let active = true;
    void Promise.all([loadDeviceThemePrefs(), hydrateCustomFontsState()])
      .then(([prefs, fontState]) => {
        if (!active) return;
        applyDeviceThemePrefs(prefs);
        customFontsRef.current = fontState.fonts;
        setCustomFontsState(fontState.fonts);
        setActiveCustomFontState(fontState.activeFont);
      })
      .catch(() => {
        // Hydrate with default theme values if storage read fails.
      })
      .finally(() => {
        if (active) {
          hydratedRevision.current = revision;
          setIsThemeHydrated(true);
        }
      });
    return () => {
      active = false;
    };
  }, [applyDeviceThemePrefs, revision]);

  useEffect(() => {
    if (!isAuthHydrated || !isThemeHydrated) return;
    let active = true;
    void migrateLegacyAccountThemePrefs(accountKey)
      .then((migratedPrefs) => {
        if (!active || !migratedPrefs) return;
        applyDeviceThemePrefs(migratedPrefs);
      })
      .catch(() => {
        // Best-effort legacy migration; keep current device theme values on failure.
      });
    return () => {
      active = false;
    };
  }, [accountKey, applyDeviceThemePrefs, isAuthHydrated, isThemeHydrated]);

  const setThemeMode = useCallback((mode: ThemeMode) => {
    setThemeModeState(mode);
    void setPrefItem(STORAGE_KEYS.THEME_MODE, mode);
  }, []);

  const setViewMode = useCallback((mode: ViewMode) => {
    startTransition(() => {
      setViewModeState(mode);
    });
    void setPrefItem(STORAGE_KEYS.VIEW_MODE, mode);
  }, []);

  const setShowTopicPreview = useCallback((enabled: boolean) => {
    startTransition(() => {
      setShowTopicPreviewState(enabled);
    });
    void setPrefItem(STORAGE_KEYS.SHOW_TOPIC_PREVIEW, enabled ? '1' : '0');
  }, []);

  const setShowHotTopics = useCallback((enabled: boolean) => {
    setShowHotTopicsState(enabled);
    void setPrefItem(STORAGE_KEYS.SHOW_HOT_TOPICS, enabled ? '1' : '0');
  }, []);

  const setHomeFeedUpdatePrompt = useCallback((enabled: boolean) => {
    setHomeFeedUpdatePromptState(enabled);
    void setPrefItem(STORAGE_KEYS.HOME_FEED_UPDATE_PROMPT, enabled ? '1' : '0');
  }, []);

  const setHomeHeaderActions = useCallback((actions: HomeHeaderActionId[]) => {
    const normalized = normalizeHomeHeaderActions(actions);
    setHomeHeaderActionsState(normalized);
    void setPrefItem(STORAGE_KEYS.HOME_HEADER_ACTIONS, serializeHomeHeaderActions(normalized));
  }, []);

  const setTabBarItems = useCallback((items: TabBarItemId[]) => {
    const options = { pinSearchLast: isSearchTabPositionLocked(Platform.OS) };
    const normalized = normalizeTabBarItems(items, options);
    setTabBarItemsState(normalized);
    setRuntimeTabBarItems(normalized);
    void setPrefItem(STORAGE_KEYS.TAB_BAR_ITEMS, serializeTabBarItems(normalized, options));
  }, []);

  const setFullWidthImages = useCallback((enabled: boolean) => {
    startTransition(() => {
      setFullWidthImagesState(enabled);
    });
    void setPrefItem(STORAGE_KEYS.FULL_WIDTH_IMAGES, enabled ? '1' : '0');
  }, []);

  const setLinkPreviewMode = useCallback((mode: LinkPreviewMode) => {
    startTransition(() => {
      setLinkPreviewModeState(mode);
    });
    void setPrefItem(STORAGE_KEYS.LINK_PREVIEW_MODE, mode);
  }, []);

  useEffect(() => {
    return subscribeGlobalReplySortChange((nextSort) => {
      setReplyDefaultSortState(nextSort);
    });
  }, []);

  const setReplyQuoteMode = useCallback((enabled: boolean) => {
    setReplyQuoteModeState(enabled);
    void setPrefItem(STORAGE_KEYS.REPLY_QUOTE_MODE, enabled ? 'quote' : 'flat');
  }, []);

  const setReplyQuickScrubber = useCallback((enabled: boolean) => {
    setReplyQuickScrubberState(enabled);
    void setPrefItem(STORAGE_KEYS.REPLY_QUICK_SCRUBBER, enabled ? '1' : '0');
  }, []);

  const setReplyDefaultSort = useCallback((sortOrder: ReplySortOrder) => {
    setReplyDefaultSortState(sortOrder);
    syncTopicReplySortPrefs({ defaultSortOrder: sortOrder });
    void setPrefItem(STORAGE_KEYS.REPLY_DEFAULT_SORT, sortOrder);
  }, []);

  const setReplySortScope = useCallback((scope: ReplySortScope) => {
    setReplySortScopeState(scope);
    syncTopicReplySortPrefs({ scope });
    void setPrefItem(STORAGE_KEYS.REPLY_SORT_SCOPE, scope);
  }, []);

  const setFontSizeMode = useCallback((mode: FontSizeMode) => {
    startTransition(() => {
      setFontSizeModeState(mode);
    });
    void setPrefItem(STORAGE_KEYS.FONT_SIZE, mode);
  }, []);

  const refreshCustomFonts = useCallback(async () => {
    const fonts = await listCustomFonts();
    customFontsRef.current = fonts;
    setCustomFontsState(fonts);
    setActiveCustomFontState((curr) => {
      if (!curr) return null;
      const matched = fonts.find((item) => item.id === curr.id) ?? null;
      if (!matched) {
        void setActiveCustomFontId(null);
      }
      return matched;
    });
    return fonts;
  }, []);

  const selectCustomFont = useCallback(async (id: string | null) => {
    if (!id) {
      startTransition(() => {
        setActiveCustomFontState(null);
      });
      await setActiveCustomFontId(null);
      return true;
    }

    let target = customFontsRef.current.find((item) => item.id === id) ?? null;
    if (!target) {
      const latest = await listCustomFonts();
      customFontsRef.current = latest;
      setCustomFontsState(latest);
      target = latest.find((item) => item.id === id) ?? null;
    }
    if (!target) return false;

    const loaded = await ensureCustomFontLoaded(target);
    if (!loaded) return false;

    startTransition(() => {
      setActiveCustomFontState(target);
    });
    await setActiveCustomFontId(target.id);
    return true;
  }, []);

  const removeCustomFont = useCallback(async (id: string) => {
    const { fonts, wasActive } = await deleteCustomFont(id);
    customFontsRef.current = fonts;
    setCustomFontsState(fonts);
    if (wasActive) {
      startTransition(() => {
        setActiveCustomFontState(null);
      });
    }
  }, []);

  const setAccentColor = useCallback((next: AccentColorValue) => {
    if (isPresetAccentKey(next)) {
      startTransition(() => {
        setAccentColorState(next);
      });
      void setPrefItem(STORAGE_KEYS.ACCENT_COLOR, next);
      return;
    }
    const normalized = normalizeHexColor(next);
    if (normalized) {
      startTransition(() => {
        setAccentColorState(normalized);
      });
      void setPrefItem(STORAGE_KEYS.ACCENT_COLOR, normalized);
    }
  }, []);

  const setExternalLinkMode = useCallback((mode: ExternalLinkMode) => {
    setExternalLinkModeState(mode);
    setRuntimeExternalLinkMode(mode);
    void setPrefItem(STORAGE_KEYS.EXTERNAL_LINK_MODE, mode);
  }, []);

  const setHapticsEnabled = useCallback((enabled: boolean) => {
    setHapticsEnabledState(enabled);
    setRuntimeHapticsEnabled(enabled);
    void setPrefItem(STORAGE_KEYS.HAPTICS_ENABLED, enabled ? '1' : '0');
  }, []);

  const resetTheme = useCallback(() => {
    setThemeModeState('system');
    setViewModeState(null);
    setShowTopicPreviewState(false);
    setShowHotTopicsState(true);
    setHomeFeedUpdatePromptState(true);
    setHomeHeaderActionsState([...DEFAULT_HOME_HEADER_ACTIONS]);
    const defaultTabBarItems = normalizeTabBarItems(DEFAULT_TAB_BAR_ITEMS, {
      pinSearchLast: isSearchTabPositionLocked(Platform.OS),
    });
    setTabBarItemsState(defaultTabBarItems);
    setRuntimeTabBarItems(defaultTabBarItems);
    setFullWidthImagesState(false);
    setLinkPreviewModeState('all');
    resetSplitMode();
    setReplyQuoteModeState(true);
    setReplyQuickScrubberState(true);
    setReplyDefaultSortState('default');
    setReplySortScopeState('per_topic');
    syncTopicReplySortPrefs({ defaultSortOrder: 'default', scope: 'per_topic' });
    setFontSizeModeState('standard');
    setActiveCustomFontState(null);
    void setActiveCustomFontId(null);
    setAccentColorState('v2ex');
    setExternalLinkModeState('in_app');
    setRuntimeExternalLinkMode('in_app');
    setHapticsEnabledState(true);
    setRuntimeHapticsEnabled(true);
  }, []);

  const resolvedDark = themeMode === 'dark' || (themeMode === 'system' && systemScheme === 'dark');
  const fontScale = FONT_SIZE_SCALE[fontSizeMode];

  const colors = useMemo<AppColors>(() => {
    const baseColors = resolvedDark ? darkColors : lightColors;
    const resolvedAccent = resolveAccentColors(accentColor, resolvedDark);
    return {
      ...baseColors,
      brand: resolvedAccent.brand,
      brandPressed: resolvedAccent.brandPressed,
      link: resolvedAccent.brand,
    };
  }, [resolvedDark, accentColor]);

  const activeFontConfig = useMemo(
    () =>
      activeCustomFont
        ? {
            familyName: activeCustomFont.familyName,
            isVariable: activeCustomFont.isVariable,
          }
        : null,
    [activeCustomFont],
  );

  const scaledTypography = useMemo(
    () => getScaledTypography(fontScale, activeFontConfig),
    [fontScale, activeFontConfig],
  );

  const value = useMemo<AppThemeContextValue>(
    () => ({
      colors,
      typography: scaledTypography,
      isHydrated: isThemeHydrated,
      fontScale,
      fontSizeMode,
      setFontSizeMode,
      customFonts,
      activeCustomFont,
      selectCustomFont,
      refreshCustomFonts,
      removeCustomFont,
      accentColor,
      setAccentColor,
      themeMode,
      setThemeMode,
      viewMode,
      setViewMode,
      showTopicPreview,
      setShowTopicPreview,
      showHotTopics,
      setShowHotTopics,
      homeFeedUpdatePrompt,
      setHomeFeedUpdatePrompt,
      homeHeaderActions,
      setHomeHeaderActions,
      tabBarItems,
      setTabBarItems,
      fullWidthImages,
      setFullWidthImages,
      linkPreviewMode,
      setLinkPreviewMode,
      replyQuoteMode,
      setReplyQuoteMode,
      replyQuickScrubber,
      setReplyQuickScrubber,
      replyDefaultSort,
      setReplyDefaultSort,
      replySortScope,
      setReplySortScope,
      externalLinkMode,
      setExternalLinkMode,
      hapticsEnabled,
      setHapticsEnabled,
      resetTheme,
    }),
    [
      colors,
      scaledTypography,
      accentColor,
      isThemeHydrated,
      fontScale,
      fontSizeMode,
      setFontSizeMode,
      customFonts,
      activeCustomFont,
      selectCustomFont,
      refreshCustomFonts,
      removeCustomFont,
      setAccentColor,
      themeMode,
      setThemeMode,
      viewMode,
      setViewMode,
      showTopicPreview,
      setShowTopicPreview,
      showHotTopics,
      setShowHotTopics,
      homeFeedUpdatePrompt,
      setHomeFeedUpdatePrompt,
      homeHeaderActions,
      setHomeHeaderActions,
      tabBarItems,
      setTabBarItems,
      fullWidthImages,
      setFullWidthImages,
      linkPreviewMode,
      setLinkPreviewMode,
      replyQuoteMode,
      setReplyQuoteMode,
      replyQuickScrubber,
      setReplyQuickScrubber,
      replyDefaultSort,
      setReplyDefaultSort,
      replySortScope,
      setReplySortScope,
      externalLinkMode,
      setExternalLinkMode,
      hapticsEnabled,
      setHapticsEnabled,
      resetTheme,
    ],
  );

  return <AppThemeContext.Provider value={value}>{children}</AppThemeContext.Provider>;
}

export function useAppTheme() {
  return useContext(AppThemeContext);
}

/**
 * 供主题色选择页（引导页 / 主题个性化 Modal）使用的防抖同步 Hook：
 * 选色或拖动原生调色盘时，先同步更新当前页面的本地色值（零后台重渲染、无掉帧），
 * 停止操作后（或离开页面时）再以非阻塞方式一次性提交到全局 AppThemeProvider。
 */
export function useDeferredAccentColor(commitDelayMs = 220) {
  const { colors, accentColor, setAccentColor } = useAppTheme();
  const [pendingAccent, setPendingAccent] = useState<AccentColorValue | null>(null);
  const draftAccent = pendingAccent ?? accentColor;
  const pendingRef = useRef<AccentColorValue | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const setAccentColorRef = useRef(setAccentColor);

  useEffect(() => {
    setAccentColorRef.current = setAccentColor;
  }, [setAccentColor]);

  const flushAccentColor = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (pendingRef.current !== null) {
      const valueToCommit = pendingRef.current;
      pendingRef.current = null;
      setAccentColorRef.current(valueToCommit);
      startTransition(() => {
        setPendingAccent((curr) => (curr === valueToCommit ? null : curr));
      });
    }
  }, []);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      if (pendingRef.current !== null) {
        const valueToCommit = pendingRef.current;
        pendingRef.current = null;
        setAccentColorRef.current(valueToCommit);
      }
    };
  }, []);

  const selectAccentColor = useCallback(
    (next: AccentColorValue) => {
      const resolvedNext: AccentColorValue | null = isPresetAccentKey(next)
        ? next
        : normalizeHexColor(next);
      if (!resolvedNext) return;

      setPendingAccent(resolvedNext);
      pendingRef.current = resolvedNext;

      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
      }
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        if (pendingRef.current !== null) {
          const valueToCommit = pendingRef.current;
          pendingRef.current = null;
          setAccentColorRef.current(valueToCommit);
          startTransition(() => {
            setPendingAccent((curr) => (curr === valueToCommit ? null : curr));
          });
        }
      }, commitDelayMs);
    },
    [commitDelayMs],
  );

  const previewColors = useMemo<AppColors>(() => {
    const resolved = resolveAccentColors(draftAccent, colors.isDark);
    if (resolved.brand === colors.brand && resolved.brandPressed === colors.brandPressed) {
      return colors;
    }
    return {
      ...colors,
      brand: resolved.brand,
      brandPressed: resolved.brandPressed,
      link: resolved.brand,
    };
  }, [colors, draftAccent]);

  return {
    colors: previewColors,
    accentColor: draftAccent,
    setAccentColor: selectAccentColor,
    flushAccentColor,
  };
}
