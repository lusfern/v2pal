import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import {
  REPLY_LINE_COLORS_DARK,
  REPLY_LINE_COLORS_LIGHT,
  type ReplyLineRowMeta,
} from '@/utils/replyLinesLayout';

export interface ReplyMetroGutterProps {
  meta: ReplyLineRowMeta;
  totalLanes: number;
  width: number;
  step: number;
  gap: number;
  avatarCenterY: number;
  isDark: boolean;
  cardBg: string;
  pinnedConvId: number | null;
  pinnedRowIndex: number | null;
  pinnedParentRowIndex: number | null;
  rowIndex: number;
  onPressGutter?: (convId: number, rowIndex: number, parentRowIndex?: number) => void;
}

const DIM_OPACITY = 0.18;

export function getReplyLineColor(colorIndex: number | undefined, isDark: boolean): string {
  const palette = isDark ? REPLY_LINE_COLORS_DARK : REPLY_LINE_COLORS_LIGHT;
  const idx = ((colorIndex ?? 0) % palette.length + palette.length) % palette.length;
  return palette[idx];
}

/**
 * Style `f`（对话连线）左侧地铁图轨道渲染器：
 * 渲染贯穿泳道、站点圆点/高亮环、交叉避让缺口与虚线暂停端，点击可锁定/取消高亮整条对话。
 */
export function ReplyMetroGutter({
  meta,
  totalLanes,
  width,
  step,
  gap,
  avatarCenterY,
  isDark,
  cardBg,
  pinnedConvId,
  pinnedRowIndex,
  pinnedParentRowIndex,
  rowIndex,
  onPressGutter,
}: ReplyMetroGutterProps) {
  if (totalLanes <= 0) return null;

  const laneX = (lane: number) => width - gap - lane * step;
  const hasPin = pinnedConvId !== null;
  const stationConvId = meta.convId;
  const isStationLit = stationConvId !== undefined && pinnedConvId === stationConvId;
  const isHere = pinnedRowIndex === rowIndex && isStationLit;
  const isParent = pinnedParentRowIndex === rowIndex && isStationLit;
  const isRing = isHere || isParent;
  const stationStrokeWidth = isRing ? 3 : 2;
  const stationColor =
    stationConvId !== undefined ? getReplyLineColor(meta.colorIndex, isDark) : undefined;
  const stationOpacity = hasPin && !isStationLit ? DIM_OPACITY : 1;

  const content = (
    <View style={[styles.root, { width }]} pointerEvents="box-none">
      {/* 其他会话的贯穿泳道 */}
      {meta.passThroughLanes.map((pt) => {
        const cx = laneX(pt.lane);
        const lit = !hasPin || pinnedConvId === pt.convId;
        const color = getReplyLineColor(pt.colorIndex, isDark);
        return (
          <View
            key={`pt-${pt.lane}-${pt.convId}`}
            style={[
              styles.vLine,
              {
                left: cx - 1,
                top: 0,
                bottom: 0,
                width: 2,
                backgroundColor: color,
                opacity: lit ? 1 : DIM_OPACITY,
              },
            ]}
          />
        );
      })}

      {/* 本行所属对话的站点、接入横线与上下连接段 */}
      {meta.stationLane !== undefined && stationColor !== undefined ? (
        <View style={[styles.stationLayer, { opacity: stationOpacity }]} pointerEvents="none">
          {meta.connectUp ? (
            <View
              style={[
                styles.vLine,
                {
                  left: laneX(meta.stationLane) - stationStrokeWidth / 2,
                  top: 0,
                  height: avatarCenterY,
                  width: stationStrokeWidth,
                  backgroundColor: stationColor,
                },
              ]}
            />
          ) : null}

          {meta.cutAbove ? (
            <View
              style={[
                styles.cutColumn,
                {
                  left: laneX(meta.stationLane) - 1,
                  top: Math.max(2, avatarCenterY - 18),
                },
              ]}
            >
              {[0, 1, 2].map((idx) => (
                <View
                  key={`ca-${idx}`}
                  style={[styles.cutDot, { backgroundColor: stationColor }]}
                />
              ))}
            </View>
          ) : null}

          {meta.connectDown ? (
            <View
              style={[
                styles.vLine,
                {
                  left: laneX(meta.stationLane) - stationStrokeWidth / 2,
                  top: avatarCenterY,
                  bottom: 0,
                  width: stationStrokeWidth,
                  backgroundColor: stationColor,
                },
              ]}
            />
          ) : null}

          {meta.cutBelow ? (
            <View
              style={[
                styles.cutColumn,
                {
                  left: laneX(meta.stationLane) - 1,
                  top: avatarCenterY + 6,
                },
              ]}
            >
              {[0, 1, 2].map((idx) => (
                <View
                  key={`cb-${idx}`}
                  style={[styles.cutDot, { backgroundColor: stationColor }]}
                />
              ))}
            </View>
          ) : null}

          {/* 交叉泳道微缺口（模拟 SVG mask，让接入横线不被内侧竖线穿过） */}
          {meta.crossedInnerLanes.map((innerLane) => (
            <View
              key={`gap-${innerLane}`}
              style={[
                styles.gapHalo,
                {
                  left: laneX(innerLane) - 3,
                  top: avatarCenterY - 3,
                  backgroundColor: cardBg,
                },
              ]}
            />
          ))}

          {/* 水平接入刻度 */}
          <View
            style={[
              styles.hTick,
              {
                left: laneX(meta.stationLane),
                right: 1,
                top: avatarCenterY - stationStrokeWidth / 2,
                height: stationStrokeWidth,
                backgroundColor: stationColor,
              },
            ]}
          />

          {/* 站点圆点或高亮空心环 */}
          {isRing ? (
            <View
              style={[
                styles.stationRing,
                {
                  left: laneX(meta.stationLane) - 4.5,
                  top: avatarCenterY - 4.5,
                  backgroundColor: cardBg,
                  borderColor: stationColor,
                },
              ]}
            />
          ) : (
            <View
              style={[
                styles.stationDot,
                {
                  left: laneX(meta.stationLane) - 3.5,
                  top: avatarCenterY - 3.5,
                  backgroundColor: stationColor,
                },
              ]}
            />
          )}
        </View>
      ) : null}
    </View>
  );

  if (stationConvId !== undefined && onPressGutter) {
    return (
      <Pressable
        onPress={() => onPressGutter(stationConvId, rowIndex, meta.parentRowIndex)}
        accessibilityRole="button"
        accessibilityLabel={isStationLit ? '取消高亮对话连线' : '高亮该段对话连线'}
        style={[styles.pressableRoot, { width }]}
      >
        {content}
      </Pressable>
    );
  }

  return content;
}

const styles = StyleSheet.create({
  pressableRoot: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
  },
  root: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
  },
  stationLayer: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
  },
  vLine: {
    position: 'absolute',
    borderRadius: 1,
  },
  hTick: {
    position: 'absolute',
    borderTopRightRadius: 1,
    borderBottomRightRadius: 1,
  },
  gapHalo: {
    position: 'absolute',
    width: 6,
    height: 6,
  },
  stationDot: {
    position: 'absolute',
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  stationRing: {
    position: 'absolute',
    width: 9,
    height: 9,
    borderRadius: 4.5,
    borderWidth: 2.5,
  },
  cutColumn: {
    position: 'absolute',
    width: 2,
    gap: 2.5,
  },
  cutDot: {
    width: 2,
    height: 2,
    borderRadius: 1,
  },
});
