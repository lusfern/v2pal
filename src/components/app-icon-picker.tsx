import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from '@/utils/haptics';
import { Image } from 'expo-image';
import { useNavigation } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import {
  scheduleTransitionSettled,
  type TransitionNavigationLike,
} from '@/hooks/useTransitionSettled';
import { useAppTheme } from '@/theme/ThemeProvider';
import { spacing, typography } from '@/theme/tokens';

type AppIconsModule = typeof import('expo-alternate-app-icons');

interface AppIconState {
  currentIcon: string | null | undefined;
  readError: boolean;
}

let cachedAppIconsModule: AppIconsModule | null | undefined;
let hasCachedCurrentIcon = false;
let cachedCurrentIconName: string | null | undefined;
const currentIconListeners = new Set<(name: string | null) => void>();

function setCachedCurrentIconName(name: string | null) {
  const changed = !hasCachedCurrentIcon || cachedCurrentIconName !== name;
  hasCachedCurrentIcon = true;
  cachedCurrentIconName = name;
  if (changed) {
    for (const listener of currentIconListeners) {
      listener(name);
    }
  }
}

export function subscribeCurrentAppIcon(listener: (name: string | null) => void): () => void {
  currentIconListeners.add(listener);
  return () => {
    currentIconListeners.delete(listener);
  };
}

function getAppIconsModule(): AppIconsModule | null {
  if (cachedAppIconsModule !== undefined) {
    return cachedAppIconsModule;
  }
  if (Platform.OS !== 'ios' && Platform.OS !== 'android') {
    cachedAppIconsModule = null;
    return null;
  }
  try {
    // Delay loading so Expo Go and older development builds without the native module stay usable.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('expo-alternate-app-icons') as AppIconsModule;
    cachedAppIconsModule = mod.supportsAlternateIcons ? mod : null;
  } catch {
    cachedAppIconsModule = null;
  }
  return cachedAppIconsModule;
}

function readAppIconState(mod: AppIconsModule | null): AppIconState {
  if (!mod) {
    return { currentIcon: undefined, readError: false };
  }
  try {
    const iconName = mod.getAppIconName();
    setCachedCurrentIconName(iconName);
    return { currentIcon: iconName, readError: false };
  } catch {
    return {
      currentIcon: hasCachedCurrentIcon ? cachedCurrentIconName : undefined,
      readError: true,
    };
  }
}

export interface AppIconAsset {
  readonly name: string | null;
  readonly label: string;
  readonly shortLabel: string;
  readonly source: number;
}

// Names must match the alternate icons declared in app.json; null restores the primary icon (dark-1).
const ALL_APP_ICONS: readonly AppIconAsset[] = [
  {
    name: null,
    label: '深色 1（默认）',
    shortLabel: '深色 1',
    source: require('@/assets/app-icons/previews/dark-1.webp'),
  },
  {
    name: 'Dark2',
    label: '深色 2',
    shortLabel: '深色 2',
    source: require('@/assets/app-icons/previews/dark-2.webp'),
  },
  {
    name: 'Light1',
    label: '浅色 1',
    shortLabel: '浅色 1',
    source: require('@/assets/app-icons/previews/light-1.webp'),
  },
  {
    name: 'Light2',
    label: '浅色 2',
    shortLabel: '浅色 2',
    source: require('@/assets/app-icons/previews/light-2.webp'),
  },
];

export function getAppIconAsset(name: string | null | undefined): AppIconAsset {
  return ALL_APP_ICONS.find((icon) => icon.name === (name ?? null)) ?? ALL_APP_ICONS[0];
}

/**
 * 读取并订阅当前应用图标：
 * - 首帧仅读取内存缓存，未命中时回退默认图标，不阻塞页面入场转场；
 * - 转场稳定后静默查询原生当前图标，并在弹窗内切换后实时同步。
 */
export function useCurrentAppIcon(): AppIconAsset {
  const navigation = useNavigation() as unknown as TransitionNavigationLike;
  const [iconName, setIconName] = useState<string | null | undefined>(() =>
    hasCachedCurrentIcon ? cachedCurrentIconName : undefined,
  );

  useEffect(() => {
    const unsubscribe = subscribeCurrentAppIcon((nextName) => {
      setIconName(nextName);
    });
    const cancelSchedule = scheduleTransitionSettled({
      navigation,
      onSettled: () => {
        const mod = getAppIconsModule();
        if (!mod) return;
        const state = readAppIconState(mod);
        if (state.currentIcon !== undefined) {
          setIconName(state.currentIcon);
        }
      },
    });
    return () => {
      unsubscribe();
      cancelSchedule();
    };
  }, [navigation]);

  return getAppIconAsset(iconName);
}

