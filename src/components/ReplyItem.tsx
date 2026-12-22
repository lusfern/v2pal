import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import React, { useEffect } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSequence,
  withTiming,
} from 'react-native-reanimated';

import type { Reply, ReplyChipRef, ReplyThreadStyle } from '@/api';
import { ProBadge } from '@/components/ProBadge';
import { getReplyLineColor, ReplyMetroGutter } from '@/components/ReplyMetroGutter';
import { ReplyQuoteBlock } from '@/components/ReplyQuoteBlock';
import { ReplyTreeGutter } from '@/components/ReplyTreeGutter';
import { RichContent } from '@/components/RichContent';
import { ReplyMoreMenu } from '@/components/topicDetail/ReplyMoreMenu';
import type { ReplyMoreActionId } from '@/components/topicDetail/replyMoreMenuUtils';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing } from '@/theme/tokens';
import { formatRelativeTime } from '@/utils/format';
import type { ReplyLineRowMeta } from '@/utils/replyLinesLayout';
import { getQuotedPreviewText, type QuotedReply } from '@/utils/replyQuotes';
import type { NestedGroupMeta } from '@/utils/replyThreadMeta';
import type { ReplyTreeRow } from '@/utils/replyTreeLayout';

const AVATAR_TRANSITION = { duration: 120, skipOnCacheHit: 'all' } as const;
const QUOTED_AVATAR_TRANSITION = { duration: 100, skipOnCacheHit: 'all' } as const;

function NewlyArrivedHighlightOverlay({
  brandColor,
  borderRadius,
}: {
  brandColor: string;
  borderRadius?: {
    topLeft?: number;
    topRight?: number;
    bottomLeft?: number;
    bottomRight?: number;
  };
}) {
  const highlightOpacity = useSharedValue(0);

  useEffect(() => {
    highlightOpacity.value = withSequence(
      withTiming(0.14, {
        duration: 160,
        easing: Easing.out(Easing.cubic),
      }),
      withDelay(
        750,
        withTiming(0, {
          duration: 950,
          easing: Easing.out(Easing.quad),
        }),
      ),
    );
  }, [highlightOpacity]);

  const highlightStyle = useAnimatedStyle(() => ({
    opacity: highlightOpacity.value,
  }));

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        StyleSheet.absoluteFill,
        {
          backgroundColor: brandColor,
          borderTopLeftRadius: borderRadius?.topLeft ?? 0,
          borderTopRightRadius: borderRadius?.topRight ?? 0,
          borderBottomLeftRadius: borderRadius?.bottomLeft ?? 0,
          borderBottomRightRadius: borderRadius?.bottomRight ?? 0,
        },
        highlightStyle,
      ]}
    />
  );
}

interface ReplyItemProps {
  topicId?: number;
  reply: Reply;
  floor?: number;
  isOp: boolean;
  opUsername?: string;
  badgeLabel?: string;
  isThanked?: boolean;
  thanksCount?: number;
  quotedReplies?: QuotedReply[];
  repliesById?: ReadonlyMap<number, Reply>;
  isHighlighted?: boolean;
  isNewlyArrived?: boolean;
  threadStyle?: ReplyThreadStyle;
  rowIndex?: number;
  treeRow?: ReplyTreeRow;
  treeConfig?: { indentStep: number };
  lineMeta?: ReplyLineRowMeta;
  lineTotalLanes?: number;
  lineConfig?: { step: number; gap: number; edge: number };
  pinnedLineState?: {
    pinnedConvId: number | null;
    pinnedRowIndex: number | null;
    pinnedParentRowIndex: number | null;
  };
  nestedGroupMeta?: NestedGroupMeta;
  hideBottomBorder?: boolean;
  onPressQuotedReply?: (quoted: QuotedReply) => void;
  onPressReplyJump?: (replyId?: number, page?: number, floor?: number) => void;
  onPressPreviewChip?: (chip: ReplyChipRef) => void;
  onToggleTreeFold?: (ownerId: number) => void;
  onTogglePinConversation?: (convId: number, rowIndex: number, parentRowIndex?: number) => void;
  onReplyToUser?: (username: string) => void;
  onReplyToReply?: (reply: Reply) => void;
  onThankReply?: (reply: Reply) => void;
  onPressMember?: (username: string) => void;
  currentUsername?: string;
  onMoreAction?: (reply: Reply, action: ReplyMoreActionId) => void;
}

