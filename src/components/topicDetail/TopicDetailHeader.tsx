import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from '@/utils/haptics';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import React, { useMemo } from 'react';
import {
  ActivityIndicator,
  type LayoutChangeEvent,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import type { Reply, ReplyThreadStyle, TopicDetail, TopicSupplement } from '@/api';
import { ProBadge } from '@/components/ProBadge';
import { ReplyItem } from '@/components/ReplyItem';
import { ReplySortMenuButton } from '@/components/ReplySortMenuButton';
import { ReplyStyleMenuButton } from '@/components/ReplyStyleMenuButton';
import { RichContent } from '@/components/RichContent';
import { LinkPreviewList } from '@/components/rich-content/link-preview/LinkPreviewList';
import {
  extractLinkPreviews,
  MAX_LINK_PREVIEWS,
  type ParsedLinkPreview,
} from '@/components/rich-content/link-preview/parser';
import { prepareMarkdownSource } from '@/components/rich-content/parser';
import type { ReplySortOrder } from '@/api/replySortUtils';
import { TopicBodySkeleton } from '@/components/topicDetail/TopicBodySkeleton';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing } from '@/theme/tokens';
import { formatRelativeTime } from '@/utils/format';
import {
  COLLAPSED_BODY_MAX_HEIGHT,
  resolveTopicBodyCollapseState,
} from '@/utils/topicBodyReadState';

const EMPTY_LINK_PREVIEWS: readonly ParsedLinkPreview[] = Object.freeze([]);

