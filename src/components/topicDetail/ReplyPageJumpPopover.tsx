import Ionicons from '@react-native-vector-icons/ionicons';
import { GlassView } from 'expo-glass-effect';
import * as Haptics from '@/utils/haptics';
import React, { useMemo } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import type { ReplySortOrder } from '@/api/replySortUtils';
import { useAppTheme } from '@/theme/ThemeProvider';
import { spacing } from '@/theme/tokens';
import { buildFloorAnchorList, resolveQuickJumpActions } from '@/utils/replyPagination';

const QUICK_STEP_FLOORS = 20;

export interface ReplyQuickPaginationState {
  currentFloor: number;
  totalFloors: number;
  /** Monotonic 0..1 scroll progress (0 = top, 1 = bottom), independent of threaded reply order. */
  scrollProgress: number;
  /** Fraction (0..1) of the topic currently loaded in memory (`1` when all pages are loaded). */
  loadedProgressFraction: number;
  sortOrder?: ReplySortOrder;
  isFloorLoaded: (floor: number) => boolean;
  jumpingTargetFloor: number | null;
  onJumpToFloor: (floor: number) => void;
  onLiveScrubProgress: (progress: number) => void;
  onCommitScrubProgress: (progress: number) => void;
  onJumpToTopicTop: () => void;
  onCancelJump: () => void;
}

interface ReplyPageJumpPopoverProps {
  visible: boolean;
  bottomOffset: number;
  useLiquidGlass: boolean;
  glassColorScheme: 'dark' | 'light';
  pagination: ReplyQuickPaginationState;
  onClose: () => void;
}