const TREE_AVATAR_SIZE = 20;
const TREE_AVATAR_GAP = 8;

export function ReplyItem({
  topicId,
  reply,
  floor,
  isOp,
  opUsername,
  badgeLabel,
  isThanked = false,
  thanksCount,
  quotedReplies,
  repliesById,
  isHighlighted = false,
  isNewlyArrived = false,
  threadStyle,
  rowIndex = 0,
  treeRow,
  treeConfig,
  lineMeta,
  lineTotalLanes = 0,
  lineConfig,
  pinnedLineState,
  nestedGroupMeta,
  hideBottomBorder = false,
  onPressQuotedReply,
  onPressReplyJump,
  onPressPreviewChip,
  onToggleTreeFold,
  onTogglePinConversation,
  onReplyToUser,
  onReplyToReply,
  onThankReply,
  onPressMember,
  currentUsername,
  onMoreAction,
}: ReplyItemProps) {
  const { colors, typography } = useAppTheme();
  const displayThanks = thanksCount ?? reply.thanks ?? 0;
  const quoteFontSize = Math.max(12, (typography.body.fontSize ?? 16) - 2);
  const quoteLineHeight = Math.round(quoteFontSize * 1.45);

  const isTreeMode = threadStyle === 'tree' && Boolean(treeRow);
  const isTreeChild = isTreeMode && (treeRow?.rawDepth ?? 0) > 0;
  const isLinesMode = threadStyle === 'lines' && Boolean(lineMeta) && lineTotalLanes > 0;
  const isNestedChild = threadStyle === 'nested' && Boolean(nestedGroupMeta);

  const avatarSize = isTreeMode ? TREE_AVATAR_SIZE : isNestedChild ? 18 : 20;
  const headerLineHeight = Math.max(avatarSize, typography.username.lineHeight ?? 20);
  const topPadding = isTreeChild ? 8 : isNestedChild ? 10 : spacing.md;
  const bottomPadding = isTreeChild ? 8 : isNestedChild ? 10 : spacing.md;
  const avatarCenterY = isTreeMode
    ? topPadding + TREE_AVATAR_SIZE / 2
    : topPadding + headerLineHeight / 2;

  const lineStep = lineConfig?.step ?? 9;
  const lineGap = lineConfig?.gap ?? 8;
  const lineEdge = lineConfig?.edge ?? 6;
  const lineGutterWidth = isLinesMode
    ? spacing.sm + lineEdge + lineGap + lineStep * (lineTotalLanes - 1)
    : 0;

  const treeIndentStep = treeConfig?.indentStep ?? 22;
  const treePaddingLeft = isTreeMode
    ? spacing.lg + (treeRow?.visualDepth ?? 0) * treeIndentStep
    : spacing.lg;

  const shouldStripReplyAt =
    reply.contentWithoutReplyAt !== undefined &&
    (isTreeMode || (isLinesMode && Boolean(lineMeta && !lineMeta.isUnlined)));
  const displayContent = shouldStripReplyAt ? (reply.contentWithoutReplyAt ?? '') : reply.content;
  const displayContentRendered = shouldStripReplyAt
    ? reply.contentRenderedWithoutReplyAt
    : reply.contentRendered;

  const showReplyStrip =
    Boolean(reply.replyStrip) &&
    (threadStyle === 'strip' || (threadStyle === 'lines' && Boolean(lineMeta?.isUnlined)));

  const showLineJumpBadge =
    threadStyle === 'lines' &&
    Boolean(lineMeta?.showJumpBadge) &&
    Boolean(reply.replyLineTo || reply.parentId);
  const lineColor = isLinesMode
    ? getReplyLineColor(lineMeta?.colorIndex, colors.isDark)
    : colors.brand;

  const showBadgeChip = threadStyle === 'badge' && Boolean(reply.replyChip);
  const showAnsweredBy =
    threadStyle === 'badge' && Boolean(reply.answeredBy && reply.answeredBy.length > 0);
  const showQuoteNode = threadStyle === 'quote' && Boolean(reply.replyQuote);

  const canPinOnAvatar =
    isLinesMode && lineMeta?.convId !== undefined && Boolean(onTogglePinConversation);

  const handleAvatarPress = () => {
    if (canPinOnAvatar && lineMeta?.convId !== undefined && onTogglePinConversation) {
      void Haptics.selectionAsync();
      onTogglePinConversation(lineMeta.convId, rowIndex, lineMeta.parentRowIndex);
      return;
    }
    if (onPressMember) {
      void Haptics.selectionAsync();
      onPressMember(reply.member.username);
    }
  };

  const avatarButton = (
    <Pressable
      hitSlop={6}
      disabled={!canPinOnAvatar && !onPressMember}
      onPress={handleAvatarPress}
      accessibilityRole={canPinOnAvatar || onPressMember ? 'button' : undefined}
      accessibilityLabel={
        canPinOnAvatar ? '高亮或取消高亮该对话连线' : `查看 ${reply.member.username} 主页`
      }
      style={({ pressed }) => [
        styles.avatarTrigger,
        pressed && (canPinOnAvatar || onPressMember) ? { opacity: 0.65 } : null,
      ]}
    >
      {reply.member.avatar ? (
        <Image
          source={{ uri: reply.member.avatar }}
          recyclingKey={reply.member.avatar}
          cachePolicy="memory-disk"
          style={{
            width: avatarSize,
            height: avatarSize,
            borderRadius: avatarSize / 2,
            backgroundColor: colors.surface2,
          }}
          contentFit="cover"
          transition={AVATAR_TRANSITION}
        />
      ) : (
        <View
          style={[
            styles.avatarPlaceholder,
            {
              width: avatarSize,
              height: avatarSize,
              borderRadius: avatarSize / 2,
              backgroundColor: colors.surface2,
            },
          ]}
        >
          <Ionicons name="person" size={11} color={colors.textSecondary} />
        </View>
      )}
    </Pressable>
  );

  const replyBody = (
    <View style={styles.content}>
      <View style={[styles.header, isTreeMode ? { minHeight: TREE_AVATAR_SIZE } : null]}>
        {!isTreeMode ? avatarButton : null}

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
          <Text
            style={[typography.username, { color: colors.textPrimary }]}
            allowFontScaling={false}
          >
            {reply.member.username}
          </Text>
        </Pressable>

        {isOp || reply.member.isPro ? (
          <View style={styles.authorBadges}>
            {isOp ? (
              <View style={[styles.opBadge, { backgroundColor: colors.brand }]}>
                <Text style={styles.opText} numberOfLines={1} allowFontScaling={false}>
                  OP
                </Text>
              </View>
            ) : null}

            {reply.member.isPro ? <ProBadge tier={reply.member.proTier} /> : null}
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

        {showBadgeChip && reply.replyChip ? (
          <Pressable
            hitSlop={6}
            onPress={() => {
              void Haptics.selectionAsync();
              onPressPreviewChip?.(reply.replyChip!);
            }}
            accessibilityRole="button"
            accessibilityLabel={`预览引用的回复 ${reply.replyChip.label}`}
            style={({ pressed }) => [
              styles.chipPill,
              {
                backgroundColor: `${colors.brand}16`,
                opacity: pressed ? 0.68 : 1,
              },
            ]}
          >
            <Text style={[styles.chipText, { color: colors.brand }]} allowFontScaling={false}>
              {reply.replyChip.label}
            </Text>
          </Pressable>
        ) : null}

        {showLineJumpBadge ? (
          <Pressable
            hitSlop={6}
            onPress={() => {
              void Haptics.selectionAsync();
              onPressReplyJump?.(
                reply.replyLineTo?.targetReplyId ?? reply.parentId,
                reply.replyLineTo?.targetPage,
                reply.replyLineTo?.floor,
              );
            }}
            accessibilityRole="button"
            accessibilityLabel={`跳转到 ${reply.replyLineTo?.label ?? '目标回复'}`}
            style={({ pressed }) => [styles.lineJumpBtn, pressed && { opacity: 0.65 }]}
          >
            <Text style={[styles.lineJumpText, { color: lineColor }]} allowFontScaling={false}>
              {reply.replyLineTo?.label ?? '↩'}
            </Text>
          </Pressable>
        ) : null}

        {displayThanks > 0 ? (
          <View style={styles.thanksBadge}>
            <Ionicons name="heart" size={11} color={isThanked ? colors.brand : colors.accentWarm} />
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

      {/* Style c 组内指向标签（.reply-to） */}
      {isNestedChild && reply.replyToLabel ? (
        <Pressable
          disabled={!onPressReplyJump || !reply.replyToLabel.targetReplyId}
          onPress={() => {
            if (onPressReplyJump && reply.replyToLabel) {
              void Haptics.selectionAsync();
              onPressReplyJump(
                reply.replyToLabel.targetReplyId,
                reply.replyToLabel.targetPage,
                reply.replyToLabel.floor,
              );
            }
          }}
          style={({ pressed }) => [
            styles.replyToRow,
            pressed && reply.replyToLabel?.targetReplyId ? { opacity: 0.68 } : null,
          ]}
        >
          <Text style={[styles.replyToText, { color: colors.textSecondary }]} numberOfLines={1}>
            {reply.replyToLabel.text}
          </Text>
        </Pressable>
      ) : null}

      {/* Style a 引用条（以及 Style f 跨页未连线时的引用条兜底） */}
      {showReplyStrip && reply.replyStrip ? (
        <Pressable
          disabled={!onPressReplyJump}
          onPress={() => {
            if (onPressReplyJump && reply.replyStrip) {
              void Haptics.selectionAsync();
              onPressReplyJump(
                reply.replyStrip.targetReplyId,
                reply.replyStrip.targetPage,
                reply.replyStrip.floor,
              );
            }
          }}
          accessibilityRole="button"
          accessibilityLabel={`查看 ${reply.replyStrip.who} 的回复`}
          style={({ pressed }) => [
            styles.stripBar,
            {
              backgroundColor: colors.surface2,
              borderLeftColor: colors.divider,
              opacity: pressed && onPressReplyJump ? 0.72 : 1,
            },
          ]}
        >
          <Text
            style={[styles.stripWho, { color: colors.link }]}
            numberOfLines={1}
            allowFontScaling={false}
          >
            {reply.replyStrip.who}
            {reply.replyStrip.floor ? ` #${reply.replyStrip.floor}` : ''}
          </Text>
          {reply.replyStrip.text ? (
            <Text style={[styles.stripText, { color: colors.textSecondary }]} numberOfLines={1}>
              {reply.replyStrip.text}
            </Text>
          ) : null}
        </Pressable>
      ) : null}

      {/* Style quote 引用楼层递归卡片 */}
      {showQuoteNode && reply.replyQuote ? (
        <ReplyQuoteBlock
          key={`quote-${reply.id}`}
          node={reply.replyQuote}
          opUsername={opUsername}
          repliesById={repliesById}
          onPressJump={onPressReplyJump}
        />
      ) : null}

      {/* 非 Web 登录 / Cloudflare 降级时的本地 @ 推断引用卡片 */}
      {!showQuoteNode && !showReplyStrip && quotedReplies && quotedReplies.length > 0 ? (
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
                      recyclingKey={quoted.reply.member.avatar}
                      cachePolicy="memory-disk"
                      style={[styles.quotedAvatar, { backgroundColor: colors.divider }]}
                      contentFit="cover"
                      transition={QUOTED_AVATAR_TRANSITION}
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

      <RichContent
        preferImgurPreviews
        content={displayContent}
        contentRendered={displayContentRendered}
        currentTopicId={topicId}
        onJumpToReply={onPressReplyJump}
      />

      {/* Style b 层下被回复角标列表（.reply-answered） */}
      {showAnsweredBy && reply.answeredBy ? (
        <View style={styles.answeredRow}>
          <Text style={[styles.answeredLabel, { color: colors.textTertiary }]}>回复:</Text>
          {reply.answeredBy.map((chip) => (
            <Pressable
              key={`ans-${chip.targetReplyId}-${chip.label}`}
              hitSlop={4}
              onPress={() => {
                void Haptics.selectionAsync();
                onPressPreviewChip?.(chip);
              }}
              accessibilityRole="button"
              accessibilityLabel={`预览回复 ${chip.label}`}
              style={({ pressed }) => [
                styles.chipPill,
                {
                  backgroundColor: `${colors.brand}16`,
                  opacity: pressed ? 0.68 : 1,
                },
              ]}
            >
              <Text style={[styles.chipText, { color: colors.brand }]} allowFontScaling={false}>
                {chip.label}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}

      {onReplyToReply || onReplyToUser || onThankReply || onMoreAction ? (
        <View style={styles.actions}>
          {onReplyToReply || onReplyToUser ? (
            <Pressable
              hitSlop={8}
              onPress={() => {
                void Haptics.selectionAsync();
                if (onReplyToReply) {
                  onReplyToReply(reply);
                } else {
                  onReplyToUser?.(reply.member.username);
                }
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

          {onMoreAction ? (
            <>
              <View style={styles.spacer} />
              <ReplyMoreMenu
                reply={reply}
                currentUsername={currentUsername}
                onAction={onMoreAction}
              />
            </>
          ) : null}
        </View>
      ) : null}

      {/* Style d 折叠提示按钮（.reply-tree-more） */}
      {isTreeMode && treeRow?.isFolded && onToggleTreeFold ? (
        <Pressable
          hitSlop={6}
          onPress={() => {
            void Haptics.selectionAsync();
            onToggleTreeFold(reply.id);
          }}
          accessibilityRole="button"
          accessibilityLabel={`展开 ${treeRow.descendantCount} 条回复`}
          style={({ pressed }) => [styles.treeMoreBtn, pressed && { opacity: 0.68 }]}
        >
          <Text style={[styles.treeMoreText, { color: colors.brand }]}>
            {reply.treeMoreLabel || `展开 ${treeRow.descendantCount} 条回复`}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );

  // Style c 楼中楼子回复容器
  if (isNestedChild && nestedGroupMeta) {
    const { position, isOrphan } = nestedGroupMeta;
    const isTopRounded = position === 'single' || position === 'first';
    const isBottomRounded = position === 'single' || position === 'last';
    const hasInnerDivider = position === 'middle' || position === 'last';

    return (
      <View
        style={[
          styles.nestedOuter,
          {
            backgroundColor: colors.card,
            paddingLeft: spacing.lg,
            paddingRight: spacing.lg,
            paddingTop: isOrphan && isTopRounded ? spacing.sm : 0,
            paddingBottom: isBottomRounded ? spacing.md : 0,
            borderBottomWidth: isBottomRounded && !hideBottomBorder ? StyleSheet.hairlineWidth : 0,
            borderBottomColor: colors.divider,
          },
        ]}
      >
        <View
          style={[
            styles.nestedBox,
            {
              backgroundColor: isHighlighted ? `${colors.brand}18` : colors.surface2,
              paddingTop: topPadding,
              paddingBottom: bottomPadding,
              borderTopLeftRadius: isTopRounded ? radius.md : 0,
              borderTopRightRadius: isTopRounded ? radius.md : 0,
              borderBottomLeftRadius: isBottomRounded ? radius.md : 0,
              borderBottomRightRadius: isBottomRounded ? radius.md : 0,
              borderTopWidth: hasInnerDivider ? StyleSheet.hairlineWidth : 0,
              borderTopColor: colors.divider,
            },
          ]}
        >
          {replyBody}
          {isNewlyArrived ? (
            <NewlyArrivedHighlightOverlay
              brandColor={colors.brand}
              borderRadius={{
                topLeft: isTopRounded ? radius.md : 0,
                topRight: isTopRounded ? radius.md : 0,
                bottomLeft: isBottomRounded ? radius.md : 0,
                bottomRight: isBottomRounded ? radius.md : 0,
              }}
            />
          ) : null}
        </View>
      </View>
    );
  }

  const rowBg = isHighlighted ? `${colors.brand}14` : colors.card;

  return (
    <View
      style={[
        styles.container,
        {
          backgroundColor: rowBg,
          paddingTop: topPadding,
          paddingBottom: bottomPadding,
          paddingLeft: isLinesMode ? lineGutterWidth : isTreeMode ? treePaddingLeft : spacing.lg,
          paddingRight: spacing.lg,
          borderTopWidth: isTreeMode && treeRow?.hasTopDivider ? StyleSheet.hairlineWidth : 0,
          borderTopColor: colors.divider,
          borderBottomWidth: isTreeMode || hideBottomBorder ? 0 : StyleSheet.hairlineWidth,
          borderBottomColor: colors.divider,
        },
      ]}
    >
      {isTreeMode && treeRow && onToggleTreeFold ? (
        <ReplyTreeGutter
          row={treeRow}
          baseLeft={spacing.lg}
          indentStep={treeIndentStep}
          avatarSize={TREE_AVATAR_SIZE}
          avatarGap={TREE_AVATAR_GAP}
          topPadding={topPadding}
          avatarCenterY={avatarCenterY}
          colors={colors}
          knobBgColor={rowBg}
          onToggleFold={onToggleTreeFold}
        />
      ) : null}

      {isLinesMode && lineMeta ? (
        <ReplyMetroGutter
          meta={lineMeta}
          totalLanes={lineTotalLanes}
          width={lineGutterWidth}
          step={lineStep}
          gap={lineGap}
          avatarCenterY={avatarCenterY}
          isDark={colors.isDark}
          cardBg={rowBg}
          pinnedConvId={pinnedLineState?.pinnedConvId ?? null}
          pinnedRowIndex={pinnedLineState?.pinnedRowIndex ?? null}
          pinnedParentRowIndex={pinnedLineState?.pinnedParentRowIndex ?? null}
          rowIndex={rowIndex}
          onPressGutter={onTogglePinConversation}
        />
      ) : null}

      {isTreeMode ? <View style={styles.treeAvatarCol}>{avatarButton}</View> : null}

      {replyBody}
      {isNewlyArrived ? <NewlyArrivedHighlightOverlay brandColor={colors.brand} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: 'relative',
    flexDirection: 'row',
  },
  nestedOuter: {
    flexDirection: 'row',
  },
  nestedBox: {
    flex: 1,
    paddingHorizontal: spacing.md,
  },
  content: {
    flex: 1,
    minWidth: 0,
    gap: 6,
  },
  treeAvatarCol: {
    width: TREE_AVATAR_SIZE,
    marginRight: TREE_AVATAR_GAP,
    alignItems: 'center',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  avatarTrigger: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  authorTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  avatarPlaceholder: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  authorBadges: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  opBadge: {
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderRadius: radius.soft,
    justifyContent: 'center',
  },
  opText: {
    color: '#FFFFFF',
    fontSize: 8,
    lineHeight: 10,
    fontWeight: '700',
    letterSpacing: 0.4,
    includeFontPadding: false,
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
  chipPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: radius.soft,
  },
  chipText: {
    fontSize: 11,
    fontWeight: '600',
    lineHeight: 14,
  },
  lineJumpBtn: {
    paddingHorizontal: 3,
    paddingVertical: 1,
  },
  lineJumpText: {
    fontSize: 12,
    fontWeight: '600',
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
  replyToRow: {
    marginTop: -2,
  },
  replyToText: {
    fontSize: 12,
    lineHeight: 16,
  },
  stripBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderLeftWidth: 3,
    borderTopRightRadius: radius.md,
    borderBottomRightRadius: radius.md,
  },
  stripWho: {
    fontSize: 12,
    fontWeight: '600',
    flexShrink: 0,
  },
  stripText: {
    fontSize: 12,
    flex: 1,
  },
  answeredRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
    marginTop: 2,
  },
  answeredLabel: {
    fontSize: 12,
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
  treeMoreBtn: {
    alignSelf: 'flex-start',
    paddingVertical: 2,
  },
  treeMoreText: {
    fontSize: 12,
    fontWeight: '600',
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
