import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from '@/utils/haptics';
import { Image } from 'expo-image';
import React, { useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { stripHtml, type TopicSummary } from '@/api';
import { NewlyArrivedHighlightOverlay } from '@/components/NewlyArrivedHighlightOverlay';
import { ProBadge } from '@/components/ProBadge';
import { useIsTopicViewed } from '@/store/BrowsingHistoryProvider';
import { useAppTheme, type ViewMode } from '@/theme/ThemeProvider';
import { radius, spacing, type AppTypography } from '@/theme/tokens';
import { isDrawerGestureBlockingTap } from '@/utils/drawerGestureGuard';
import { formatCount, formatRelativeTime } from '@/utils/format';

const AVATAR_TRANSITION = { duration: 150, skipOnCacheHit: 'all' } as const;

interface TopicCardProps {
  topic: TopicSummary;
  onPress: (topic: TopicSummary) => void;
  onLongPress?: (topic: TopicSummary) => void;
  onPressNode?: (nodeName: string) => void;
  onPressMember?: (username: string) => void;
  showPreview?: boolean;
  timestampLabel?: string;
  selected?: boolean;
  isNewlyArrived?: boolean;
  dimWhenViewed?: boolean;
  typographyOverride?: AppTypography;
  viewModeOverride?: ViewMode;
  showTopicPreviewOverride?: boolean;
}

export const TopicCard = React.memo(function TopicCard({
  topic,
  onPress,
  onLongPress,
  onPressNode,
  onPressMember,
  showPreview = true,
  timestampLabel,
  selected = false,
  isNewlyArrived = false,
  dimWhenViewed = true,
  typographyOverride,
  viewModeOverride,
  showTopicPreviewOverride,
}: TopicCardProps) {
  const theme = useAppTheme();
  const colors = theme.colors;
  const viewMode = viewModeOverride ?? theme.viewMode;
  const typography = typographyOverride ?? theme.typography;
  const showTopicPreview = showTopicPreviewOverride ?? theme.showTopicPreview;
  const isCard = viewMode === 'card';
  const isViewed = useIsTopicViewed(topic.id, dimWhenViewed);
  const isDimmed = isViewed && !selected;
  const previewText = useMemo(
    () =>
      showTopicPreview && showPreview
        ? (
            topic.content ||
            stripHtml(
              topic.contentRendered && topic.contentRendered.length > 1500
                ? topic.contentRendered.slice(0, 1500)
                : topic.contentRendered,
            )
          )
            .slice(0, 320)
            .replace(/\s+/g, ' ')
            .trim()
        : '',
    [showPreview, showTopicPreview, topic.content, topic.contentRendered],
  );

  return (
    <Pressable
      onPress={() => {
        if (isDrawerGestureBlockingTap()) return;
        void Haptics.selectionAsync();
        onPress(topic);
      }}
      onLongPress={
        onLongPress
          ? () => {
              if (isDrawerGestureBlockingTap()) return;
              void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
              onLongPress(topic);
            }
          : undefined
      }
      style={({ pressed }) => [
        styles.base,
        isCard ? styles.cardContainer : styles.classicContainer,
        selected && (isCard ? styles.cardSelected : styles.classicSelected),
        {
          backgroundColor: pressed ? colors.surface2 : selected ? `${colors.brand}12` : colors.card,
          borderBottomColor: colors.divider,
          borderColor: selected ? `${colors.brand}45` : undefined,
          borderLeftColor: selected && !isCard ? colors.brand : undefined,
        },
      ]}
    >
      {/* Header: Avatar + Author + Node Pill + Timestamp */}
      <View style={styles.header}>
        <Pressable
          hitSlop={6}
          disabled={!topic.member?.username || !onPressMember}
          onPress={() => {
            if (isDrawerGestureBlockingTap()) return;
            if (topic.member?.username && onPressMember) {
              void Haptics.selectionAsync();
              onPressMember(topic.member.username);
            }
          }}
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
          ) : (
            <View
              style={[
                styles.avatar,
                styles.avatarPlaceholder,
                { backgroundColor: colors.surface2 },
              ]}
            >
              <Ionicons name="person" size={12} color={colors.textSecondary} />
            </View>
          )}

          <Text
            style={[
              typography.username,
              { color: colors.textSecondary, fontWeight: '400', flexShrink: 1 },
            ]}
            numberOfLines={1}
            allowFontScaling={false}
          >
            {topic.member?.username ?? '匿名'}
          </Text>
          {topic.member?.isPro ? <ProBadge tier={topic.member.proTier} /> : null}
        </Pressable>

        <Text style={[styles.dot, { color: colors.textSecondary }]} allowFontScaling={false}>
          •
        </Text>

        <Text
          style={[typography.metadata, { color: colors.textSecondary }]}
          numberOfLines={1}
          allowFontScaling={false}
        >
          {timestampLabel ?? formatRelativeTime(topic.lastTouched || topic.created)}
        </Text>

        <View style={styles.spacer} />

        {topic.isPinned ? (
          <Ionicons
            name="pin"
            size={13}
            color={colors.brand}
            accessibilityLabel="置顶主题"
            allowFontScaling={false}
          />
        ) : null}

        {topic.node ? (
          <Pressable
            hitSlop={8}
            onPress={() => {
              if (isDrawerGestureBlockingTap()) return;
              if (topic.node?.name && onPressNode) {
                void Haptics.selectionAsync();
                onPressNode(topic.node.name);
              }
            }}
            style={[styles.nodePill, { backgroundColor: colors.surface2 }]}
          >
            <Text
              style={[typography.nodePill, { color: colors.textSecondary }]}
              numberOfLines={1}
              allowFontScaling={false}
            >
              {topic.node.title || topic.node.name}
            </Text>
          </Pressable>
        ) : null}
      </View>

      {/* Title */}
      <Text
        style={[
          typography.postTitle,
          { color: isDimmed ? colors.textVisited : colors.textPrimary },
        ]}
        numberOfLines={2}
      >
        {topic.title}
      </Text>

      {/* Optional Body Preview */}
      {previewText.length > 0 ? (
        <Text style={[typography.body, { color: colors.textSecondary }]} numberOfLines={2}>
          {previewText}
        </Text>
      ) : null}

      {/* Footer Actions */}
      <View style={styles.footer}>
        <View style={styles.footerItem}>
          <Ionicons name="chatbubble-outline" size={15} color={colors.iconInactive} />
          <Text
            style={[typography.metadata, { color: colors.textSecondary }]}
            allowFontScaling={false}
          >
            {formatCount(topic.replies)}
          </Text>
        </View>

        {topic.lastReplyBy ? (
          <Text
            style={[typography.metadata, styles.lastReply, { color: colors.textTertiary }]}
            numberOfLines={1}
            allowFontScaling={false}
          >
            最后回复 {topic.lastReplyBy}
          </Text>
        ) : null}
      </View>
      {isNewlyArrived ? (
        <NewlyArrivedHighlightOverlay
          key={topic.id}
          brandColor={colors.brand}
          borderRadius={isCard ? radius.card : 0}
        />
      ) : null}
    </Pressable>
  );
});

const styles = StyleSheet.create({
  base: {
    gap: 5,
  },
  cardContainer: {
    marginHorizontal: spacing.md,
    marginVertical: spacing.xs,
    padding: spacing.md,
    borderRadius: radius.card,
  },
  classicContainer: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderRadius: radius.none,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  cardSelected: {
    borderWidth: 1,
  },
  classicSelected: {
    borderLeftWidth: 3,
    paddingLeft: spacing.lg - 3,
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
    flexShrink: 1,
  },
  authorTriggerPressed: {
    opacity: 0.65,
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
  dot: {
    fontSize: 12,
  },
  spacer: {
    flex: 1,
  },
  nodePill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.soft,
    maxWidth: 120,
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    marginTop: 2,
  },
  footerItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  lastReply: {
    flexShrink: 1,
  },
  shareBtn: {
    paddingHorizontal: 4,
    paddingVertical: 2,
  },
});