export function AppIconPicker() {
  const { colors } = useAppTheme();
  // 首帧仅读取内存缓存，避免在 Modal 转场动画期间同步 require 原生模块或调用 getAppIconName()（Android 上为多次同步 PackageManager IPC）。
  const [appIconsModule, setAppIconsModule] = useState<AppIconsModule | null | undefined>(
    () => cachedAppIconsModule,
  );
  const unavailable = appIconsModule === null;
  const available = appIconsModule != null;
  const switching = useRef(false);
  const [iconState, setIconState] = useState<AppIconState>(() => ({
    currentIcon: hasCachedCurrentIcon ? cachedCurrentIconName : undefined,
    readError: false,
  }));
  const { currentIcon, readError } = iconState;
  const [pendingIcon, setPendingIcon] = useState<string | null>();

  const refreshIcon = useCallback((modOverride?: AppIconsModule | null) => {
    const mod = modOverride !== undefined ? modOverride : getAppIconsModule();
    setAppIconsModule(mod);
    if (!mod) return;
    setIconState(readAppIconState(mod));
  }, []);

  const navigation = useNavigation() as unknown as TransitionNavigationLike;

  useEffect(() => {
    return scheduleTransitionSettled({
      navigation,
      onSettled: () => refreshIcon(),
    });
  }, [navigation, refreshIcon]);

  useEffect(() => {
    if (!appIconsModule) return;

    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active' && !switching.current) refreshIcon(appIconsModule);
    });
    return () => subscription.remove();
  }, [appIconsModule, refreshIcon]);

  const changeIcon = async (name: string | null) => {
    const mod = appIconsModule !== undefined ? appIconsModule : getAppIconsModule();
    if (appIconsModule === undefined) {
      setAppIconsModule(mod);
    }
    if (!mod || switching.current || currentIcon === name) return;

    switching.current = true;
    setPendingIcon(name);
    void Haptics.selectionAsync();
    try {
      await mod.setAlternateAppIcon(name);
      setCachedCurrentIconName(name);
      setIconState({ currentIcon: name, readError: false });
      refreshIcon(mod);
    } catch (error) {
      Alert.alert('更换失败', error instanceof Error ? error.message : '暂时无法更换图标，请重试');
    } finally {
      switching.current = false;
      setPendingIcon(undefined);
    }
  };

  return (
    <View style={styles.container}>
      {unavailable ? (
        <Text style={[typography.metadata, { color: colors.textSecondary }]}>
          当前设备或应用版本暂不支持更换图标。
        </Text>
      ) : null}

      <View style={styles.grid}>
        {ALL_APP_ICONS.map((icon) => {
          const selected = currentIcon !== undefined && currentIcon === icon.name;
          const pending = pendingIcon !== undefined && pendingIcon === icon.name;
          const disabled = unavailable || pendingIcon !== undefined;

          return (
            <Pressable
              key={icon.name ?? 'default'}
              accessibilityRole="radio"
              accessibilityLabel={`${icon.label}应用图标`}
              accessibilityState={{ selected, disabled, busy: pending }}
              disabled={disabled}
              onPress={() => void changeIcon(icon.name)}
              style={({ pressed }) => [
                styles.item,
                {
                  opacity: unavailable || (disabled && !pending) ? 0.5 : pressed ? 0.7 : 1,
                },
              ]}
            >
              <View
                style={[
                  styles.tile,
                  {
                    borderColor: selected ? colors.brand : 'transparent',
                  },
                ]}
              >
                <View style={[styles.iconWrap, { borderColor: colors.divider }]}>
                  <Image source={icon.source} contentFit="cover" style={styles.iconImage} />
                  {pending ? (
                    <View style={[StyleSheet.absoluteFill, styles.pendingOverlay]}>
                      <ActivityIndicator size="small" color="#FFFFFF" />
                    </View>
                  ) : null}
                  {selected && !pending ? (
                    <View style={[styles.badge, { backgroundColor: colors.card }]}>
                      <Ionicons name="checkmark-circle" size={18} color={colors.brand} />
                    </View>
                  ) : null}
                </View>
              </View>
              <Text
                numberOfLines={1}
                style={[
                  typography.metadata,
                  styles.itemLabel,
                  { color: selected ? colors.brand : colors.textSecondary },
                ]}
              >
                {icon.shortLabel}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {readError ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => refreshIcon()}
          style={styles.retryBtn}
        >
          <Text style={[typography.metadata, { color: colors.link }]}>
            无法读取当前图标，点按重试
          </Text>
        </Pressable>
      ) : null}

      {available && Platform.OS === 'android' ? (
        <Text style={[typography.metadata, { color: colors.textSecondary }]}>
          更换后桌面可能需要片刻刷新，部分设备会关闭应用。
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: spacing.md,
  },
  grid: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  item: {
    flex: 1,
    alignItems: 'center',
    gap: 6,
  },
  tile: {
    width: '100%',
    maxWidth: 68,
    padding: 3,
    borderWidth: 2,
    borderRadius: 18,
    borderCurve: 'continuous',
  },
  itemLabel: {
    fontSize: 12,
  },
  iconWrap: {
    width: '100%',
    aspectRatio: 1,
    borderRadius: 13,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  iconImage: {
    width: '100%',
    height: '100%',
  },
  pendingOverlay: {
    backgroundColor: 'rgba(0, 0, 0, 0.35)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  badge: {
    position: 'absolute',
    right: 3,
    bottom: 3,
    width: 18,
    height: 18,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  retryBtn: {
    minHeight: 44,
    justifyContent: 'center',
  },
});
