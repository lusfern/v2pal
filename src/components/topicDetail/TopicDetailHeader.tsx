import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import React from 'react';
import {
  ActivityIndicator,
  type LayoutChangeEvent,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import type { Reply, ReplyThreadStyle, TopicDetail, TopicSupplement } from '@/api';
import { ProBadge } from '@/components/ProBadge';
import { ReplyItem } from '@/components/ReplyItem';
import { ReplyStyleMenuButton } from '@/components/ReplyStyleMenuButton';
import { RichContent } from '@/components/RichContent';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing } from '@/theme/tokens';
import { formatRelativeTime } from '@/utils/format';

interface TopicDetailHeaderProps {
  topicId: number;
  topic: TopicDetail;
  supplements?: readonly TopicSupplement[];
  embedded: boolean;
  useFrostedIosHeader: boolean;
  isTopicPreview: boolean;
  isTopicPaused: boolean;
  isSelfAuthor: boolean;
  hasWebSession: boolean;
  activeWebThreadStyle: ReplyThreadStyle;
  isSavingThreadStyle: boolean;
  replyQuoteMode: boolean;
  visibleJustPostedReplies: readonly Reply[];
  highlightedReplyId: number | null;
  onTopicTitleLayout: (event: LayoutChangeEvent) => void;
  onOpenMember: (username?: string) => void;
  onJumpToReply: (targetReplyId?: number, targetPage?: number, targetFloor?: number) => void;
  onOpenAppendTopic: () => void;
  onSelectWebThreadStyle: (nextStyle: ReplyThreadStyle) => Promise<boolean>;
  onToggleQuoteMode: () => void;
  onCollapseJustPosted: () => void;
  onReplyToUser: (username: string) => void;
  onReplyToReply: (target: Reply) => void;
}

export function TopicDetailHeader({
  topicId,
  topic,
  supplements,
  embedded,
  useFrostedIosHeader,
  isTopicPreview,
  isTopicPaused,
  isSelfAuthor,
  hasWebSession,
  activeWebThreadStyle,
  isSavingThreadStyle,
  replyQuoteMode,
  visibleJustPostedReplies,
  highlightedReplyId,
  onTopicTitleLayout,
  onOpenMember,
  onJumpToReply,
  onOpenAppendTopic,
  onSelectWebThreadStyle,
  onToggleQuoteMode,
  onCollapseJustPosted,
  onReplyToUser,
  onReplyToReply,
}: TopicDetailHeaderProps) {
  const { colors, typography } = useAppTheme();
  const hasBody = Boolean(topic.content?.trim() || topic.contentRendered?.trim());

  return (
    <View>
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
          <RichContent
            preferImgurPreviews
            content={topic.content}
            contentRendered={topic.contentRendered}
            currentTopicId={topicId}
            onJumpToReply={onJumpToReply}
          />
        ) : null}

        {isTopicPreview &&
          (isTopicPaused ? (
            <Text style={[typography.metadata, { color: colors.textSecondary }]}>
              网络恢复后将加载完整主题
            </Text>
          ) : (
            <ActivityIndicator color={colors.textSecondary} accessibilityLabel="正在加载主题" />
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
                  content={sup.content}
                  contentRendered={sup.content_rendered}
                  currentTopicId={topicId}
                  onJumpToReply={onJumpToReply}
                />
              </View>
            ))}
          </View>
        ) : null}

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
          </View>
        ) : null}

        <View style={[styles.repliesDivider, { borderTopColor: colors.divider }]}>
          <Text style={[typography.sectionHeader, { color: colors.textSecondary }]}>
            全部回复 ({topic.replies})
          </Text>
          {hasWebSession ? (
            <ReplyStyleMenuButton
              key={topicId}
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
                  backgroundColor: replyQuoteMode ? `${colors.brand}14` : colors.surface2,
                  opacity: pressed ? 0.65 : 1,
                },
              ]}
            >
              <Ionicons
                name={replyQuoteMode ? 'return-down-forward-outline' : 'list-outline'}
                size={14}
                color={replyQuoteMode ? colors.brand : colors.textSecondary}
              />
              <Text
                style={[
                  styles.replyModeBtnText,
                  { color: replyQuoteMode ? colors.brand : colors.textSecondary },
                ]}
                allowFontScaling={false}
              >
                {replyQuoteMode ? '引用' : '平铺'}
              </Text>
            </Pressable>
          )}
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
  repliesDivider: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: spacing.md,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  replyModeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 6,
  },
  replyModeBtnText: {
    fontSize: 12,
    fontWeight: '600',
    lineHeight: 16,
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
