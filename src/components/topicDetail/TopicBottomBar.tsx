import Ionicons from '@react-native-vector-icons/ionicons';
import { GlassContainer, GlassView } from 'expo-glass-effect';
import * as Haptics from 'expo-haptics';
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { useAnimatedKeyboard, useAnimatedStyle } from 'react-native-reanimated';

import { useAppTheme } from '@/theme/ThemeProvider';
import { spacing } from '@/theme/tokens';

interface TopicBottomBarProps {
  useLiquidGlass: boolean;
  glassColorScheme: 'dark' | 'light';
  bottomSafeInset: number;
  composerOpen: boolean;
  isCollected: boolean;
  isTopicThanked: boolean;
  isTogglingFavorite: boolean;
  isThankingTopic: boolean;
  expandedComposerContent: React.ReactNode;
  onOpenComposer: () => void;
  onToggleFavorite: () => void;
  onThankTopic: () => void;
}

export function TopicBottomBar({
  useLiquidGlass,
  glassColorScheme,
  bottomSafeInset,
  composerOpen,
  isCollected,
  isTopicThanked,
  isTogglingFavorite,
  isThankingTopic,
  expandedComposerContent,
  onOpenComposer,
  onToggleFavorite,
  onThankTopic,
}: TopicBottomBarProps) {
  const { colors } = useAppTheme();
  const keyboard = useAnimatedKeyboard();
  const composerAnimatedStyle = useAnimatedStyle(() => {
    const kbHeight = keyboard.height.value;
    const extraGap = Math.min(1, kbHeight / 24) * spacing.md;
    return {
      paddingBottom: Math.max(bottomSafeInset, kbHeight + extraGap),
    };
  }, [bottomSafeInset]);

  if (useLiquidGlass) {
    return (
      <Animated.View
        pointerEvents="box-none"
        style={[styles.glassComposerOverlay, composerAnimatedStyle]}
      >
        {composerOpen ? (
          <GlassView
            glassEffectStyle="regular"
            isInteractive
            colorScheme={glassColorScheme}
            style={styles.glassComposerCard}
          >
            {expandedComposerContent}
          </GlassView>
        ) : (
          <GlassContainer spacing={8} style={styles.glassIdleRow}>
            <GlassView
              glassEffectStyle="regular"
              isInteractive
              colorScheme={glassColorScheme}
              style={styles.glassCircleBtn}
            >
              <Pressable
                onPress={() => {
                  void Haptics.selectionAsync();
                  onOpenComposer();
                }}
                accessibilityRole="button"
                accessibilityLabel="回复"
                style={({ pressed }) => [styles.glassCirclePress, { opacity: pressed ? 0.72 : 1 }]}
              >
                <Ionicons name="chatbubble-outline" size={20} color={colors.textPrimary} />
              </Pressable>
            </GlassView>

            <GlassView
              glassEffectStyle="regular"
              isInteractive
              colorScheme={glassColorScheme}
              style={styles.glassActionsPill}
            >
              <Pressable
                hitSlop={6}
                disabled={isTogglingFavorite}
                onPress={onToggleFavorite}
                accessibilityRole="button"
                accessibilityLabel={isCollected ? '取消收藏' : '收藏'}
                style={({ pressed }) => [styles.glassActionItem, { opacity: pressed ? 0.65 : 1 }]}
              >
                <Ionicons
                  name={isCollected ? 'bookmark' : 'bookmark-outline'}
                  size={20}
                  color={isCollected ? colors.brand : colors.textPrimary}
                />
              </Pressable>
              <Pressable
                hitSlop={6}
                disabled={isTopicThanked || isThankingTopic}
                onPress={() => {
                  void Haptics.selectionAsync();
                  onThankTopic();
                }}
                accessibilityRole="button"
                accessibilityLabel={isTopicThanked ? '已感谢' : '感谢'}
                style={({ pressed }) => [
                  styles.glassActionItem,
                  { opacity: pressed && !isTopicThanked ? 0.65 : 1 },
                ]}
              >
                <Ionicons
                  name={isTopicThanked ? 'heart' : 'heart-outline'}
                  size={21}
                  color={isTopicThanked ? colors.brand : colors.textPrimary}
                />
              </Pressable>
            </GlassView>
          </GlassContainer>
        )}
      </Animated.View>
    );
  }

  return (
    <Animated.View
      style={[
        styles.composer,
        {
          backgroundColor: colors.card,
          borderTopColor: colors.divider,
        },
        composerAnimatedStyle,
      ]}
    >
      {composerOpen ? (
        <View style={[styles.solidComposerCard, { backgroundColor: colors.surface2 }]}>
          {expandedComposerContent}
        </View>
      ) : (
        <View style={styles.composerRow}>
          <View style={styles.solidIdleRow}>
            <Pressable
              hitSlop={6}
              onPress={() => {
                void Haptics.selectionAsync();
                onOpenComposer();
              }}
              accessibilityRole="button"
              accessibilityLabel="回复"
              style={({ pressed }) => [
                styles.bottomActionBtn,
                {
                  backgroundColor: colors.surface2,
                  opacity: pressed ? 0.72 : 1,
                },
              ]}
            >
              <Ionicons name="chatbubble-outline" size={20} color={colors.textPrimary} />
            </Pressable>
            <View style={styles.solidIdleRight}>
              <Pressable
                hitSlop={6}
                disabled={isTogglingFavorite}
                onPress={onToggleFavorite}
                accessibilityRole="button"
                accessibilityLabel={isCollected ? '取消收藏' : '收藏'}
                style={({ pressed }) => [styles.bottomActionBtn, { opacity: pressed ? 0.65 : 1 }]}
              >
                <Ionicons
                  name={isCollected ? 'bookmark' : 'bookmark-outline'}
                  size={21}
                  color={isCollected ? colors.brand : colors.textSecondary}
                />
              </Pressable>
              <Pressable
                hitSlop={6}
                disabled={isTopicThanked || isThankingTopic}
                onPress={() => {
                  void Haptics.selectionAsync();
                  onThankTopic();
                }}
                accessibilityRole="button"
                accessibilityLabel={isTopicThanked ? '已感谢' : '感谢'}
                style={({ pressed }) => [
                  styles.bottomActionBtn,
                  { opacity: pressed && !isTopicThanked ? 0.65 : 1 },
                ]}
              >
                <Ionicons
                  name={isTopicThanked ? 'heart' : 'heart-outline'}
                  size={22}
                  color={isTopicThanked ? colors.brand : colors.textSecondary}
                />
              </Pressable>
            </View>
          </View>
        </View>
      )}
    </Animated.View>
  );
}

