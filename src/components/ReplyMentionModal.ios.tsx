import {
  BottomSheet as SwiftUIBottomSheet,
  Button as SwiftUIButton,
  Group as SwiftUIGroup,
  Host as SwiftUIHost,
  NavigationStack as SwiftUINavigationStack,
  RNHostView,
  Toolbar as SwiftUIToolbar,
  ToolbarItem as SwiftUIToolbarItem,
} from '@expo/ui/swift-ui';
import {
  disabled,
  navigationBarTitleDisplayMode,
  navigationTitle,
  preferredColorScheme,
  presentationDetents,
  presentationDragIndicator,
  presentationSizing,
  tint,
} from '@expo/ui/swift-ui/modifiers';
import { isLiquidGlassAvailable } from 'expo-glass-effect';
import * as Haptics from '@/utils/haptics';
import { Image } from 'expo-image';
import { SymbolView } from 'expo-symbols';
import React, { useCallback, useMemo } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import {
  getMentionCandidateRowMeta,
  getMentionEmptyMessage,
  getMentionLoadMoreLabel,
  MENTION_AVATAR_TRANSITION,
  MentionCandidateBody,
  useMentionPickerState,
  useMentionSelection,
} from '@/components/mention/ReplyMentionShared';
import type { ReplyMentionModalProps } from '@/components/ReplyMentionModal';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing } from '@/theme/tokens';
import type { MentionCandidate } from '@/utils/replyMentions';

export type { ReplyMentionModalProps };

const AVATAR_SIZE = 34;

interface MentionSheetBodyProps {
  candidates: readonly MentionCandidate[];
  mentionedUsernames: ReadonlySet<string>;
  hasMoreReplies: boolean;
  isLoadingMoreReplies: boolean;
  onLoadMoreReplies?: () => void;
  selected: ReadonlySet<string>;
  toggle: (username: string) => void;
}

