import Ionicons, { type IoniconsIconName } from '@react-native-vector-icons/ionicons';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { NotificationItem, NotificationKind } from '@/api';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing, typography } from '@/theme/tokens';
import { formatRelativeTime } from '@/utils/format';

const AVATAR_TRANSITION = { duration: 120, skipOnCacheHit: 'all' } as const;

interface NotificationRowProps {
  item: NotificationItem;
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

export function NotificationRow({ item, onPress, onPressMember, onDelete }: NotificationRowProps) {
  const { colors, viewMode, typography: scaledTypography } = useAppTheme();
  const isCard = viewMode === 'card';
  const meta = KIND_META[item.kind];
  const badgeColor = colors[meta.colorKey];
  const isReplyOrMention = item.kind === 'reply' || item.kind === 'mention';
  const timeLabel = item.created ? formatRelativeTime(item.created) : (item.timeText ?? '');
  const canOpenMember = Boolean(
    onPressMember && item.actorUsername && item.actorUsername !== 'V2EX 用户',
  );

  if (isReplyOrMention) {
    const replyText = item.payload?.trim() || item.summary;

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

          <View style={[styles.compactKindBadge, { backgroundColor: `${badgeColor}18` }]}>
            <Ionicons name={meta.icon} size={12} color={badgeColor} />
            <Text style={[typography.nodePill, { color: badgeColor }]} allowFontScaling={false}>
              {meta.label}
            </Text>
          </View>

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

        <Text style={[scaledTypography.body, { color: colors.textPrimary }]} numberOfLines={6}>
          {replyText}
        </Text>

        {item.topicTitle ? (
          <View style={[styles.topicContextBox, { backgroundColor: colors.surface2 }]}>
            <Ionicons
              name="document-text-outline"
              size={14}
              color={colors.textTertiary}
              style={styles.topicIcon}
            />
            <Text style={[styles.topicTitle, { color: colors.textSecondary }]} numberOfLines={2}>
              {item.topicTitle}
            </Text>
          </View>
        ) : null}
      </Pressable>
    );
  }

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
        <View style={[styles.kindBadge, { backgroundColor: `${badgeColor}18` }]}>
          <Ionicons name={meta.icon} size={13} color={badgeColor} />
          <Text style={[typography.nodePill, { color: badgeColor }]} allowFontScaling={false}>
            {meta.label}
          </Text>
        </View>

        <Text
          style={[typography.username, styles.authorName, { color: colors.textPrimary }]}
          numberOfLines={1}
          allowFontScaling={false}
        >
          {item.actorUsername}
        </Text>

        {timeLabel ? (
          <>
            <Text style={[styles.dot, { color: colors.textSecondary }]} allowFontScaling={false}>
              •
            </Text>
            <Text
              style={[typography.metadata, { color: colors.textSecondary }]}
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

      <Text style={[typography.body, { color: colors.textPrimary }]} numberOfLines={3}>
        {item.summary}
      </Text>

      {item.payload ? (
        <View
          style={[
            styles.payloadBox,
            {
              backgroundColor: colors.surface2,
            },
          ]}
        >
          <View style={[styles.payloadAccentBar, { backgroundColor: badgeColor }]} />
          <Text
            style={[typography.body, styles.payloadText, { color: colors.textSecondary }]}
            numberOfLines={4}
          >
            {item.payload}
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
  kindBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: radius.soft,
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
  topicIcon: {
    flexShrink: 0,
  },
  topicTitle: {
    flex: 1,
    fontSize: 13,
    lineHeight: 18,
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
