import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import type { ReplyTreeRow } from '@/utils/replyTreeLayout';

export interface ReplyTreeGutterProps {
  row: ReplyTreeRow;
  baseLeft: number;
  indentStep: number;
  avatarSize: number;
  avatarGap: number;
  topPadding: number;
  avatarCenterY: number;
  lineColor: string;
  knobBgColor: string;
  onToggleFold: (ownerId: number) => void;
}

// Odd width so a 1px centered stroke sits at an exact integer pixel offset: (19 - 1) / 2 = 9.
const HIT_WIDTH = 19;
const HIT_HALF = 9;

/**
 * Style `d`（树形缩进）左侧引导线与点击折叠热区：
 * 所有竖线、L 型圆角分枝线与折叠弯钩采用整数像素对齐，避免 1px 错位或穿过正文内容。
 */
export function ReplyTreeGutter({
  row,
  baseLeft,
  indentStep,
  avatarSize,
  avatarGap,
  topPadding,
  avatarCenterY,
  lineColor,
  knobBgColor,
  onToggleFold,
}: ReplyTreeGutterProps) {
  const columnLeft = (level: number) => Math.round(baseLeft + level * indentStep);
  const lineLeft = (level: number) => Math.round(columnLeft(level) + avatarSize / 2);
  const currentLineX = lineLeft(row.visualDepth);
  const childAvatarTop = Math.round(topPadding);
  const centerY = Math.round(avatarCenterY);

  return (
    <View style={styles.root} pointerEvents="box-none">
      {/* 祖先贯穿竖线（点击任意一条可收起对应祖先子树） */}
      {row.ancestorGuides.map((guide) => (
        <Pressable
          key={`guide-${guide.level}-${guide.ownerId}`}
          onPress={() => onToggleFold(guide.ownerId)}
          accessibilityRole="button"
          accessibilityLabel="折叠该分支回复"
          style={[
            styles.lineHitBox,
            {
              left: lineLeft(guide.level) - HIT_HALF,
              top: 0,
              bottom: 0,
            },
          ]}
        >
          <View style={[styles.verticalStroke, { backgroundColor: lineColor }]} />
        </Pressable>
      ))}

      {/* 连接当前回复到直接父节点（或超深直连） */}
      {row.visualDepth > 0 ? (
        row.isStraight ? (
          <Pressable
            disabled={!row.parentOwnerId}
            onPress={() => {
              if (row.parentOwnerId) onToggleFold(row.parentOwnerId);
            }}
            style={[
              styles.lineHitBox,
              {
                left: currentLineX - HIT_HALF,
                top: 0,
                height: Math.max(0, childAvatarTop - 3),
              },
            ]}
          >
            <View style={[styles.verticalStroke, { backgroundColor: lineColor }]} />
          </Pressable>
        ) : (
          <>
            {/* 若直接父级还有后续同级分支，先画整段贯穿竖线 */}
            {row.parentContinuesBelow && row.parentOwnerId ? (
              <Pressable
                onPress={() => onToggleFold(row.parentOwnerId!)}
                accessibilityRole="button"
                accessibilityLabel="折叠父分支回复"
                style={[
                  styles.lineHitBox,
                  {
                    left: lineLeft(row.visualDepth - 1) - HIT_HALF,
                    top: 0,
                    bottom: 0,
                  },
                ]}
              >
                <View style={[styles.verticalStroke, { backgroundColor: lineColor }]} />
              </Pressable>
            ) : null}

            {/* L 型圆角接入线：left 与父竖线左侧精确对齐 */}
            <View
              pointerEvents="none"
              style={[
                styles.lCurve,
                {
                  left: lineLeft(row.visualDepth - 1),
                  top: 0,
                  width: Math.max(
                    6,
                    columnLeft(row.visualDepth) - lineLeft(row.visualDepth - 1) - 3,
                  ),
                  height: centerY + 1,
                  borderBottomLeftRadius: Math.min(8, Math.max(4, indentStep - 12)),
                  borderColor: lineColor,
                },
              ]}
            />
          </>
        )
      ) : null}

      {/* 本条回复向下延伸至子回复的线条（或折叠弯钩） */}
      {row.hasChildren ? (
        row.isFolded ? (
          <View
            pointerEvents="none"
            style={[
              styles.foldedHook,
              {
                left: currentLineX,
                top: childAvatarTop + avatarSize + 3,
                bottom: 16,
                width: Math.max(10, Math.round(avatarSize / 2) + avatarGap - 3),
                borderColor: lineColor,
              },
            ]}
          />
        ) : (
          <Pressable
            onPress={() => onToggleFold(row.reply.id)}
            accessibilityRole="button"
            accessibilityLabel="折叠当前回复下的子回复"
            style={[
              styles.lineHitBox,
              {
                left: currentLineX - HIT_HALF,
                top: childAvatarTop + avatarSize + 3,
                bottom: 0,
              },
            ]}
          >
            <View style={[styles.verticalStroke, { backgroundColor: lineColor }]} />
            <View
              style={[
                styles.foldKnob,
                {
                  backgroundColor: knobBgColor,
                  borderColor: lineColor,
                },
              ]}
            >
              <View style={[styles.foldKnobMinus, { backgroundColor: lineColor }]} />
            </View>
          </Pressable>
        )
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
  },
  lineHitBox: {
    position: 'absolute',
    width: HIT_WIDTH,
    alignItems: 'center',
  },
  verticalStroke: {
    width: 1,
    flex: 1,
  },
  lCurve: {
    position: 'absolute',
    borderLeftWidth: 1,
    borderBottomWidth: 1,
  },
  foldedHook: {
    position: 'absolute',
    borderLeftWidth: 1,
    borderBottomWidth: 1,
    borderBottomLeftRadius: 8,
  },
  foldKnob: {
    position: 'absolute',
    top: 2,
    left: 4,
    width: 11,
    height: 11,
    borderRadius: 5.5,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  foldKnobMinus: {
    width: 5,
    height: 1,
  },
});
