import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useColorScheme } from 'react-native';

import { useDuo } from '@/hooks/useDuo';
import { useAuth } from '@/store/AuthProvider';
import { getScopedPrefItem, setScopedPrefItem, STORAGE_KEYS } from '@/store/storage';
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
  fontScale: number;
  fontSizeMode: FontSizeMode;
  setFontSizeMode: (mode: FontSizeMode) => void;
  accentColor: AccentColorValue;
  setAccentColor: (value: AccentColorValue) => void;
  themeMode: ThemeMode;
  setThemeMode: (mode: ThemeMode) => void;
  viewMode: ViewMode;
  setViewMode: (mode: ViewMode) => void;
  replyQuoteMode: boolean;
  setReplyQuoteMode: (enabled: boolean) => void;
  externalLinkMode: ExternalLinkMode;
  setExternalLinkMode: (mode: ExternalLinkMode) => void;
  resetTheme: () => void;
}

const AppThemeContext = createContext<AppThemeContextValue>({
  colors: lightColors,
  typography: baseTypography,
  fontScale: 1,
  fontSizeMode: 'standard',
  setFontSizeMode: () => {},
  accentColor: 'v2ex',
  setAccentColor: () => {},
  themeMode: 'system',
  setThemeMode: () => {},
  viewMode: 'card',
  setViewMode: () => {},
  replyQuoteMode: false,
  setReplyQuoteMode: () => {},
  externalLinkMode: 'in_app',
  setExternalLinkMode: () => {},
  resetTheme: () => {},
});

export function AppThemeProvider({ children }: { children: React.ReactNode }) {
  const systemScheme = useColorScheme();
  const { isDuo } = useDuo();
  const defaultViewMode: ViewMode = isDuo ? 'classic' : 'card';
  const { accountKey, isHydrated } = useAuth();
  const [themeMode, setThemeModeState] = useState<ThemeMode>('system');
  const [viewMode, setViewModeState] = useState<ViewMode>(defaultViewMode);
  const [replyQuoteMode, setReplyQuoteModeState] = useState<boolean>(false);
  const [fontSizeMode, setFontSizeModeState] = useState<FontSizeMode>('standard');
  const [accentColor, setAccentColorState] = useState<AccentColorValue>('v2ex');
  const [externalLinkMode, setExternalLinkModeState] = useState<ExternalLinkMode>('in_app');

  useEffect(() => {
    if (!isHydrated) return;
    let active = true;
    (async () => {
      const [
        savedTheme,
        savedView,
        savedReplyQuoteMode,
        savedFontSize,
        savedAccent,
        savedExternalLink,
      ] = await Promise.all([
        getScopedPrefItem(STORAGE_KEYS.THEME_MODE, accountKey),
        getScopedPrefItem(STORAGE_KEYS.VIEW_MODE, accountKey),
        getScopedPrefItem(STORAGE_KEYS.REPLY_QUOTE_MODE, accountKey),
        getScopedPrefItem(STORAGE_KEYS.FONT_SIZE, accountKey),
        getScopedPrefItem(STORAGE_KEYS.ACCENT_COLOR, accountKey),
        getScopedPrefItem(STORAGE_KEYS.EXTERNAL_LINK_MODE, accountKey),
      ]);
      if (!active) return;

      setThemeModeState(
        savedTheme === 'system' || savedTheme === 'light' || savedTheme === 'dark'
          ? savedTheme
          : 'system',
      );
      setViewModeState(
        savedView === 'card' || savedView === 'classic' ? savedView : defaultViewMode,
      );
      setReplyQuoteModeState(savedReplyQuoteMode === 'quote' || savedReplyQuoteMode === '1');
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
    })();
    return () => {
      active = false;
    };
  }, [accountKey, defaultViewMode, isHydrated]);

  const setThemeMode = useCallback(
    (mode: ThemeMode) => {
      setThemeModeState(mode);
      void setScopedPrefItem(STORAGE_KEYS.THEME_MODE, accountKey, mode);
    },
    [accountKey],
  );

  const setViewMode = useCallback(
    (mode: ViewMode) => {
      setViewModeState(mode);
      void setScopedPrefItem(STORAGE_KEYS.VIEW_MODE, accountKey, mode);
    },
    [accountKey],
  );

  const setReplyQuoteMode = useCallback(
    (enabled: boolean) => {
      setReplyQuoteModeState(enabled);
      void setScopedPrefItem(STORAGE_KEYS.REPLY_QUOTE_MODE, accountKey, enabled ? 'quote' : 'flat');
    },
    [accountKey],
  );

  const setFontSizeMode = useCallback(
    (mode: FontSizeMode) => {
      setFontSizeModeState(mode);
      void setScopedPrefItem(STORAGE_KEYS.FONT_SIZE, accountKey, mode);
    },
    [accountKey],
  );

  const setAccentColor = useCallback(
    (next: AccentColorValue) => {
      if (isPresetAccentKey(next)) {
        setAccentColorState(next);
        void setScopedPrefItem(STORAGE_KEYS.ACCENT_COLOR, accountKey, next);
        return;
      }
      const normalized = normalizeHexColor(next);
      if (normalized) {
        setAccentColorState(normalized);
        void setScopedPrefItem(STORAGE_KEYS.ACCENT_COLOR, accountKey, normalized);
      }
    },
    [accountKey],
  );

  const setExternalLinkMode = useCallback(
    (mode: ExternalLinkMode) => {
      setExternalLinkModeState(mode);
      setRuntimeExternalLinkMode(mode);
      void setScopedPrefItem(STORAGE_KEYS.EXTERNAL_LINK_MODE, accountKey, mode);
    },
    [accountKey],
  );

  const resetTheme = useCallback(() => {
    setThemeModeState('system');
    setViewModeState(defaultViewMode);
    setReplyQuoteModeState(false);
    setFontSizeModeState('standard');
    setAccentColorState('v2ex');
    setExternalLinkModeState('in_app');
    setRuntimeExternalLinkMode('in_app');
  }, [defaultViewMode]);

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
      fontScale,
      fontSizeMode,
      setFontSizeMode,
      accentColor,
      setAccentColor,
      themeMode,
      setThemeMode,
      viewMode,
      setViewMode,
      replyQuoteMode,
      setReplyQuoteMode,
      externalLinkMode,
      setExternalLinkMode,
      resetTheme,
    };
  }, [
    resolvedDark,
    accentColor,
    fontScale,
    fontSizeMode,
    setFontSizeMode,
    setAccentColor,
    themeMode,
    setThemeMode,
    viewMode,
    setViewMode,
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
