import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from '@/utils/haptics';
import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { Reply, ReplyQuoteNode } from '@/api';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius } from '@/theme/tokens';
import { getQuotedPreviewText } from '@/utils/replyQuotes';

export interface ReplyQuoteBlockProps {
  node: ReplyQuoteNode;
  depth?: number;
  opUsername?: string;
  repliesById?: ReadonlyMap<number, Reply>;
  onPressJump?: (replyId?: number, page?: number, floor?: number) => void;
}

function resolveQuoteUsername(
  node: ReplyQuoteNode,
  repliesById?: ReadonlyMap<number, Reply>,
): string {
  if (node.username && node.username !== '未知用户') {
    return node.username;
  }
  if (node.replyId && repliesById) {
    const matched = repliesById.get(node.replyId);
    if (matched?.member.username) {
      return matched.member.username;
    }
  }
  return node.username || '未知用户';
}

/**
 * Style `quote`（引用楼层）递归引用卡片组件（对应 V2EX `.reply-quote`）：
 * 外层与内层交替背景，更早的上文默认折叠，点击即可原地展开或跳转目标楼层。
 */
export function ReplyQuoteBlock({
  node,
  depth = 0,
  opUsername,
  repliesById,
  onPressJump,
}: ReplyQuoteBlockProps) {
  const { colors, typography } = useAppTheme();
  const [expanded, setExpanded] = useState(false);

  const fontSize = Math.max(12, (typography.body.fontSize ?? 15) - 2);
  const lineHeight = Math.round(fontSize * 1.48);
  const bgColor = depth % 2 === 0 ? colors.surface2 : colors.card;
  const displayUsername = resolveQuoteUsername(node, repliesById);
  const collapsedUsername = node.collapsedParent
    ? resolveQuoteUsername(node.collapsedParent, repliesById)
    : undefined;
  const isOp = Boolean(
    opUsername && displayUsername.toLowerCase() === opUsername.toLowerCase(),
  );
  const previewText = getQuotedPreviewText({
    content: node.content,
    contentRendered: node.contentRendered,
  });

  const canJump = Boolean(onPressJump && (node.replyId || node.floor));

  return (
    <View
      style={[
        styles.box,
        {
          backgroundColor: bgColor,
          borderColor: colors.divider,
        },
        depth > 0 ? styles.nestedMargin : null,
      ]}
    >
      <Pressable
        disabled={!canJump}
        onPress={() => {
          if (onPressJump) {
            void Haptics.selectionAsync();
            onPressJump(node.replyId, node.page, node.floor);
          }
        }}
        accessibilityRole={canJump ? 'button' : undefined}
        style={({ pressed }) => [styles.head, pressed && canJump ? { opacity: 0.68 } : null]}
      >
        <Text style={[styles.quoteMark, { color: colors.textTertiary }]} allowFontScaling={false}>
          “
        </Text>
        <Text
          style={[styles.username, { color: colors.textPrimary }]}
          numberOfLines={1}
          allowFontScaling={false}
        >
          {displayUsername}
        </Text>
        {isOp ? (
          <View style={[styles.opBadge, { backgroundColor: colors.brand }]}>
            <Text style={styles.opText} allowFontScaling={false}>
              OP
            </Text>
          </View>
        ) : null}
        {node.floor ? (
          <Text style={[styles.meta, { color: colors.textTertiary }]} allowFontScaling={false}>
            #{node.floor}
          </Text>
        ) : null}
        {node.timeText ? (
          <Text
            style={[styles.meta, { color: colors.textTertiary, flexShrink: 1 }]}
            numberOfLines={1}
            allowFontScaling={false}
          >
            {node.timeText}
          </Text>
        ) : null}
      </Pressable>

      {node.collapsedParent ? (
        expanded ? (
          <ReplyQuoteBlock
            node={node.collapsedParent}
            depth={depth + 1}
            opUsername={opUsername}
            repliesById={repliesById}
            onPressJump={onPressJump}
          />
        ) : (
          <Pressable
            onPress={() => {
              void Haptics.selectionAsync();
              setExpanded(true);
            }}
            accessibilityRole="button"
            accessibilityLabel="展开更早的引用"
            style={({ pressed }) => [styles.upRow, pressed && { opacity: 0.65 }]}
          >
            <Ionicons name="chevron-up" size={12} color={colors.brand} />
            <Text style={[styles.upText, { color: colors.textSecondary }]} numberOfLines={1}>
              {collapsedUsername}
              {node.collapsedParent.floor ? ` #${node.collapsedParent.floor}` : ''}
              <Text style={{ color: colors.brand }}> · 展开更早引用</Text>
            </Text>
          </Pressable>
        )
      ) : null}

      {node.crossPageParent ? (
        <Pressable
          disabled={!onPressJump}
          onPress={() => {
            if (onPressJump && node.crossPageParent) {
              void Haptics.selectionAsync();
              onPressJump(
                node.crossPageParent.replyId,
                node.crossPageParent.page,
                undefined,
              );
            }
          }}
          accessibilityRole="button"
          style={({ pressed }) => [styles.upRow, pressed && { opacity: 0.65 }]}
        >
          <Ionicons name="open-outline" size={12} color={colors.brand} />
          <Text style={[styles.upText, { color: colors.brand }]} numberOfLines={1}>
            {node.crossPageParent.label}
          </Text>
        </Pressable>
      ) : null}

      {previewText ? (
        <Text
          style={{
            color: colors.textPrimary,
            fontSize,
            lineHeight,
          }}
          numberOfLines={6}
        >
          {previewText}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.md,
    paddingHorizontal: 10,
    paddingTop: 6,
    paddingBottom: 8,
    gap: 4,
  },
  nestedMargin: {
    marginTop: 2,
    marginBottom: 4,
  },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  quoteMark: {
    fontSize: 16,
    lineHeight: 16,
    fontWeight: '700',
  },
  username: {
    fontSize: 12,
    fontWeight: '600',
    flexShrink: 1,
  },
  opBadge: {
    paddingHorizontal: 4,
    paddingVertical: 0.5,
    borderRadius: radius.soft,
  },
  opText: {
    color: '#FFFFFF',
    fontSize: 9,
    fontWeight: '700',
    lineHeight: 12,
  },
  meta: {
    fontSize: 11,
  },
  upRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 2,
  },
  upText: {
    fontSize: 12,
    flexShrink: 1,
  },
});