function MentionSheetBody({
  candidates,
  mentionedUsernames,
  hasMoreReplies,
  isLoadingMoreReplies,
  onLoadMoreReplies,
  selected,
  toggle,
}: MentionSheetBodyProps) {
  const { colors, typography } = useAppTheme();
  const { query, setQuery, filteredCandidates, showSearchBar, trimmedQuery } =
    useMentionPickerState(candidates);
  const searchFieldBg = colors.isDark ? 'rgba(255, 255, 255, 0.10)' : 'rgba(118, 118, 128, 0.12)';
  const rowPressedBg = colors.isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(0, 0, 0, 0.05)';
  const separatorColor = colors.isDark ? 'rgba(255, 255, 255, 0.10)' : 'rgba(60, 60, 67, 0.12)';

  const renderSeparator = useCallback(
    () => <View style={[styles.separator, { backgroundColor: separatorColor }]} />,
    [separatorColor],
  );

  return (
    <View style={styles.sheetRoot}>
      {showSearchBar ? (
        <View style={styles.searchWrap}>
          <View style={[styles.searchBar, { backgroundColor: searchFieldBg }]}>
            <SymbolView name="magnifyingglass" size={15} tintColor={colors.textTertiary} />
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder="搜索用户名、楼层或回复内容"
              placeholderTextColor={colors.textTertiary}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="search"
              clearButtonMode="while-editing"
              style={[styles.searchInput, { color: colors.textPrimary }]}
            />
          </View>
        </View>
      ) : null}

      <FlatList
        data={filteredCandidates}
        keyExtractor={(item) => item.username.toLowerCase()}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        showsVerticalScrollIndicator={false}
        style={styles.list}
        contentContainerStyle={styles.listContent}
        ItemSeparatorComponent={renderSeparator}
        renderItem={({ item }) => {
          const { isMentioned, floorSummary, snippet, accessibilityLabel } =
            getMentionCandidateRowMeta(item, mentionedUsernames, query);
          const checked = selected.has(item.username);
          return (
            <Pressable
              onPress={() => {
                void Haptics.selectionAsync();
                toggle(item.username);
              }}
              disabled={isMentioned}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: isMentioned || checked, disabled: isMentioned }}
              accessibilityLabel={accessibilityLabel}
              style={({ pressed }) => [
                styles.candidateRow,
                {
                  backgroundColor: pressed ? rowPressedBg : 'transparent',
                },
              ]}
            >
              {item.avatar ? (
                <Image
                  source={{ uri: item.avatar }}
                  recyclingKey={item.avatar}
                  cachePolicy="memory-disk"
                  style={[styles.avatar, { backgroundColor: colors.surface2 }]}
                  contentFit="cover"
                  transition={MENTION_AVATAR_TRANSITION}
                />
              ) : (
                <View
                  style={[
                    styles.avatar,
                    styles.avatarPlaceholder,
                    { backgroundColor: colors.surface2 },
                  ]}
                >
                  <SymbolView name="person.fill" size={15} tintColor={colors.textSecondary} />
                </View>
              )}

              <MentionCandidateBody item={item} floorSummary={floorSummary} snippet={snippet} />

              {isMentioned ? (
                <View style={[styles.mentionedPill, { backgroundColor: `${colors.brand}18` }]}>
                  <SymbolView name="checkmark" size={11} tintColor={colors.brand} />
                  <Text
                    style={[styles.mentionedText, { color: colors.brand }]}
                    allowFontScaling={false}
                  >
                    已 @
                  </Text>
                </View>
              ) : (
                <View style={styles.trailingIcon}>
                  <SymbolView
                    name={checked ? 'checkmark.circle.fill' : 'circle'}
                    size={22}
                    tintColor={checked ? colors.brand : colors.textTertiary}
                  />
                </View>
              )}
            </Pressable>
          );
        }}
        ListEmptyComponent={
          <View style={styles.emptyBox}>
            <SymbolView
              name={candidates.length === 0 ? 'person.2' : 'magnifyingglass'}
              size={28}
              tintColor={colors.textTertiary}
            />
            <Text style={[typography.metadata, styles.emptyText, { color: colors.textSecondary }]}>
              {getMentionEmptyMessage(candidates.length, trimmedQuery)}
            </Text>
          </View>
        }
        ListFooterComponent={
          hasMoreReplies && onLoadMoreReplies ? (
            <View style={styles.footerWrap}>
              <Pressable
                disabled={isLoadingMoreReplies}
                onPress={() => {
                  void Haptics.selectionAsync();
                  onLoadMoreReplies();
                }}
                accessibilityRole="button"
                accessibilityLabel="加载更多楼层以查看更多回复用户"
                style={({ pressed }) => [
                  styles.loadMoreBtn,
                  {
                    backgroundColor: `${colors.brand}14`,
                    opacity: isLoadingMoreReplies ? 0.7 : pressed ? 0.72 : 1,
                  },
                ]}
              >
                {isLoadingMoreReplies ? (
                  <ActivityIndicator size="small" color={colors.brand} />
                ) : (
                  <SymbolView name="arrow.down.circle" size={16} tintColor={colors.brand} />
                )}
                <Text
                  style={[styles.loadMoreText, { color: colors.brand }]}
                  allowFontScaling={false}
                >
                  {getMentionLoadMoreLabel(isLoadingMoreReplies)}
                </Text>
              </Pressable>
            </View>
          ) : undefined
        }
      />
    </View>
  );
}

/**
 * iOS native SwiftUI sheet picker for `@` mentioning repliers in the current topic.
 */