export function ReplyPageJumpPopover({
  visible,
  bottomOffset,
  useLiquidGlass,
  glassColorScheme,
  pagination,
  onClose,
}: ReplyPageJumpPopoverProps) {
  const { colors } = useAppTheme();
  const {
    currentFloor,
    totalFloors,
    sortOrder,
    isFloorLoaded,
    jumpingTargetFloor,
    onJumpToFloor,
    onJumpToTopicTop,
    onCancelJump,
  } = pagination;

  const floorAnchors = useMemo(() => buildFloorAnchorList(totalFloors), [totalFloors]);

  if (!visible) return null;

  const isJumping = jumpingTargetFloor !== null;
  const quickJumpActions = resolveQuickJumpActions({
    currentFloor,
    totalFloors,
    sortOrder,
    step: QUICK_STEP_FLOORS,
    isJumping,
  });

  const handleSelectFloor = (floor: number) => {
    void Haptics.selectionAsync();
    onClose();
    onJumpToFloor(floor);
  };

  const handleGoTop = () => {
    void Haptics.selectionAsync();
    onClose();
    onJumpToTopicTop();
  };

  const content = (
    <View style={styles.inner}>
      <View style={styles.headerRow}>
        <View style={styles.titleGroup}>
          {isJumping ? (
            <View style={styles.loadingRow}>
              <ActivityIndicator size="small" color={colors.brand} />
              <Text style={[styles.title, { color: colors.textPrimary }]} numberOfLines={1}>
                正在前往 #{jumpingTargetFloor} 楼
              </Text>
            </View>
          ) : (
            <>
              <Text style={[styles.title, { color: colors.textPrimary }]} numberOfLines={1}>
                快速定位
              </Text>
              <Text style={[styles.subtitle, { color: colors.textTertiary }]} numberOfLines={1}>
                #{currentFloor} / {totalFloors}
              </Text>
            </>
          )}
        </View>
        {isJumping ? (
          <Pressable
            hitSlop={8}
            onPress={() => {
              void Haptics.selectionAsync();
              onCancelJump();
            }}
            accessibilityRole="button"
            accessibilityLabel="取消定位"
            style={({ pressed }) => [styles.cancelBtn, pressed && { opacity: 0.65 }]}
          >
            <Text style={[styles.cancelText, { color: colors.brand }]}>取消</Text>
          </Pressable>
        ) : (
          <Pressable
            hitSlop={8}
            onPress={onClose}
            accessibilityRole="button"
            accessibilityLabel="关闭快速定位"
            style={({ pressed }) => [styles.closeBtn, pressed && { opacity: 0.65 }]}
          >
            <Ionicons name="close" size={16} color={colors.textSecondary} />
          </Pressable>
        )}
      </View>

      <View style={styles.quickActionsRow}>
        <Pressable
          disabled={isJumping}
          onPress={handleGoTop}
          accessibilityRole="button"
          accessibilityLabel="回到主楼"
          style={({ pressed }) => [
            styles.quickActionBtn,
            {
              backgroundColor: colors.surface2,
              opacity: isJumping ? 0.45 : pressed ? 0.72 : 1,
            },
          ]}
        >
          <Ionicons name="arrow-up-outline" size={14} color={colors.textPrimary} />
          <Text style={[styles.quickActionText, { color: colors.textPrimary }]}>主楼</Text>
        </Pressable>

        <Pressable
          disabled={!quickJumpActions.canStepTowardTop}
          onPress={() => handleSelectFloor(quickJumpActions.stepTowardTopFloor)}
          accessibilityRole="button"
          accessibilityLabel={`往前跳 ${QUICK_STEP_FLOORS} 楼`}
          style={({ pressed }) => [
            styles.quickActionBtn,
            {
              backgroundColor: colors.surface2,
              opacity: !quickJumpActions.canStepTowardTop ? 0.4 : pressed ? 0.72 : 1,
            },
          ]}
        >
          <Ionicons name="chevron-back" size={14} color={colors.textPrimary} />
          <Text style={[styles.quickActionText, { color: colors.textPrimary }]}>
            {quickJumpActions.stepTowardTopLabel}
          </Text>
        </Pressable>

        <Pressable
          disabled={!quickJumpActions.canStepTowardBottom}
          onPress={() => handleSelectFloor(quickJumpActions.stepTowardBottomFloor)}
          accessibilityRole="button"
          accessibilityLabel={`往后跳 ${QUICK_STEP_FLOORS} 楼`}
          style={({ pressed }) => [
            styles.quickActionBtn,
            {
              backgroundColor: colors.surface2,
              opacity: !quickJumpActions.canStepTowardBottom ? 0.4 : pressed ? 0.72 : 1,
            },
          ]}
        >
          <Text style={[styles.quickActionText, { color: colors.textPrimary }]}>
            {quickJumpActions.stepTowardBottomLabel}
          </Text>
          <Ionicons name="chevron-forward" size={14} color={colors.textPrimary} />
        </Pressable>

        <Pressable
          disabled={isJumping}
          onPress={() => handleSelectFloor(quickJumpActions.bottomFloor)}
          accessibilityRole="button"
          accessibilityLabel="跳到底部"
          style={({ pressed }) => [
            styles.quickActionBtn,
            {
              backgroundColor: colors.surface2,
              opacity: isJumping ? 0.45 : pressed ? 0.72 : 1,
            },
          ]}
        >
          <Text style={[styles.quickActionText, { color: colors.textPrimary }]}>底部</Text>
          <Ionicons name="play-skip-forward-outline" size={13} color={colors.textPrimary} />
        </Pressable>
      </View>

      <ScrollView
        style={styles.pageGridScroll}
        contentContainerStyle={styles.pageGrid}
        showsVerticalScrollIndicator={floorAnchors.length > 18}
        bounces={floorAnchors.length > 18}
      >
        {floorAnchors.map((floor, idx) => {
          const nextAnchor = floorAnchors[idx + 1] ?? totalFloors + 1;
          const isCurrent = currentFloor >= floor && currentFloor < nextAnchor;
          const isLoaded = isFloorLoaded(floor);
          return (
            <Pressable
              key={floor}
              disabled={isJumping}
              onPress={() => handleSelectFloor(floor)}
              accessibilityRole="button"
              accessibilityLabel={`跳到 #${floor} 楼`}
              accessibilityState={{ selected: isCurrent }}
              style={({ pressed }) => [
                styles.pageChip,
                {
                  backgroundColor: isCurrent ? colors.brand : colors.surface2,
                  borderColor: isCurrent
                    ? colors.brand
                    : isLoaded
                      ? 'transparent'
                      : colors.divider,
                  borderWidth: isCurrent || isLoaded ? 0 : StyleSheet.hairlineWidth,
                  opacity: isJumping ? 0.5 : pressed ? 0.72 : 1,
                },
              ]}
            >
              <Text
                style={[
                  styles.pageChipText,
                  {
                    color: isCurrent
                      ? '#FFFFFF'
                      : isLoaded
                        ? colors.textPrimary
                        : colors.textSecondary,
                  },
                ]}
              >
                {floor}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );

  return (
    <View pointerEvents="box-none" style={[StyleSheet.absoluteFill, styles.rootOverlay]}>
      <Pressable
        style={StyleSheet.absoluteFill}
        onPress={onClose}
        accessibilityRole="button"
        accessibilityLabel="关闭快速定位弹窗"
      />
      <View pointerEvents="box-none" style={[styles.cardWrap, { bottom: bottomOffset }]}>
        {useLiquidGlass ? (
          <GlassView
            glassEffectStyle="regular"
            isInteractive
            colorScheme={glassColorScheme}
            style={styles.glassCard}
          >
            {content}
          </GlassView>
        ) : (
          <View
            style={[
              styles.solidCard,
              {
                backgroundColor: colors.card,
                borderColor: colors.divider,
              },
            ]}
          >
            {content}
          </View>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  rootOverlay: {
    zIndex: 20,
  },
  cardWrap: {
    position: 'absolute',
    left: spacing.md,
    right: spacing.md,
    alignItems: 'center',
  },
  glassCard: {
    width: '100%',
    maxWidth: 344,
    borderRadius: 22,
    overflow: 'hidden',
  },
  solidCard: {
    width: '100%',
    maxWidth: 344,
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    shadowColor: '#000000',
    shadowOpacity: 0.16,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 6,
  },
  inner: {
    paddingHorizontal: 14,
    paddingTop: 12,
    paddingBottom: 14,
    gap: 10,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  titleGroup: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 6,
    flexShrink: 1,
  },
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  title: {
    fontSize: 14,
    fontWeight: '600',
  },
  subtitle: {
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  closeBtn: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelBtn: {
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  cancelText: {
    fontSize: 13,
    fontWeight: '600',
  },
  quickActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  quickActionBtn: {
    flex: 1,
    height: 34,
    borderRadius: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
  },
  quickActionText: {
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  pageGridScroll: {
    maxHeight: 136,
  },
  pageGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  pageChip: {
    minWidth: 50,
    height: 32,
    paddingHorizontal: 8,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pageChipText: {
    fontSize: 13,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
});
