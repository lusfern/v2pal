import Ionicons from '@react-native-vector-icons/ionicons';
import { GlassContainer, GlassView } from 'expo-glass-effect';
import * as Haptics from 'expo-haptics';
import React, { useCallback, useImperativeHandle, useRef, useState } from 'react';
import { Keyboard, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { useAnimatedKeyboard, useAnimatedStyle } from 'react-native-reanimated';

import type { Reply } from '@/api';
import {
  ReplyComposer,
  type ReplyComposerHandle,
  type ReplyComposerIntent,
} from '@/components/ReplyComposer';
import { useAppTheme } from '@/theme/ThemeProvider';
import { spacing } from '@/theme/tokens';

import { formatPendingRepliesMessage } from '@/utils/topicReplyRefresh';

export interface TopicBottomBarHandle {
  open: (intent: ReplyComposerIntent | null) => void;
  close: () => void;
}

interface TopicBottomBarProps {
  ref?: React.Ref<TopicBottomBarHandle>;
  topicId: number;
  useLiquidGlass: boolean;
  glassColorScheme: 'dark' | 'light';
  bottomSafeInset: number;
  hideIdleBar?: boolean;
  isCollected: boolean;
  isTopicThanked: boolean;
  isTogglingFavorite: boolean;
  isThankingTopic: boolean;
  replies?: readonly Reply[];
  opUsername?: string;
  hasMoreReplies: boolean;
  isLoadingMoreReplies: boolean;
  onLoadMoreReplies: () => void;
  isSubmittingReply: boolean;
  justPostedBanner: { replyId: number; floor?: number } | null;
  pendingRepliesCount?: number;
  bannerBottomOffset: number;
  onViewJustPostedReply: (replyId: number) => void;
  onDismissJustPostedBanner: () => void;
  onApplyPendingReplies?: () => void;
  onDismissPendingReplies?: () => void;
  onRequestOpenComposer: () => void;
  onSubmitReply: (payload: string, parentReplyId?: number) => void;
  onComposerOpenChange?: (open: boolean) => void;
  onToggleFavorite: () => void;
  onThankTopic: () => void;
}

export function TopicBottomBar({
  ref,
  topicId,
  useLiquidGlass,
  glassColorScheme,
  bottomSafeInset,
  hideIdleBar = false,
  isCollected,
  isTopicThanked,
  isTogglingFavorite,
  isThankingTopic,
  replies,
  opUsername,
  hasMoreReplies,
  isLoadingMoreReplies,
  onLoadMoreReplies,
  isSubmittingReply,
  justPostedBanner,
  pendingRepliesCount = 0,
  bannerBottomOffset,
  onViewJustPostedReply,
  onDismissJustPostedBanner,
  onApplyPendingReplies,
  onDismissPendingReplies,
  onRequestOpenComposer,
  onSubmitReply,
  onComposerOpenChange,
  onToggleFavorite,
  onThankTopic,
}: TopicBottomBarProps) {
  const { colors } = useAppTheme();
  const [prevTopicId, setPrevTopicId] = useState(topicId);
  const [composerOpen, setComposerOpen] = useState(false);
  const [composerSeed, setComposerSeed] = useState<ReplyComposerIntent | null>(null);
  const composerRef = useRef<ReplyComposerHandle>(null);

  if (!Object.is(prevTopicId, topicId)) {
    setPrevTopicId(topicId);
    setComposerOpen(false);
    setComposerSeed(null);
  }

  const handleCloseComposer = useCallback(() => {
    setComposerOpen(false);
    setComposerSeed(null);
    onComposerOpenChange?.(false);
    Keyboard.dismiss();
  }, [onComposerOpenChange]);

  useImperativeHandle(
    ref,
    () => ({
      open: (intent) => {
        const composer = composerRef.current;
        if (composer) {
          if (intent) {
            composer.apply(intent);
          } else {
            composer.focus();
          }
          return;
        }
        setComposerSeed(intent);
        setComposerOpen(true);
        onComposerOpenChange?.(true);
      },
      close: handleCloseComposer,
    }),
    [handleCloseComposer, onComposerOpenChange],
  );

  const keyboard = useAnimatedKeyboard();
  const glassKeyboardStyle = useAnimatedStyle(() => {
    const kbHeight = keyboard.height.value;
    const extraGap = Math.min(1, kbHeight / 24) * spacing.md;
    const lift = Math.max(0, kbHeight + extraGap - bottomSafeInset);
    return {
      transform: [{ translateY: -lift }],
    };
  });
  const solidKeyboardStyle = useAnimatedStyle(() => {
    const kbHeight = keyboard.height.value;
    const extraGap = Math.min(1, kbHeight / 24) * spacing.md;
    return {
      paddingBottom: Math.max(bottomSafeInset, kbHeight + extraGap),
    };
  });

  const showBottomBar = !hideIdleBar || composerOpen;
  const expandedComposerContent = composerOpen ? (
    <ReplyComposer
      ref={composerRef}
      initialIntent={composerSeed}
      replies={replies}
      opUsername={opUsername}
      hasMoreReplies={hasMoreReplies}
      isLoadingMoreReplies={isLoadingMoreReplies}
      onLoadMoreReplies={onLoadMoreReplies}
      isSubmitting={isSubmittingReply}
      onClose={handleCloseComposer}
      onSubmit={onSubmitReply}
    />
  ) : null;

  return (
    <>
      {showBottomBar ? (
        useLiquidGlass ? (
          <Animated.View
            pointerEvents="box-none"
            style={[
              styles.glassComposerOverlay,
              { paddingBottom: bottomSafeInset },
              glassKeyboardStyle,
            ]}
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
                      onRequestOpenComposer();
                    }}
                    accessibilityRole="button"
                    accessibilityLabel="回复"
                    style={({ pressed }) => [
                      styles.glassCirclePress,
                      { opacity: pressed ? 0.72 : 1 },
                    ]}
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
                    style={({ pressed }) => [
                      styles.glassActionItem,
                      { opacity: pressed ? 0.65 : 1 },
                    ]}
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
        ) : (
          <Animated.View
            style={[
              styles.composer,
              {
                backgroundColor: colors.card,
                borderTopColor: colors.divider,
              },
              solidKeyboardStyle,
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
                      onRequestOpenComposer();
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
                      style={({ pressed }) => [
                        styles.bottomActionBtn,
                        { opacity: pressed ? 0.65 : 1 },
                      ]}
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
        )
      ) : null}

      {justPostedBanner && !composerOpen ? (
        <JustPostedReplyBanner
          banner={justPostedBanner}
          bottomOffset={bannerBottomOffset}
          useLiquidGlass={useLiquidGlass}
          glassColorScheme={glassColorScheme}
          onView={onViewJustPostedReply}
          onDismiss={onDismissJustPostedBanner}
        />
      ) : pendingRepliesCount > 0 && !composerOpen && onApplyPendingReplies && onDismissPendingReplies ? (
        <PendingRepliesBanner
          count={pendingRepliesCount}
          bottomOffset={bannerBottomOffset}
          useLiquidGlass={useLiquidGlass}
          glassColorScheme={glassColorScheme}
          onApply={onApplyPendingReplies}
          onDismiss={onDismissPendingReplies}
        />
      ) : null}
    </>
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

interface PendingRepliesBannerProps {
  count: number;
  bottomOffset: number;
  useLiquidGlass: boolean;
  glassColorScheme: 'dark' | 'light';
  onApply: () => void;
  onDismiss: () => void;
}

function PendingRepliesBanner({
  count,
  bottomOffset,
  useLiquidGlass,
  glassColorScheme,
  onApply,
  onDismiss,
}: PendingRepliesBannerProps) {
  const { colors } = useAppTheme();
  const message = formatPendingRepliesMessage(count);

  const content = (
    <>
      <Pressable
        hitSlop={6}
        onPress={onApply}
        accessibilityRole="button"
        accessibilityLabel={`${message}，点击查看`}
        style={({ pressed }) => [styles.pendingRepliesMainBtn, pressed && { opacity: 0.72 }]}
      >
        <Ionicons name="arrow-down-circle" size={16} color={colors.brand} />
        <Text style={[styles.justPostedBannerLabel, { color: colors.textPrimary }]} numberOfLines={1}>
          {message}
        </Text>
        <Text style={[styles.justPostedBannerViewText, { color: colors.brand }]}>查看</Text>
      </Pressable>
      <View style={[styles.pendingRepliesDivider, { backgroundColor: colors.divider }]} />
      <Pressable
        hitSlop={8}
        onPress={onDismiss}
        accessibilityRole="button"
        accessibilityLabel="忽略新回复提示"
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
  pendingRepliesMainBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 1,
  },
  pendingRepliesDivider: {
    width: StyleSheet.hairlineWidth,
    height: 14,
  },
});
