import Ionicons from '@react-native-vector-icons/ionicons';
import React from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { SearchHeaderBarProps } from '@/components/SearchHeaderBar';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing } from '@/theme/tokens';

const ANDROID_SEARCH_HEADER_HEIGHT = 52;

/**
 * Android 专属紧凑搜索顶栏：
 * 替代 `react-native-screens` 原生 `AppCompat.SearchView`（其受 `Toolbar` 72dp
 * `contentInsetStartWithNavigation` 与 `search_edit_frame` 左边距叠加影响，在带返回箭头的
 * `/tab-search` 页会出现约 48dp 的巨大空白断层，且清空时会折叠关闭整个输入框）。
 */
export function SearchHeaderBar({
  inputRef,
  value,
  placeholder,
  showBackButton,
  onBack,
  onFocus,
  onChangeText,
  onSubmit,
  onClear,
}: SearchHeaderBarProps) {
  const { colors } = useAppTheme();
  const insets = useSafeAreaInsets();

  return (
    <View
      style={[
        styles.container,
        {
          paddingTop: insets.top,
          backgroundColor: colors.card,
          borderBottomColor: colors.divider,
        },
      ]}
    >
      <View
        style={[
          styles.row,
          showBackButton ? styles.rowWithBack : styles.rowWithoutBack,
        ]}
      >
        {showBackButton ? (
          <Pressable
            hitSlop={8}
            onPress={onBack}
            accessibilityRole="button"
            accessibilityLabel="返回"
            style={({ pressed }) => [styles.backButton, pressed && styles.pressed]}
          >
            <Ionicons name="arrow-back" size={22} color={colors.textPrimary} />
          </Pressable>
        ) : null}

        <View style={[styles.searchBox, { backgroundColor: colors.surface2 }]}>
          <Ionicons name="search" size={16} color={colors.textTertiary} />
          <TextInput
            ref={inputRef}
            value={value}
            onFocus={onFocus}
            onChangeText={onChangeText}
            onSubmitEditing={(event) => onSubmit(event.nativeEvent.text)}
            placeholder={placeholder}
            placeholderTextColor={colors.textTertiary}
            selectionColor={colors.brand}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="search"
            style={[styles.input, { color: colors.textPrimary }]}
          />
          {value.length > 0 ? (
            <Pressable
              hitSlop={8}
              onPress={() => {
                onClear();
                inputRef.current?.focus();
              }}
              accessibilityRole="button"
              accessibilityLabel="清空搜索内容"
              style={({ pressed }) => [styles.clearButton, pressed && styles.pressed]}
            >
              <Ionicons name="close-circle" size={17} color={colors.textTertiary} />
            </Pressable>
          ) : null}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  row: {
    height: ANDROID_SEARCH_HEADER_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
  },
  rowWithBack: {
    paddingLeft: spacing.xs,
    paddingRight: spacing.lg,
    gap: 2,
  },
  rowWithoutBack: {
    paddingHorizontal: spacing.lg,
  },
  backButton: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchBox: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    height: 38,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.md,
  },
  input: {
    flex: 1,
    fontSize: 14.5,
    paddingVertical: 0,
  },
  clearButton: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: {
    opacity: 0.65,
  },
});
