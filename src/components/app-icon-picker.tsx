import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { useEffect, useRef, useState } from 'react';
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

import { useAppTheme } from '@/theme/ThemeProvider';
import { spacing, typography } from '@/theme/tokens';

type AppIconsModule = typeof import('expo-alternate-app-icons');

export interface AppIconAsset {
  readonly name: string | null;
  readonly label: string;
  readonly source: number;
}

// Names must match the alternate icons declared in app.json; null restores the primary icon (dark-1).
const ALL_APP_ICONS: readonly AppIconAsset[] = [
  { name: null, label: '深色 1（默认）', source: require('@/assets/app-icons/dark-1.png') },
  { name: 'Dark2', label: '深色 2', source: require('@/assets/app-icons/dark-2.png') },
  { name: 'Light1', label: '浅色 1', source: require('@/assets/app-icons/light-1.png') },
  { name: 'Light2', label: '浅色 2', source: require('@/assets/app-icons/light-2.png') },
];

let cachedAppIconAsset: AppIconAsset | null = null;

function resolveAppIconAsset(name: string | null): AppIconAsset {
  return ALL_APP_ICONS.find((icon) => icon.name === name) ?? ALL_APP_ICONS[0];
}

export function getCachedAppIconAsset(): AppIconAsset {
  return cachedAppIconAsset ?? ALL_APP_ICONS[0];
}

export function getCurrentAppIconAsset(): AppIconAsset {
  let currentName: string | null = null;
  if (Platform.OS === 'ios' || Platform.OS === 'android') {
    try {
      const module: AppIconsModule = require('expo-alternate-app-icons');
      if (module.supportsAlternateIcons) {
        currentName = module.getAppIconName();
      }
    } catch {
      // Fallback to primary icon when native module is unavailable
    }
  }
  const asset = resolveAppIconAsset(currentName);
  cachedAppIconAsset = asset;
  return asset;
}

export function AppIconPicker() {
  const { colors } = useAppTheme();
  const appIcons = useRef<AppIconsModule | null>(null);
  const switching = useRef(false);
  const [available, setAvailable] = useState(false);
  const [currentIcon, setCurrentIcon] = useState<string | null>();
  const [pendingIcon, setPendingIcon] = useState<string | null>();
  const [readError, setReadError] = useState(false);

  const refreshIcon = () => {
    try {
      if (appIcons.current) {
        const iconName = appIcons.current.getAppIconName();
        cachedAppIconAsset = resolveAppIconAsset(iconName);
        setCurrentIcon(iconName);
        setReadError(false);
      }
    } catch {
      setReadError(true);
    }
  };

  useEffect(() => {
    if (Platform.OS !== 'ios' && Platform.OS !== 'android') return;

    try {
      // Delay loading so Expo Go and older development builds without the native module stay usable.
      const module: AppIconsModule = require('expo-alternate-app-icons');
      if (!module.supportsAlternateIcons) return;
      appIcons.current = module;
      setAvailable(true);
      refreshIcon();
    } catch {
      return;
    }

    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active' && !switching.current) refreshIcon();
    });
    return () => subscription.remove();
  }, []);

  const changeIcon = async (name: string | null) => {
    if (!appIcons.current || switching.current || currentIcon === name) return;

    switching.current = true;
    setPendingIcon(name);
    void Haptics.selectionAsync();
    try {
      await appIcons.current.setAlternateAppIcon(name);
      setCurrentIcon(name);
      refreshIcon();
    } catch (error) {
      Alert.alert('更换失败', error instanceof Error ? error.message : '暂时无法更换图标，请重试');
    } finally {
      switching.current = false;
      setPendingIcon(undefined);
    }
  };

  return (
    <View style={styles.container}>
      {!available ? (
        <Text style={[typography.metadata, { color: colors.textSecondary }]}>
          当前设备或应用版本暂不支持更换图标。
        </Text>
      ) : null}

      <View style={styles.grid}>
        {ALL_APP_ICONS.map((icon) => {
          const selected = currentIcon !== undefined && currentIcon === icon.name;
          const pending = pendingIcon !== undefined && pendingIcon === icon.name;
          const disabled = !available || pendingIcon !== undefined;

          return (
            <Pressable
              key={icon.name ?? 'default'}
              accessibilityRole="radio"
              accessibilityLabel={`${icon.label}应用图标`}
              accessibilityState={{ selected, disabled, busy: pending }}
              disabled={disabled}
              onPress={() => void changeIcon(icon.name)}
              style={({ pressed }) => [
                styles.tile,
                {
                  borderColor: selected ? colors.brand : 'transparent',
                  opacity: !available || (disabled && !pending) ? 0.5 : pressed ? 0.7 : 1,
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
                    <Ionicons name="checkmark-circle" size={20} color={colors.brand} />
                  </View>
                ) : null}
              </View>
            </Pressable>
          );
        })}
      </View>

      {readError ? (
        <Pressable accessibilityRole="button" onPress={refreshIcon} style={styles.retryBtn}>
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
    flexWrap: 'wrap',
    gap: spacing.md,
  },
  tile: {
    padding: 4,
    borderWidth: 2,
    borderRadius: 20,
    borderCurve: 'continuous',
  },
  iconWrap: {
    width: 68,
    height: 68,
    borderRadius: 16,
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
    right: 4,
    bottom: 4,
    width: 20,
    height: 20,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  retryBtn: {
    minHeight: 44,
    justifyContent: 'center',
  },
});
