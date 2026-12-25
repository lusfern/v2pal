import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from '@/utils/haptics';
import { Image } from 'expo-image';
import React from 'react';
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  getMentionCandidateRowMeta,
  getMentionEmptyMessage,
  getMentionLoadMoreLabel,
  MENTION_AVATAR_TRANSITION,
  MentionCandidateBody,
  useMentionPickerState,
  useMentionSelection,
} from '@/components/mention/ReplyMentionShared';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing } from '@/theme/tokens';
import type { MentionCandidate } from '@/utils/replyMentions';

export interface ReplyMentionModalProps {
  visible: boolean;
  candidates: readonly MentionCandidate[];
  mentionedUsernames: ReadonlySet<string>;
  hasMoreReplies?: boolean;
  isLoadingMoreReplies?: boolean;
  onLoadMoreReplies?: () => void;
  onConfirm: (usernames: readonly string[]) => void;
  onClose: () => void;
  onDismiss?: () => void;
}

interface ReplyMentionDialogProps {
  candidates: readonly MentionCandidate[];
  mentionedUsernames: ReadonlySet<string>;
  hasMoreReplies: boolean;
  isLoadingMoreReplies: boolean;
  onLoadMoreReplies?: () => void;
  onConfirm: (usernames: readonly string[]) => void;
  onClose: () => void;
}

function ReplyMentionDialog({
  candidates,
  mentionedUsernames,
  hasMoreReplies,
  isLoadingMoreReplies,
  onLoadMoreReplies,
  onConfirm,
  onClose,
}: ReplyMentionDialogProps) {
  const { colors, typography } = useAppTheme();
  const { selected, toggle } = useMentionSelection();
  const insets = useSafeAreaInsets();
  const { query, setQuery, filteredCandidates, showSearchBar, trimmedQuery } =
    useMentionPickerState(candidates);

  return (
    <KeyboardAvoidingView
      style={[
        styles.backdrop,
        {
          paddingTop: insets.top + spacing.lg,
          paddingBottom: insets.bottom + spacing.lg,
        },
      ]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={Platform.OS === 'ios' ? 24 : 0}
    >
      <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />

      <View
        style={[
          styles.sheet,
          {
            backgroundColor: colors.card,
            borderColor: colors.divider,
          },
        ]}
      >
        <View style={[styles.header, { borderBottomColor: colors.divider }]}>
          <Pressable
            hitSlop={10}
            onPress={onClose}
            accessibilityRole="button"
            accessibilityLabel="关闭用户选择"
            style={({ pressed }) => [styles.closeBtn, pressed && { opacity: 0.65 }]}
          >
            <Ionicons name="close" size={20} color={colors.textSecondary} />
          </Pressable>
          <View style={styles.headerTitles}>
            <Text style={[typography.navTitle, { color: colors.textPrimary }]}>
              选择要 @ 的用户
            </Text>
            <Text style={[typography.metadata, { color: colors.textSecondary }]}>
              {selected.size
                ? `已选 ${selected.size} 位用户`
                : candidates.length > 0
                  ? `当前已加载 ${candidates.length} 位回复用户`
                  : '当前帖子暂无回复用户'}
            </Text>
          </View>
          <Pressable
            hitSlop={10}
            accessibilityRole="button"
            disabled={!selected.size}
            onPress={() => onConfirm([...selected])}
            style={({ pressed }) => pressed && { opacity: 0.65 }}
          >
            <Text
              style={[
                typography.navTitle,
                { color: selected.size ? colors.brand : colors.textTertiary },
              ]}
            >
              确定
            </Text>
          </Pressable>
        </View>

        {showSearchBar ? (
          <View style={styles.searchWrap}>
            <View
              style={[
                styles.searchBar,
                {
                  backgroundColor: colors.surface2,
                  borderColor: colors.divider,
                },
              ]}
            >
              <Ionicons name="search-outline" size={16} color={colors.textTertiary} />
              <TextInput
                value={query}
                onChangeText={setQuery}
                placeholder="搜索用户名、楼层或回复内容"
                placeholderTextColor={colors.textTertiary}
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="search"
                style={[styles.searchInput, { color: colors.textPrimary }]}
              />
              {query.length > 0 ? (
                <Pressable
                  hitSlop={8}
                  onPress={() => setQuery('')}
                  accessibilityRole="button"
                  accessibilityLabel="清除搜索"
                  style={({ pressed }) => [styles.clearBtn, pressed && { opacity: 0.65 }]}
                >
                  <Ionicons name="close-circle" size={17} color={colors.textTertiary} />
                </Pressable>
              ) : null}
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
                    backgroundColor: checked ? `${colors.brand}10` : colors.surface2,
                    borderColor: checked ? `${colors.brand}35` : 'transparent',
                    opacity: pressed ? 0.72 : 1,
                  },
                ]}
              >
                {item.avatar ? (
                  <Image
                    source={{ uri: item.avatar }}
                    recyclingKey={item.avatar}
                    cachePolicy="memory-disk"
                    style={[styles.avatar, { backgroundColor: colors.card }]}
                    contentFit="cover"
                    transition={MENTION_AVATAR_TRANSITION}
                  />
                ) : (
                  <View
                    style={[
                      styles.avatar,
                      styles.avatarPlaceholder,
                      { backgroundColor: colors.card },
                    ]}
                  >
                    <Ionicons name="person" size={15} color={colors.textSecondary} />
                  </View>
                )}

                <MentionCandidateBody item={item} floorSummary={floorSummary} snippet={snippet} />

                {isMentioned ? (
                  <View style={[styles.mentionedPill, { backgroundColor: `${colors.brand}16` }]}>
                    <Ionicons name="checkmark" size={12} color={colors.brand} />
                    <Text
                      style={[styles.mentionedText, { color: colors.brand }]}
                      allowFontScaling={false}
                    >
                      已 @
                    </Text>
                  </View>
                ) : (
                  <Ionicons
                    name={checked ? 'checkmark-circle' : 'ellipse-outline'}
                    size={22}
                    color={checked ? colors.brand : colors.textTertiary}
                    style={styles.trailingIcon}
                  />
                )}
              </Pressable>
            );
          }}
          ListEmptyComponent={
            <View style={styles.emptyBox}>
              <Ionicons
                name={candidates.length === 0 ? 'people-outline' : 'search-outline'}
                size={26}
                color={colors.textTertiary}
              />
              <Text
                style={[typography.metadata, styles.emptyText, { color: colors.textSecondary }]}
              >
                {getMentionEmptyMessage(candidates.length, trimmedQuery)}
              </Text>
            </View>
          }
          ListFooterComponent={
            hasMoreReplies && onLoadMoreReplies ? (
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
                    backgroundColor: `${colors.brand}12`,
                    opacity: isLoadingMoreReplies ? 0.7 : pressed ? 0.72 : 1,
                  },
                ]}
              >
                {isLoadingMoreReplies ? (
                  <ActivityIndicator size="small" color={colors.brand} />
                ) : (
                  <Ionicons name="arrow-down-circle-outline" size={16} color={colors.brand} />
                )}
                <Text
                  style={[styles.loadMoreText, { color: colors.brand }]}
                  allowFontScaling={false}
                >
                  {getMentionLoadMoreLabel(isLoadingMoreReplies)}
                </Text>
              </Pressable>
            ) : undefined
          }
        />
      </View>
    </KeyboardAvoidingView>
  );
}

