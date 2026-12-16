import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import React, { useMemo, useState } from 'react';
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

import { ProBadge } from '@/components/ProBadge';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing } from '@/theme/tokens';
import {
  filterMentionCandidates,
  formatMentionFloors,
  getMentionDisplaySnippet,
  type MentionCandidate,
} from '@/utils/replyMentions';

export interface ReplyMentionModalProps {
  visible: boolean;
  candidates: readonly MentionCandidate[];
  mentionedUsernames: ReadonlySet<string>;
  hasMoreReplies?: boolean;
  isLoadingMoreReplies?: boolean;
  onLoadMoreReplies?: () => void;
  onSelect: (username: string) => void;
  onClose: () => void;
  onDismiss?: () => void;
}

interface ReplyMentionDialogProps {
  candidates: readonly MentionCandidate[];
  mentionedUsernames: ReadonlySet<string>;
  hasMoreReplies: boolean;
  isLoadingMoreReplies: boolean;
  onLoadMoreReplies?: () => void;
  onSelect: (username: string) => void;
  onClose: () => void;
}

const AVATAR_TRANSITION = { duration: 100, skipOnCacheHit: 'all' } as const;

function ReplyMentionDialog({
  candidates,
  mentionedUsernames,
  hasMoreReplies,
  isLoadingMoreReplies,
  onLoadMoreReplies,
  onSelect,
  onClose,
}: ReplyMentionDialogProps) {
  const { colors, typography } = useAppTheme();
  const insets = useSafeAreaInsets();
  const [query, setQuery] = useState('');

  const filteredCandidates = useMemo(
    () => filterMentionCandidates(candidates, query),
    [candidates, query],
  );

  const showSearchBar = candidates.length > 0 || query.length > 0;
  const trimmedQuery = query.trim();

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
          <View style={[styles.headerIconWrap, { backgroundColor: `${colors.brand}16` }]}>
            <Ionicons name="at-outline" size={18} color={colors.brand} />
          </View>
          <View style={styles.headerTitles}>
            <Text style={[typography.navTitle, { color: colors.textPrimary }]}>
              选择要 @ 的用户
            </Text>
            <Text style={[typography.metadata, { color: colors.textSecondary }]}>
              {candidates.length > 0
                ? `当前已加载 ${candidates.length} 位回复用户`
                : '当前帖子暂无回复用户'}
            </Text>
          </View>
          <Pressable
            hitSlop={10}
            onPress={onClose}
            accessibilityRole="button"
            accessibilityLabel="关闭用户选择"
            style={({ pressed }) => [styles.closeBtn, pressed && { opacity: 0.65 }]}
          >
            <Ionicons name="close" size={20} color={colors.textSecondary} />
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
            const isMentioned = mentionedUsernames.has(item.username.toLowerCase());
            const floorSummary = formatMentionFloors(item.floors, item.replyCount);
            const snippet = getMentionDisplaySnippet(item, query);
            return (
              <Pressable
                onPress={() => {
                  void Haptics.selectionAsync();
                  onSelect(item.username);
                }}
                accessibilityRole="button"
                accessibilityLabel={isMentioned ? `@${item.username}（已 @）` : `@${item.username}`}
                style={({ pressed }) => [
                  styles.candidateRow,
                  {
                    backgroundColor: isMentioned ? `${colors.brand}10` : colors.surface2,
                    borderColor: isMentioned ? `${colors.brand}35` : 'transparent',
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
                    transition={AVATAR_TRANSITION}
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

                <View style={styles.candidateBody}>
                  <View style={styles.nameRow}>
                    <Text
                      style={[typography.username, { color: colors.textPrimary, flexShrink: 1 }]}
                      numberOfLines={1}
                    >
                      {item.username}
                    </Text>
                    {item.isOp ? (
                      <View style={[styles.opBadge, { backgroundColor: colors.brand }]}>
                        <Text style={styles.opText} allowFontScaling={false}>
                          OP
                        </Text>
                      </View>
                    ) : null}
                    {item.isPro ? <ProBadge /> : null}
                    {floorSummary ? (
                      <Text
                        style={[styles.floorSummary, { color: colors.textTertiary }]}
                        numberOfLines={1}
                      >
                        {floorSummary}
                      </Text>
                    ) : null}
                  </View>
                  {snippet ? (
                    <Text
                      style={[styles.replySnippet, { color: colors.textSecondary }]}
                      numberOfLines={2}
                    >
                      {snippet}
                    </Text>
                  ) : null}
                </View>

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
                    name="at-outline"
                    size={16}
                    color={colors.textTertiary}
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
                {candidates.length === 0
                  ? '当前帖子暂无回复用户'
                  : `未找到匹配「${trimmedQuery}」的回复用户`}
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
                  {isLoadingMoreReplies ? '正在加载更多楼层...' : '加载更多楼层以查看更多回复用户'}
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
  onSelect,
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
          onSelect={onSelect}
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
  headerIconWrap: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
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
  candidateBody: {
    flex: 1,
    gap: 3,
  },
  nameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  floorSummary: {
    fontSize: 12,
    lineHeight: 16,
    flexShrink: 1,
  },
  replySnippet: {
    fontSize: 13,
    lineHeight: 18,
  },
  opBadge: {
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: radius.soft,
  },
  opText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '700',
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
