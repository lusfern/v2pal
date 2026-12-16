import Ionicons from '@react-native-vector-icons/ionicons';
import { LegendList, type LegendListRef } from '@legendapp/list/react-native';
import * as Clipboard from 'expo-clipboard';
import { GlassContainer, GlassView, isLiquidGlassAvailable } from 'expo-glass-effect';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { router, Stack } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Keyboard,
  Platform,
  Pressable,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedKeyboard,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  ENABLE_IMAGE_UPLOAD,
  useCreateReply,
  useCurrentMember,
  useThankReply,
  useThankTopic,
  useToggleFavoriteTopic,
  useTopicActionState,
  useTopicDetail,
  useTopicReplies,
  useUpdateWebReplyThreadStyle,
  useWebReplyThreadStyle,
  type Reply,
  type ReplyChipRef,
  type ReplyPreviewData,
  type ReplyThreadStyle,
} from '@/api';
import { Base64EncodeModal } from '@/components/Base64EncodeModal';
import { EmptyState } from '@/components/EmptyState';
import { HeaderToolbar, ToolbarActionButton } from '@/components/HeaderToolbar';
import { ListFooter } from '@/components/ListFooter';
import { ProBadge } from '@/components/ProBadge';
import { ReplyItem } from '@/components/ReplyItem';
import { ReplyListSkeleton } from '@/components/ReplyListSkeleton';
import { ReplyPreviewModal } from '@/components/ReplyPreviewModal';
import { ReplyStyleMenuButton } from '@/components/ReplyStyleMenuButton';
import { RichContent } from '@/components/RichContent';
import { SafeScreen } from '@/components/SafeScreen';
import { TopicHeaderBackdrop } from '@/components/TopicHeaderBackdrop';
import { createHeaderTitleModeStore, TopicHeaderTitle } from '@/components/TopicHeaderTitle';
import { UploadedImageStrip } from '@/components/UploadedImageStrip';
import { useDuo } from '@/hooks/useDuo';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import {
  composeContentWithAttachments,
  type TextSelection,
  type UploadedImageItem,
  useImgurImageUpload,
} from '@/hooks/useImgurImageUpload';
import { useTopicMenu } from '@/hooks/useTopicMenu';
import { useAuth } from '@/store/AuthProvider';
import { useBrowsingHistoryActions } from '@/store/BrowsingHistoryProvider';
import { useModeration } from '@/store/ModerationProvider';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing } from '@/theme/tokens';
import { openExternalUrl } from '@/utils/externalLink';
import { formatRelativeTime } from '@/utils/format';
import {
  type ActionOption,
  promptEulaConsent,
  promptSubmitModerationReport,
  showActionMenu,
  showReportReasonSheet,
} from '@/utils/moderationActions';
import { toastError, toastInfo, toastSuccess } from '@/utils/toast';
import { buildReplyLinesLayout } from '@/utils/replyLinesLayout';
import { buildReplyQuotesMap, type QuotedReply } from '@/utils/replyQuotes';
import { buildNestedGroupsLayout, getReplyThreadStyleMeta } from '@/utils/replyThreadMeta';
import {
  buildReplyTreeRows,
  findAncestorsToUnfold,
  type ReplyTreeRow,
} from '@/utils/replyTreeLayout';

const HEADER_HIDE_OFFSET = 36;
const HEADER_SHOW_TOP_OFFSET = 24;
const HEADER_HIDE_DELTA = 12;
const HEADER_SHOW_DELTA = 16;
const HEADER_FADE_DURATION_MS = 200;
const IOS_NAV_BAR_ESTIMATED_HEIGHT = 44;
const DEFAULT_TOPIC_TITLE_BOTTOM_OFFSET = 96;
const HEADER_TITLE_SWITCH_HYSTERESIS = 16;
const HEADER_BACKDROP_SHOW_OFFSET = 16;
const HEADER_BACKDROP_HIDE_OFFSET = 8;
const HEADER_BACKDROP_FEATHER_TAIL = 36;

function countReplyMentions(text: string): number {
  return new Set((text.match(/@[\w-]+/g) || []).map((at) => at.toLowerCase())).size;
}

export interface TopicDetailContentProps {
  topicId: number;
  initialReplyId?: number;
  initialReplyPage?: number;
  /** Render inside a split pane (no Stack.Screen / outer SafeScreen). */
  embedded?: boolean;
  /** Optional back handler when drilled down inside an embedded split pane (e.g. Nodes -> Node -> Topic). */
  onEmbeddedBack?: () => void;
  embeddedBackLabel?: string;
  /** Hiding the button must not disable dismissal after blocking a topic. */
  showEmbeddedBack?: boolean;
  embeddedSinglePane?: boolean;
}

