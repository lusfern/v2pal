import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import type { AppColors } from '@/theme/tokens';
import type { ReplyTreeRow } from '@/utils/replyTreeLayout';

export interface ReplyTreeGutterProps {
  row: ReplyTreeRow;
  baseLeft: number;
  indentStep: number;
  avatarSize: number;
  avatarGap: number;
  topPadding: number;
  avatarCenterY: number;
  colors: Pick<AppColors, 'isDark' | 'brand'>;
  knobBgColor: string;
  onToggleFold: (ownerId: number) => void;
}

// Odd width so a 1px centered stroke sits at an exact integer pixel offset: (19 - 1) / 2 = 9.
const HIT_WIDTH = 19;
const HIT_HALF = 9;
const KNOB_SIZE = 14;
const TREE_COLORS = {
  light: { branch: '#A8AFB8', ancestor: '#CDD2D8', knob: '#878E98' },
  dark: { branch: '#737B85', ancestor: '#50565E', knob: '#929BA6' },
} as const;

function renderStroke(backgroundColor: string) {
  return <View style={[styles.verticalStroke, { backgroundColor }]} />;
}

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
  colors,
  knobBgColor,
  onToggleFold,
}: ReplyTreeGutterProps) {
  const { branch, ancestor, knob } = colors.isDark ? TREE_COLORS.dark : TREE_COLORS.light;
  const columnLeft = (level: number) => Math.round(baseLeft + level * indentStep);
  const lineLeft = (level: number) => Math.round(columnLeft(level) + avatarSize / 2);
  const currentLineX = lineLeft(row.visualDepth);
  const childAvatarTop = Math.round(topPadding);
  const centerY = Math.round(avatarCenterY);
  const parentLineX = lineLeft(row.visualDepth - 1);

  const renderCurve = (left: number, borderColor: string) => (
    <View
      pointerEvents="none"
      style={[
        styles.lCurve,
        {
          left,
          top: 0,
          width: Math.max(6, columnLeft(row.visualDepth) - parentLineX - 3),
          height: centerY + 1,
          borderBottomLeftRadius: Math.min(8, Math.max(4, indentStep - 12)),
          borderColor,
        },
      ]}
    />
  );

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
          {({ pressed }) => renderStroke(pressed ? colors.brand : ancestor)}
        </Pressable>
      ))}

      {/* 连接当前回复到直接父节点（或超深直连） */}
      {row.visualDepth > 0 ? (
        row.isStraight ? (
          <Pressable
            disabled={!row.parentOwnerId}
            accessibilityRole="button"
            accessibilityLabel="折叠父分支回复"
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
            {({ pressed }) => renderStroke(pressed ? colors.brand : branch)}
          </Pressable>
        ) : row.parentContinuesBelow && row.parentOwnerId ? (
          <Pressable
            onPress={() => onToggleFold(row.parentOwnerId!)}
            accessibilityRole="button"
            accessibilityLabel="折叠父分支回复"
            style={[styles.lineHitBox, { left: parentLineX - HIT_HALF, top: 0, bottom: 0 }]}
          >
            {({ pressed }) => {
              const color = pressed ? colors.brand : branch;
              return (
                <>
                  {renderStroke(color)}
                  {renderCurve(HIT_HALF, color)}
                </>
              );
            }}
          </Pressable>
        ) : (
          renderCurve(parentLineX, branch)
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
                borderColor: branch,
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
            {({ pressed }) => {
              const knobColor = pressed ? colors.brand : knob;
              return (
                <>
                  {renderStroke(pressed ? colors.brand : branch)}
                  <View
                    style={[
                      styles.foldKnob,
                      { backgroundColor: knobBgColor, borderColor: knobColor },
                    ]}
                  >
                    <View style={[styles.foldKnobMinus, { backgroundColor: knobColor }]} />
                  </View>
                </>
              );
            }}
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
    left: (HIT_WIDTH - KNOB_SIZE) / 2,
    width: KNOB_SIZE,
    height: KNOB_SIZE,
    borderRadius: KNOB_SIZE / 2,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  foldKnobMinus: {
    width: 7,
    height: 1,
  },
});
