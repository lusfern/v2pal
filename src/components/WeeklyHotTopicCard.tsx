import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from '@/utils/haptics';
import { Image } from 'expo-image';
import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';

import type { WeeklyHotTopic } from '@/api';
import { useIsTopicViewed } from '@/store/BrowsingHistoryProvider';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing } from '@/theme/tokens';
import { isDrawerGestureBlockingTap } from '@/utils/drawerGestureGuard';
import { formatRelativeTime } from '@/utils/format';
import {
  DEFAULT_WEEKLY_HOT_LAYOUT_MODE,
  type WeeklyHotLayoutMode,
} from '@/utils/weeklyHotLayout';

const AVATAR_TRANSITION = { duration: 150, skipOnCacheHit: 'all' } as const;
const COVER_IMAGE_TRANSITION = {
  duration: 280,
  effect: 'cross-dissolve',
  skipOnCacheHit: 'all',
} as const;
const MEDIA_HEIGHT_SINGLE = 144;
const MEDIA_HEIGHT_GRID = 132;
const TOP_RANK_BG_COLORS = ['#EF4444', '#F97316', '#F59E0B'] as const;

function getRankBadgeColors(
  rank: number,
  variant: 'inline' | 'overlay',
  fallbackBg: string,
  fallbackText: string,
): { backgroundColor: string; color: string } {
  if (rank >= 1 && rank <= TOP_RANK_BG_COLORS.length) {
    return {
      backgroundColor: TOP_RANK_BG_COLORS[rank - 1],
      color: '#FFFFFF',
    };
  }
  if (variant === 'overlay') {
    return {
      backgroundColor: 'rgba(15, 23, 42, 0.68)',
      color: '#FFFFFF',
    };
  }
  return {
    backgroundColor: fallbackBg,
    color: fallbackText,
  };
}

function CoverLoadingPulse({ color }: { color: string }) {
  const reducedMotion = useReducedMotion();
  const opacity = useSharedValue(0.38);

  useEffect(() => {
    if (reducedMotion) {
      cancelAnimation(opacity);
      opacity.set(0.45);
      return;
    }
    opacity.set(
      withRepeat(
        withSequence(
          withTiming(0.72, { duration: 900, easing: Easing.inOut(Easing.ease) }),
          withTiming(0.38, { duration: 900, easing: Easing.inOut(Easing.ease) }),
        ),
        -1,
        false,
      ),
    );
    return () => {
      cancelAnimation(opacity);
    };
  }, [opacity, reducedMotion]);

  const animatedStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
  }));

  return (
    <Animated.View
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, { backgroundColor: color }, animatedStyle]}
    />
  );
}

interface WeeklyHotTopicCardProps {
  topic: WeeklyHotTopic;
  showThumbnail: boolean;
  showRank?: boolean;
  layoutMode?: WeeklyHotLayoutMode;
  inGrid?: boolean;
  dimWhenViewed?: boolean;
  onPress: (topic: WeeklyHotTopic) => void;
  onPressNode?: (nodeName: string) => void;
  onPressMember?: (username: string) => void;
}