export function TopicDetailContent({
  topicId,
  initialReplyId,
  initialReplyPage,
  embedded = false,
  onEmbeddedBack,
  embeddedBackLabel,
  showEmbeddedBack = true,
  embeddedSinglePane = false,
}: TopicDetailContentProps) {
  const { colors, typography, replyQuoteMode, setReplyQuoteMode } = useAppTheme();
  const { hasWebSession, webSession } = useAuth();
  const { recordTopicView } = useBrowsingHistoryActions();
  const {
    eulaAccepted,
    acceptEula,
    isTopicHidden,
    isUserBlocked,
    isReplyHidden,
    blockUser,
    hideTopic,
    hideReply,
  } = useModeration();
  const { isDuo } = useDuo();
  const { showTopicMenu, topicMenu } = useTopicMenu();
  const insets = useSafeAreaInsets();

  const handleLeaveTopic = useCallback(() => {
    if (embedded) {
      onEmbeddedBack?.();
      return;
    }
    if (router.canGoBack()) {
      router.back();
    }
  }, [embedded, onEmbeddedBack]);
  const useLiquidGlass = Platform.OS === 'ios' && isLiquidGlassAvailable();
  const useFrostedIosHeader = !embedded && Platform.OS === 'ios';
  const shouldAutoHideHeaderTitle = useFrostedIosHeader;
  const glassColorScheme = colors.isDark ? 'dark' : 'light';
  const headerTitleVisibility = useSharedValue(1);
  const headerBackdropVisibility = useSharedValue(0);
  const [headerTitleModeStore] = useState(createHeaderTitleModeStore);
  const isHeaderTitleHiddenRef = useRef(false);
  const isScrolledPastTopRef = useRef(false);
  const isHeaderBackdropVisibleRef = useRef(false);
  const topicTitleBottomYRef = useRef<number | null>(null);
  const hasTopicTitleRef = useRef(false);
  const restScrollOffsetYRef = useRef<number | null>(null);
  const lastScrollYRef = useRef<number | null>(null);
  const scrollDeltaRef = useRef(0);

  const [prevTopicId, setPrevTopicId] = useState(topicId);
  const [replyText, setReplyText] = useState('');
  const [replyImages, setReplyImages] = useState<UploadedImageItem[]>([]);
  const [composerOpen, setComposerOpen] = useState(false);
  const [encodeModalOpen, setEncodeModalOpen] = useState(false);
  const [highlightedReplyId, setHighlightedReplyId] = useState<number | null>(null);
  const [justPostedReplies, setJustPostedReplies] = useState<Reply[]>([]);
  const [justPostedBanner, setJustPostedBanner] = useState<{
    replyId: number;
    floor?: number;
  } | null>(null);
  const [collapsedTreeIds, setCollapsedTreeIds] = useState<Set<number>>(() => new Set());
  const [pinnedLine, setPinnedLine] = useState<{
    convId: number;
    rowIndex: number;
    parentRowIndex?: number;
  } | null>(null);
  const [previewChipTarget, setPreviewChipTarget] = useState<{
    replyId: number;
    page?: number;
    floor?: number;
  } | null>(null);
  const [replyParent, setReplyParent] = useState<{
    id: number;
    username: string;
    floor?: number;
    text: string;
  } | null>(null);
  const [replySeveralCount, setReplySeveralCount] = useState(0);

  if (prevTopicId !== topicId) {
    setPrevTopicId(topicId);
    setReplyText('');
    setReplyImages([]);
    setComposerOpen(false);
    setHighlightedReplyId(null);
    setJustPostedReplies([]);
    setJustPostedBanner(null);
    setCollapsedTreeIds(new Set());
    setPinnedLine(null);
    setPreviewChipTarget(null);
    setReplyParent(null);
    setReplySeveralCount(0);
  }
  const inputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const listRef = useRef<LegendListRef>(null);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bannerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingScrollReplyIdRef = useRef<number | null>(null);
  const pendingInitialReplyRef = useRef<{ replyId: number; page?: number } | null>(
    initialReplyId ? { replyId: initialReplyId, page: initialReplyPage } : null,
  );
  const initialScrollRafRef = useRef<number | null>(null);
  const submittingReplyRef = useRef(false);
  const recordedTopicIdRef = useRef<number | null>(null);
  const replySelectionRef = useRef<TextSelection | null>(null);

  const handleReplyImageUploaded = useCallback((image: UploadedImageItem) => {
    setReplyImages((prev) =>
      prev.some((item) => item.url === image.url) ? prev : [...prev, image],
    );
    setTimeout(() => inputRef.current?.focus(), 60);
  }, []);

  const handleRemoveReplyImage = useCallback((id: string) => {
    setReplyImages((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const hasReplyPayload = Boolean(replyText.trim() || replyImages.length > 0);
  const existingReplyImageUrls = useMemo(() => replyImages.map((item) => item.url), [replyImages]);

  const { isUploading: isUploadingImage, pickAndUpload: pickAndUploadImage } = useImgurImageUpload({
    onUploaded: handleReplyImageUploaded,
    existingUrls: existingReplyImageUrls,
  });

  useEffect(() => {
    pendingScrollReplyIdRef.current = null;
    if (initialScrollRafRef.current !== null) {
      cancelAnimationFrame(initialScrollRafRef.current);
      initialScrollRafRef.current = null;
    }
    if (highlightTimerRef.current) {
      clearTimeout(highlightTimerRef.current);
      highlightTimerRef.current = null;
    }
    if (bannerTimerRef.current) {
      clearTimeout(bannerTimerRef.current);
      bannerTimerRef.current = null;
    }
    listRef.current?.scrollToOffset({ offset: 0, animated: false });
  }, [topicId]);

  useEffect(() => {
    pendingInitialReplyRef.current = initialReplyId
      ? { replyId: initialReplyId, page: initialReplyPage }
      : null;
  }, [topicId, initialReplyId, initialReplyPage]);

  useEffect(() => {
    return () => {
      if (initialScrollRafRef.current !== null) {
        cancelAnimationFrame(initialScrollRafRef.current);
      }
      if (highlightTimerRef.current) {
        clearTimeout(highlightTimerRef.current);
      }
      if (bannerTimerRef.current) {
        clearTimeout(bannerTimerRef.current);
      }
    };
  }, []);

  const keyboard = useAnimatedKeyboard();
  const bottomSafeInset = Math.max(insets.bottom, spacing.sm);
  const composerAnimatedStyle = useAnimatedStyle(() => {
    const kbHeight = keyboard.height.value;
    const extraGap = Math.min(1, kbHeight / 24) * spacing.md;
    return {
      paddingBottom: Math.max(bottomSafeInset, kbHeight + extraGap),
    };
  }, [bottomSafeInset]);

  const {
    data: topic,
    isLoading: isLoadingTopic,
    isPlaceholderData: isTopicPreview,
    isPaused: isTopicPaused,
    error: topicError,
    refetch: refetchTopic,
  } = useTopicDetail(topicId);

  const {
    data: repliesData,
    isPending: isPendingReplies,
    isLoading: isLoadingReplies,
    isRefetching: isRefetchingReplies,
    isFetchingNextPage,
    hasNextPage,
    error: repliesError,
    refetch: refetchReplies,
    fetchNextPage,
  } = useTopicReplies(topicId);

  const showRepliesSkeleton =
    (topicId > 0 && (isPendingReplies || isLoadingReplies)) || isRefetchingReplies;
  const initialReplySkeletonCount =
    topic?.replies && topic.replies > 0 ? Math.min(5, Math.max(2, topic.replies)) : 3;

  const createReplyMutation = useCreateReply(topicId);
  const { data: currentMember } = useCurrentMember();
  const { data: actionState, refetch: refetchActionState } = useTopicActionState(topicId);
  const { data: webThreadStylePref } = useWebReplyThreadStyle();
  const updateWebThreadStyleMutation = useUpdateWebReplyThreadStyle();
  const toggleFavoriteMutation = useToggleFavoriteTopic(topicId);
  const thankTopicMutation = useThankTopic(topicId);
  const thankReplyMutation = useThankReply(topicId);

  const { refreshControl } = usePullToRefresh({
    onRefresh: async () => {
      const tasks: Promise<unknown>[] = [refetchTopic(), refetchReplies()];
      if (hasWebSession) {
        tasks.push(refetchActionState());
      }
      await Promise.allSettled(tasks);
    },
  });

  const isHiddenTopic = topicId > 0 && isTopicHidden(topicId);
  const isAuthorBlocked = Boolean(
    (topic?.member?.username || topic?.member?.id) &&
    isUserBlocked(topic?.member?.username, topic?.member?.id),
  );
  const isTopicModerated = isHiddenTopic || isAuthorBlocked;

  useEffect(() => {
    if (isTopicPreview || !topic || topic.id !== topicId || isTopicModerated) return;
    if (recordedTopicIdRef.current === topic.id) return;
    recordedTopicIdRef.current = topic.id;
    recordTopicView(topic);
  }, [topic, topicId, isTopicPreview, isTopicModerated, recordTopicView]);

  const supplements =
    (actionState?.supplements?.length ?? 0) > (topic?.supplements?.length ?? 0)
      ? actionState?.supplements
      : topic?.supplements?.length
        ? topic.supplements
        : actionState?.supplements;
  const currentUsername = webSession?.username || currentMember?.username;
  const isSelfAuthor = Boolean(
    topic?.member?.username &&
    currentUsername &&
    topic.member.username.toLowerCase() === currentUsername.toLowerCase(),
  );
  const isCollected = Boolean(actionState?.isCollected);
  const isTopicThanked = Boolean(actionState?.isThanked);
  const thankedReplySet = useMemo(
    () => new Set(actionState?.thankedReplyIds ?? []),
    [actionState?.thankedReplyIds],
  );

  const replies = useMemo<Reply[]>(() => {
    const raw = repliesData?.pages.flatMap((p) => p.items) ?? [];
    const seen = new Set<number>();
    const deduped: Reply[] = [];
    for (const item of raw) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      deduped.push(item.floor !== undefined ? item : { ...item, floor: deduped.length + 1 });
    }
    return deduped.filter(
      (item) => !isReplyHidden(item.id) && !isUserBlocked(item.member.username, item.member.id),
    );
  }, [repliesData, isReplyHidden, isUserBlocked]);

  const loadedReplyIdSet = useMemo(() => {
    const ids = new Set<number>();
    for (const page of repliesData?.pages ?? []) {
      for (const item of page.items) {
        ids.add(item.id);
      }
    }
    return ids;
  }, [repliesData]);

  const visibleJustPostedReplies = useMemo(
    () =>
      justPostedReplies.filter((item) => !loadedReplyIdSet.has(item.id) && !isReplyHidden(item.id)),
    [justPostedReplies, loadedReplyIdSet, isReplyHidden],
  );

  const firstRepliesPage = repliesData?.pages[0];
  const pageThreadStyle =
    firstRepliesPage?.source === 'web' ? firstRepliesPage.replyThreadStyle : undefined;
  const isWebThreaded = pageThreadStyle !== undefined;
  const activeWebThreadStyle: ReplyThreadStyle = pageThreadStyle ?? webThreadStylePref ?? 'off';

  const syncHeaderBackdropVisibility = useCallback(() => {
    const shouldShow =
      useFrostedIosHeader && !isHeaderTitleHiddenRef.current && isScrolledPastTopRef.current;
    if (isHeaderBackdropVisibleRef.current === shouldShow) return;
    isHeaderBackdropVisibleRef.current = shouldShow;
    headerBackdropVisibility.set(
      withTiming(shouldShow ? 1 : 0, {
        duration: HEADER_FADE_DURATION_MS,
        easing: Easing.out(Easing.cubic),
      }),
    );
  }, [headerBackdropVisibility, useFrostedIosHeader]);

  const setHeaderTitleHidden = useCallback(
    (hidden: boolean) => {
      const nextHidden = shouldAutoHideHeaderTitle ? hidden : false;
      if (isHeaderTitleHiddenRef.current !== nextHidden) {
        isHeaderTitleHiddenRef.current = nextHidden;
        headerTitleVisibility.set(
          withTiming(nextHidden ? 0 : 1, {
            duration: HEADER_FADE_DURATION_MS,
            easing: Easing.out(Easing.cubic),
          }),
        );
      }
      syncHeaderBackdropVisibility();
    },
    [headerTitleVisibility, shouldAutoHideHeaderTitle, syncHeaderBackdropVisibility],
  );

  useEffect(() => {
    hasTopicTitleRef.current = Boolean(topic?.title?.trim());
    if (!hasTopicTitleRef.current) {
      headerTitleModeStore.setShowTopicTitle(false);
    }
  }, [topic?.title, headerTitleModeStore]);

  useEffect(() => {
    isHeaderTitleHiddenRef.current = false;
    isScrolledPastTopRef.current = false;
    isHeaderBackdropVisibleRef.current = false;
    topicTitleBottomYRef.current = null;
    restScrollOffsetYRef.current = null;
    lastScrollYRef.current = null;
    scrollDeltaRef.current = 0;
    headerTitleModeStore.setShowTopicTitle(false);
    cancelAnimation(headerTitleVisibility);
    cancelAnimation(headerBackdropVisibility);
    headerTitleVisibility.set(1);
    headerBackdropVisibility.set(0);
    return () => {
      cancelAnimation(headerTitleVisibility);
      cancelAnimation(headerBackdropVisibility);
    };
  }, [
    topicId,
    pageThreadStyle,
    embedded,
    headerTitleVisibility,
    headerBackdropVisibility,
    headerTitleModeStore,
  ]);

  const handleTopicTitleLayout = useCallback(
    (event: LayoutChangeEvent) => {
      if (embedded) return;
      const { y, height } = event.nativeEvent.layout;
      if (height > 0) {
        topicTitleBottomYRef.current = y + height;
      }
    },
    [embedded],
  );

  const handleTopicScrollBeginDrag = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      if (embedded) return;
      const y = event.nativeEvent.contentOffset.y;
      const expectedRestY = useFrostedIosHeader ? -(insets.top + IOS_NAV_BAR_ESTIMATED_HEIGHT) : 0;
      if (restScrollOffsetYRef.current === null && Math.abs(y - expectedRestY) <= 28) {
        restScrollOffsetYRef.current = y;
      }
      lastScrollYRef.current = y;
      scrollDeltaRef.current = 0;
    },
    [embedded, insets.top, useFrostedIosHeader],
  );

  const handleTopicScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      if (embedded) return;
      const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
      const y = contentOffset.y;
      const expectedRestY = useFrostedIosHeader ? -(insets.top + IOS_NAV_BAR_ESTIMATED_HEIGHT) : 0;
      const restY = restScrollOffsetYRef.current ?? expectedRestY;
      const topInset = Math.max(0, -restY);
      const scrolledY = y - restY;

      // Short topic that doesn't meaningfully scroll: never hide header title.
      if (contentSize.height + topInset <= layoutMeasurement.height + 24) {
        isScrolledPastTopRef.current = false;
        headerTitleModeStore.setShowTopicTitle(false);
        setHeaderTitleHidden(false);
        syncHeaderBackdropVisibility();
        lastScrollYRef.current = y;
        scrollDeltaRef.current = 0;
        return;
      }

      if (scrolledY <= HEADER_BACKDROP_HIDE_OFFSET) {
        isScrolledPastTopRef.current = false;
      } else if (scrolledY >= HEADER_BACKDROP_SHOW_OFFSET) {
        isScrolledPastTopRef.current = true;
      }
      syncHeaderBackdropVisibility();

      const titleSwitchOffset = Math.max(
        HEADER_HIDE_OFFSET,
        topicTitleBottomYRef.current ?? DEFAULT_TOPIC_TITLE_BOTTOM_OFFSET,
      );
      if (
        !hasTopicTitleRef.current ||
        scrolledY <= titleSwitchOffset - HEADER_TITLE_SWITCH_HYSTERESIS
      ) {
        headerTitleModeStore.setShowTopicTitle(false);
      } else if (scrolledY >= titleSwitchOffset) {
        headerTitleModeStore.setShowTopicTitle(true);
      }

      // Near top or pulling to refresh: always show header title.
      if (scrolledY <= HEADER_SHOW_TOP_OFFSET) {
        headerTitleModeStore.setShowTopicTitle(false);
        setHeaderTitleHidden(false);
        syncHeaderBackdropVisibility();
        lastScrollYRef.current = y;
        scrollDeltaRef.current = 0;
        return;
      }

      if (!shouldAutoHideHeaderTitle) {
        lastScrollYRef.current = y;
        scrollDeltaRef.current = 0;
        return;
      }

      const prevY = lastScrollYRef.current;
      lastScrollYRef.current = y;
      if (prevY === null) return;

      const dy = y - prevY;
      if (Math.abs(dy) < 0.5) return;

      // Ignore upward bounce while overscrolled past the bottom edge.
      const maxRestingOffsetY = Math.max(
        restY,
        contentSize.height - layoutMeasurement.height + insets.bottom,
      );
      if (dy < 0 && y > maxRestingOffsetY) {
        scrollDeltaRef.current = 0;
        return;
      }

      // Accumulate contiguous movement in the current direction.
      if ((dy > 0 && scrollDeltaRef.current < 0) || (dy < 0 && scrollDeltaRef.current > 0)) {
        scrollDeltaRef.current = dy;
      } else {
        scrollDeltaRef.current += dy;
      }

      if (
        !isHeaderTitleHiddenRef.current &&
        scrolledY > HEADER_HIDE_OFFSET &&
        scrollDeltaRef.current > HEADER_HIDE_DELTA
      ) {
        setHeaderTitleHidden(true);
        scrollDeltaRef.current = 0;
      } else if (isHeaderTitleHiddenRef.current && scrollDeltaRef.current < -HEADER_SHOW_DELTA) {
        setHeaderTitleHidden(false);
        scrollDeltaRef.current = 0;
      }
    },
    [
      embedded,
      headerTitleModeStore,
      insets.bottom,
      insets.top,
      setHeaderTitleHidden,
      shouldAutoHideHeaderTitle,
      syncHeaderBackdropVisibility,
      useFrostedIosHeader,
    ],
  );

  const handleTopicScrollToTop = useCallback(() => {
    if (embedded) return;
    scrollDeltaRef.current = 0;
    isScrolledPastTopRef.current = false;
    headerTitleModeStore.setShowTopicTitle(false);
    setHeaderTitleHidden(false);
    syncHeaderBackdropVisibility();
  }, [embedded, headerTitleModeStore, setHeaderTitleHidden, syncHeaderBackdropVisibility]);

  const headerTitleText = topic?.node?.title || '主题详情';
  const topicTitleText = topic?.title;
  const renderHeaderTitle = useCallback(
    () => (
      <TopicHeaderTitle
        nodeTitle={headerTitleText}
        topicTitle={topicTitleText}
        color={colors.textPrimary}
        visibility={headerTitleVisibility}
        modeStore={headerTitleModeStore}
      />
    ),
    [
      colors.textPrimary,
      headerTitleModeStore,
      headerTitleText,
      headerTitleVisibility,
      topicTitleText,
    ],
  );

  const isCompactPane = embedded || isDuo;
  const maxTreeDepth = isCompactPane ? 4 : 5;
  const treeConfig = useMemo(() => ({ indentStep: isCompactPane ? 18 : 22 }), [isCompactPane]);
  const lineConfig = useMemo(
    () => (isCompactPane ? { step: 7, gap: 6, edge: 5 } : { step: 9, gap: 8, edge: 6 }),
    [isCompactPane],
  );

  const repliesById = useMemo(() => {
    const map = new Map<number, Reply>();
    for (const item of replies) {
      map.set(item.id, item);
    }
    return map;
  }, [replies]);

  const replyPreviewsMap = useMemo(() => {
    const merged: Record<number, ReplyPreviewData> = {};
    for (const page of repliesData?.pages ?? []) {
      if (page.replyPreviews) {
        Object.assign(merged, page.replyPreviews);
      }
    }
    return merged;
  }, [repliesData]);

  const treeRows = useMemo<ReplyTreeRow[] | null>(
    () =>
      pageThreadStyle === 'tree'
        ? buildReplyTreeRows(replies, collapsedTreeIds, maxTreeDepth)
        : null,
    [pageThreadStyle, replies, collapsedTreeIds, maxTreeDepth],
  );

  const treeRowById = useMemo(() => {
    if (!treeRows) return null;
    const map = new Map<number, ReplyTreeRow>();
    for (const row of treeRows) {
      map.set(row.reply.id, row);
    }
    return map;
  }, [treeRows]);

  const displayReplies = useMemo<Reply[]>(
    () => (treeRows ? treeRows.map((row) => row.reply) : replies),
    [treeRows, replies],
  );

  const linesLayout = useMemo(
    () => (pageThreadStyle === 'lines' ? buildReplyLinesLayout(displayReplies, 5) : null),
    [pageThreadStyle, displayReplies],
  );

  const nestedLayout = useMemo(
    () => (pageThreadStyle === 'nested' ? buildNestedGroupsLayout(displayReplies) : null),
    [pageThreadStyle, displayReplies],
  );

  const quotedRepliesMap = useMemo(
    () =>
      !isWebThreaded && replyQuoteMode
        ? buildReplyQuotesMap(replies, topic?.member?.username)
        : null,
    [isWebThreaded, replyQuoteMode, replies, topic?.member?.username],
  );

  const pinnedLineState = useMemo(
    () =>
      pinnedLine
        ? {
            pinnedConvId: pinnedLine.convId,
            pinnedRowIndex: pinnedLine.rowIndex,
            pinnedParentRowIndex: pinnedLine.parentRowIndex ?? null,
          }
        : undefined,
    [pinnedLine],
  );

  const listExtraData = useMemo(
    () => ({
      actionState,
      isSelfAuthor,
      replyQuoteMode,
      pageThreadStyle,
      highlightedReplyId,
      quotedRepliesMap,
      treeRowById,
      linesLayout,
      nestedLayout,
      pinnedLineState,
      treeConfig,
      lineConfig,
    }),
    [
      actionState,
      isSelfAuthor,
      replyQuoteMode,
      pageThreadStyle,
      highlightedReplyId,
      quotedRepliesMap,
      treeRowById,
      linesLayout,
      nestedLayout,
      pinnedLineState,
      treeConfig,
      lineConfig,
    ],
  );

  const triggerReplyHighlight = useCallback((replyId: number, durationMs = 1800) => {
    setHighlightedReplyId(replyId);
    if (highlightTimerRef.current) {
      clearTimeout(highlightTimerRef.current);
    }
    highlightTimerRef.current = setTimeout(() => {
      setHighlightedReplyId((curr) => (curr === replyId ? null : curr));
    }, durationMs);
  }, []);

  const dismissJustPostedBanner = useCallback(() => {
    if (bannerTimerRef.current) {
      clearTimeout(bannerTimerRef.current);
      bannerTimerRef.current = null;
    }
    setJustPostedBanner(null);
  }, []);

  const handleViewJustPostedReply = useCallback(
    (replyId: number) => {
      void Haptics.selectionAsync();
      dismissJustPostedBanner();
      if (displayReplies.length > 0) {
        try {
          listRef.current?.scrollToIndex({
            index: 0,
            animated: true,
            viewPosition: 0.45,
          });
        } catch {
          listRef.current?.scrollToOffset({ offset: 0, animated: true });
        }
      } else {
        listRef.current?.scrollToOffset({ offset: 0, animated: true });
      }
      triggerReplyHighlight(replyId, 1800);
    },
    [dismissJustPostedBanner, displayReplies.length, triggerReplyHighlight],
  );

  useEffect(() => {
    const targetId = pendingScrollReplyIdRef.current;
    if (!targetId) return;
    const idx = displayReplies.findIndex((item) => item.id === targetId);
    if (idx === -1) return;
    pendingScrollReplyIdRef.current = null;
    const rafId = requestAnimationFrame(() => {
      try {
        listRef.current?.scrollToIndex({
          index: idx,
          animated: true,
          viewPosition: 0.5,
        });
      } catch {
        listRef.current?.scrollToEnd({ animated: true });
      }
    });
    return () => cancelAnimationFrame(rafId);
  }, [displayReplies]);

  const handleToggleQuoteMode = useCallback(() => {
    void Haptics.selectionAsync();
    setReplyQuoteMode(!replyQuoteMode);
  }, [replyQuoteMode, setReplyQuoteMode]);

  const handleSelectWebThreadStyle = useCallback(
    async (nextStyle: ReplyThreadStyle): Promise<boolean> => {
      if (nextStyle === activeWebThreadStyle) {
        return true;
      }
      try {
        await updateWebThreadStyleMutation.mutateAsync(nextStyle);
        setCollapsedTreeIds(new Set());
        setPinnedLine(null);
        toastSuccess(`已切换为「${getReplyThreadStyleMeta(nextStyle).shortLabel}」`, {
          iosIcon: 'checkmark.circle.fill',
          iosIconColor: colors.brand,
        });
        return true;
      } catch (err) {
        toastError('切换楼中楼样式失败', err instanceof Error ? err.message : '请稍后重试');
        return false;
      }
    },
    [activeWebThreadStyle, colors.brand, updateWebThreadStyleMutation],
  );

  const handleToggleTreeFold = useCallback((ownerId: number) => {
    void Haptics.selectionAsync();
    setCollapsedTreeIds((prev) => {
      const next = new Set(prev);
      if (next.has(ownerId)) {
        next.delete(ownerId);
      } else {
        next.add(ownerId);
      }
      return next;
    });
  }, []);

  const handleTogglePinConversation = useCallback(
    (convId: number, rowIndex: number, parentRowIndex?: number) => {
      setPinnedLine((prev) =>
        prev && prev.convId === convId && prev.rowIndex === rowIndex
          ? null
          : { convId, rowIndex, parentRowIndex },
      );
    },
    [],
  );

  const handlePressQuotedReply = useCallback(
    (quoted: QuotedReply) => {
      listRef.current?.scrollToIndex({
        index: quoted.listIndex,
        animated: true,
        viewPosition: 0.2,
      });
      triggerReplyHighlight(quoted.reply.id, 1400);
    },
    [triggerReplyHighlight],
  );

  const handleJumpToReply = useCallback(
    (targetReplyId?: number, targetPage?: number, targetFloor?: number) => {
      if (!targetReplyId && !targetFloor) return;

      if (pageThreadStyle === 'tree' && targetReplyId) {
        const toUnfold = findAncestorsToUnfold(replies, targetReplyId, collapsedTreeIds);
        if (toUnfold.length > 0) {
          setCollapsedTreeIds((prev) => {
            const next = new Set(prev);
            for (const id of toUnfold) next.delete(id);
            return next;
          });
          pendingScrollReplyIdRef.current = targetReplyId;
          triggerReplyHighlight(targetReplyId, 1600);
          return;
        }
      }

      const idx = targetReplyId
        ? displayReplies.findIndex((item) => item.id === targetReplyId)
        : displayReplies.findIndex((item) => item.floor === targetFloor);

      if (idx !== -1) {
        const target = displayReplies[idx];
        try {
          listRef.current?.scrollToIndex({
            index: idx,
            animated: true,
            viewPosition: 0.25,
          });
        } catch {
          listRef.current?.scrollToOffset({ offset: 0, animated: true });
        }
        triggerReplyHighlight(target.id, 1600);
        return;
      }

      const loadedPagesCount = repliesData?.pages.length ?? 0;
      if (
        targetReplyId &&
        targetPage === loadedPagesCount + 1 &&
        hasNextPage &&
        !isFetchingNextPage
      ) {
        pendingScrollReplyIdRef.current = targetReplyId;
        triggerReplyHighlight(targetReplyId, 1600);
        void fetchNextPage({ cancelRefetch: false });
        return;
      }

      const floorHint = targetFloor ? ` #${targetFloor}` : '';
      toastInfo(
        targetPage
          ? `目标回复${floorHint} 位于第 ${targetPage} 页`
          : `目标回复${floorHint} 暂未加载`,
        hasNextPage ? '请向下翻页加载更多回复后查看' : undefined,
      );
    },
    [
      collapsedTreeIds,
      displayReplies,
      fetchNextPage,
      hasNextPage,
      isFetchingNextPage,
      pageThreadStyle,
      replies,
      repliesData?.pages.length,
      triggerReplyHighlight,
    ],
  );

  useEffect(() => {
    const pending = pendingInitialReplyRef.current;
    if (!pending) return;
    if (isPendingReplies || isLoadingReplies) return;
    if (repliesError) {
      pendingInitialReplyRef.current = null;
      return;
    }
    if (!repliesData) return;

    if (pageThreadStyle === 'tree') {
      const toUnfold = findAncestorsToUnfold(replies, pending.replyId, collapsedTreeIds);
      if (toUnfold.length > 0) {
        setCollapsedTreeIds((prev) => {
          const next = new Set(prev);
          for (const id of toUnfold) next.delete(id);
          return next;
        });
        return;
      }
    }

    const idx = displayReplies.findIndex((item) => item.id === pending.replyId);
    if (idx !== -1) {
      pendingInitialReplyRef.current = null;
      triggerReplyHighlight(pending.replyId, 1800);
      if (initialScrollRafRef.current !== null) {
        cancelAnimationFrame(initialScrollRafRef.current);
      }
      initialScrollRafRef.current = requestAnimationFrame(() => {
        initialScrollRafRef.current = null;
        try {
          listRef.current?.scrollToIndex({
            index: idx,
            animated: true,
            viewPosition: 0.25,
          });
        } catch {
          listRef.current?.scrollToOffset({ offset: 0, animated: true });
        }
      });
      return;
    }

    const loadedPagesCount = repliesData.pages.length;
    const maxAutoPages = pending.page ? Math.min(pending.page, 5) : 3;
    if (loadedPagesCount < maxAutoPages && hasNextPage && !isFetchingNextPage) {
      void fetchNextPage({ cancelRefetch: false });
      return;
    }

    if (!isFetchingNextPage && (!hasNextPage || loadedPagesCount >= maxAutoPages)) {
      pendingInitialReplyRef.current = null;
      toastInfo(
        pending.page ? `目标回复位于第 ${pending.page} 页` : '目标回复暂未找到',
        hasNextPage ? '请向下翻页加载更多回复后查看' : undefined,
      );
    }
  }, [
    collapsedTreeIds,
    displayReplies,
    fetchNextPage,
    hasNextPage,
    initialReplyId,
    initialReplyPage,
    isFetchingNextPage,
    isLoadingReplies,
    isPendingReplies,
    pageThreadStyle,
    replies,
    repliesData,
    repliesError,
    topicId,
    triggerReplyHighlight,
  ]);

  const handlePressPreviewChip = useCallback((chip: ReplyChipRef) => {
    setPreviewChipTarget({
      replyId: chip.targetReplyId,
      page: chip.targetPage,
      floor: chip.floor,
    });
  }, []);

  const hasBody = Boolean(topic?.content?.trim() || topic?.contentRendered?.trim());

  const promptWebLoginForAction = (actionLabel: string) => {
    Alert.alert('需要网页登录', `${actionLabel}需要使用 V2EX 网页登录，是否立即前往登录？`, [
      { text: '取消', style: 'cancel' },
      {
        text: '去登录',
        onPress: () => router.push({ pathname: '/web-signin', params: { mode: 'web' } }),
      },
    ]);
  };

  const handleOpenComposer = () => {
    if (!hasWebSession) {
      promptWebLoginForAction('发表回复');
      return;
    }
    setComposerOpen(true);
  };

  const handleCloseComposer = () => {
    setReplyText('');
    setReplyImages([]);
    setReplyParent(null);
    setReplySeveralCount(0);
    replySelectionRef.current = null;
    setComposerOpen(false);
    Keyboard.dismiss();
  };

  const handleReplyToUser = (username: string) => {
    if (!hasWebSession) {
      promptWebLoginForAction('发表回复');
      return;
    }
    const mention = `@${username} `;
    setReplyText((prev) => (prev.includes(mention) ? prev : `${prev}${mention}`));
    if (!composerOpen) {
      setComposerOpen(true);
    } else {
      inputRef.current?.focus();
    }
  };

  const handleReplyToReply = (target: Reply) => {
    if (!hasWebSession) {
      promptWebLoginForAction('发表回复');
      return;
    }
    const prefix = `@${target.member.username} `;
    const summaryText = target.content
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^@[\w-]+\s+/, '');
    const nextParentMeta = {
      id: target.id,
      username: target.member.username,
      floor: target.floor,
      text: summaryText,
    };

    if (replyText.length > 0) {
      if (replyText !== prefix) {
        const nextText = `${replyText}\n${prefix}`;
        setReplyText(nextText);
        if (/^\s*(@[\w-]+\s*)+$/.test(replyText)) {
          const several = countReplyMentions(nextText);
          if (several > 1) {
            setReplyParent(null);
            setReplySeveralCount(several);
          } else {
            setReplyParent(nextParentMeta);
            setReplySeveralCount(0);
          }
        }
      } else if (replyParent?.id === target.id) {
        setReplyText('');
        setReplyParent(null);
        setReplySeveralCount(0);
      } else {
        setReplyParent(nextParentMeta);
        setReplySeveralCount(0);
      }
    } else {
      setReplyText(prefix);
      setReplyParent(nextParentMeta);
      setReplySeveralCount(0);
    }

    if (!composerOpen) {
      setComposerOpen(true);
    } else {
      inputRef.current?.focus();
    }
  };

  const handleReplyTextChange = (nextText: string) => {
    setReplyText(nextText);
    if (replySeveralCount > 1) {
      const several = countReplyMentions(nextText);
      setReplySeveralCount(several > 1 ? several : 0);
    }
  };

  const submitReplyNow = async (trimmed: string) => {
    if (submittingReplyRef.current || createReplyMutation.isPending) return;
    submittingReplyRef.current = true;
    try {
      const { reply, insertedIntoList } = await createReplyMutation.mutateAsync({
        content: trimmed,
        parentReplyId: replyParent?.id,
      });
      setReplyText('');
      setReplyImages([]);
      setReplyParent(null);
      setReplySeveralCount(0);
      replySelectionRef.current = null;
      setComposerOpen(false);
      Keyboard.dismiss();

      if (insertedIntoList) {
        dismissJustPostedBanner();
        pendingScrollReplyIdRef.current = reply.id;
        triggerReplyHighlight(reply.id, 1800);
        toastSuccess('回复已发布', {
          iosIcon: 'bubble.left.fill',
          iosIconColor: colors.brand,
        });
      } else {
        setJustPostedReplies((prev) =>
          prev.some((item) => item.id === reply.id) ? prev : [...prev, reply],
        );
        triggerReplyHighlight(reply.id, 1800);
        setJustPostedBanner({ replyId: reply.id, floor: reply.floor });
        if (bannerTimerRef.current) {
          clearTimeout(bannerTimerRef.current);
        }
        bannerTimerRef.current = setTimeout(() => {
          setJustPostedBanner((curr) => (curr?.replyId === reply.id ? null : curr));
        }, 5000);
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      }
    } catch (err) {
      toastError('回复失败', err instanceof Error ? err.message : '请稍后重试');
    } finally {
      submittingReplyRef.current = false;
    }
  };

  const handleSubmitReply = async () => {
    if (submittingReplyRef.current || createReplyMutation.isPending) return;
    const payload = composeContentWithAttachments(replyText, replyImages, 'default').trim();
    if (!payload) return;
    if (!hasWebSession) {
      promptWebLoginForAction('发表回复');
      return;
    }

    if (!eulaAccepted) {
      promptEulaConsent(
        () => {
          void acceptEula().then(() => submitReplyNow(payload));
        },
        () => {
          router.push({ pathname: '/legal', params: { tab: 'terms' } });
        },
      );
      return;
    }

    await submitReplyNow(payload);
  };

  const handleOpenAppendTopic = () => {
    if (!hasWebSession) {
      promptWebLoginForAction('添加附言');
      return;
    }
    router.push({
      pathname: '/append-topic',
      params: {
        topicId: String(topicId),
        title: topic?.title ?? '',
        supplementCount: String(supplements?.length ?? 0),
        canAppend:
          typeof actionState?.canAppend === 'boolean' ? (actionState.canAppend ? '1' : '0') : '',
      },
    });
  };

  const handleTopicMore = () => {
    const topicUrl = `https://www.v2ex.com/t/${topicId}`;
    const authorName = topic?.member?.username;

    const options: ActionOption[] = [
      ...(isSelfAuthor
        ? [
            {
              label: '添加附言',
              onPress: handleOpenAppendTopic,
            },
          ]
        : []),
      {
        label: '分享',
        onPress: async () => {
          const title = topic?.title?.trim() || undefined;
          try {
            await Share.share(
              Platform.OS === 'ios'
                ? { message: title, url: topicUrl }
                : { title, message: title ? `${title}\n${topicUrl}` : topicUrl },
            );
          } catch {
            toastError('分享失败', '请稍后重试');
          }
        },
      },
      {
        label: '复制链接',
        onPress: async () => {
          try {
            await Clipboard.setStringAsync(topicUrl);
            void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
            toastSuccess('已复制链接', {
              iosIcon: 'doc.on.doc.fill',
              iosIconColor: colors.brand,
            });
          } catch {
            toastError('复制失败', '请稍后重试');
          }
        },
      },
      {
        label: '在浏览器中打开',
        onPress: () => {
          void openExternalUrl(topicUrl);
        },
      },
      {
        label: '举报此主题',
        onPress: () => {
          showReportReasonSheet('主题', (reason) => {
            void hideTopic(topicId, topic?.title);
            handleLeaveTopic();
            promptSubmitModerationReport({
              targetType: 'topic',
              targetId: `#${topicId}`,
              targetTitle: topic?.title,
              authorUsername: authorName,
              v2exUrl: topicUrl,
              reason,
            });
          });
        },
      },
      {
        label: '隐藏此主题',
        onPress: () => {
          void hideTopic(topicId, topic?.title);
          toastSuccess('已隐藏该主题', {
            iosIcon: 'eye.slash.fill',
            iosIconColor: colors.brand,
          });
          handleLeaveTopic();
        },
      },
    ];

    if (authorName && !isSelfAuthor) {
      options.push({
        label: `屏蔽作者 @${authorName}`,
        destructive: true,
        onPress: () => {
          Alert.alert(
            `屏蔽 @${authorName}`,
            '屏蔽后将立即隐藏该用户的全部主题与回复，你可随时在「设置 → 屏蔽管理」中取消屏蔽。',
            [
              { text: '取消', style: 'cancel' },
              {
                text: '确认屏蔽',
                style: 'destructive',
                onPress: () => {
                  void blockUser(authorName, { memberId: topic?.member?.id });
                  toastSuccess(`已屏蔽 @${authorName}`, {
                    iosIcon: 'hand.raised.fill',
                    iosIconColor: colors.brand,
                  });
                  handleLeaveTopic();
                },
              },
            ],
          );
        },
      });
    }

    showTopicMenu({ title: topic?.title ? `主题 #${topicId}` : '更多操作', options });
  };

  const handleReplyMore = (reply: Reply) => {
    const authorName = reply.member.username;
    const isSelfAuthor = Boolean(
      webSession?.username && authorName.toLowerCase() === webSession.username.toLowerCase(),
    );

    const options = [
      {
        label: '举报此回复',
        onPress: () => {
          showReportReasonSheet('回复', (reason) => {
            void hideReply(reply.id);
            promptSubmitModerationReport({
              targetType: 'reply',
              targetId: `#${reply.id}（主题 #${topicId}）`,
              targetTitle: topic?.title,
              authorUsername: authorName,
              v2exUrl: `https://www.v2ex.com/t/${topicId}#r_${reply.id}`,
              reason,
            });
          });
        },
      },
    ];

    if (!isSelfAuthor) {
      options.push({
        label: `屏蔽用户 @${authorName}`,
        destructive: true,
        onPress: () => {
          Alert.alert(
            `屏蔽 @${authorName}`,
            '屏蔽后将立即隐藏该用户的全部主题与回复，你可随时在「设置 → 屏蔽管理」中取消屏蔽。',
            [
              { text: '取消', style: 'cancel' },
              {
                text: '确认屏蔽',
                style: 'destructive',
                onPress: () => {
                  void blockUser(authorName, { memberId: reply.member.id });
                  toastSuccess(`已屏蔽 @${authorName}`, {
                    iosIcon: 'hand.raised.fill',
                    iosIconColor: colors.brand,
                  });
                },
              },
            ],
          );
        },
      } as (typeof options)[number]);
    }

    showActionMenu(`@${authorName} 的回复`, undefined, options);
  };

  const handleToggleFavorite = async () => {
    if (!hasWebSession) {
      promptWebLoginForAction('收藏主题');
      return;
    }
    const nextCollected = !isCollected;
    void Haptics.selectionAsync();
    try {
      await toggleFavoriteMutation.mutateAsync({
        currentlyCollected: isCollected,
        once: actionState?.once,
      });
      toastSuccess(nextCollected ? '已收藏主题' : '已取消收藏', {
        iosIcon: nextCollected ? 'bookmark.fill' : 'bookmark.slash',
        iosIconColor: colors.brand,
      });
    } catch (err) {
      toastError(
        nextCollected ? '收藏失败' : '取消收藏失败',
        err instanceof Error ? err.message : '请稍后重试',
      );
    }
  };

  const handleThankTopic = () => {
    if (isTopicThanked) return;
    if (!hasWebSession) {
      promptWebLoginForAction('感谢主题');
      return;
    }
    Alert.alert('感谢主题作者', '确定使用 10 铜币感谢主题作者吗？', [
      { text: '取消', style: 'cancel' },
      {
        text: '确认感谢',
        onPress: async () => {
          try {
            await thankTopicMutation.mutateAsync(actionState?.once);
            toastSuccess('已感谢主题作者', {
              iosIcon: 'heart.fill',
              iosIconColor: colors.brand,
            });
          } catch (err) {
            toastError('感谢失败', err instanceof Error ? err.message : '请稍后重试');
          }
        },
      },
    ]);
  };

  const handleThankReply = (reply: Reply) => {
    if (Boolean(reply.thanked) || thankedReplySet.has(reply.id)) return;
    if (!hasWebSession) {
      promptWebLoginForAction('感谢回复');
      return;
    }
    const currentThanks = Math.max(reply.thanks ?? 0, actionState?.replyThanksMap?.[reply.id] ?? 0);
    Alert.alert('感谢回复', `确定使用 10 铜币感谢 ${reply.member.username} 的这条回复吗？`, [
      { text: '取消', style: 'cancel' },
      {
        text: '确认感谢',
        onPress: async () => {
          try {
            await thankReplyMutation.mutateAsync({
              replyId: reply.id,
              once: actionState?.once,
              currentThanks,
            });
            toastSuccess('感谢已发送', {
              iosIcon: 'heart.fill',
              iosIconColor: colors.brand,
            });
          } catch (err) {
            toastError('感谢失败', err instanceof Error ? err.message : '请稍后重试');
          }
        },
      },
    ]);
  };

  const handleOpenMember = (username?: string) => {
    if (!username) return;
    void Haptics.selectionAsync();
    router.push({ pathname: '/member/[username]', params: { username } });
  };

  const headerComponent = topic ? (
    <View>
      {useFrostedIosHeader ? (
        <View
          pointerEvents="none"
          style={[styles.liquidHeaderTopCap, { backgroundColor: colors.card }]}
        />
      ) : null}
      <View
        style={[
          styles.topicHeader,
          { backgroundColor: colors.card, borderBottomColor: colors.divider },
        ]}
      >
        <View style={styles.authorRow}>
          <Pressable
            disabled={!topic.member?.username}
            onPress={() => handleOpenMember(topic.member?.username)}
            style={({ pressed }) => [styles.authorPressable, pressed && { opacity: 0.65 }]}
          >
            {topic.member?.avatar ? (
              <Image
                source={{ uri: topic.member.avatar }}
                cachePolicy="memory-disk"
                style={[styles.avatar, { backgroundColor: colors.surface2 }]}
                contentFit="cover"
              />
            ) : (
              <View
                style={[
                  styles.avatar,
                  styles.avatarPlaceholder,
                  { backgroundColor: colors.surface2 },
                ]}
              >
                <Ionicons name="person" size={14} color={colors.textSecondary} />
              </View>
            )}

            <View style={styles.authorMeta}>
              <View style={styles.authorNameRow}>
                <Text style={[typography.username, { color: colors.textPrimary }]}>
                  {topic.member?.username ?? '匿名'}
                </Text>
                {topic.member?.isPro ? <ProBadge /> : null}
              </View>
              <Text style={[typography.metadata, { color: colors.textSecondary }]}>
                {topic.created ? `${formatRelativeTime(topic.created)} • ` : ''}
                {topic.replies} 条回复
              </Text>
            </View>
          </Pressable>

          {topic.node ? (
            <Pressable
              onPress={() =>
                router.push({
                  pathname: '/node/[name]',
                  params: { name: topic.node!.name },
                })
              }
              style={[styles.nodePill, { backgroundColor: colors.surface2 }]}
            >
              <Text style={[typography.nodePill, { color: colors.textPrimary }]}>
                {topic.node.title || topic.node.name}
              </Text>
            </Pressable>
          ) : null}
        </View>

        <Text
          onLayout={embedded ? undefined : handleTopicTitleLayout}
          style={[typography.largeTitle, styles.title, { color: colors.textPrimary }]}
          selectable
        >
          {topic.title}
        </Text>

        {hasBody ? (
          <RichContent
            preferImgurPreviews
            content={topic.content}
            contentRendered={topic.contentRendered}
            currentTopicId={topicId}
            onJumpToReply={handleJumpToReply}
          />
        ) : null}

        {isTopicPreview &&
          (isTopicPaused ? (
            <Text style={[typography.metadata, { color: colors.textSecondary }]}>
              网络恢复后将加载完整主题
            </Text>
          ) : (
            <ActivityIndicator color={colors.textSecondary} accessibilityLabel="正在加载主题" />
          ))}

        {supplements && supplements.length > 0 ? (
          <View style={styles.supplementsWrap}>
            {supplements.map((sup, idx) => (
              <View
                key={sup.id ?? idx}
                style={[
                  styles.supplementBox,
                  {
                    backgroundColor: colors.surface2,
                  },
                ]}
              >
                <View
                  pointerEvents="none"
                  style={[styles.supplementAccent, { backgroundColor: colors.brand }]}
                />
                <Text style={[typography.metadata, { color: colors.textSecondary }]}>
                  附言 {idx + 1}
                  {sup.created || sup.createdText
                    ? ` • ${formatRelativeTime(sup.created) || sup.createdText}`
                    : null}
                </Text>
                <RichContent
                  preferImgurPreviews
                  content={sup.content}
                  contentRendered={sup.content_rendered}
                  currentTopicId={topicId}
                  onJumpToReply={handleJumpToReply}
                />
              </View>
            ))}
          </View>
        ) : null}

        {isSelfAuthor && !isTopicPreview ? (
          <View style={styles.appendEntryRow}>
            <Pressable
              hitSlop={8}
              onPress={() => {
                void Haptics.selectionAsync();
                handleOpenAppendTopic();
              }}
              accessibilityRole="button"
              accessibilityLabel="添加附言"
              style={({ pressed }) => [
                styles.appendEntryBtn,
                {
                  backgroundColor: `${colors.brand}12`,
                  borderColor: `${colors.brand}30`,
                  opacity: pressed ? 0.68 : 1,
                },
              ]}
            >
              <Ionicons name="add-circle-outline" size={15} color={colors.brand} />
              <Text
                style={[styles.appendEntryText, { color: colors.brand }]}
                allowFontScaling={false}
              >
                添加附言
              </Text>
            </Pressable>
          </View>
        ) : null}

        <View style={[styles.repliesDivider, { borderTopColor: colors.divider }]}>
          <Text style={[typography.sectionHeader, { color: colors.textSecondary }]}>
            全部回复 ({topic.replies})
          </Text>
          {hasWebSession ? (
            <ReplyStyleMenuButton
              key={topicId}
              currentStyle={activeWebThreadStyle}
              isSaving={updateWebThreadStyleMutation.isPending}
              onSelect={handleSelectWebThreadStyle}
            />
          ) : (
            <Pressable
              hitSlop={10}
              onPress={handleToggleQuoteMode}
              accessibilityRole="button"
              accessibilityLabel={
                replyQuoteMode ? '当前引用模式，点击切换为平铺' : '当前平铺模式，点击切换为引用'
              }
              style={({ pressed }) => [
                styles.replyModeBtn,
                {
                  backgroundColor: replyQuoteMode ? `${colors.brand}14` : colors.surface2,
                  opacity: pressed ? 0.65 : 1,
                },
              ]}
            >
              <Ionicons
                name={replyQuoteMode ? 'return-down-forward-outline' : 'list-outline'}
                size={14}
                color={replyQuoteMode ? colors.brand : colors.textSecondary}
              />
              <Text
                style={[
                  styles.replyModeBtnText,
                  { color: replyQuoteMode ? colors.brand : colors.textSecondary },
                ]}
                allowFontScaling={false}
              >
                {replyQuoteMode ? '引用' : '平铺'}
              </Text>
            </Pressable>
          )}
        </View>
      </View>

      {visibleJustPostedReplies.length > 0 ? (
        <View style={styles.justPostedSection}>
          <View
            style={[
              styles.justPostedBar,
              {
                backgroundColor: `${colors.brand}10`,
                borderBottomColor: colors.divider,
              },
            ]}
          >
            <Text style={[styles.justPostedBarText, { color: colors.brand }]}>
              刚刚发表 · 位于帖子末尾
            </Text>
            <Pressable
              hitSlop={8}
              onPress={() => {
                void Haptics.selectionAsync();
                setJustPostedReplies([]);
              }}
              accessibilityRole="button"
              accessibilityLabel="收起刚刚发表的回复"
              style={({ pressed }) => [styles.justPostedCollapseBtn, pressed && { opacity: 0.65 }]}
            >
              <Text style={[styles.justPostedCollapseText, { color: colors.textSecondary }]}>
                收起
              </Text>
            </Pressable>
          </View>

          {visibleJustPostedReplies.map((item) => (
            <ReplyItem
              key={`just-posted-${item.id}`}
              topicId={topicId}
              reply={item}
              floor={item.floor}
              badgeLabel="刚刚发表"
              isOp={Boolean(
                topic.member?.username && item.member.username === topic.member.username,
              )}
              isHighlighted={highlightedReplyId === item.id}
              onPressReplyJump={handleJumpToReply}
              onPressMember={handleOpenMember}
              onReplyToUser={handleReplyToUser}
              onReplyToReply={handleReplyToReply}
            />
          ))}
        </View>
      ) : null}
    </View>
  ) : null;

  const showInlineBottomBar = !isTopicModerated && (!isDuo || embedded || composerOpen);
  const bannerBottomOffset = showInlineBottomBar ? bottomSafeInset + 58 : bottomSafeInset + 12;
  const toolNeutralBg = colors.isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(0, 0, 0, 0.05)';
  const expandedComposerContent = (
    <>
      {replyParent ? (
        <View style={[styles.replyParentBar, { backgroundColor: `${colors.brand}14` }]}>
          <Ionicons name="return-down-forward-outline" size={14} color={colors.brand} />
          <Text
            style={[styles.replyParentBarText, { color: colors.textSecondary }]}
            numberOfLines={1}
          >
            <Text style={{ color: colors.textPrimary, fontWeight: '600' }}>
              @{replyParent.username}
            </Text>
            {replyParent.floor ? ` #${replyParent.floor}` : ''}
            {replyParent.text ? ` · ${replyParent.text}` : ''}
          </Text>
          <Pressable
            hitSlop={8}
            onPress={() => {
              void Haptics.selectionAsync();
              setReplyParent(null);
            }}
            accessibilityRole="button"
            accessibilityLabel="取消回复指定楼层"
            style={({ pressed }) => [styles.replyParentCancelBtn, pressed && { opacity: 0.65 }]}
          >
            <Ionicons name="close" size={15} color={colors.textSecondary} />
          </Pressable>
        </View>
      ) : replySeveralCount > 1 ? (
        <View style={[styles.replyParentBar, { backgroundColor: `${colors.brand}10` }]}>
          <Ionicons name="people-outline" size={14} color={colors.brand} />
          <Text
            style={[styles.replyParentBarText, { color: colors.textSecondary }]}
            numberOfLines={1}
          >
            正在回复 {replySeveralCount} 位用户（将作为主题回复发表）
          </Text>
        </View>
      ) : null}
      {replyImages.length > 0 ? (
        <View style={styles.composerAttachmentWrap}>
          <UploadedImageStrip images={replyImages} onRemove={handleRemoveReplyImage} compact />
        </View>
      ) : null}
      <TextInput
        ref={inputRef}
        autoFocus
        value={replyText}
        onChangeText={handleReplyTextChange}
        onSelectionChange={(e) => {
          replySelectionRef.current = e.nativeEvent.selection;
        }}
        placeholder="添加回复..."
        placeholderTextColor={colors.textTertiary}
        multiline
        maxLength={2000}
        style={[styles.composerCardInput, { color: colors.textPrimary }]}
      />
      <View style={styles.composerToolbar}>
        <View style={styles.composerToolbarLeft}>
          <Pressable
            hitSlop={6}
            onPress={handleCloseComposer}
            accessibilityRole="button"
            accessibilityLabel="关闭回复框"
            style={({ pressed }) => [
              styles.composerToolBtn,
              {
                backgroundColor: toolNeutralBg,
                opacity: pressed ? 0.65 : 1,
              },
            ]}
          >
            <Ionicons name="close" size={18} color={colors.textSecondary} />
          </Pressable>

          {ENABLE_IMAGE_UPLOAD ? (
            <Pressable
              hitSlop={6}
              disabled={isUploadingImage}
              onPress={() => void pickAndUploadImage()}
              accessibilityRole="button"
              accessibilityLabel="上传图片"
              style={({ pressed }) => [
                styles.composerToolBtn,
                {
                  backgroundColor: `${colors.brand}16`,
                  opacity: isUploadingImage ? 0.6 : pressed ? 0.7 : 1,
                },
              ]}
            >
              {isUploadingImage ? (
                <ActivityIndicator size="small" color={colors.brand} />
              ) : (
                <Ionicons name="image-outline" size={18} color={colors.brand} />
              )}
            </Pressable>
          ) : null}

          <Pressable
            hitSlop={6}
            onPress={() => {
              void Haptics.selectionAsync();
              setEncodeModalOpen(true);
            }}
            accessibilityRole="button"
            accessibilityLabel="Base64 编码插入"
            style={({ pressed }) => [
              styles.composerToolBtn,
              {
                backgroundColor: `${colors.brand}16`,
                opacity: pressed ? 0.7 : 1,
              },
            ]}
          >
            <Ionicons name="lock-closed-outline" size={18} color={colors.brand} />
          </Pressable>
        </View>

        <Pressable
          onPress={() => void handleSubmitReply()}
          disabled={!hasReplyPayload || createReplyMutation.isPending}
          accessibilityRole="button"
          accessibilityLabel="发送回复"
          style={({ pressed }) => [
            styles.composerSendBtn,
            {
              backgroundColor:
                hasReplyPayload && !createReplyMutation.isPending
                  ? pressed
                    ? colors.brandPressed
                    : colors.brand
                  : toolNeutralBg,
            },
          ]}
        >
          {createReplyMutation.isPending ? (
            <ActivityIndicator size="small" color={colors.brand} />
          ) : (
            <Ionicons
              name="arrow-up"
              size={18}
              color={hasReplyPayload ? '#FFFFFF' : colors.textTertiary}
            />
          )}
        </Pressable>
      </View>
    </>
  );
  const justPostedBannerContent = justPostedBanner ? (
    <>
      <Ionicons name="checkmark-circle" size={16} color={colors.brand} />
      <Text style={[styles.justPostedBannerLabel, { color: colors.textPrimary }]} numberOfLines={1}>
        {justPostedBanner.floor ? `回复已发布 · #${justPostedBanner.floor}` : '回复已发布'}
      </Text>
      <Pressable
        hitSlop={8}
        onPress={() => handleViewJustPostedReply(justPostedBanner.replyId)}
        accessibilityRole="button"
        accessibilityLabel="查看刚刚发布的回复"
        style={({ pressed }) => [styles.justPostedBannerViewBtn, pressed && { opacity: 0.65 }]}
      >
        <Text style={[styles.justPostedBannerViewText, { color: colors.brand }]}>查看</Text>
      </Pressable>
      <Pressable
        hitSlop={8}
        onPress={dismissJustPostedBanner}
        accessibilityRole="button"
        accessibilityLabel="关闭提示"
        style={({ pressed }) => [styles.justPostedBannerCloseBtn, pressed && { opacity: 0.65 }]}
      >
        <Ionicons name="close" size={15} color={colors.textSecondary} />
      </Pressable>
    </>
  ) : null;

  const mainBody = (
    <>
      {isTopicModerated ? (
        <EmptyState
          icon="eye-off-outline"
          title={isAuthorBlocked ? '已屏蔽该作者' : '已隐藏该主题'}
          description={
            isAuthorBlocked
              ? '你已屏蔽该主题作者，相关内容已从界面中隐藏。可在「设置 → 屏蔽管理」中取消屏蔽。'
              : '你已隐藏或举报该主题，相关内容已从界面中隐藏。可在「设置 → 屏蔽管理」中恢复显示。'
          }
          actionLabel={embedded && !onEmbeddedBack ? undefined : '返回'}
          onAction={embedded && !onEmbeddedBack ? undefined : handleLeaveTopic}
        />
      ) : isLoadingTopic && !topic ? (
        <EmptyState loading title="正在加载主题..." />
      ) : topicError && !topic ? (
        <EmptyState
          icon="cloud-offline-outline"
          title="加载主题失败"
          description={topicError instanceof Error ? topicError.message : '请稍后重试'}
          actionLabel="重试"
          onAction={() => void refetchTopic()}
        />
      ) : (
        <LegendList
          key={`${topicId}-${pageThreadStyle ?? 'fallback'}`}
          ref={listRef}
          data={displayReplies}
          extraData={listExtraData}
          keyExtractor={(item) => String(item.id)}
          estimatedItemSize={96}
          recycleItems
          contentInsetAdjustmentBehavior={embedded ? 'never' : 'automatic'}
          keyboardDismissMode="interactive"
          keyboardShouldPersistTaps="handled"
          onScroll={embedded ? undefined : handleTopicScroll}
          onScrollBeginDrag={embedded ? undefined : handleTopicScrollBeginDrag}
          onScrollToTop={embedded ? undefined : handleTopicScrollToTop}
          scrollEventThrottle={embedded ? undefined : 16}
          ListHeaderComponent={headerComponent}
          contentContainerStyle={[
            styles.listContent,
            useLiquidGlass && showInlineBottomBar
              ? { paddingBottom: Math.max(insets.bottom, spacing.md) + (composerOpen ? 120 : 76) }
              : null,
          ]}
          refreshControl={refreshControl}
          renderItem={({ item, index }) => (
            <ReplyItem
              topicId={topicId}
              reply={item}
              floor={item.floor ?? index + 1}
              isOp={Boolean(
                topic?.member?.username && item.member.username === topic.member.username,
              )}
              opUsername={topic?.member?.username}
              isThanked={Boolean(item.thanked) || thankedReplySet.has(item.id)}
              thanksCount={Math.max(item.thanks ?? 0, actionState?.replyThanksMap?.[item.id] ?? 0)}
              quotedReplies={quotedRepliesMap?.get(item.id)}
              repliesById={repliesById}
              isHighlighted={highlightedReplyId === item.id}
              threadStyle={pageThreadStyle}
              rowIndex={index}
              treeRow={treeRowById?.get(item.id)}
              treeConfig={treeConfig}
              lineMeta={linesLayout?.rows[index]}
              lineTotalLanes={linesLayout?.totalLanes ?? 0}
              lineConfig={lineConfig}
              pinnedLineState={pinnedLineState}
              nestedGroupMeta={nestedLayout?.groupByReplyId.get(item.id)}
              hideBottomBorder={Boolean(nestedLayout?.rootsWithChildren.has(item.id))}
              onPressQuotedReply={handlePressQuotedReply}
              onPressReplyJump={handleJumpToReply}
              onPressPreviewChip={handlePressPreviewChip}
              onToggleTreeFold={handleToggleTreeFold}
              onTogglePinConversation={handleTogglePinConversation}
              onReplyToUser={handleReplyToUser}
              onReplyToReply={handleReplyToReply}
              onThankReply={handleThankReply}
              onPressMember={handleOpenMember}
              onMore={handleReplyMore}
            />
          )}
          onEndReached={() => {
            if (hasNextPage && !isFetchingNextPage && !isRefetchingReplies && !repliesError) {
              void fetchNextPage({ cancelRefetch: false });
            }
          }}
          onEndReachedThreshold={1}
          ListEmptyComponent={
            showRepliesSkeleton ? (
              <ReplyListSkeleton count={initialReplySkeletonCount} />
            ) : repliesError ? (
              <EmptyState
                icon="cloud-offline-outline"
                title="加载回复失败"
                description={repliesError instanceof Error ? repliesError.message : '请稍后重试'}
                actionLabel="重试"
                onAction={() => void refetchReplies()}
              />
            ) : (
              <EmptyState icon="chatbubble-outline" title="暂无回复" description="来抢占沙发吧" />
            )
          }
          ListFooterComponent={
            <ListFooter
              isLoadingMore={isFetchingNextPage}
              hasMore={Boolean(hasNextPage) && !repliesError}
              hasItems={replies.length > 0}
              loadingComponent={
                <ReplyListSkeleton count={2} accessibilityLabel="正在加载更多回复" />
              }
              actionLabel={repliesError ? '加载失败，点击刷新' : undefined}
              onAction={() => void refetchReplies()}
              endLabel="已加载全部回复"
            />
          }
        />
      )}

      {/* Bottom action / reply bar: shows compact Reply + Favorite + Thank until user taps Reply */}
      {showInlineBottomBar ? (
        useLiquidGlass ? (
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
                      handleOpenComposer();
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
                    disabled={toggleFavoriteMutation.isPending}
                    onPress={() => void handleToggleFavorite()}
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
                    disabled={isTopicThanked || thankTopicMutation.isPending}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      handleThankTopic();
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
                      handleOpenComposer();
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
                      disabled={toggleFavoriteMutation.isPending}
                      onPress={() => void handleToggleFavorite()}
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
                      disabled={isTopicThanked || thankTopicMutation.isPending}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        handleThankTopic();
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
        <View
          pointerEvents="box-none"
          style={[styles.justPostedBannerWrap, { bottom: bannerBottomOffset }]}
        >
          {useLiquidGlass ? (
            <GlassView
              glassEffectStyle="regular"
              isInteractive
              colorScheme={glassColorScheme}
              style={styles.justPostedBannerGlass}
            >
              {justPostedBannerContent}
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
              {justPostedBannerContent}
            </View>
          )}
        </View>
      ) : null}
      <Base64EncodeModal
        visible={encodeModalOpen}
        onClose={() => setEncodeModalOpen(false)}
        onConfirm={(encoded) => {
          setReplyText((prev) =>
            prev && !/\s$/.test(prev) ? `${prev} ${encoded}` : `${prev}${encoded}`,
          );
          setTimeout(() => inputRef.current?.focus(), 60);
        }}
      />
      <ReplyPreviewModal
        visible={Boolean(previewChipTarget)}
        reply={previewChipTarget ? repliesById.get(previewChipTarget.replyId) : undefined}
        preview={previewChipTarget ? replyPreviewsMap[previewChipTarget.replyId] : undefined}
        isOp={Boolean(
          previewChipTarget &&
          topic?.member?.username &&
          (repliesById.get(previewChipTarget.replyId)?.member.username ??
            replyPreviewsMap[previewChipTarget.replyId]?.username) === topic.member.username,
        )}
        targetPage={previewChipTarget?.page}
        fallbackFloor={previewChipTarget?.floor}
        onClose={() => setPreviewChipTarget(null)}
        onJumpToReply={handleJumpToReply}
      />
      {topicMenu}
    </>
  );

  if (embedded) {
    return (
      <View style={[styles.embeddedRoot, { backgroundColor: colors.canvas }]}>
        <View
          style={[
            styles.embeddedHeader,
            { backgroundColor: colors.card, borderBottomColor: colors.divider },
          ]}
        >
          {showEmbeddedBack && onEmbeddedBack ? (
            <Pressable
              hitSlop={8}
              onPress={() => {
                void Haptics.selectionAsync();
                onEmbeddedBack();
              }}
              accessibilityRole="button"
              accessibilityLabel={`返回${embeddedBackLabel || ''}`}
              style={({ pressed }) => [styles.embeddedBackBtn, pressed && { opacity: 0.65 }]}
            >
              <Ionicons name="chevron-back" size={20} color={colors.brand} />
              <Text
                style={[typography.body, styles.embeddedBackText, { color: colors.brand }]}
                numberOfLines={1}
              >
                {embeddedBackLabel || '返回'}
              </Text>
            </Pressable>
          ) : null}
          <Text
            style={[typography.navTitle, styles.embeddedTitle, { color: colors.textPrimary }]}
            numberOfLines={1}
          >
            {topic?.node?.title || '主题详情'}
          </Text>
          <View style={styles.embeddedActions}>
            {!embeddedSinglePane ? (
              <Pressable
                hitSlop={8}
                onPress={() => {
                  void Haptics.selectionAsync();
                  router.push({ pathname: '/topic/[id]', params: { id: String(topicId) } });
                }}
                accessibilityRole="button"
                accessibilityLabel="全屏阅读"
                style={({ pressed }) => [styles.embeddedActionBtn, pressed && { opacity: 0.65 }]}
              >
                <Ionicons name="expand-outline" size={18} color={colors.textSecondary} />
              </Pressable>
            ) : null}
            {!isTopicModerated ? (
              <Pressable
                hitSlop={8}
                onPress={() => {
                  void Haptics.selectionAsync();
                  handleTopicMore();
                }}
                accessibilityRole="button"
                accessibilityLabel="更多操作"
                style={({ pressed }) => [styles.embeddedActionBtn, pressed && { opacity: 0.65 }]}
              >
                <Ionicons name="ellipsis-horizontal-circle" size={20} color={colors.textPrimary} />
              </Pressable>
            ) : null}
          </View>
        </View>
        <View style={styles.embeddedBody}>{mainBody}</View>
      </View>
    );
  }

  return (
    <SafeScreen>
      <Stack.Screen
        options={{
          title: headerTitleText,
          headerTitle: renderHeaderTitle,
          ...(useFrostedIosHeader
            ? {
                headerTransparent: true,
                headerStyle: { backgroundColor: 'transparent' },
                headerShadowVisible: false,
                scrollEdgeEffects: { top: 'hidden' },
              }
            : {}),
        }}
      />
      {!isTopicModerated ? (
        <HeaderToolbar
          placement="right"
          items={[
            {
              key: 'more',
              label: '更多',
              sfIcon: 'ellipsis.circle',
              androidIcon: 'ellipsis-horizontal-circle-outline',
              accessibilityLabel: '更多操作',
              onPress: () => {
                void Haptics.selectionAsync();
                handleTopicMore();
              },
            },
          ]}
        />
      ) : null}
      {!isTopicModerated && isDuo && !composerOpen ? (
        <Stack.Toolbar
          placement="bottom"
          tintColor={colors.textPrimary}
          backgroundColor={colors.card}
        >
          <ToolbarActionButton
            label="回复"
            sfIcon="bubble.left"
            androidIcon="chatbubble-outline"
            accessibilityLabel="回复"
            onPress={() => {
              void Haptics.selectionAsync();
              handleOpenComposer();
            }}
          />
          <Stack.Toolbar.Spacer />
          <ToolbarActionButton
            label={isCollected ? '已收藏' : '收藏'}
            sfIcon={isCollected ? 'bookmark.fill' : 'bookmark'}
            androidIcon={isCollected ? 'bookmark' : 'bookmark-outline'}
            tintColor={isCollected ? colors.brand : undefined}
            disabled={toggleFavoriteMutation.isPending}
            accessibilityLabel={isCollected ? '取消收藏' : '收藏'}
            onPress={() => {
              void Haptics.selectionAsync();
              void handleToggleFavorite();
            }}
          />
          <ToolbarActionButton
            label={isTopicThanked ? '已感谢' : '感谢'}
            sfIcon={isTopicThanked ? 'heart.fill' : 'heart'}
            androidIcon={isTopicThanked ? 'heart' : 'heart-outline'}
            tintColor={isTopicThanked ? colors.brand : undefined}
            disabled={isTopicThanked || thankTopicMutation.isPending}
            accessibilityLabel={isTopicThanked ? '已感谢' : '感谢'}
            onPress={() => {
              void Haptics.selectionAsync();
              handleThankTopic();
            }}
          />
        </Stack.Toolbar>
      ) : null}
      {mainBody}
      {useFrostedIosHeader ? (
        <TopicHeaderBackdrop
          visibility={headerBackdropVisibility}
          isDark={colors.isDark}
          surfaceColor={colors.card}
          height={insets.top + IOS_NAV_BAR_ESTIMATED_HEIGHT + HEADER_BACKDROP_FEATHER_TAIL}
        />
      ) : null}
    </SafeScreen>
  );
}