function hexToRgba(hex: string, alpha: number): string {
  const cleaned = hex.trim().replace(/^#/, '');
  const expanded =
    cleaned.length === 3
      ? cleaned
          .split('')
          .map((ch) => ch + ch)
          .join('')
      : cleaned;
  if (expanded.length !== 6) {
    return `rgba(255, 255, 255, ${alpha})`;
  }
  const r = Number.parseInt(expanded.slice(0, 2), 16);
  const g = Number.parseInt(expanded.slice(2, 4), 16);
  const b = Number.parseInt(expanded.slice(4, 6), 16);
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) {
    return `rgba(255, 255, 255, ${alpha})`;
  }
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

interface TopicDetailHeaderProps {
  topicId: number;
  topic: TopicDetail;
  supplements?: readonly TopicSupplement[];
  tags?: readonly string[];
  embedded: boolean;
  useFrostedIosHeader: boolean;
  isTopicPreview: boolean;
  isTopicPaused: boolean;
  isSelfAuthor: boolean;
  hasWebSession: boolean;
  activeWebThreadStyle: ReplyThreadStyle;
  isSavingThreadStyle: boolean;
  replyQuoteMode: boolean;
  replySortOrder: ReplySortOrder;
  isSwitchingSort?: boolean;
  isRefreshingLatestHead?: boolean;
  visibleJustPostedReplies: readonly Reply[];
  highlightedReplyId: number | null;
  bodyReadOnEntry?: boolean;
  isBodyExpanded?: boolean;
  onHeaderLayout?: (event: LayoutChangeEvent) => void;
  onTopicTitleLayout: (event: LayoutChangeEvent) => void;
  onBodyLayout?: (height: number) => void;
  onToggleBodyExpanded?: () => void;
  onOpenMember: (username?: string) => void;
  onJumpToReply: (targetReplyId?: number, targetPage?: number, targetFloor?: number) => void;
  onOpenAppendTopic: () => void;
  onOpenLottery?: () => void;
  onSelectWebThreadStyle: (nextStyle: ReplyThreadStyle) => Promise<boolean>;
  onToggleQuoteMode: () => void;
  onSelectReplySort: (sortOrder: ReplySortOrder) => void;
  onRefreshLatestHead?: () => void;
  onCollapseJustPosted: () => void;
  onReplyToUser: (username: string) => void;
  onReplyToReply: (target: Reply) => void;
}

export function TopicDetailHeader({
  topicId,
  topic,
  supplements,
  tags,
  embedded,
  useFrostedIosHeader,
  isTopicPreview,
  isTopicPaused,
  isSelfAuthor,
  hasWebSession,
  activeWebThreadStyle,
  isSavingThreadStyle,
  replyQuoteMode,
  replySortOrder,
  isSwitchingSort = false,
  isRefreshingLatestHead = false,
  visibleJustPostedReplies,
  highlightedReplyId,
  bodyReadOnEntry = false,
  isBodyExpanded = false,
  onHeaderLayout,
  onTopicTitleLayout,
  onBodyLayout,
  onToggleBodyExpanded,
  onOpenMember,
  onJumpToReply,
  onOpenAppendTopic,
  onOpenLottery,
  onSelectWebThreadStyle,
  onToggleQuoteMode,
  onSelectReplySort,
  onRefreshLatestHead,
  onCollapseJustPosted,
  onReplyToUser,
  onReplyToReply,
}: TopicDetailHeaderProps) {
  const { colors, typography, linkPreviewMode } = useAppTheme();
  const isLatestSort = replySortOrder === 'latest';
  const hasBody = Boolean(topic.content?.trim() || topic.contentRendered?.trim());
  const topicLinkPreviews = useMemo(() => {
    if (linkPreviewMode === 'off') {
      return EMPTY_LINK_PREVIEWS;
    }
    const seen = new Set<string>();
    const combined: ParsedLinkPreview[] = [];

    const collectFrom = (content?: string | null, contentRendered?: string | null) => {
      if (combined.length >= MAX_LINK_PREVIEWS) return;
      const md = prepareMarkdownSource(content, contentRendered);
      if (!md) return;
      const extracted = extractLinkPreviews(md, {
        currentTopicId: topicId,
        maxCount: MAX_LINK_PREVIEWS,
      });
      for (const item of extracted) {
        if (seen.has(item.key)) continue;
        seen.add(item.key);
        combined.push(item);
        if (combined.length >= MAX_LINK_PREVIEWS) break;
      }
    };

    if (hasBody) {
      collectFrom(topic.content, topic.contentRendered);
    }
    if (supplements && supplements.length > 0) {
      for (const sup of supplements) {
        collectFrom(sup.content, sup.content_rendered);
      }
    }

    return combined.length > 0 ? combined : EMPTY_LINK_PREVIEWS;
  }, [hasBody, linkPreviewMode, supplements, topic.content, topic.contentRendered, topicId]);
  const bodyCollapseState = resolveTopicBodyCollapseState({
    wasReadOnEntry: bodyReadOnEntry,
    isExpanded: isBodyExpanded,
  });
  const bodyFadeGradient = useMemo(
    () =>
      `linear-gradient(to bottom, ${hexToRgba(colors.card, 0)} 0%, ${hexToRgba(colors.card, 0.52)} 46%, ${hexToRgba(colors.card, 0.92)} 82%, ${colors.card} 100%)`,
    [colors.card],
  );

  return (
    <View onLayout={onHeaderLayout}>
      {useFrostedIosHeader ? (
        <View
          pointerEvents="none"
          style={[styles.liquidHeaderTopCap, { backgroundColor: colors.card }]}
        />
      ) : null}
      <View
        style={[
          styles.topicHeader,
          { backgroundColor: colors.card, borderBottomColor: colors.divider },
        ]}
      >
        <View style={styles.authorRow}>
          <Pressable
            disabled={!topic.member?.username}
            onPress={() => onOpenMember(topic.member?.username)}
            style={({ pressed }) => [styles.authorPressable, pressed && { opacity: 0.65 }]}
          >
            {topic.member?.avatar ? (
              <Image
                source={{ uri: topic.member.avatar }}
                cachePolicy="memory-disk"
                style={[styles.avatar, { backgroundColor: colors.surface2 }]}
                contentFit="cover"
              />
            ) : (
              <View
                style={[
                  styles.avatar,
                  styles.avatarPlaceholder,
                  { backgroundColor: colors.surface2 },
                ]}
              >
                <Ionicons name="person" size={14} color={colors.textSecondary} />
              </View>
            )}

            <View style={styles.authorMeta}>
              <View style={styles.authorNameRow}>
                <Text
                  numberOfLines={1}
                  style={[typography.username, { color: colors.textPrimary, flexShrink: 1 }]}
                >
                  {topic.member?.username ?? '匿名'}
                </Text>
                {topic.member?.isPro ? <ProBadge tier={topic.member.proTier} /> : null}
              </View>
              <Text style={[typography.metadata, { color: colors.textSecondary }]}>
                {topic.created ? `${formatRelativeTime(topic.created)} • ` : ''}
                {topic.replies} 条回复
              </Text>
            </View>
          </Pressable>

          {topic.node ? (
            <Pressable
              onPress={() =>
                router.push({
                  pathname: '/node/[name]',
                  params: { name: topic.node!.name },
                })
              }
              style={[styles.nodePill, { backgroundColor: colors.surface2 }]}
            >
              <Text style={[typography.nodePill, { color: colors.textPrimary }]}>
                {topic.node.title || topic.node.name}
              </Text>
            </Pressable>
          ) : null}
        </View>

        <Text
          onLayout={embedded ? undefined : onTopicTitleLayout}
          style={[typography.largeTitle, styles.title, { color: colors.textPrimary }]}
          selectable
        >
          {topic.title}
        </Text>

        {hasBody ? (
          <View style={styles.bodySection}>
            <View
              key={
                Platform.OS === 'android'
                  ? bodyCollapseState.shouldClip
                    ? 'android-body-clipped'
                    : 'android-body-expanded'
                  : undefined
              }
              collapsable={Platform.OS === 'android' ? false : undefined}
              style={
                bodyCollapseState.shouldClip
                  ? styles.bodyClipped
                  : Platform.OS === 'android'
                    ? styles.bodyExpanded
                    : undefined
              }
            >
              <View
                collapsable={false}
                style={styles.bodyMeasure}
                onLayout={
                  !bodyReadOnEntry && onBodyLayout
                    ? (event) => onBodyLayout(event.nativeEvent.layout.height)
                    : undefined
                }
              >
                <RichContent
                  preferImgurPreviews
                  linkPreviewContext="none"
                  content={topic.content}
                  contentRendered={topic.contentRendered}
                  currentTopicId={topicId}
                  onJumpToReply={onJumpToReply}
                />
              </View>
              {bodyCollapseState.showExpandControl ? (
                <View
                  pointerEvents="none"
                  style={[styles.bodyFadeOverlay, { backgroundImage: bodyFadeGradient }]}
                />
              ) : null}
            </View>
            {bodyCollapseState.showExpandControl ? (
              <Pressable
                hitSlop={8}
                onPress={onToggleBodyExpanded}
                accessibilityRole="button"
                accessibilityLabel="查看全文"
                style={({ pressed }) => [styles.bodyToggleBtn, pressed && { opacity: 0.6 }]}
              >
                <Text
                  style={[styles.bodyToggleText, { color: colors.brand }]}
                  allowFontScaling={false}
                >
                  查看全文
                </Text>
                <Ionicons name="chevron-down" size={14} color={colors.brand} />
              </Pressable>
            ) : bodyCollapseState.showCollapseControl ? (
              <Pressable
                hitSlop={8}
                onPress={onToggleBodyExpanded}
                accessibilityRole="button"
                accessibilityLabel="收起正文"
                style={({ pressed }) => [styles.bodyToggleBtn, pressed && { opacity: 0.6 }]}
              >
                <Text
                  style={[styles.bodyToggleText, { color: colors.textSecondary }]}
                  allowFontScaling={false}
                >
                  收起正文
                </Text>
                <Ionicons name="chevron-up" size={14} color={colors.textSecondary} />
              </Pressable>
            ) : null}
          </View>
        ) : null}

        {isTopicPreview &&
          (isTopicPaused ? (
            <Text style={[typography.metadata, { color: colors.textSecondary }]}>
              网络恢复后将加载完整主题
            </Text>
          ) : hasBody ? (
            <ActivityIndicator color={colors.textSecondary} accessibilityLabel="正在加载主题" />
          ) : (
            <TopicBodySkeleton />
          ))}

        {supplements && supplements.length > 0 ? (
          <View style={styles.supplementsWrap}>
            {supplements.map((sup, idx) => (
              <View
                key={sup.id ?? idx}
                style={[
                  styles.supplementBox,
                  {
                    backgroundColor: colors.surface2,
                  },
                ]}
              >
                <View
                  pointerEvents="none"
                  style={[styles.supplementAccent, { backgroundColor: colors.brand }]}
                />
                <Text style={[typography.metadata, { color: colors.textSecondary }]}>
                  附言 {idx + 1}
                  {sup.created || sup.createdText
                    ? ` • ${formatRelativeTime(sup.created) || sup.createdText}`
                    : null}
                </Text>
                <RichContent
                  preferImgurPreviews
                  linkPreviewContext="none"
                  content={sup.content}
                  contentRendered={sup.content_rendered}
                  currentTopicId={topicId}
                  onJumpToReply={onJumpToReply}
                />
              </View>
            ))}
          </View>
        ) : null}

        <LinkPreviewList items={topicLinkPreviews} />

        {isSelfAuthor && !isTopicPreview ? (
          <View style={styles.appendEntryRow}>
            <Pressable
              hitSlop={8}
              onPress={() => {
                void Haptics.selectionAsync();
                onOpenAppendTopic();
              }}
              accessibilityRole="button"
              accessibilityLabel="添加附言"
              style={({ pressed }) => [
                styles.appendEntryBtn,
                {
                  backgroundColor: `${colors.brand}12`,
                  borderColor: `${colors.brand}30`,
                  opacity: pressed ? 0.68 : 1,
                },
              ]}
            >
              <Ionicons name="add-circle-outline" size={15} color={colors.brand} />
              <Text
                style={[styles.appendEntryText, { color: colors.brand }]}
                allowFontScaling={false}
              >
                添加附言
              </Text>
            </Pressable>
            {onOpenLottery ? (
              <Pressable
                hitSlop={8}
                onPress={() => {
                  void Haptics.selectionAsync();
                  onOpenLottery();
                }}
                accessibilityRole="button"
                accessibilityLabel="开奖"
                style={({ pressed }) => [
                  styles.appendEntryBtn,
                  {
                    backgroundColor: `${colors.brand}12`,
                    borderColor: `${colors.brand}30`,
                    opacity: pressed ? 0.68 : 1,
                  },
                ]}
              >
                <Ionicons name="gift-outline" size={15} color={colors.brand} />
                <Text
                  style={[styles.appendEntryText, { color: colors.brand }]}
                  allowFontScaling={false}
                >
                  开奖
                </Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}

        {tags && tags.length > 0 ? (
          <View style={styles.tagsRow}>
            {tags.map((tag) => (
              <Pressable
                key={tag}
                hitSlop={4}
                onPress={() => {
                  void Haptics.selectionAsync();
                  router.push({
                    pathname: '/tag/[name]',
                    params: { name: tag },
                  });
                }}
                accessibilityRole="button"
                accessibilityLabel={`查看标签 ${tag}`}
                style={({ pressed }) => [
                  styles.tagPill,
                  { backgroundColor: colors.surface2, opacity: pressed ? 0.65 : 1 },
                ]}
              >
                <Ionicons name="pricetag-outline" size={12} color={colors.textSecondary} />
                <Text
                  numberOfLines={1}
                  style={[styles.tagPillText, { color: colors.textSecondary }]}
                >
                  {tag}
                </Text>
              </Pressable>
            ))}
          </View>
        ) : null}

        <View style={[styles.repliesDivider, { borderTopColor: colors.divider }]}>
          <View style={styles.repliesHeaderLeft}>
            <Text
              numberOfLines={1}
              style={[
                typography.sectionHeader,
                styles.repliesHeaderTitle,
                { color: colors.textSecondary },
              ]}
            >
              全部回复 ({topic.replies})
            </Text>
            {isLatestSort && onRefreshLatestHead ? (
              <Pressable
                hitSlop={8}
                disabled={isRefreshingLatestHead}
                onPress={onRefreshLatestHead}
                accessibilityRole="button"
                accessibilityLabel="刷新最新回复"
                style={({ pressed }) => [
                  styles.inlineRefreshBtn,
                  { opacity: pressed ? 0.55 : 1 },
                ]}
              >
                {isRefreshingLatestHead ? (
                  <ActivityIndicator
                    size="small"
                    color={colors.brand}
                    style={styles.sortSpinner}
                  />
                ) : (
                  <Ionicons name="refresh-outline" size={14} color={colors.textSecondary} />
                )}
              </Pressable>
            ) : null}
          </View>
          <View style={styles.repliesHeaderActions}>
            {hasWebSession ? (
              <ReplyStyleMenuButton
                key={`style-${topicId}`}
                currentStyle={activeWebThreadStyle}
                isSaving={isSavingThreadStyle}
                onSelect={onSelectWebThreadStyle}
              />
            ) : (
              <Pressable
                hitSlop={10}
                onPress={onToggleQuoteMode}
                accessibilityRole="button"
                accessibilityLabel={
                  replyQuoteMode ? '当前引用模式，点击切换为平铺' : '当前平铺模式，点击切换为引用'
                }
                style={({ pressed }) => [
                  styles.replyModeBtn,
                  {
                    backgroundColor: colors.surface2,
                    opacity: pressed ? 0.65 : 1,
                  },
                ]}
              >
                <Ionicons
                  name={replyQuoteMode ? 'return-down-forward-outline' : 'list-outline'}
                  size={14}
                  color={colors.textSecondary}
                />
                <Text
                  style={[styles.replyModeBtnText, { color: colors.textSecondary }]}
                  allowFontScaling={false}
                >
                  {replyQuoteMode ? '引用' : '平铺'}
                </Text>
              </Pressable>
            )}
            <ReplySortMenuButton
              key={`sort-${topicId}`}
              currentSort={replySortOrder}
              isSwitching={isSwitchingSort}
              onSelect={onSelectReplySort}
            />
          </View>
        </View>
      </View>

      {visibleJustPostedReplies.length > 0 ? (
        <View style={styles.justPostedSection}>
          <View
            style={[
              styles.justPostedBar,
              {
                backgroundColor: `${colors.brand}10`,
                borderBottomColor: colors.divider,
              },
            ]}
          >
            <Text style={[styles.justPostedBarText, { color: colors.brand }]}>
              刚刚发表 · 位于帖子末尾
            </Text>
            <Pressable
              hitSlop={8}
              onPress={() => {
                void Haptics.selectionAsync();
                onCollapseJustPosted();
              }}
              accessibilityRole="button"
              accessibilityLabel="收起刚刚发表的回复"
              style={({ pressed }) => [styles.justPostedCollapseBtn, pressed && { opacity: 0.65 }]}
            >
              <Text style={[styles.justPostedCollapseText, { color: colors.textSecondary }]}>
                收起
              </Text>
            </Pressable>
          </View>

          {visibleJustPostedReplies.map((item) => (
            <ReplyItem
              key={`just-posted-${item.id}`}
              topicId={topicId}
              reply={item}
              floor={item.floor}
              badgeLabel="刚刚发表"
              isOp={Boolean(
                topic.member?.username && item.member.username === topic.member.username,
              )}
              isHighlighted={highlightedReplyId === item.id}
              onPressReplyJump={onJumpToReply}
              onPressMember={onOpenMember}
              onReplyToUser={onReplyToUser}
              onReplyToReply={onReplyToReply}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  liquidHeaderTopCap: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: '100%',
    height: 300,
  },
  topicHeader: {
    padding: spacing.lg,
    gap: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  authorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  authorPressable: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  avatar: {
    width: 32,
    height: 32,
    borderRadius: 16,
  },
  avatarPlaceholder: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  authorMeta: {
    flex: 1,
    gap: 2,
  },
  authorNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  nodePill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radius.soft,
  },
  title: {
    fontSize: 20,
    lineHeight: 27,
  },
  bodySection: {
    position: 'relative',
  },
  bodyClipped: {
    maxHeight: COLLAPSED_BODY_MAX_HEIGHT,
    overflow: 'hidden',
    position: 'relative',
  },
  bodyExpanded: {
    overflow: 'visible',
    position: 'relative',
  },
  bodyMeasure: {
    flexShrink: 0,
  },
  bodyFadeOverlay: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 76,
  },
  bodyToggleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingTop: 6,
    paddingBottom: 2,
  },
  bodyToggleText: {
    fontSize: 13,
    fontWeight: '500',
    lineHeight: 18,
  },
  supplementsWrap: {
    gap: spacing.sm,
  },
  supplementBox: {
    position: 'relative',
    overflow: 'hidden',
    paddingVertical: spacing.md,
    paddingRight: spacing.md,
    paddingLeft: spacing.md + 3,
    borderRadius: radius.md,
    gap: 4,
  },
  supplementAccent: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    width: 3,
  },
  appendEntryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  appendEntryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
  },
  appendEntryText: {
    fontSize: 13,
    fontWeight: '600',
    lineHeight: 17,
  },
  tagsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.xs + 2,
  },
  tagPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radius.pill,
    maxWidth: '100%',
  },
  tagPillText: {
    fontSize: 12,
    fontWeight: '500',
    lineHeight: 16,
    flexShrink: 1,
  },
  repliesDivider: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingTop: spacing.md,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  repliesHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    flexShrink: 1,
  },
  repliesHeaderTitle: {
    flexShrink: 1,
  },
  inlineRefreshBtn: {
    width: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    flexShrink: 0,
  },
  repliesHeaderActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    flexShrink: 0,
  },
  replyModeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: 26,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 6,
  },
  replyModeBtnText: {
    fontSize: 12,
    fontWeight: '600',
    lineHeight: 16,
  },
  sortSpinner: {
    transform: [{ scale: 0.65 }],
    width: 13,
    height: 13,
  },
  justPostedSection: {
    marginTop: 0,
  },
  justPostedBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingVertical: 7,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  justPostedBarText: {
    fontSize: 12,
    fontWeight: '600',
  },
  justPostedCollapseBtn: {
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  justPostedCollapseText: {
    fontSize: 12,
    fontWeight: '500',
  },
});
