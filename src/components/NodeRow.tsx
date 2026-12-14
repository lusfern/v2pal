import Ionicons from '@react-native-vector-icons/ionicons';
import { Image } from 'expo-image';
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { NodeSummary } from '@/api';
import { useAppTheme } from '@/theme/ThemeProvider';
import { spacing } from '@/theme/tokens';
import { formatCount } from '@/utils/format';

const AVATAR_TRANSITION = { duration: 120, skipOnCacheHit: 'all' } as const;

export interface NodeRowProps {
  node: NodeSummary;
  onPress: (node: NodeSummary) => void;
  selected?: boolean;
}

/**
 * 节点列表行组件：在组件内部订阅 `useAppTheme()`，
 * 避免 `LegendList` 缓存 `renderItem` 元素导致切换深浅色主题时已有行不刷新。
 */
export function NodeRow({ node, onPress, selected = false }: NodeRowProps) {
  const { colors, typography } = useAppTheme();

  return (
    <Pressable
      onPress={() => onPress(node)}
      style={({ pressed }) => [
        styles.nodeRow,
        selected && styles.nodeRowSelected,
        {
          backgroundColor: pressed ? colors.surface2 : selected ? `${colors.brand}12` : colors.card,
          borderBottomColor: colors.divider,
          borderLeftColor: selected ? colors.brand : undefined,
        },
      ]}
    >
      {node.avatar ? (
        <Image
          source={{ uri: node.avatar }}
          recyclingKey={node.avatar}
          cachePolicy="memory-disk"
          style={[styles.avatar, { backgroundColor: colors.surface2 }]}
          contentFit="cover"
          transition={AVATAR_TRANSITION}
        />
      ) : (
        <View
          style={[styles.avatar, styles.avatarPlaceholder, { backgroundColor: colors.surface2 }]}
        >
          <Text style={[styles.avatarLetter, { color: colors.textSecondary }]}>
            {(node.title || node.name).slice(0, 1).toUpperCase()}
          </Text>
        </View>
      )}

      <View style={styles.nodeInfo}>
        <View style={styles.nodeTitleRow}>
          <Text
            style={[typography.body, styles.nodeTitle, { color: colors.textPrimary }]}
            numberOfLines={1}
          >
            {node.title || node.name}
          </Text>
          <Text
            style={[typography.metadata, { color: colors.textTertiary }]}
            numberOfLines={1}
            allowFontScaling={false}
          >
            /{node.name}
          </Text>
        </View>
        {node.header ? (
          <Text style={[typography.metadata, { color: colors.textSecondary }]} numberOfLines={1}>
            {node.header}
          </Text>
        ) : null}
      </View>

      <View style={styles.nodeRight}>
        {node.topics !== undefined ? (
          <Text
            style={[typography.metadata, { color: colors.textTertiary }]}
            allowFontScaling={false}
          >
            {formatCount(node.topics)}
          </Text>
        ) : null}
        <Ionicons name="chevron-forward" size={14} color={colors.textTertiary} />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  nodeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    gap: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  nodeRowSelected: {
    borderLeftWidth: 3,
    paddingLeft: spacing.lg - 3,
  },
  avatar: {
    width: 36,
    height: 36,
    borderRadius: 10,
  },
  avatarPlaceholder: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarLetter: {
    fontSize: 14,
    fontWeight: '600',
  },
  nodeInfo: {
    flex: 1,
    gap: 2,
  },
  nodeTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  nodeTitle: {
    fontWeight: '600',
    flexShrink: 1,
  },
  nodeRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
});
