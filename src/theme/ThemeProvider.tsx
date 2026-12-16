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
import { useColorScheme } from 'react-native';

import { resetSplitMode, useDefaultViewMode } from '@/hooks/useDeviceLayout';
import { useCloudRevision } from '@/store/cloudEvents';
import { useAuth } from '@/store/AuthProvider';
import {
  deletePrefItem,
  getPrefItem,
  scopedPrefKey,
  setPrefItem,
  STORAGE_KEYS,
} from '@/store/storage';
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

export type ThemeMode = 'system' | 'light' | 'dark';
export type ViewMode = 'card' | 'classic';
export type { AccentColorKey, AccentColorValue, ExternalLinkMode, FontSizeMode };

interface AppThemeContextValue {
  colors: AppColors;
  typography: AppTypography;
  isHydrated: boolean;
  fontScale: number;
  fontSizeMode: FontSizeMode;
  setFontSizeMode: (mode: FontSizeMode) => void;
  accentColor: AccentColorValue;
  setAccentColor: (value: AccentColorValue) => void;
  themeMode: ThemeMode;
  setThemeMode: (mode: ThemeMode) => void;
  viewMode: ViewMode;
  setViewMode: (mode: ViewMode) => void;
  showHotTopics: boolean;
  setShowHotTopics: (enabled: boolean) => void;
  fullWidthImages: boolean;
  setFullWidthImages: (enabled: boolean) => void;
  replyQuoteMode: boolean;
  setReplyQuoteMode: (enabled: boolean) => void;
  externalLinkMode: ExternalLinkMode;
  setExternalLinkMode: (mode: ExternalLinkMode) => void;
  resetTheme: () => void;
}

const AppThemeContext = createContext<AppThemeContextValue>({
  colors: lightColors,
  typography: baseTypography,
  isHydrated: false,
  fontScale: 1,
  fontSizeMode: 'standard',
  setFontSizeMode: () => {},
  accentColor: 'v2ex',
  setAccentColor: () => {},
  themeMode: 'system',
  setThemeMode: () => {},
  viewMode: 'card',
  setViewMode: () => {},
  showHotTopics: true,
  setShowHotTopics: () => {},
  fullWidthImages: false,
  setFullWidthImages: () => {},
  replyQuoteMode: true,
  setReplyQuoteMode: () => {},
  externalLinkMode: 'in_app',
  setExternalLinkMode: () => {},
  resetTheme: () => {},
});

/**
 * 读取设备级外观偏好；若存在旧版按账号隔离的键，则一次性迁移到设备级键并清理旧键，
 * 确保老用户升级不丢失设置，且游客在引导页配置的偏好在登录后保持不变。
 */