const styles = StyleSheet.create({
  headerBtn: {
    paddingHorizontal: 4,
  },
  listContent: {
    paddingBottom: spacing.xl,
  },
  liquidHeaderTopCap: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: '100%',
    height: 300,
  },
  topicHeader: {
    padding: spacing.lg,
    gap: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  authorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  authorPressable: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  avatar: {
    width: 32,
    height: 32,
    borderRadius: 16,
  },
  avatarPlaceholder: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  authorMeta: {
    flex: 1,
    gap: 2,
  },
  authorNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  nodePill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radius.soft,
  },
  title: {
    fontSize: 20,
    lineHeight: 27,
  },
  body: {
    lineHeight: 22,
  },
  supplementsWrap: {
    gap: spacing.sm,
  },
  supplementBox: {
    position: 'relative',
    overflow: 'hidden',
    paddingVertical: spacing.md,
    paddingRight: spacing.md,
    paddingLeft: spacing.md + 3,
    borderRadius: radius.md,
    gap: 4,
  },
  supplementAccent: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    width: 3,
  },
  appendEntryRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  appendEntryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
  },
  appendEntryText: {
    fontSize: 13,
    fontWeight: '600',
    lineHeight: 17,
  },
  repliesDivider: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: spacing.md,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  replyModeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 6,
  },
  replyModeBtnText: {
    fontSize: 12,
    fontWeight: '600',
    lineHeight: 16,
  },
  footerLoading: {
    paddingVertical: spacing.lg,
    alignItems: 'center',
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
  composerAttachmentWrap: {
    paddingHorizontal: 2,
  },
  replyParentBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radius.md,
  },
  replyParentBarText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 16,
  },
  replyParentCancelBtn: {
    padding: 2,
  },
  composerCardInput: {
    width: '100%',
    minHeight: 38,
    maxHeight: 128,
    paddingHorizontal: 6,
    paddingTop: 4,
    paddingBottom: 4,
    fontSize: 15,
    lineHeight: 21,
    textAlignVertical: 'top',
  },
  composerToolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 2,
  },
  composerToolbarLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  composerToolBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  composerSendBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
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
  embeddedRoot: {
    flex: 1,
  },
  embeddedHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 44,
    paddingLeft: spacing.md,
    paddingRight: spacing.xs,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: spacing.xs,
  },
  embeddedBackBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 6,
    paddingRight: 4,
    maxWidth: 120,
  },
  embeddedBackText: {
    fontWeight: '500',
  },
  embeddedTitle: {
    flex: 1,
    paddingLeft: spacing.xs,
  },
  embeddedActions: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  embeddedActionBtn: {
    width: 38,
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
  },
  embeddedBody: {
    flex: 1,
  },
  justPostedSection: {
    marginTop: 0,
  },
  justPostedBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingVertical: 7,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  justPostedBarText: {
    fontSize: 12,
    fontWeight: '600',
  },
  justPostedCollapseBtn: {
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  justPostedCollapseText: {
    fontSize: 12,
    fontWeight: '500',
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
