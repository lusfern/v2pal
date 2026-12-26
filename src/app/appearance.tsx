import { ColorPicker as SwiftUIColorPicker, Host as SwiftUIHost } from '@expo/ui/swift-ui';
import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from '@/utils/haptics';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { useCurrentAppIcon } from '@/components/app-icon-picker';
import {
  PersonalizationScreen,
  PreferenceOptions,
  personalizationStyles as shared,
} from '@/components/PersonalizationScreen';
import { SettingsNavRow } from '@/components/settings/SettingsSectionUi';
import { useTransitionSettled } from '@/hooks/useTransitionSettled';
import { useAppTheme, useDeferredAccentColor } from '@/theme/ThemeProvider';
import {
  ACCENT_COLOR_PRESETS,
  normalizeHexColor,
  radius,
  spacing,
  typography,
} from '@/theme/tokens';

const NATIVE_COLOR_PICKER_STAGGER_DELAY_MS = 80;

export default function AppearanceSettingsScreen() {
  const { themeMode, setThemeMode } = useAppTheme();
  const { colors, accentColor, setAccentColor } = useDeferredAccentColor();
  const currentAppIcon = useCurrentAppIcon();
  const showNativeColorPicker = useTransitionSettled({
    enabled: Platform.OS === 'ios',
    extraDelayMs: NATIVE_COLOR_PICKER_STAGGER_DELAY_MS,
  });

  const brandHex = colors.brand.toUpperCase();
  const [hexDraft, setHexDraft] = useState<{ base: string; value: string } | null>(null);
  const hexInput = hexDraft && hexDraft.base === brandHex ? hexDraft.value : brandHex;

  const parsedHexPreview = normalizeHexColor(hexInput);

  const handleApplyHexColor = () => {
    const normalized = normalizeHexColor(hexInput);
    if (!normalized) {
      Alert.alert('颜色格式无效', '请输入 6 位十六进制颜色代码，例如 #2E8B57');
      return;
    }
    void Haptics.selectionAsync();
    setAccentColor(normalized);
  };

  const handleNativeColorPick = (value: string) => {
    const normalized = normalizeHexColor(value);
    if (normalized) {
      setAccentColor(normalized);
    }
  };

  return (
    <PersonalizationScreen colors={colors} showAmbientGlow>
      <Text
        style={[typography.sectionHeader, shared.sectionTitle, { color: colors.textSecondary }]}
      >
        主题外观
      </Text>
      <View style={[shared.card, { backgroundColor: colors.card }]}>
        <PreferenceOptions
          colors={colors}
          title="主题模式"
          options={[
            ['system', '跟随系统'],
            ['light', '浅色'],
            ['dark', '深色'],
          ]}
          value={themeMode}
          onChange={setThemeMode}
        />
        <View style={[shared.divider, { backgroundColor: colors.divider }]} />

        <Text style={[typography.metadata, { color: colors.textSecondary }]}>主题色</Text>
        <View style={styles.accentRow}>
          {ACCENT_COLOR_PRESETS.map((preset) => {
            const active = accentColor === preset.key;
            const swatch = colors.isDark ? preset.dark : preset.light;
            return (
              <Pressable
                key={preset.key}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setAccentColor(preset.key);
                }}
                accessibilityRole="radio"
                accessibilityLabel={preset.label}
                accessibilityState={{ selected: active }}
                style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
              >
                <View style={[styles.accentRing, { borderColor: active ? swatch : 'transparent' }]}>
                  <View style={[styles.accentCircle, { backgroundColor: swatch }]}>
                    {active ? <Ionicons name="checkmark" size={14} color="#FFFFFF" /> : null}
                  </View>
                </View>
              </Pressable>
            );
          })}

          {Platform.OS === 'ios' ? (
            <View style={styles.colorPickerSlot}>
              {showNativeColorPicker ? (
                <SwiftUIHost matchContents colorScheme={colors.isDark ? 'dark' : 'light'}>
                  <SwiftUIColorPicker
                    selection={colors.brand}
                    supportsOpacity={false}
                    onSelectionChange={handleNativeColorPick}
                  />
                </SwiftUIHost>
              ) : (
                <View
                  style={[
                    styles.colorPickerPlaceholder,
                    {
                      backgroundColor: colors.surface2,
                      borderColor: colors.divider,
                    },
                  ]}
                />
              )}
            </View>
          ) : null}
        </View>

        <View style={styles.hexRow}>
          <View
            style={[
              styles.hexInputWrap,
              {
                backgroundColor: colors.surface2,
                borderColor: colors.divider,
              },
            ]}
          >
            <View
              style={[
                styles.hexDot,
                {
                  backgroundColor: parsedHexPreview ?? colors.brand,
                  borderColor: colors.divider,
                },
              ]}
            />
            <TextInput
              value={hexInput}
              onChangeText={(text) => setHexDraft({ base: brandHex, value: text })}
              placeholder="#FF4500"
              placeholderTextColor={colors.textTertiary}
              autoCapitalize="characters"
              autoCorrect={false}
              maxLength={7}
              returnKeyType="done"
              onSubmitEditing={handleApplyHexColor}
              style={[styles.hexInput, { color: colors.textPrimary }]}
            />
          </View>
          <Pressable
            onPress={handleApplyHexColor}
            disabled={!parsedHexPreview || parsedHexPreview === colors.brand.toUpperCase()}
            style={({ pressed }) => [
              styles.hexApplyBtn,
              {
                backgroundColor:
                  parsedHexPreview && parsedHexPreview !== colors.brand.toUpperCase()
                    ? pressed
                      ? colors.brandPressed
                      : colors.brand
                    : colors.surface2,
              },
            ]}
          >
            <Text
              style={[
                typography.nodePill,
                {
                  color:
                    parsedHexPreview && parsedHexPreview !== colors.brand.toUpperCase()
                      ? '#FFFFFF'
                      : colors.textTertiary,
                },
              ]}
            >
              应用
            </Text>
          </Pressable>
        </View>
      </View>

      <View style={[shared.card, styles.appIconCard, { backgroundColor: colors.card }]}>
        <SettingsNavRow
          icon="apps-outline"
          title="应用图标"
          value={
            <View style={[styles.currentIconThumbWrap, { borderColor: colors.divider }]}>
              <Image
                source={currentAppIcon.source}
                contentFit="cover"
                style={styles.currentIconThumb}
              />
            </View>
          }
          onPress={() => {
            void Haptics.selectionAsync();
            router.push('/app-icon');
          }}
          accessibilityRole="button"
          accessibilityLabel={`应用图标，当前为${currentAppIcon.label}`}
        />
      </View>
    </PersonalizationScreen>
  );
}

const styles = StyleSheet.create({
  accentRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 2,
  },
  accentRing: {
    padding: 3,
    borderRadius: 999,
    borderWidth: 2,
  },
  accentCircle: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  colorPickerSlot: {
    width: 38,
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
  },
  colorPickerPlaceholder: {
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
  },
  hexRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  hexInputWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    height: 36,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing.md,
  },
  hexDot: {
    width: 16,
    height: 16,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
  },
  hexInput: {
    flex: 1,
    fontSize: 13,
    fontFamily: Platform.select({
      ios: 'Menlo',
      android: 'monospace',
      default: 'monospace',
    }),
    paddingVertical: 0,
  },
  hexApplyBtn: {
    height: 36,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  appIconCard: {
    marginTop: spacing.lg,
  },
  currentIconThumbWrap: {
    width: 28,
    height: 28,
    borderRadius: 7,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  currentIconThumb: {
    width: '100%',
    height: '100%',
  },
});
