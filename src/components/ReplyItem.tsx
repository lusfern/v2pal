import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { Reply } from '@/api';
import { ProBadge } from '@/components/ProBadge';
import { RichContent } from '@/components/RichContent';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing } from '@/theme/tokens';
import { formatRelativeTime } from '@/utils/format';
import { getQuotedPreviewText, type QuotedReply } from '@/utils/replyQuotes';

interface ReplyItemProps {
  reply: Reply;
  floor?: number;
  isOp: boolean;
  badgeLabel?: string;
  isThanked?: boolean;
  thanksCount?: number;
  quotedReplies?: QuotedReply[];
  isHighlighted?: boolean;
  onPressQuotedReply?: (quoted: QuotedReply) => void;
  onReplyToUser?: (username: string) => void;
  onThankReply?: (reply: Reply) => void;
  onPressMember?: (username: string) => void;
  onMore?: (reply: Reply) => void;
}

export function ReplyItem({
  reply,
  floor,
  isOp,
  badgeLabel,
  isThanked = false,
  thanksCount,
  quotedReplies,
  isHighlighted = false,
  onPressQuotedReply,
  onReplyToUser,
  onThankReply,
  onPressMember,
  onMore,
}: ReplyItemProps) {
  const { colors, typography } = useAppTheme();
  const displayThanks = thanksCount ?? reply.thanks ?? 0;
  const quoteFontSize = Math.max(12, (typography.body.fontSize ?? 16) - 2);
  const quoteLineHeight = Math.round(quoteFontSize * 1.45);

  return (
    <View
      style={[
        styles.container,
        {
          backgroundColor: isHighlighted ? `${colors.brand}14` : colors.card,
          borderBottomColor: colors.divider,
        },
      ]}
    >
      {isOp ? <View style={[styles.indentBar, { backgroundColor: colors.brand }]} /> : null}
      <View style={styles.content}>
        <View style={styles.header}>
          <Pressable
            hitSlop={6}
            disabled={!onPressMember}
            onPress={() => {
              if (onPressMember) {
                void Haptics.selectionAsync();
                onPressMember(reply.member.username);
              }
            }}
            style={({ pressed }) => [
              styles.authorTrigger,
              pressed && onPressMember ? { opacity: 0.65 } : null,
            ]}
          >
            {reply.member.avatar ? (
              <Image
                source={{ uri: reply.member.avatar }}
                style={[styles.avatar, { backgroundColor: colors.surface2 }]}
                contentFit="cover"
                transition={120}
              />
            ) : (
              <View
                style={[
                  styles.avatar,
                  styles.avatarPlaceholder,
                  { backgroundColor: colors.surface2 },
                ]}
              >
                <Ionicons name="person" size={11} color={colors.textSecondary} />
              </View>
            )}

            <Text
              style={[typography.username, { color: colors.textPrimary }]}
              allowFontScaling={false}
            >
              {reply.member.username}
            </Text>
            {reply.member.isPro ? <ProBadge /> : null}
          </Pressable>

          {isOp ? (
            <View style={[styles.opBadge, { backgroundColor: colors.brand }]}>
              <Text style={styles.opText} allowFontScaling={false}>
                OP
              </Text>
            </View>
          ) : null}

          {badgeLabel ? (
            <View style={[styles.badgePill, { backgroundColor: `${colors.brand}18` }]}>
              <Text style={[styles.badgeText, { color: colors.brand }]} allowFontScaling={false}>
                {badgeLabel}
              </Text>
            </View>
          ) : null}

          <Text style={[styles.dot, { color: colors.textSecondary }]} allowFontScaling={false}>
            •
          </Text>

          <Text
            style={[typography.metadata, { color: colors.textSecondary }]}
            allowFontScaling={false}
          >
            {formatRelativeTime(reply.created) || reply.createdText || ''}
          </Text>

          {displayThanks > 0 ? (
            <View style={styles.thanksBadge}>
              <Ionicons
                name="heart"
                size={11}
                color={isThanked ? colors.brand : colors.accentWarm}
              />
              <Text
                style={[
                  typography.metadata,
                  { color: isThanked ? colors.brand : colors.textSecondary },
                ]}
                allowFontScaling={false}
              >
                {displayThanks}
              </Text>
            </View>
          ) : null}

          <View style={styles.spacer} />

          {floor !== undefined && floor > 0 ? (
            <Text
              style={[typography.metadata, { color: colors.textTertiary }]}
              allowFontScaling={false}
            >
              #{floor}
            </Text>
          ) : null}
        </View>

        {quotedReplies && quotedReplies.length > 0 ? (
          <View style={styles.quotedList}>
            {quotedReplies.map((quoted) => {
              const previewText = getQuotedPreviewText(quoted.reply);
              return (
                <Pressable
                  key={quoted.reply.id}
                  disabled={!onPressQuotedReply}
                  onPress={() => {
                    if (onPressQuotedReply) {
                      void Haptics.selectionAsync();
                      onPressQuotedReply(quoted);
                    }
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={`查看 ${quoted.reply.member.username} 在第 ${quoted.floor} 楼的回复`}
                  style={({ pressed }) => [
                    styles.quotedCard,
                    { backgroundColor: colors.surface2 },
                    pressed && onPressQuotedReply ? { opacity: 0.75 } : null,
                  ]}
                >
                  <View style={styles.quotedHeader}>
                    {quoted.reply.member.avatar ? (
                      <Image
                        source={{ uri: quoted.reply.member.avatar }}
                        style={[styles.quotedAvatar, { backgroundColor: colors.divider }]}
                        contentFit="cover"
                        transition={100}
                      />
                    ) : (
                      <View
                        style={[
                          styles.quotedAvatar,
                          styles.avatarPlaceholder,
                          { backgroundColor: colors.divider },
                        ]}
                      >
                        <Ionicons name="person" size={9} color={colors.textSecondary} />
                      </View>
                    )}

                    <Text
                      style={[styles.quotedUsername, { color: colors.textPrimary }]}
                      numberOfLines={1}
                      allowFontScaling={false}
                    >
                      {quoted.reply.member.username}
                    </Text>

                    {quoted.isOp ? (
                      <View style={[styles.quotedOpBadge, { backgroundColor: colors.brand }]}>
                        <Text style={styles.quotedOpText} allowFontScaling={false}>
                          OP
                        </Text>
                      </View>
                    ) : null}

                    <View style={styles.spacer} />

                    <Text
                      style={[styles.quotedFloor, { color: colors.textTertiary }]}
                      allowFontScaling={false}
                    >
                      #{quoted.floor}
                    </Text>
                  </View>

                  {previewText ? (
                    <Text
                      style={{
                        color: colors.textSecondary,
                        fontSize: quoteFontSize,
                        lineHeight: quoteLineHeight,
                      }}
                      numberOfLines={4}
                    >
                      {previewText}
                    </Text>
                  ) : null}
                </Pressable>
              );
            })}
          </View>
        ) : null}

        <RichContent content={reply.content} contentRendered={reply.contentRendered} />

        {onReplyToUser || onThankReply || onMore ? (
          <View style={styles.actions}>
            {onReplyToUser ? (
              <Pressable
                hitSlop={8}
                onPress={() => {
                  void Haptics.selectionAsync();
                  onReplyToUser(reply.member.username);
                }}
                style={styles.replyAction}
              >
                <Ionicons name="arrow-undo-outline" size={14} color={colors.iconInactive} />
                <Text
                  style={[typography.metadata, { color: colors.textSecondary }]}
                  allowFontScaling={false}
                >
                  回复
                </Text>
              </Pressable>
            ) : null}

            {onThankReply ? (
              <Pressable
                hitSlop={8}
                disabled={isThanked}
                onPress={() => {
                  void Haptics.selectionAsync();
                  onThankReply(reply);
                }}
                style={({ pressed }) => [
                  styles.replyAction,
                  pressed && !isThanked ? { opacity: 0.65 } : null,
                ]}
              >
                <Ionicons
                  name={isThanked ? 'heart' : 'heart-outline'}
                  size={14}
                  color={isThanked ? colors.brand : colors.iconInactive}
                />
                <Text
                  style={[
                    typography.metadata,
                    { color: isThanked ? colors.brand : colors.textSecondary },
                  ]}
                  allowFontScaling={false}
                >
                  {isThanked ? '已感谢' : '感谢'}
                </Text>
              </Pressable>
            ) : null}

            {onMore ? (
              <>
                <View style={styles.spacer} />
                <Pressable
                  hitSlop={10}
                  accessibilityLabel="更多操作"
                  onPress={() => {
                    void Haptics.selectionAsync();
                    onMore(reply);
                  }}
                  style={({ pressed }) => [styles.replyAction, pressed ? { opacity: 0.65 } : null]}
                >
                  <Ionicons name="ellipsis-horizontal" size={15} color={colors.iconInactive} />
                </Pressable>
              </>
            ) : null}
          </View>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.lg,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  indentBar: {
    width: 2,
    borderRadius: 1,
    marginRight: 10,
  },
  content: {
    flex: 1,
    gap: 6,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  authorTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  avatar: {
    width: 20,
    height: 20,
    borderRadius: 10,
  },
  avatarPlaceholder: {
    alignItems: 'center',
    justifyContent: 'center',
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
  badgePill: {
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: radius.soft,
  },
  badgeText: {
    fontSize: 10,
    fontWeight: '600',
  },
  dot: {
    fontSize: 12,
  },
  thanksBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    marginLeft: 2,
  },
  spacer: {
    flex: 1,
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.lg,
    marginTop: 2,
  },
  replyAction: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 2,
  },
  quotedList: {
    gap: 6,
    marginTop: 2,
    marginBottom: 2,
  },
  quotedCard: {
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: radius.md,
    gap: 3,
  },
  quotedHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  quotedAvatar: {
    width: 16,
    height: 16,
    borderRadius: 8,
  },
  quotedUsername: {
    fontSize: 12,
    fontWeight: '600',
    lineHeight: 16,
    flexShrink: 1,
  },
  quotedOpBadge: {
    paddingHorizontal: 4,
    paddingVertical: 0.5,
    borderRadius: radius.soft,
  },
  quotedOpText: {
    color: '#FFFFFF',
    fontSize: 9,
    fontWeight: '700',
    lineHeight: 12,
  },
  quotedFloor: {
    fontSize: 11,
    lineHeight: 14,
  },
});
