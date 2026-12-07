import Ionicons, { type IoniconsIconName } from '@react-native-vector-icons/ionicons';
import * as Haptics from 'expo-haptics';
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { NotificationItem, NotificationKind } from '@/api';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing, typography } from '@/theme/tokens';
import { formatRelativeTime } from '@/utils/format';

interface NotificationRowProps {
  item: NotificationItem;
  onPress: (item: NotificationItem) => void;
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

export function NotificationRow({ item, onPress, onDelete }: NotificationRowProps) {
  const { colors, viewMode } = useAppTheme();
  const isCard = viewMode === 'card';
  const meta = KIND_META[item.kind];
  const badgeColor = colors[meta.colorKey];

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
          style={[typography.username, { color: colors.textPrimary }]}
          numberOfLines={1}
          allowFontScaling={false}
        >
          {item.actorUsername}
        </Text>

        <Text style={[styles.dot, { color: colors.textSecondary }]} allowFontScaling={false}>
          •
        </Text>

        <Text
          style={[typography.metadata, { color: colors.textSecondary }]}
          allowFontScaling={false}
        >
          {item.created ? formatRelativeTime(item.created) : (item.timeText ?? '')}
        </Text>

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
  kindBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 3,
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