export function WeeklyHotTopicCard({
  topic,
  showThumbnail,
  showRank = false,
  layoutMode = DEFAULT_WEEKLY_HOT_LAYOUT_MODE,
  inGrid = false,
  dimWhenViewed = true,
  onPress,
  onPressNode,
  onPressMember,
}: WeeklyHotTopicCardProps) {
  const { colors, typography, showTopicPreview } = useAppTheme();
  const isViewed = useIsTopicViewed(topic.id, dimWhenViewed);
  const [failedImageUri, setFailedImageUri] = useState<string | null>(null);
  const [loadedImageUri, setLoadedImageUri] = useState<string | null>(null);

  const previewText =
    showTopicPreview && topic.content
      ? topic.content.slice(0, 320).replace(/\s+/g, ' ').trim()
      : '';
  const relativeTime = formatRelativeTime(topic.created);
  const shouldShowCover = Boolean(
    showThumbnail && topic.imageUrl && failedImageUri !== topic.imageUrl,
  );

  const titleFontSize = Math.max(14, (typography.postTitle.fontSize ?? 17) - 2);
  const titleLineHeight = Math.max(20, (typography.postTitle.lineHeight ?? 24) - 4);
  const compactTitleStyle = {
    fontSize: titleFontSize,
    lineHeight: titleLineHeight,
    fontWeight: '600' as const,
    letterSpacing: -0.2,
  };

  const compactMetaFontSize = Math.max(11, (typography.metadata.fontSize ?? 13) - 1);
  const compactMetaLineHeight = Math.max(15, (typography.metadata.lineHeight ?? 18) - 2);
  const compactMetaStyle = {
    fontSize: compactMetaFontSize,
    lineHeight: compactMetaLineHeight,
  };

  const cardBorderColor = colors.isDark ? 'rgba(255, 255, 255, 0.1)' : 'rgba(0, 0, 0, 0.06)';

  const handleOpenTopic = () => {
    if (isDrawerGestureBlockingTap()) return;
    void Haptics.selectionAsync();
    onPress(topic);
  };

  const handlePressAuthor = () => {
    if (isDrawerGestureBlockingTap()) return;
    if (topic.member?.username && onPressMember) {
      void Haptics.selectionAsync();
      onPressMember(topic.member.username);
    }
  };

  const handlePressNode = () => {
    if (isDrawerGestureBlockingTap()) return;
    if (topic.node?.name && onPressNode) {
      void Haptics.selectionAsync();
      onPressNode(topic.node.name);
    }
  };

  const authorTrigger = (
    <Pressable
      hitSlop={6}
      disabled={!topic.member?.username || !onPressMember}
      onPress={handlePressAuthor}
      style={({ pressed }) => [
        styles.authorTrigger,
        pressed && onPressMember ? styles.authorTriggerPressed : null,
      ]}
    >
      {topic.member?.avatar ? (
        <Image
          source={{ uri: topic.member.avatar }}
          recyclingKey={topic.member.avatar}
          cachePolicy="memory-disk"
          style={[styles.avatar, { backgroundColor: colors.surface2 }]}
          contentFit="cover"
          transition={AVATAR_TRANSITION}
        />
      ) : null}

      <Text
        style={[compactMetaStyle, { color: colors.textSecondary }]}
        numberOfLines={1}
        allowFontScaling={false}
      >
        {topic.member?.username ?? '匿名'}
      </Text>
    </Pressable>
  );

  const timestampNode = relativeTime ? (
    <>
      <Text style={[styles.dot, { color: colors.textSecondary }]} allowFontScaling={false}>
        •
      </Text>
      <Text
        style={[compactMetaStyle, { color: colors.textSecondary }]}
        numberOfLines={1}
        allowFontScaling={false}
      >
        {relativeTime}
      </Text>
    </>
  ) : null;

  const nodePill = topic.node ? (
    <Pressable
      hitSlop={8}
      onPress={handlePressNode}
      style={[styles.nodePill, { backgroundColor: colors.surface2 }]}
    >
      <Text
        style={[styles.nodePillText, { color: colors.textSecondary }]}
        numberOfLines={1}
        allowFontScaling={false}
      >
        {topic.node.title || topic.node.name}
      </Text>
    </Pressable>
  ) : null;

  const rankNumber = Number.isFinite(topic.rank) && topic.rank > 0 ? Math.trunc(topic.rank) : null;
  const shouldShowRank = showRank && rankNumber !== null;
  const inlineRankBadgeMarginTop = Math.max(0, Math.round((titleLineHeight - 20) / 2));

  const renderRankBadge = (variant: 'inline' | 'overlay') => {
    if (!shouldShowRank || rankNumber === null) return null;
    const badgeColors = getRankBadgeColors(
      rankNumber,
      variant,
      colors.surface2,
      colors.textSecondary,
    );
    return (
      <View
        style={[
          variant === 'overlay' ? styles.rankBadgeOverlay : styles.rankBadgeInline,
          variant === 'inline' ? { marginTop: inlineRankBadgeMarginTop } : null,
          { backgroundColor: badgeColors.backgroundColor },
        ]}
        accessibilityLabel={`第 ${rankNumber} 名`}
      >
        <Text
          style={[
            variant === 'overlay' ? styles.rankBadgeOverlayText : styles.rankBadgeInlineText,
            { color: badgeColors.color },
          ]}
          numberOfLines={1}
          allowFontScaling={false}
        >
          {rankNumber}
        </Text>
      </View>
    );
  };

  const repliesBadge =
    showRank && topic.replies > 0 ? (
      <View style={styles.repliesMeta} accessibilityLabel={`${topic.replies} 条回复`}>
        <Ionicons name="chatbubble-outline" size={11} color={colors.textSecondary} />
        <Text
          style={[compactMetaStyle, styles.repliesMetaText, { color: colors.textSecondary }]}
          numberOfLines={1}
          allowFontScaling={false}
        >
          {topic.replies}
        </Text>
      </View>
    ) : null;

  const metaRow = (
    <View style={styles.metaRow}>
      {authorTrigger}
      {timestampNode}
      <View style={styles.spacer} />
      {repliesBadge}
      {nodePill}
    </View>
  );

  if (shouldShowCover && topic.imageUrl) {
    const isCompact = layoutMode === 'compact';

    return (
      <Pressable
        onPress={handleOpenTopic}
        style={({ pressed }) => [
          styles.cardBase,
          isCompact ? styles.compactCard : undefined,
          inGrid
            ? styles.gridCardWidth
            : isCompact
              ? styles.compactSingleCardMargin
              : styles.singleCardMargin,
          {
            backgroundColor: isCompact && pressed ? colors.surface2 : colors.card,
            borderColor: cardBorderColor,
          },
          !isCompact && pressed && styles.mediaPressed,
        ]}
      >
        {/* Keep the media node in the same tree position across layout modes so expo-image is reused instead of remounted. */}
        <View
          style={[
            isCompact ? styles.compactMediaContainer : styles.mediaContainer,
            {
              backgroundColor: colors.surface2,
              ...(isCompact
                ? null
                : { height: inGrid ? MEDIA_HEIGHT_GRID : MEDIA_HEIGHT_SINGLE }),
            },
          ]}
        >
          {!topic.thumbhash && loadedImageUri !== topic.imageUrl ? (
            <CoverLoadingPulse color={colors.divider} />
          ) : null}
          <Image
            source={{ uri: topic.imageUrl }}
            placeholder={topic.thumbhash ? { thumbhash: topic.thumbhash } : undefined}
            placeholderContentFit="cover"
            recyclingKey={topic.imageUrl}
            cachePolicy="memory-disk"
            style={StyleSheet.absoluteFill}
            contentFit="cover"
            transition={COVER_IMAGE_TRANSITION}
            onLoad={() => setLoadedImageUri(topic.imageUrl ?? null)}
            onError={() => setFailedImageUri(topic.imageUrl ?? null)}
          />
          {!isCompact ? renderRankBadge('overlay') : null}
        </View>

        <View style={isCompact ? styles.compactBody : styles.mediaBody}>
          <View
            style={[
              isCompact ? styles.compactTextBlock : styles.mediaTextBlock,
              !isCompact &&
                inGrid && {
                  minHeight:
                    titleLineHeight * 2 + (showTopicPreview ? compactMetaLineHeight * 2 + 4 : 0),
                },
            ]}
          >
            <View style={isCompact && shouldShowRank ? styles.titleWithRankRow : undefined}>
              {isCompact ? renderRankBadge('inline') : null}
              <Text
                style={[
                  compactTitleStyle,
                  isCompact && shouldShowRank ? styles.titleWithRankText : null,
                  { color: isViewed ? colors.textVisited : colors.textPrimary },
                ]}
                numberOfLines={2}
              >
                {topic.title}
              </Text>
            </View>
            {previewText.length > 0 ? (
              <Text
                style={[compactMetaStyle, { color: colors.textSecondary }]}
                numberOfLines={isCompact ? 1 : 2}
              >
                {previewText}
              </Text>
            ) : null}
          </View>

          {metaRow}
        </View>
      </Pressable>
    );
  }

  return (
    <Pressable
      onPress={handleOpenTopic}
      style={({ pressed }) => [
        styles.cardBase,
        styles.textCardPadding,
        inGrid
          ? styles.gridCardWidth
          : layoutMode === 'compact'
            ? styles.compactSingleCardMargin
            : styles.singleCardMargin,
        {
          backgroundColor: pressed ? colors.surface2 : colors.card,
          borderColor: cardBorderColor,
        },
      ]}
    >
      <View style={styles.textBody}>
        <View style={shouldShowRank ? styles.titleWithRankRow : undefined}>
          {renderRankBadge('inline')}
          <Text
            style={[
              compactTitleStyle,
              shouldShowRank ? styles.titleWithRankText : null,
              { color: isViewed ? colors.textVisited : colors.textPrimary },
            ]}
            numberOfLines={2}
          >
            {topic.title}
          </Text>
        </View>
        {previewText.length > 0 ? (
          <Text style={[typography.metadata, { color: colors.textSecondary }]} numberOfLines={1}>
            {previewText}
          </Text>
        ) : null}
      </View>

      {metaRow}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  cardBase: {
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  gridCardWidth: {
    width: '100%',
  },
  singleCardMargin: {
    marginHorizontal: spacing.lg,
    marginBottom: 10,
  },
  compactSingleCardMargin: {
    marginHorizontal: spacing.lg,
    marginBottom: 6,
  },
  mediaPressed: {
    opacity: 0.94,
  },
  mediaContainer: {
    width: '100%',
    position: 'relative',
    overflow: 'hidden',
  },
  compactCard: {
    flexDirection: 'row-reverse',
    alignItems: 'stretch',
    padding: 11,
    gap: 10,
  },
  compactBody: {
    flex: 1,
    minWidth: 0,
    minHeight: 66,
    gap: 6,
  },
  compactTextBlock: {
    flex: 1,
    justifyContent: 'center',
    gap: 4,
  },
  compactMediaContainer: {
    width: 88,
    height: 66,
    alignSelf: 'center',
    borderRadius: 8,
    position: 'relative',
    overflow: 'hidden',
    flexShrink: 0,
  },
  mediaBody: {
    paddingHorizontal: 11,
    paddingTop: 8,
    paddingBottom: 9,
    gap: 6,
  },
  mediaTextBlock: {
    gap: 4,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  textCardPadding: {
    padding: 12,
    gap: 6,
  },
  authorTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    flexShrink: 1,
  },
  authorTriggerPressed: {
    opacity: 0.65,
  },
  avatar: {
    width: 15,
    height: 15,
    borderRadius: 7.5,
  },
  dot: {
    fontSize: 11,
  },
  spacer: {
    flex: 1,
  },
  nodePill: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: radius.soft,
    maxWidth: 104,
  },
  nodePillText: {
    fontSize: 11,
    fontWeight: '600',
    lineHeight: 14,
  },
  textBody: {
    gap: 4,
  },
  titleWithRankRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
  },
  titleWithRankText: {
    flex: 1,
  },
  rankBadgeInline: {
    minWidth: 22,
    height: 20,
    paddingHorizontal: 5,
    borderRadius: 6,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  rankBadgeInlineText: {
    fontSize: 11,
    fontWeight: '700',
    lineHeight: 14,
    fontVariant: ['tabular-nums'],
  },
  rankBadgeOverlay: {
    position: 'absolute',
    top: 8,
    left: 8,
    minWidth: 24,
    height: 22,
    paddingHorizontal: 6,
    borderRadius: 7,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rankBadgeOverlayText: {
    fontSize: 12,
    fontWeight: '700',
    lineHeight: 15,
    fontVariant: ['tabular-nums'],
  },
  repliesMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    marginRight: 2,
  },
  repliesMetaText: {
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
  },
});