export function ReplyMentionModal({
  visible,
  candidates,
  mentionedUsernames,
  hasMoreReplies = false,
  isLoadingMoreReplies = false,
  onLoadMoreReplies,
  onConfirm,
  onClose,
  onDismiss,
}: ReplyMentionModalProps) {
  const { colors } = useAppTheme();
  const colorScheme = colors.isDark ? 'dark' : 'light';
  const { selected, toggle, clear } = useMentionSelection();
  const useLiquidGlass = isLiquidGlassAvailable();

  const sheetModifiers = useMemo(
    () => [
      preferredColorScheme(colorScheme),
      presentationDetents(['medium', 'large']),
      presentationDragIndicator('visible'),
      presentationSizing('form'),
    ],
    [colorScheme],
  );

  const title = selected.size
    ? `已选 ${selected.size} 位用户`
    : candidates.length > 0
      ? `选择要 @ 的用户 (${candidates.length})`
      : '选择要 @ 的用户';
  const toolbarModifiers = useMemo(
    () => [navigationTitle(title), navigationBarTitleDisplayMode('inline')],
    [title],
  );

  const handleIsPresentedChange = useCallback(
    (isPresented: boolean) => {
      if (!isPresented) {
        onClose();
      }
    },
    [onClose],
  );

  return (
    <SwiftUIHost
      colorScheme={colorScheme}
      seedColor={colors.brand}
      pointerEvents="none"
      style={styles.hiddenHost}
    >
      <SwiftUIBottomSheet
        isPresented={visible}
        onIsPresentedChange={handleIsPresentedChange}
        onDismiss={() => {
          clear();
          onDismiss?.();
        }}
      >
        <SwiftUIGroup modifiers={sheetModifiers}>
          <SwiftUINavigationStack>
            <SwiftUIToolbar modifiers={toolbarModifiers}>
              <RNHostView>
                <MentionSheetBody
                  candidates={candidates}
                  mentionedUsernames={mentionedUsernames}
                  hasMoreReplies={hasMoreReplies}
                  isLoadingMoreReplies={isLoadingMoreReplies}
                  onLoadMoreReplies={onLoadMoreReplies}
                  selected={selected}
                  toggle={toggle}
                />
              </RNHostView>
              <SwiftUIToolbar.Content>
                <SwiftUIToolbarItem placement="topBarLeading">
                  {useLiquidGlass ? (
                    <SwiftUIButton role="close" onPress={onClose} />
                  ) : (
                    <SwiftUIButton label="关闭" systemImage="xmark" onPress={onClose} />
                  )}
                </SwiftUIToolbarItem>
                <SwiftUIToolbarItem placement="topBarTrailing">
                  <SwiftUIButton
                    label="确定"
                    systemImage="checkmark"
                    modifiers={[tint(colors.brand), disabled(!selected.size)]}
                    onPress={() => onConfirm([...selected])}
                  />
                </SwiftUIToolbarItem>
              </SwiftUIToolbar.Content>
            </SwiftUIToolbar>
          </SwiftUINavigationStack>
        </SwiftUIGroup>
      </SwiftUIBottomSheet>
    </SwiftUIHost>
  );
}

const styles = StyleSheet.create({
  hiddenHost: {
    position: 'absolute',
    width: 0,
    height: 0,
  },
  sheetRoot: {
    flex: 1,
    backgroundColor: 'transparent',
  },
  searchWrap: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.xs,
    paddingBottom: spacing.sm,
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    height: 38,
    borderRadius: 12,
    borderCurve: 'continuous',
    paddingHorizontal: spacing.md,
  },
  searchInput: {
    flex: 1,
    fontSize: 15,
    paddingVertical: 0,
  },
  list: {
    flex: 1,
  },
  listContent: {
    paddingBottom: spacing.xl,
  },
  candidateRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: 10,
  },
  separator: {
    height: StyleSheet.hairlineWidth,
    marginLeft: spacing.lg + AVATAR_SIZE + spacing.md,
  },
  avatar: {
    width: AVATAR_SIZE,
    height: AVATAR_SIZE,
    borderRadius: AVATAR_SIZE / 2,
    marginTop: 2,
  },
  avatarPlaceholder: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  mentionedPill: {
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: radius.pill,
  },
  trailingIcon: {
    alignSelf: 'center',
  },
  mentionedText: {
    fontSize: 12,
    fontWeight: '600',
  },
  emptyBox: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacing.xxl,
    paddingHorizontal: spacing.lg,
    gap: spacing.sm,
  },
  emptyText: {
    textAlign: 'center',
  },
  footerWrap: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
  },
  loadMoreBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 11,
    paddingHorizontal: spacing.md,
    borderRadius: 12,
    borderCurve: 'continuous',
  },
  loadMoreText: {
    fontSize: 13,
    fontWeight: '600',
  },
});
