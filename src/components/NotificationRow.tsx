import Ionicons, { type IoniconsIconName } from '@react-native-vector-icons/ionicons';
import * as Haptics from '@/utils/haptics';
import { Image } from 'expo-image';
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { NotificationItem, NotificationKind } from '@/api';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing, typography } from '@/theme/tokens';
import { formatRelativeTime } from '@/utils/format';
import { resolveNotificationDisplay } from '@/utils/notificationDisplay';

const AVATAR_TRANSITION = { duration: 120, skipOnCacheHit: 'all' } as const;

interface NotificationRowProps {
  item: NotificationItem;
  hideKindBadge?: boolean;
  onPress: (item: NotificationItem) => void;
  onPressMember?: (username: string) => void;
  onDelete: (id: number) => void;
}

const KIND_META: Record<
  NotificationKind,
  {
    icon: IoniconsIconName;
    label: string;
    colorKey: 'link' | 'accentWarm' | 'warning' | 'brand' | 'iconInactive';
  }
> = {
  reply: { icon: 'chatbubble-ellipses-outline', label: '回复', colorKey: 'link' },
  mention: { icon: 'at-outline', label: '提及', colorKey: 'brand' },
  collect: { icon: 'bookmark-outline', label: '收藏', colorKey: 'warning' },
  thank: { icon: 'heart-outline', label: '感谢', colorKey: 'accentWarm' },
  other: { icon: 'notifications-outline', label: '提醒', colorKey: 'iconInactive' },
};

export function NotificationRow({
  item,
  hideKindBadge = false,
  onPress,
  onPressMember,
  onDelete,
}: NotificationRowProps) {
  const { colors, viewMode, typography: scaledTypography } = useAppTheme();
  const isCard = viewMode === 'card';
  const meta = KIND_META[item.kind];
  const badgeColor = colors[meta.colorKey];
  const isReplyOrMention = item.kind === 'reply' || item.kind === 'mention';
  const timeLabel = item.created ? formatRelativeTime(item.created) : (item.timeText ?? '');
  const canOpenMember = Boolean(
    onPressMember && item.actorUsername && item.actorUsername !== 'V2EX 用户',
  );
  const display = resolveNotificationDisplay(item);
  const emphasizedTopicFontSize = Math.max(14, (scaledTypography.body.fontSize ?? 16) - 1);

  return (
    <Pressable
      onPress={() => onPress(item)}
      style={({ pressed }) => [
        styles.base,
        isCard ? styles.cardContainer : styles.classicContainer,
        {
          backgroundColor: pressed ? colors.surface2 : colors.card,
          borderBottomColor: colors.divider,
        },
      ]}
    >
      <View style={styles.topRow}>
        <Pressable
          hitSlop={6}
          disabled={!canOpenMember}
          onPress={() => {
            if (canOpenMember) {
              void Haptics.selectionAsync();
              onPressMember?.(item.actorUsername);
            }
          }}
          style={({ pressed }) => [
            styles.authorTrigger,
            pressed && canOpenMember ? { opacity: 0.65 } : null,
          ]}
        >
          {item.actorAvatar ? (
            <Image
              source={{ uri: item.actorAvatar }}
              recyclingKey={item.actorAvatar}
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
              <Ionicons name="person" size={11} color={colors.textSecondary} />
            </View>
          )}

          <Text
            style={[typography.username, styles.authorName, { color: colors.textPrimary }]}
            numberOfLines={1}
            allowFontScaling={false}
          >
            {item.actorUsername}
          </Text>
        </Pressable>

        {!hideKindBadge ? (
          <View style={[styles.compactKindBadge, { backgroundColor: `${badgeColor}18` }]}>
            <Ionicons name={meta.icon} size={12} color={badgeColor} />
            <Text style={[typography.nodePill, { color: badgeColor }]} allowFontScaling={false}>
              {meta.label}
            </Text>
          </View>
        ) : null}

        {timeLabel ? (
          <>
            <Text style={[styles.dot, { color: colors.textTertiary }]} allowFontScaling={false}>
              •
            </Text>
            <Text
              style={[typography.metadata, { color: colors.textTertiary }]}
              allowFontScaling={false}
            >
              {timeLabel}
            </Text>
          </>
        ) : null}

        <View style={styles.spacer} />

        <Pressable
          hitSlop={10}
          onPress={() => {
            void Haptics.selectionAsync();
            onDelete(item.id);
          }}
          style={styles.deleteBtn}
        >
          <Ionicons name="trash-outline" size={16} color={colors.iconInactive} />
        </Pressable>
      </View>

      {display.actionLabel ? (
        <Text style={[scaledTypography.metadata, { color: colors.textSecondary }]} numberOfLines={1}>
          {display.actionLabel}
        </Text>
      ) : null}

      {display.bodyText ? (
        <Text
          style={[scaledTypography.body, { color: colors.textPrimary }]}
          numberOfLines={isReplyOrMention ? 6 : 4}
        >
          {display.bodyText}
        </Text>
      ) : null}

      {display.quoteText ? (
        <View style={[styles.payloadBox, { backgroundColor: colors.surface2 }]}>
          <View style={[styles.payloadAccentBar, { backgroundColor: badgeColor }]} />
          <Text
            style={[scaledTypography.body, styles.payloadText, { color: colors.textSecondary }]}
            numberOfLines={4}
          >
            {display.quoteText}
          </Text>
        </View>
      ) : null}

      {display.topicTitle ? (
        <View
          style={[
            styles.topicContextBox,
            display.emphasizeTopicTitle ? styles.topicContextBoxEmphasized : null,
            { backgroundColor: colors.surface2 },
          ]}
        >
          <Ionicons
            name="document-text-outline"
            size={display.emphasizeTopicTitle ? 15 : 14}
            color={display.emphasizeTopicTitle ? colors.textSecondary : colors.textTertiary}
            style={styles.topicIcon}
          />
          <Text
            style={
              display.emphasizeTopicTitle
                ? [
                    styles.topicTitleEmphasized,
                    {
                      color: colors.textPrimary,
                      fontSize: emphasizedTopicFontSize,
                      lineHeight: Math.round(emphasizedTopicFontSize * 1.4),
                    },
                  ]
                : [styles.topicTitle, { color: colors.textSecondary }]
            }
            numberOfLines={display.emphasizeTopicTitle ? 3 : 2}
          >
            {display.topicTitle}
          </Text>
        </View>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    gap: spacing.sm,
  },
  cardContainer: {
    marginHorizontal: spacing.lg,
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
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  authorTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 1,
    minWidth: 0,
  },
  avatar: {
    width: 22,
    height: 22,
    borderRadius: 11,
  },
  avatarPlaceholder: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  authorName: {
    flexShrink: 1,
  },
  compactKindBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: radius.soft,
  },
  dot: {
    fontSize: 12,
  },
  spacer: {
    flex: 1,
  },
  deleteBtn: {
    padding: 4,
  },
  topicContextBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: spacing.xs + 2,
    borderRadius: radius.md,
    borderCurve: 'continuous',
  },
  topicContextBoxEmphasized: {
    paddingVertical: spacing.sm,
  },
  topicIcon: {
    flexShrink: 0,
  },
  topicTitle: {
    flex: 1,
    fontSize: 13,
    lineHeight: 18,
  },
  topicTitleEmphasized: {
    flex: 1,
    fontWeight: '500',
  },
  payloadBox: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.md,
    borderCurve: 'continuous',
  },
  payloadAccentBar: {
    width: 3,
    borderRadius: 1.5,
  },
  payloadText: {
    flex: 1,
  },
});