interface JustPostedReplyBannerProps {
  banner: { replyId: number; floor?: number };
  bottomOffset: number;
  useLiquidGlass: boolean;
  glassColorScheme: 'dark' | 'light';
  onView: (replyId: number) => void;
  onDismiss: () => void;
}

export function JustPostedReplyBanner({
  banner,
  bottomOffset,
  useLiquidGlass,
  glassColorScheme,
  onView,
  onDismiss,
}: JustPostedReplyBannerProps) {
  const { colors } = useAppTheme();

  const content = (
    <>
      <Ionicons name="checkmark-circle" size={16} color={colors.brand} />
      <Text style={[styles.justPostedBannerLabel, { color: colors.textPrimary }]} numberOfLines={1}>
        {banner.floor ? `回复已发布 · #${banner.floor}` : '回复已发布'}
      </Text>
      <Pressable
        hitSlop={8}
        onPress={() => onView(banner.replyId)}
        accessibilityRole="button"
        accessibilityLabel="查看刚刚发布的回复"
        style={({ pressed }) => [styles.justPostedBannerViewBtn, pressed && { opacity: 0.65 }]}
      >
        <Text style={[styles.justPostedBannerViewText, { color: colors.brand }]}>查看</Text>
      </Pressable>
      <Pressable
        hitSlop={8}
        onPress={onDismiss}
        accessibilityRole="button"
        accessibilityLabel="关闭提示"
        style={({ pressed }) => [styles.justPostedBannerCloseBtn, pressed && { opacity: 0.65 }]}
      >
        <Ionicons name="close" size={15} color={colors.textSecondary} />
      </Pressable>
    </>
  );

  return (
    <View pointerEvents="box-none" style={[styles.justPostedBannerWrap, { bottom: bottomOffset }]}>
      {useLiquidGlass ? (
        <GlassView
          glassEffectStyle="regular"
          isInteractive
          colorScheme={glassColorScheme}
          style={styles.justPostedBannerGlass}
        >
          {content}
        </GlassView>
      ) : (
        <View
          style={[
            styles.justPostedBannerSolid,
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
  );
}

const styles = StyleSheet.create({
  composer: {
    flexDirection: 'column',
    gap: spacing.xs,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  composerRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: spacing.sm,
  },
  bottomActionBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
  glassComposerOverlay: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.xs,
  },
  glassComposerCard: {
    borderRadius: 22,
    paddingTop: 10,
    paddingBottom: 8,
    paddingHorizontal: 10,
    gap: 6,
    overflow: 'hidden',
  },
  solidComposerCard: {
    borderRadius: 18,
    paddingTop: 8,
    paddingBottom: 8,
    paddingHorizontal: 10,
    gap: 6,
  },
  glassIdleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    width: '100%',
  },
  solidIdleRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  solidIdleRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  glassActionsPill: {
    height: 44,
    borderRadius: 22,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 6,
    gap: 2,
    overflow: 'hidden',
  },
  glassActionItem: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
  glassCircleBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    overflow: 'hidden',
  },
  glassCirclePress: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  justPostedBannerWrap: {
    position: 'absolute',
    left: spacing.md,
    right: spacing.md,
    alignItems: 'center',
  },
  justPostedBannerGlass: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingLeft: 12,
    paddingRight: 10,
    paddingVertical: 8,
    borderRadius: 20,
    overflow: 'hidden',
  },
  justPostedBannerSolid: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingLeft: 12,
    paddingRight: 10,
    paddingVertical: 8,
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    shadowColor: '#000000',
    shadowOpacity: 0.12,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 4,
  },
  justPostedBannerLabel: {
    fontSize: 13,
    fontWeight: '500',
    flexShrink: 1,
  },
  justPostedBannerViewBtn: {
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  justPostedBannerViewText: {
    fontSize: 13,
    fontWeight: '600',
  },
  justPostedBannerCloseBtn: {
    padding: 2,
  },
});