/**
 * Modal picker listing unique repliers in the current topic with username and floor search.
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
  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={onClose}
      onDismiss={onDismiss}
    >
      {visible ? (
        <ReplyMentionDialog
          candidates={candidates}
          mentionedUsernames={mentionedUsernames}
          hasMoreReplies={hasMoreReplies}
          isLoadingMoreReplies={isLoadingMoreReplies}
          onLoadMoreReplies={onLoadMoreReplies}
          onConfirm={onConfirm}
          onClose={onClose}
        />
      ) : null}
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.42)',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
  },
  sheet: {
    width: '100%',
    maxWidth: 420,
    maxHeight: '80%',
    borderRadius: radius.card,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.18,
    shadowRadius: 20,
    elevation: 10,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: spacing.sm,
  },
  headerTitles: {
    flex: 1,
    gap: 2,
  },
  closeBtn: {
    padding: 2,
  },
  searchWrap: {
    paddingHorizontal: spacing.md,
    paddingTop: spacing.md,
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    height: 40,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing.md,
  },
  searchInput: {
    flex: 1,
    fontSize: 15,
    paddingVertical: 0,
  },
  clearBtn: {
    padding: 2,
  },
  list: {
    flexGrow: 0,
  },
  listContent: {
    padding: spacing.md,
    gap: spacing.sm,
  },
  candidateRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
    borderRadius: radius.md,
    borderWidth: 1,
  },
  avatar: {
    width: 32,
    height: 32,
    borderRadius: 16,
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
    paddingVertical: spacing.xl,
    paddingHorizontal: spacing.md,
    gap: spacing.sm,
  },
  emptyText: {
    textAlign: 'center',
  },
  loadMoreBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    marginTop: spacing.xs,
  },
  loadMoreText: {
    fontSize: 13,
    fontWeight: '600',
  },
});
