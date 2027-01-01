import Ionicons from '@react-native-vector-icons/ionicons';
import { GlassView } from 'expo-glass-effect';
import * as Haptics from '@/utils/haptics';
import React, {
  type ComponentRef,
  useCallback,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import { ActivityIndicator, Keyboard, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated from 'react-native-reanimated';

import type { Reply } from '@/api';
import {
  ReplyComposer,
  type ReplyComposerHandle,
  type ReplyComposerIntent,
} from '@/components/ReplyComposer';
import {
  ReplyPageJumpPopover,
  type ReplyQuickPaginationState,
} from '@/components/topicDetail/ReplyPageJumpPopover';
import {
  ReplyProgressScrubber,
  ReplyScrubPreviewBubble,
  triggerScrubStartHaptic,
  triggerScrubTickHaptic,
} from '@/components/topicDetail/ReplyProgressScrubber';
import { TopicActionsDial } from '@/components/topicDetail/TopicActionsDial';
import { useTopicBottomBarKeyboard } from '@/components/topicDetail/useTopicBottomBarKeyboard';
import { useAppTheme } from '@/theme/ThemeProvider';
import { spacing } from '@/theme/tokens';
import { clearReplyDraft, hasReplyDraft } from '@/utils/replyDraftStore';
import { SCRUB_TOP_PROGRESS_THRESHOLD } from '@/utils/replyPagination';

import { formatPendingRepliesMessage } from '@/utils/topicReplyRefresh';

export interface TopicBottomBarHandle {
  open: (intent: ReplyComposerIntent | null) => void;
  close: (options?: { clearDraft?: boolean }) => void;
  openPagePicker: () => void;
  closePagePicker: () => void;
  closeActionsMenu: () => void;
  tapScrubber: () => void;
  startScrub: (percent: number) => void;
  updateScrubPercent: (percent: number) => void;
  endScrub: (finalProgress: number, shouldCommit: boolean) => void;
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
  pagination?: ReplyQuickPaginationState | null;
  onScrubberTouchChange?: (active: boolean) => void;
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
  pagination,
  onScrubberTouchChange,
}: TopicBottomBarProps) {
  const { colors } = useAppTheme();
  const [prevTopicId, setPrevTopicId] = useState(topicId);
  const [composerOpen, setComposerOpen] = useState(false);
  const [composerSeed, setComposerSeed] = useState<ReplyComposerIntent | null>(null);
  const [pagePickerOpen, setPagePickerOpen] = useState(false);
  const [actionsMenuOpen, setActionsMenuOpen] = useState(false);
  const [scrubPreviewPercent, setScrubPreviewPercent] = useState<number | null>(null);
  const composerRef = useRef<ReplyComposerHandle>(null);
  const solidContainerRef = useRef<ComponentRef<typeof View>>(null);

  if (!Object.is(prevTopicId, topicId)) {
    setPrevTopicId(topicId);
    setComposerOpen(false);
    setComposerSeed(null);
    setPagePickerOpen(false);
    setActionsMenuOpen(false);
    setScrubPreviewPercent(null);
  }

  const handleCloseComposer = useCallback(() => {
    setComposerOpen(false);
    setComposerSeed(null);
    onComposerOpenChange?.(false);
    Keyboard.dismiss();
  }, [onComposerOpenChange]);

  const { glassKeyboardStyle, solidKeyboardStyle } = useTopicBottomBarKeyboard({
    bottomSafeInset,
    composerOpen,
    solidContainerRef,
  });

  const showBottomBar = !hideIdleBar || composerOpen;
  const showQuickPagination = Boolean(pagination && pagination.totalFloors > 1);
  const isPagePickerVisible = pagePickerOpen && showQuickPagination && !composerOpen;
  const isActionsMenuVisible = actionsMenuOpen && !composerOpen && showBottomBar;

  const handleToggleActionsMenu = useCallback(() => {
    void Haptics.selectionAsync();
    setPagePickerOpen(false);
    setActionsMenuOpen((prev) => !prev);
  }, []);

  const handleSelectFavorite = useCallback(() => {
    setActionsMenuOpen(false);
    onToggleFavorite();
  }, [onToggleFavorite]);

  const handleSelectThank = useCallback(() => {
    setActionsMenuOpen(false);
    void Haptics.selectionAsync();
    onThankTopic();
  }, [onThankTopic]);

  const handleScrubberTap = useCallback(() => {
    if (!pagination) return;
    void Haptics.selectionAsync();
    setActionsMenuOpen(false);
    if (pagination.jumpingTargetFloor !== null) {
      pagination.onCancelJump();
      return;
    }
    setPagePickerOpen((prev) => !prev);
  }, [pagination]);

  const handleScrubStart = useCallback((percent: number) => {
    setPagePickerOpen(false);
    setActionsMenuOpen(false);
    setScrubPreviewPercent(percent);
    triggerScrubStartHaptic();
  }, []);

  const handleScrubProgress = useCallback(
    (progress: number) => {
      pagination?.onLiveScrubProgress(progress);
    },
    [pagination],
  );

  const handleScrubPercentChange = useCallback((percent: number) => {
    setScrubPreviewPercent(percent);
    triggerScrubTickHaptic(percent);
  }, []);

  const handleScrubEnd = useCallback(
    (finalProgress: number, shouldCommit: boolean) => {
      setScrubPreviewPercent(null);
      if (shouldCommit && pagination) {
        if (finalProgress <= SCRUB_TOP_PROGRESS_THRESHOLD) {
          pagination.onJumpToTopicTop();
        } else {
          pagination.onCommitScrubProgress(finalProgress);
        }
      }
    },
    [pagination],
  );

  useImperativeHandle(
    ref,
    () => ({
      open: (intent) => {
        setPagePickerOpen(false);
        setActionsMenuOpen(false);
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
      close: (options) => {
        if (options?.clearDraft) {
          clearReplyDraft(topicId);
        }
        handleCloseComposer();
      },
      openPagePicker: () => {
        if (!composerOpen) {
          setActionsMenuOpen(false);
          setPagePickerOpen((prev) => !prev);
        }
      },
      closePagePicker: () => {
        setPagePickerOpen(false);
      },
      closeActionsMenu: () => {
        setActionsMenuOpen((prev) => (prev ? false : prev));
      },
      tapScrubber: () => {
        if (!composerOpen) {
          handleScrubberTap();
        }
      },
      startScrub: (percent) => {
        if (!composerOpen) {
          handleScrubStart(percent);
        }
      },
      updateScrubPercent: (percent) => {
        if (!composerOpen) {
          handleScrubPercentChange(percent);
        }
      },
      endScrub: (finalProgress, shouldCommit) => {
        handleScrubEnd(finalProgress, shouldCommit);
      },
    }),
    [
      composerOpen,
      handleCloseComposer,
      handleScrubEnd,
      handleScrubPercentChange,
      handleScrubStart,
      handleScrubberTap,
      onComposerOpenChange,
      topicId,
    ],
  );

  const hasDraft = !composerOpen && hasReplyDraft(topicId);

  const expandedComposerContent = composerOpen ? (
    <ReplyComposer
      key={topicId}
      ref={composerRef}
      topicId={topicId}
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
      {composerOpen ? (
        <Pressable
          style={[StyleSheet.absoluteFill, styles.composerBackdrop]}
          onPress={handleCloseComposer}
          accessibilityRole="button"
          accessibilityLabel="关闭回复输入框"
        />
      ) : null}

      {showBottomBar ? (
        useLiquidGlass ? (
          <Animated.View
            pointerEvents="box-none"
            style={[
              styles.glassComposerOverlay,
              (composerOpen || isActionsMenuVisible) && styles.composerRaised,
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
              <View pointerEvents="box-none" style={styles.glassIdleRow}>
                <TopicActionsDial
                  isOpen={isActionsMenuVisible}
                  useLiquidGlass
                  glassColorScheme={glassColorScheme}
                  isCollected={isCollected}
                  isTopicThanked={isTopicThanked}
                  isTogglingFavorite={isTogglingFavorite}
                  isThankingTopic={isThankingTopic}
                  onToggleOpen={handleToggleActionsMenu}
                  onToggleFavorite={handleSelectFavorite}
                  onThankTopic={handleSelectThank}
                />

                {showQuickPagination && pagination ? (
                  <ReplyProgressScrubber
                    pagination={pagination}
                    useLiquidGlass
                    glassColorScheme={glassColorScheme}
                    scrubPreviewPercent={scrubPreviewPercent}
                    onTap={handleScrubberTap}
                    onTouchActiveChange={onScrubberTouchChange}
                    onScrubStart={handleScrubStart}
                    onScrubProgress={handleScrubProgress}
                    onScrubPercentChange={handleScrubPercentChange}
                    onScrubEnd={handleScrubEnd}
                  />
                ) : null}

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
                    accessibilityLabel={hasDraft ? '继续编辑回复草稿' : '回复'}
                    style={({ pressed }) => [
                      styles.glassCirclePress,
                      { opacity: pressed ? 0.72 : 1 },
                    ]}
                  >
                    <Ionicons name="chatbubble-outline" size={20} color={colors.textPrimary} />
                    {hasDraft ? (
                      <View
                        pointerEvents="none"
                        style={[styles.draftBadgeDot, { backgroundColor: colors.brand }]}
                      />
                    ) : null}
                  </Pressable>
                </GlassView>
              </View>
            )}
          </Animated.View>
        ) : (
          <Animated.View
            ref={solidContainerRef}
            style={[
              styles.composer,
              (composerOpen || isActionsMenuVisible) && styles.composerRaised,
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
                  <TopicActionsDial
                    isOpen={isActionsMenuVisible}
                    useLiquidGlass={false}
                    glassColorScheme={glassColorScheme}
                    isCollected={isCollected}
                    isTopicThanked={isTopicThanked}
                    isTogglingFavorite={isTogglingFavorite}
                    isThankingTopic={isThankingTopic}
                    onToggleOpen={handleToggleActionsMenu}
                    onToggleFavorite={handleSelectFavorite}
                    onThankTopic={handleSelectThank}
                  />
                  {showQuickPagination && pagination ? (
                    <ReplyProgressScrubber
                      pagination={pagination}
                      useLiquidGlass={false}
                      glassColorScheme={glassColorScheme}
                      scrubPreviewPercent={scrubPreviewPercent}
                      onTap={handleScrubberTap}
                      onTouchActiveChange={onScrubberTouchChange}
                      onScrubStart={handleScrubStart}
                      onScrubProgress={handleScrubProgress}
                      onScrubPercentChange={handleScrubPercentChange}
                      onScrubEnd={handleScrubEnd}
                    />
                  ) : null}
                  <Pressable
                    hitSlop={6}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      onRequestOpenComposer();
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={hasDraft ? '继续编辑回复草稿' : '回复'}
                    style={({ pressed }) => [
                      styles.bottomActionBtn,
                      {
                        backgroundColor: colors.surface2,
                        opacity: pressed ? 0.72 : 1,
                      },
                    ]}
                  >
                    <Ionicons name="chatbubble-outline" size={20} color={colors.textPrimary} />
                    {hasDraft ? (
                      <View
                        pointerEvents="none"
                        style={[styles.draftBadgeDotSolid, { backgroundColor: colors.brand }]}
                      />
                    ) : null}
                  </Pressable>
                </View>
              </View>
            )}
          </Animated.View>
        )
      ) : null}

      {pagination && scrubPreviewPercent !== null && !composerOpen ? (
        <ReplyScrubPreviewBubble
          previewPercent={scrubPreviewPercent}
          isLoaded={
            scrubPreviewPercent <= 0
              ? true
              : scrubPreviewPercent / 100 <= pagination.loadedProgressFraction + 0.005
          }
          bottomOffset={bannerBottomOffset}
        />
      ) : pagination && isPagePickerVisible ? (
        <ReplyPageJumpPopover
          visible={isPagePickerVisible}
          bottomOffset={bannerBottomOffset}
          useLiquidGlass={useLiquidGlass}
          glassColorScheme={glassColorScheme}
          pagination={pagination}
          onClose={() => setPagePickerOpen(false)}
        />
      ) : justPostedBanner && !composerOpen ? (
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

export function LocatingReplyBanner({
  message,
  topOffset,
  useLiquidGlass,
  onCancel,
}: {
  message: string;
  topOffset: number;
  useLiquidGlass: boolean;
  onCancel: () => void;
}) {
  const { colors } = useAppTheme();

  const content = (
    <>
      <ActivityIndicator size="small" color={colors.brand} style={styles.locatingBannerSpinner} />
      <Text
        style={[styles.locatingBannerLabel, { color: colors.textPrimary }]}
        numberOfLines={1}
        accessibilityLiveRegion="polite"
      >
        {message}
      </Text>
      <View
        style={[
          styles.locatingBannerDivider,
          {
            backgroundColor: colors.isDark
              ? 'rgba(255, 255, 255, 0.18)'
              : 'rgba(0, 0, 0, 0.14)',
          },
        ]}
      />
      <Pressable
        hitSlop={8}
        onPress={onCancel}
        accessibilityRole="button"
        accessibilityLabel="取消定位目标楼层"
        style={({ pressed }) => [styles.locatingBannerCancelBtn, pressed && { opacity: 0.65 }]}
      >
        <Text style={[styles.locatingBannerCancelText, { color: colors.textSecondary }]}>取消</Text>
      </Pressable>
    </>
  );

  return (
    <View pointerEvents="box-none" style={[styles.locatingBannerWrap, { top: topOffset }]}>
      {useLiquidGlass ? (
        <View style={styles.locatingBannerShadow}>
          <GlassView
            glassEffectStyle="regular"
            isInteractive
            colorScheme={colors.isDark ? 'dark' : 'light'}
            tintColor={colors.isDark ? 'rgba(255, 255, 255, 0.06)' : 'rgba(248, 249, 251, 0.68)'}
            style={[
              styles.locatingBannerGlass,
              {
                borderColor: colors.isDark
                  ? 'rgba(255, 255, 255, 0.12)'
                  : 'rgba(0, 0, 0, 0.07)',
              },
            ]}
          >
            {content}
          </GlassView>
        </View>
      ) : (
        <View
          style={[
            styles.locatingBannerSolid,
            {
              backgroundColor: colors.isDark
                ? 'rgba(44, 44, 48, 0.95)'
                : 'rgba(248, 249, 251, 0.96)',
              borderColor: colors.isDark
                ? 'rgba(255, 255, 255, 0.12)'
                : 'rgba(0, 0, 0, 0.08)',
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
  composerBackdrop: {
    zIndex: 15,
  },
  composerRaised: {
    zIndex: 20,
  },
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
  draftBadgeDot: {
    position: 'absolute',
    top: 9,
    right: 9,
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  draftBadgeDotSolid: {
    position: 'absolute',
    top: 7,
    right: 7,
    width: 7,
    height: 7,
    borderRadius: 3.5,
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
  locatingBannerWrap: {
    position: 'absolute',
    left: spacing.md,
    right: spacing.md,
    alignItems: 'center',
    zIndex: 21,
  },
  locatingBannerShadow: {
    borderRadius: 22,
    shadowColor: '#000000',
    shadowOpacity: 0.12,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
  },
  locatingBannerGlass: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingLeft: 14,
    paddingRight: 12,
    paddingVertical: 9,
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  locatingBannerSolid: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingLeft: 14,
    paddingRight: 12,
    paddingVertical: 9,
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    shadowColor: '#000000',
    shadowOpacity: 0.12,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
    elevation: 4,
  },
  locatingBannerLabel: {
    fontSize: 13,
    fontWeight: '600',
    flexShrink: 1,
  },
  locatingBannerDivider: {
    width: StyleSheet.hairlineWidth,
    height: 14,
  },
  locatingBannerSpinner: {
    transform: [{ scale: 0.85 }],
  },
  locatingBannerCancelBtn: {
    paddingHorizontal: 4,
    paddingVertical: 2,
  },
  locatingBannerCancelText: {
    fontSize: 13,
    fontWeight: '500',
  },
});