async function loadDevicePrefWithLegacyMigration(
  baseKey: string,
  accountKey: string,
): Promise<string | null> {
  const legacyKeys =
    accountKey !== 'guest'
      ? [scopedPrefKey(baseKey, accountKey), scopedPrefKey(baseKey, 'guest')]
      : [scopedPrefKey(baseKey, 'guest')];

  const legacyValues = await Promise.all(legacyKeys.map((key) => getPrefItem(key)));
  const migratedValue = legacyValues.find((val) => val !== null) ?? null;

  if (migratedValue !== null) {
    await setPrefItem(baseKey, migratedValue);
    await Promise.all(
      legacyKeys.map((key, idx) => (legacyValues[idx] !== null ? deletePrefItem(key) : undefined)),
    );
    return migratedValue;
  }

  return getPrefItem(baseKey);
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
  const [showHotTopics, setShowHotTopicsState] = useState(true);
  const [fullWidthImages, setFullWidthImagesState] = useState(false);
  const [replyQuoteMode, setReplyQuoteModeState] = useState<boolean>(true);
  const [fontSizeMode, setFontSizeModeState] = useState<FontSizeMode>('standard');
  const [accentColor, setAccentColorState] = useState<AccentColorValue>('v2ex');
  const [externalLinkMode, setExternalLinkModeState] = useState<ExternalLinkMode>('in_app');

  useEffect(() => {
    if (!isAuthHydrated || hydratedRevision.current === revision) return;
    let active = true;
    (async () => {
      try {
        const [
          savedTheme,
          savedView,
          savedShowHotTopics,
          savedFullWidthImages,
          savedReplyQuoteMode,
          savedFontSize,
          savedAccent,
          savedExternalLink,
        ] = await Promise.all([
          loadDevicePrefWithLegacyMigration(STORAGE_KEYS.THEME_MODE, accountKey),
          loadDevicePrefWithLegacyMigration(STORAGE_KEYS.VIEW_MODE, accountKey),
          getPrefItem(STORAGE_KEYS.SHOW_HOT_TOPICS),
          getPrefItem(STORAGE_KEYS.FULL_WIDTH_IMAGES),
          loadDevicePrefWithLegacyMigration(STORAGE_KEYS.REPLY_QUOTE_MODE, accountKey),
          loadDevicePrefWithLegacyMigration(STORAGE_KEYS.FONT_SIZE, accountKey),
          loadDevicePrefWithLegacyMigration(STORAGE_KEYS.ACCENT_COLOR, accountKey),
          loadDevicePrefWithLegacyMigration(STORAGE_KEYS.EXTERNAL_LINK_MODE, accountKey),
        ]);
        if (!active) return;

        setThemeModeState(
          savedTheme === 'system' || savedTheme === 'light' || savedTheme === 'dark'
            ? savedTheme
            : 'system',
        );
        setViewModeState(savedView === 'card' || savedView === 'classic' ? savedView : null);
        setShowHotTopicsState(savedShowHotTopics !== '0');
        setFullWidthImagesState(savedFullWidthImages === '1');
        setReplyQuoteModeState(savedReplyQuoteMode !== 'flat' && savedReplyQuoteMode !== '0');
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
      } finally {
        if (active) {
          hydratedRevision.current = revision;
          setIsThemeHydrated(true);
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [accountKey, isAuthHydrated, revision]);

  const setThemeMode = useCallback((mode: ThemeMode) => {
    setThemeModeState(mode);
    void setPrefItem(STORAGE_KEYS.THEME_MODE, mode);
  }, []);

  const setViewMode = useCallback((mode: ViewMode) => {
    setViewModeState(mode);
    void setPrefItem(STORAGE_KEYS.VIEW_MODE, mode);
  }, []);

  const setShowHotTopics = useCallback((enabled: boolean) => {
    setShowHotTopicsState(enabled);
    void setPrefItem(STORAGE_KEYS.SHOW_HOT_TOPICS, enabled ? '1' : '0');
  }, []);

  const setFullWidthImages = useCallback((enabled: boolean) => {
    setFullWidthImagesState(enabled);
    void setPrefItem(STORAGE_KEYS.FULL_WIDTH_IMAGES, enabled ? '1' : '0');
  }, []);

  const setReplyQuoteMode = useCallback((enabled: boolean) => {
    setReplyQuoteModeState(enabled);
    void setPrefItem(STORAGE_KEYS.REPLY_QUOTE_MODE, enabled ? 'quote' : 'flat');
  }, []);

  const setFontSizeMode = useCallback((mode: FontSizeMode) => {
    setFontSizeModeState(mode);
    void setPrefItem(STORAGE_KEYS.FONT_SIZE, mode);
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

  const resetTheme = useCallback(() => {
    setThemeModeState('system');
    setViewModeState(null);
    setShowHotTopicsState(true);
    setFullWidthImagesState(false);
    resetSplitMode();
    setReplyQuoteModeState(true);
    setFontSizeModeState('standard');
    setAccentColorState('v2ex');
    setExternalLinkModeState('in_app');
    setRuntimeExternalLinkMode('in_app');
  }, []);

  const resolvedDark = themeMode === 'dark' || (themeMode === 'system' && systemScheme === 'dark');
  const fontScale = FONT_SIZE_SCALE[fontSizeMode];

  const value = useMemo<AppThemeContextValue>(() => {
    const baseColors = resolvedDark ? darkColors : lightColors;
    const resolvedAccent = resolveAccentColors(accentColor, resolvedDark);
    const colors: AppColors = {
      ...baseColors,
      brand: resolvedAccent.brand,
      brandPressed: resolvedAccent.brandPressed,
      link: resolvedAccent.brand,
    };

    return {
      colors,
      typography: getScaledTypography(fontScale),
      isHydrated: isThemeHydrated,
      fontScale,
      fontSizeMode,
      setFontSizeMode,
      accentColor,
      setAccentColor,
      themeMode,
      setThemeMode,
      viewMode,
      setViewMode,
      showHotTopics,
      setShowHotTopics,
      fullWidthImages,
      setFullWidthImages,
      replyQuoteMode,
      setReplyQuoteMode,
      externalLinkMode,
      setExternalLinkMode,
      resetTheme,
    };
  }, [
    resolvedDark,
    accentColor,
    isThemeHydrated,
    fontScale,
    fontSizeMode,
    setFontSizeMode,
    setAccentColor,
    themeMode,
    setThemeMode,
    viewMode,
    setViewMode,
    showHotTopics,
    setShowHotTopics,
    fullWidthImages,
    setFullWidthImages,
    replyQuoteMode,
    setReplyQuoteMode,
    externalLinkMode,
    setExternalLinkMode,
    resetTheme,
  ]);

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
