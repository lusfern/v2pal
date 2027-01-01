import { LegendList, type LegendListRef } from '@legendapp/list/react-native';
import { useQueryClient, type InfiniteData } from '@tanstack/react-query';
import * as Haptics from '@/utils/haptics';
import { router, Stack, useNavigation } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Platform,
  StyleSheet,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { isLiquidGlassAvailable } from 'expo-glass-effect';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  latestReplyOptions,
  refreshFirstPage,
  topics,
  useAppendTopic,
  useCreateReply,
  useCurrentMember,
  useTopicActionState,
  useTopicDetail,
  useTopicReplies,
  useTopicRepliesLatest,
  useTopicTags,
  useUpdateWebReplyThreadStyle,
  useWebReplyThreadStyle,
  type PaginatedResult,
  type Reply,
  type ReplyChipRef,
  type ReplyPreviewData,
  type ReplyThreadStyle,
} from '@/api';
import { replyOptions } from '@/api/readingQueries';
import { EmptyState } from '@/components/EmptyState';
import { ToolbarActionButton } from '@/components/HeaderToolbar';
import { RefreshFeedbackPill } from '@/components/RefreshFeedbackPill';
import { type ReplyComposerIntent } from '@/components/ReplyComposer';
import { ReplyItem } from '@/components/ReplyItem';
import { ReplyListSkeleton } from '@/components/ReplyListSkeleton';
import { ReplyPreviewModal } from '@/components/ReplyPreviewModal';
import { SafeScreen } from '@/components/SafeScreen';
import {
  computeReplyItemType,
  dedupeAndFilterReplies,
  resolveTopicSupplements,
  resolveTopicTags,
} from '@/components/topicDetail/replyListUtils';
import {
  resolveEffectiveThreadStyle,
  sortRepliesAscending,
  sortRepliesByHot,
  sortRepliesDescending,
  sortRepliesForLatest,
  type ReplySortOrder,
  type ReplySource,
} from '@/api/replySortUtils';
import {
  LocatingReplyBanner,
  TopicBottomBar,
  type TopicBottomBarHandle,
} from '@/components/topicDetail/TopicBottomBar';
import type { ReplyQuickPaginationState } from '@/components/topicDetail/ReplyPageJumpPopover';
import { ToolbarReplyProgressScrubber } from '@/components/topicDetail/ReplyProgressScrubber';
import {
  ReplyLotteryModal,
  type ReplyLotterySubmitPayload,
  type ReplyLotteryTestPayload,
  type ReplyLotteryTestResult,
} from '@/components/topicDetail/ReplyLotteryModal';
import { TopicDetailHeader } from '@/components/topicDetail/TopicDetailHeader';
import { TopicEmbeddedHeader } from '@/components/topicDetail/TopicEmbeddedHeader';
import { TopicMoreMenu } from '@/components/topicDetail/TopicMoreMenu';
import { TopicRepliesFooter } from '@/components/topicDetail/TopicRepliesFooter';
import { ReplyMenuReadyContext } from '@/components/topicDetail/replyMenuReadyContext';
import { useTopicActions } from '@/components/topicDetail/useTopicActions';
import {
  HEADER_BACKDROP_FEATHER_TAIL,
  IOS_NAV_BAR_ESTIMATED_HEIGHT,
  useTopicScrollHeader,
} from '@/components/topicDetail/useTopicScrollHeader';
import { TopicHeaderBackdrop } from '@/components/TopicHeaderBackdrop';
import { useDuo } from '@/hooks/useDuo';
import { useNewlyArrivedHighlight } from '@/hooks/useNewlyArrivedHighlight';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { useTopicReplyRefresh } from '@/hooks/useTopicReplyRefresh';
import { useAuth } from '@/store/AuthProvider';
import { useBrowsingHistoryActions } from '@/store/BrowsingHistoryProvider';
import { useModeration } from '@/store/ModerationProvider';
import { useAppTheme } from '@/theme/ThemeProvider';
import { spacing } from '@/theme/tokens';
import { getErrorMessage } from '@/utils/errors';
import { promptEulaConsent } from '@/utils/moderationActions';
import {
  chooseInitialReplyTargetSort,
  findMatchingReply,
  formatInitialReplyLocateMessage,
  hasInitialReplyTarget,
  INITIAL_REPLY_LOCATE_BANNER_DELAY_MS,
  isTargetBeyondFirstPage,
  resolveTargetPageForSource,
  shouldAutoFetchMoreForTarget,
  type InitialReplyTarget,
} from '@/utils/notificationReplyTarget';
import { extractQueryDataIds } from '@/utils/refreshResult';
import {
  buildLotteryCandidates,
  collectAllTopicRepliesForLottery,
  drawLotteryWinners,
  formatLotteryPublishContent,
  publishLotteryResult,
  shouldShowTopicLotteryEntry,
} from '@/utils/replyLottery';
import { buildReplyLinesLayout } from '@/utils/replyLinesLayout';
import {
  computeFloorProgress,
  computeReplyFloorScrubMeta,
  computeScrollProgress,
  computeScrubScrollOffset,
  findTargetIndexForFloor,
  isFloorLoaded,
  MAX_JUMP_AUTO_PAGES,
  resolveFloorFromScrollProgress,
  SCRUB_TOP_PROGRESS_THRESHOLD,
  shouldFetchMoreForTargetFloor,
} from '@/utils/replyPagination';
import { buildReplyQuotesMap, type QuotedReply } from '@/utils/replyQuotes';
import { buildNestedGroupsLayout, getReplyThreadStyleMeta } from '@/utils/replyThreadMeta';
import {
  buildReplyTreeRows,
  findAncestorsToUnfold,
  type ReplyTreeRow,
} from '@/utils/replyTreeLayout';
import { toastError, toastInfo, toastSuccess } from '@/utils/toast';
import {
  computeBottomOverscroll,
  isScrollNearBottom,
  isScrollNearLatestHead,
  isScrollNearTop,
  TOPIC_PULL_UP_TRIGGER_OFFSET,
} from '@/utils/topicReplyRefresh';
import {
  getCachedTopicReplySort,
  hydrateTopicReplySortStore,
  isTopicReplySortStoreHydrated,
  setTopicReplySort,
} from '@/utils/topicReplySortStore';
import { hasScrolledPastTopicBody } from '@/utils/topicBodyReadState';
import {
  hydrateTopicBodyReadStore,
  isTopicBodyRead,
  isTopicBodyReadStoreHydrated,
  markTopicBodyRead,
} from '@/utils/topicBodyReadStore';

export interface TopicDetailContentProps {
  topicId: number;
  initialReplyId?: number;
  initialReplyFloor?: number;
  initialReplyPage?: number;
  initialReplyAuthor?: string;
  initialReplySnippet?: string;
  /** Render inside a split pane (no Stack.Screen / outer SafeScreen). */
  embedded?: boolean;
  /** Optional back handler when drilled down inside an embedded split pane (e.g. Nodes -> Node -> Topic). */
  onEmbeddedBack?: () => void;
  embeddedBackLabel?: string;
  /** Hiding the button must not disable dismissal after blocking a topic. */
  showEmbeddedBack?: boolean;
  embeddedSinglePane?: boolean;
}

function safeScrollToIndex(
  listRef: React.RefObject<LegendListRef | null>,
  options: { index: number; animated?: boolean; viewPosition?: number },
  fallbackMode: 'top' | 'end' = 'top',
): void {
  try {
    listRef.current?.scrollToIndex(options);
  } catch {
    if (fallbackMode === 'end') {
      listRef.current?.scrollToEnd({ animated: options.animated ?? true });
    } else {
      listRef.current?.scrollToOffset({ offset: 0, animated: options.animated ?? true });
    }
  }
}

export function TopicDetailContent({
  topicId,
  initialReplyId,
  initialReplyFloor,
  initialReplyPage,
  initialReplyAuthor,
  initialReplySnippet,
  embedded = false,
  onEmbeddedBack,
  embeddedBackLabel,
  showEmbeddedBack = true,
  embeddedSinglePane = false,
}: TopicDetailContentProps) {
  const {
    colors,
    replyQuoteMode,
    setReplyQuoteMode,
    replyQuickScrubber,
    replyDefaultSort,
    replySortScope,
  } = useAppTheme();
  const { hasToken, accountKey, hasWebSession, webSession } = useAuth();
  const queryClient = useQueryClient();
  const { recordTopicView } = useBrowsingHistoryActions();
  const { eulaAccepted, acceptEula, isTopicHidden, isUserBlocked, isReplyHidden } = useModeration();
  const { isDuo } = useDuo();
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

  const navigation = useNavigation();
  const useLiquidGlass = Platform.OS === 'ios' && isLiquidGlassAvailable();
  const glassColorScheme = colors.isDark ? 'dark' : 'light';
  // On Android, expo-router NativeTabsView wraps every tab screen in a native SafeAreaView
  // with `edges={{ bottom: true }}` (`insetType: 'system'` when the tab bar is hidden),
  // which already reserves the system navigation bar inset. Adding `insets.bottom` again
  // here would double-pad the bottom bar above the 3-button / gesture navigation bar.
  const bottomSafeInset =
    Platform.OS === 'android' ? spacing.sm : Math.max(insets.bottom, spacing.sm);
  const [replyMenuReady, setReplyMenuReady] = useState(() => Platform.OS !== 'ios' || embedded);

  useEffect(() => {
    if (replyMenuReady) return;
    let timerId: ReturnType<typeof setTimeout> | null = null;
    const rafId = requestAnimationFrame(() => {
      timerId = setTimeout(() => {
        setReplyMenuReady(true);
      }, 320);
    });
    return () => {
      cancelAnimationFrame(rafId);
      if (timerId !== null) clearTimeout(timerId);
    };
  }, [replyMenuReady]);

  const [prevTopicId, setPrevTopicId] = useState(topicId);
  const [duoComposerOpen, setDuoComposerOpen] = useState(false);
  const [isScrubberTouched, setIsScrubberTouched] = useState(false);
  const isScrubberTouchedRef = useRef(false);
  const scrubAlignTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearPendingScrubAlign = useCallback(() => {
    if (scrubAlignTimerRef.current !== null) {
      clearTimeout(scrubAlignTimerRef.current);
      scrubAlignTimerRef.current = null;
    }
  }, []);
  const handleScrubberTouchChange = useCallback(
    (active: boolean) => {
      if (active) {
        clearPendingScrubAlign();
      }
      isScrubberTouchedRef.current = active;
      setIsScrubberTouched(active);
    },
    [clearPendingScrubAlign],
  );
  const [lotteryModalOpen, setLotteryModalOpen] = useState(false);
  const [highlightedReplyId, setHighlightedReplyId] = useState<number | null>(null);
  const {
    newlyArrivedIds: newlyArrivedReplyIds,
    triggerNewlyArrived: triggerNewlyArrivedReplies,
  } = useNewlyArrivedHighlight(topicId);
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

  const initialReplyTarget = useMemo<InitialReplyTarget | null>(() => {
    const candidate: InitialReplyTarget = {
      ...(initialReplyId !== undefined ? { replyId: initialReplyId } : {}),
      ...(initialReplyFloor !== undefined ? { floor: initialReplyFloor } : {}),
      ...(initialReplyPage !== undefined ? { page: initialReplyPage } : {}),
      ...(initialReplyAuthor ? { author: initialReplyAuthor } : {}),
      ...(initialReplySnippet ? { snippet: initialReplySnippet } : {}),
    };
    return hasInitialReplyTarget(candidate) ? candidate : null;
  }, [
    initialReplyId,
    initialReplyFloor,
    initialReplyPage,
    initialReplyAuthor,
    initialReplySnippet,
  ]);
  const hasInitialTarget = Boolean(initialReplyTarget);
  const initialTargetKey = useMemo(() => {
    if (!initialReplyTarget) return null;
    return [
      topicId,
      initialReplyTarget.replyId ?? '',
      initialReplyTarget.floor ?? '',
      initialReplyTarget.page ?? '',
      initialReplyTarget.author ?? '',
      initialReplyTarget.snippet ?? '',
    ].join(':');
  }, [topicId, initialReplyTarget]);

  const [settledInitialTargetKey, setSettledInitialTargetKey] = useState<string | null>(null);
  const [refetchingInitialTargetKey, setRefetchingInitialTargetKey] = useState<string | null>(null);
  const [locateDelayElapsedKey, setLocateDelayElapsedKey] = useState<string | null>(null);
  const [devLocateBannerPreview, setDevLocateBannerPreviewState] = useState(() => {
    if (__DEV__) {
      const { getDevLocateBannerPreviewEnabled } =
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        require('@/dev/mockUpdates') as typeof import('@/dev/mockUpdates');
      return getDevLocateBannerPreviewEnabled();
    }
    return false;
  });
  const [pullUpReady, setPullUpReady] = useState(false);
  const [replySortOrder, setReplySortOrder] = useState<ReplySortOrder>(() =>
    getCachedTopicReplySort(topicId, hasInitialTarget),
  );
  const [hasManualSortOverride, setHasManualSortOverride] = useState(false);
  const [bodyReadOnEntry, setBodyReadOnEntry] = useState(() => isTopicBodyRead(topicId));
  const [isBodyExpanded, setIsBodyExpanded] = useState(false);

  if (!Object.is(prevTopicId, topicId)) {
    setPrevTopicId(topicId);
    setDuoComposerOpen(false);
    setLotteryModalOpen(false);
    setHighlightedReplyId(null);
    setJustPostedReplies([]);
    setJustPostedBanner(null);
    setCollapsedTreeIds(new Set());
    setPinnedLine(null);
    setPreviewChipTarget(null);
    setSettledInitialTargetKey(null);
    setRefetchingInitialTargetKey(null);
    setLocateDelayElapsedKey(null);
    setPullUpReady(false);
    setReplySortOrder(getCachedTopicReplySort(topicId, hasInitialTarget));
    setHasManualSortOverride(false);
    setBodyReadOnEntry(isTopicBodyRead(topicId));
    setIsBodyExpanded(false);
  }

  const bottomBarRef = useRef<TopicBottomBarHandle>(null);
  const listRef = useRef<LegendListRef>(null);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bannerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingScrollReplyIdRef = useRef<number | null>(null);
  const pendingInitialReplyRef = useRef<InitialReplyTarget | null>(initialReplyTarget);
  const targetRequestedAtRef = useRef<number>(0);
  const hasRefetchedForTargetRef = useRef(false);
  const initialScrollRafRef = useRef<number | null>(null);
  const initialScrollInnerRafRef = useRef<number | null>(null);
  const initialLocateSettleRafRef = useRef<number | null>(null);
  const initialLocateRefetchRafRef = useRef<number | null>(null);
  const submittingReplyRef = useRef(false);
  const recordedTopicIdRef = useRef<number | null>(null);
  const isNearBottomRef = useRef(false);
  const isNearTopRef = useRef(true);
  const isDraggingListRef = useRef(false);
  const pullUpReadyRef = useRef(false);
  const restScrollOffsetYRef = useRef<number | null>(null);
  const currentScrollOffsetYRef = useRef<number | null>(null);
  const headerHeightRef = useRef(0);
  const listContentHeightRef = useRef(0);
  const listLayoutHeightRef = useRef(0);
  const listBottomInsetRef = useRef(0);
  const pendingPreserveScrollYRef = useRef<number | null>(null);
  const preserveScrollRafRef = useRef<number | null>(null);
  const userToggledSortRef = useRef(false);
  const hasUserScrolledBodyRef = useRef(false);
  const markedBodyReadRef = useRef(false);
  const measuredBodyHeightRef = useRef(0);

  const lastResetTopicIdRef = useRef(topicId);

  useEffect(() => {
    if (lastResetTopicIdRef.current === topicId) return;
    lastResetTopicIdRef.current = topicId;
    pendingScrollReplyIdRef.current = null;
    isNearBottomRef.current = false;
    isNearTopRef.current = true;
    isDraggingListRef.current = false;
    pullUpReadyRef.current = false;
    restScrollOffsetYRef.current = null;
    currentScrollOffsetYRef.current = null;
    headerHeightRef.current = 0;
    listContentHeightRef.current = 0;
    listBottomInsetRef.current = 0;
    pendingPreserveScrollYRef.current = null;
    userToggledSortRef.current = false;
    hasUserScrolledBodyRef.current = false;
    markedBodyReadRef.current = false;
    measuredBodyHeightRef.current = 0;
    if (preserveScrollRafRef.current !== null) {
      cancelAnimationFrame(preserveScrollRafRef.current);
      preserveScrollRafRef.current = null;
    }
    if (initialScrollRafRef.current !== null) {
      cancelAnimationFrame(initialScrollRafRef.current);
      initialScrollRafRef.current = null;
    }
    if (initialScrollInnerRafRef.current !== null) {
      cancelAnimationFrame(initialScrollInnerRafRef.current);
      initialScrollInnerRafRef.current = null;
    }
    if (initialLocateSettleRafRef.current !== null) {
      cancelAnimationFrame(initialLocateSettleRafRef.current);
      initialLocateSettleRafRef.current = null;
    }
    if (initialLocateRefetchRafRef.current !== null) {
      cancelAnimationFrame(initialLocateRefetchRafRef.current);
      initialLocateRefetchRafRef.current = null;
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
    if (isTopicReplySortStoreHydrated()) return;
    let cancelled = false;
    void hydrateTopicReplySortStore().then(() => {
      if (cancelled || userToggledSortRef.current) return;
      const persisted = getCachedTopicReplySort(topicId, hasInitialTarget);
      setReplySortOrder((curr) => (curr === persisted ? curr : persisted));
    });
    return () => {
      cancelled = true;
    };
  }, [topicId, hasInitialTarget]);

  useEffect(() => {
    if (isTopicBodyReadStoreHydrated()) return;
    // Warm up the store for subsequent visits without retroactively collapsing the current screen.
    void hydrateTopicBodyReadStore();
  }, []);

  useEffect(() => {
    pendingInitialReplyRef.current = initialReplyTarget;
    targetRequestedAtRef.current = Date.now();
    hasRefetchedForTargetRef.current = false;
  }, [topicId, initialReplyTarget]);

  useEffect(() => {
    return () => {
      if (initialScrollRafRef.current !== null) {
        cancelAnimationFrame(initialScrollRafRef.current);
      }
      if (initialScrollInnerRafRef.current !== null) {
        cancelAnimationFrame(initialScrollInnerRafRef.current);
      }
      if (initialLocateSettleRafRef.current !== null) {
        cancelAnimationFrame(initialLocateSettleRafRef.current);
      }
      if (initialLocateRefetchRafRef.current !== null) {
        cancelAnimationFrame(initialLocateRefetchRafRef.current);
      }
      if (preserveScrollRafRef.current !== null) {
        cancelAnimationFrame(preserveScrollRafRef.current);
      }
      if (highlightTimerRef.current) {
        clearTimeout(highlightTimerRef.current);
      }
      if (bannerTimerRef.current) {
        clearTimeout(bannerTimerRef.current);
      }
    };
  }, []);

  const {
    data: topic,
    isLoading: isLoadingTopic,
    isPlaceholderData: isTopicPreview,
    isPaused: isTopicPaused,
    error: topicError,
    refetch: refetchTopic,
  } = useTopicDetail(topicId);

  const expectedReplySource: ReplySource = hasWebSession ? 'web' : hasToken ? 'v2' : 'v1';
  const topicDetailSettled =
    Boolean(topic && topic.id === topicId && !isTopicPreview) ||
    Boolean(topicError) ||
    (!isLoadingTopic && !isTopicPreview);

  const autoTargetSort = useMemo<ReplySortOrder | null>(() => {
    if (!initialReplyTarget || hasManualSortOverride || !topicDetailSettled) return null;
    if (topic && topic.id === topicId && !isTopicPreview) {
      return (
        chooseInitialReplyTargetSort({
          target: initialReplyTarget,
          totalReplies: topic.replies,
          source: expectedReplySource,
        }) ?? 'default'
      );
    }
    return 'default';
  }, [
    expectedReplySource,
    hasManualSortOverride,
    initialReplyTarget,
    isTopicPreview,
    topic,
    topicDetailSettled,
    topicId,
  ]);

  const resolvedReplySortOrder: ReplySortOrder =
    replySortScope === 'global' && (!hasInitialTarget || hasManualSortOverride)
      ? replyDefaultSort
      : replySortOrder;
  const effectiveReplySortOrder: ReplySortOrder = autoTargetSort ?? resolvedReplySortOrder;
  const deferDefaultRepliesForDirection = Boolean(
    initialReplyTarget &&
      !hasManualSortOverride &&
      !topicDetailSettled &&
      isTargetBeyondFirstPage(initialReplyTarget, expectedReplySource),
  );

  const {
    data: defaultRepliesData,
    dataUpdatedAt: defaultRepliesDataUpdatedAt,
    isPending: isPendingDefaultReplies,
    isLoading: isLoadingDefaultReplies,
    isRefetching: isRefetchingDefaultReplies,
    isFetchingNextPage: isFetchingDefaultNextPage,
    hasNextPage: hasDefaultNextPage,
    error: defaultRepliesError,
    refetch: refetchDefaultReplies,
    fetchNextPage: fetchDefaultNextPage,
  } = useTopicReplies(topicId, {
    enabled: effectiveReplySortOrder !== 'latest' && !deferDefaultRepliesForDirection,
  });

  const {
    data: latestRepliesData,
    dataUpdatedAt: latestRepliesDataUpdatedAt,
    isPending: isPendingLatestReplies,
    isLoading: isLoadingLatestReplies,
    isRefetching: isRefetchingLatestReplies,
    isFetchingNextPage: isFetchingLatestNextPage,
    hasNextPage: hasLatestNextPage,
    error: latestRepliesError,
    fetchNextPage: fetchLatestNextPage,
  } = useTopicRepliesLatest(topicId, {
    enabled: effectiveReplySortOrder === 'latest',
    defaultData: defaultRepliesData,
    defaultDataUpdatedAt: defaultRepliesDataUpdatedAt,
    defaultHasNextPage: hasDefaultNextPage,
  });

  const isLatestSort = effectiveReplySortOrder === 'latest';
  const repliesData = isLatestSort ? latestRepliesData : defaultRepliesData;
  const repliesDataUpdatedAt = isLatestSort
    ? latestRepliesDataUpdatedAt
    : defaultRepliesDataUpdatedAt;
  const isPendingReplies = isLatestSort ? isPendingLatestReplies : isPendingDefaultReplies;
  const isLoadingReplies = isLatestSort ? isLoadingLatestReplies : isLoadingDefaultReplies;
  const isRefetchingReplies = isLatestSort
    ? isRefetchingLatestReplies
    : isRefetchingDefaultReplies;
  const isFetchingNextPage = isLatestSort ? isFetchingLatestNextPage : isFetchingDefaultNextPage;
  const hasNextPage = isLatestSort ? hasLatestNextPage : hasDefaultNextPage;
  const repliesError = isLatestSort ? latestRepliesError : defaultRepliesError;
  const fetchNextPage = isLatestSort ? fetchLatestNextPage : fetchDefaultNextPage;

  const refetchLatestReplies = useCallback(
    () =>
      refreshFirstPage(
        queryClient,
        latestReplyOptions(topicId, {
          hasToken,
          accountKey,
          webUsername: webSession?.username,
        }),
      ),
    [accountKey, hasToken, queryClient, topicId, webSession?.username],
  );

  const refetchReplies = isLatestSort ? refetchLatestReplies : refetchDefaultReplies;

  const fallbackRepliesData = isLatestSort ? defaultRepliesData : latestRepliesData;
  const isSwitchingSort =
    !repliesData &&
    Boolean(fallbackRepliesData?.pages.length) &&
    (isPendingReplies || isLoadingReplies) &&
    !repliesError;
  const displayRepliesData = isSwitchingSort ? fallbackRepliesData : repliesData;
  const displaySortOrder: ReplySortOrder = isSwitchingSort
    ? isLatestSort
      ? 'default'
      : 'latest'
    : effectiveReplySortOrder;

  const showRepliesSkeleton =
    !isSwitchingSort &&
    ((topicId > 0 && (isPendingReplies || isLoadingReplies)) || isRefetchingReplies);
  const initialReplySkeletonCount =
    topic?.replies && topic.replies > 0 ? Math.min(5, Math.max(2, topic.replies)) : 3;

  const createReplyMutation = useCreateReply(topicId);
  const appendTopicMutation = useAppendTopic(topicId);
  const { data: currentMember } = useCurrentMember({ enabled: !webSession?.username });
  const { data: actionState, refetch: refetchActionState } = useTopicActionState(topicId);
  const { data: publicTopicTags } = useTopicTags(topicId, {
    enabled: !hasWebSession && !topic?.tags?.length && !isTopicPreview,
  });

  const firstRepliesPage = displayRepliesData?.pages[0] ?? defaultRepliesData?.pages[0];
  const rawPageThreadStyle =
    firstRepliesPage?.source === 'web' ? firstRepliesPage.replyThreadStyle : undefined;
  const pageThreadStyle = resolveEffectiveThreadStyle(rawPageThreadStyle, displaySortOrder);
  // Only remount LegendList when the underlying V2EX web thread style changes (not on sort toggle),
  // so toggling between default/latest keeps the current scroll position intact.
  // Initialize with rawPageThreadStyle to avoid a redundant synchronous re-render on cached mount.
  const [threadStyleTracker, setThreadStyleTracker] = useState<{
    topicId: number;
    style: ReplyThreadStyle | null;
    epoch: number;
  }>(() => ({
    topicId,
    style: rawPageThreadStyle ?? null,
    epoch: 0,
  }));
  if (threadStyleTracker.topicId !== topicId) {
    setThreadStyleTracker({
      topicId,
      style: rawPageThreadStyle ?? null,
      epoch: 0,
    });
  } else if (rawPageThreadStyle !== undefined) {
    if (threadStyleTracker.style === null) {
      setThreadStyleTracker((prev) => ({ ...prev, style: rawPageThreadStyle }));
    } else if (threadStyleTracker.style !== rawPageThreadStyle) {
      setThreadStyleTracker((prev) => ({
        ...prev,
        style: rawPageThreadStyle,
        epoch: prev.epoch + 1,
      }));
    }
  }
  const listStyleEpoch = threadStyleTracker.topicId === topicId ? threadStyleTracker.epoch : 0;
  const shouldFetchThreadStylePref =
    !isPendingReplies && !isLoadingReplies && rawPageThreadStyle === undefined;
  const { data: webThreadStylePref } = useWebReplyThreadStyle(shouldFetchThreadStylePref);
  const updateWebThreadStyleMutation = useUpdateWebReplyThreadStyle();

  const resetReplyRefreshRef = useRef<(() => void) | null>(null);

  const { refreshControl, feedback, showFeedback, clearFeedback } = usePullToRefresh({
    onRefresh: async () => {
      resetReplyRefreshRef.current?.();
      if (isLatestSort) {
        const beforeIds = new Set<number>();
        for (const page of repliesData?.pages ?? []) {
          for (const item of page.items) {
            beforeIds.add(item.id);
          }
        }
        // Refresh topic detail first so latest-head knows the up-to-date reply count across page boundaries.
        const [topicResult] = await Promise.allSettled([refetchTopic()]);
        const [repliesResult] = await Promise.allSettled([refetchLatestReplies()]);
        if (hasWebSession) {
          await Promise.allSettled([refetchActionState()]);
        }
        if (
          beforeIds.size > 0 &&
          repliesResult.status === 'fulfilled' &&
          !repliesResult.value.isError &&
          repliesResult.value.data
        ) {
          const addedIds: number[] = [];
          for (const page of repliesResult.value.data.pages) {
            for (const item of page.items) {
              if (!beforeIds.has(item.id)) {
                addedIds.push(item.id);
              }
            }
          }
          if (addedIds.length > 0) {
            triggerNewlyArrivedReplies(addedIds);
          }
        }
        return [topicResult, repliesResult];
      }
      const tasks: Promise<unknown>[] = [refetchTopic(), refetchDefaultReplies()];
      if (hasWebSession) {
        tasks.push(refetchActionState());
      }
      const [topicResult, repliesResult] = await Promise.allSettled(tasks);
      return [topicResult, repliesResult];
    },
    getItemIds: () => extractQueryDataIds(repliesData),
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

  const supplements = resolveTopicSupplements(topic?.supplements, actionState?.supplements);
  const topicTags = resolveTopicTags(topic?.tags, actionState?.tags, publicTopicTags);
  const currentUsername = webSession?.username || currentMember?.username;
  const isSelfAuthor = Boolean(
    topic?.member?.username &&
    currentUsername &&
    topic.member.username.toLowerCase() === currentUsername.toLowerCase(),
  );
  const isCurrentUserPro = Boolean(
    currentMember?.isPro ||
      (isSelfAuthor && topic?.member?.isPro) ||
      actionState?.canBoost ||
      actionState?.canSticky,
  );
  const canBoostTopic = isSelfAuthor && isCurrentUserPro;
  const canStickyTopic = isSelfAuthor && isCurrentUserPro;
  const isCollected = Boolean(actionState?.isCollected);
  const isTopicThanked = Boolean(actionState?.isThanked);
  const thankedReplySet = useMemo(
    () => new Set(actionState?.thankedReplyIds ?? []),
    [actionState?.thankedReplyIds],
  );

  const handleOpenLotteryRequest = useCallback(() => {
    if (!hasWebSession) {
      Alert.alert('需要网页登录', '开奖需要使用 V2EX 网页登录，是否立即前往登录？', [
        { text: '取消', style: 'cancel' },
        {
          text: '去登录',
          onPress: () => router.push({ pathname: '/web-signin', params: { mode: 'web' } }),
        },
      ]);
      return;
    }
    if (!eulaAccepted) {
      promptEulaConsent(
        () => {
          void acceptEula().then(() => setLotteryModalOpen(true));
        },
        () => {
          router.push({ pathname: '/legal', params: { tab: 'terms' } });
        },
      );
      return;
    }
    setLotteryModalOpen(true);
  }, [acceptEula, eulaAccepted, hasWebSession]);

  const {
    isTogglingFavorite,
    isThankingTopic,
    promptWebLoginForAction,
    handleOpenAppendTopic,
    handleReplyMoreAction,
    handleToggleFavorite,
    handleThankTopic,
    handleThankReply,
    handleOpenMember,
    topicMenu,
  } = useTopicActions({
    topicId,
    topic,
    actionState,
    supplementsCount: supplements?.length ?? 0,
    isSelfAuthor,
    canBoostTopic,
    canStickyTopic,
    isCollected,
    isTopicThanked,
    thankedReplySet,
    onLeaveTopic: handleLeaveTopic,
    onOpenLottery: isSelfAuthor ? handleOpenLotteryRequest : undefined,
  });

  const rawFilteredReplies = useMemo<Reply[]>(
    () => dedupeAndFilterReplies(displayRepliesData?.pages, isReplyHidden, isUserBlocked),
    [displayRepliesData, isReplyHidden, isUserBlocked],
  );

  const replies = useMemo<Reply[]>(() => {
    if (displaySortOrder === 'latest') {
      return sortRepliesForLatest(rawFilteredReplies, pageThreadStyle);
    }
    if (displaySortOrder === 'hot') {
      return sortRepliesByHot(rawFilteredReplies, actionState?.replyThanksMap, pageThreadStyle);
    }
    return rawFilteredReplies;
  }, [actionState?.replyThanksMap, displaySortOrder, pageThreadStyle, rawFilteredReplies]);

  const loadedReplyIdSet = useMemo(() => {
    const ids = new Set<number>();
    for (const page of displayRepliesData?.pages ?? []) {
      for (const item of page.items) {
        ids.add(item.id);
      }
    }
    return ids;
  }, [displayRepliesData]);

  const visibleJustPostedReplies = useMemo(
    () =>
      justPostedReplies.filter((item) => !loadedReplyIdSet.has(item.id) && !isReplyHidden(item.id)),
    [justPostedReplies, loadedReplyIdSet, isReplyHidden],
  );

  const excludedNewReplyIds = useMemo(
    () => new Set(justPostedReplies.map((item) => item.id)),
    [justPostedReplies],
  );

  const isWebThreaded = pageThreadStyle !== undefined;
  const activeWebThreadStyle: ReplyThreadStyle = rawPageThreadStyle ?? webThreadStylePref ?? 'off';

  const {
    useFrostedIosHeader,
    headerBackdropMounted,
    headerBackdropVisibility,
    handleTopicTitleLayout,
    handleTopicScrollBeginDrag,
    handleTopicScroll,
    handleTopicScrollToTop,
    stackScreenOptions,
  } = useTopicScrollHeader({
    embedded,
    topicId,
    listStyleEpoch,
    topicTitle: topic?.title,
    nodeTitle: topic?.node?.title,
    textPrimaryColor: colors.textPrimary,
    insets,
  });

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

  const floorScrubMeta = useMemo(
    () =>
      computeReplyFloorScrubMeta({
        pages: displayRepliesData?.pages,
        totalReplies: topic?.replies,
        hasNextPage: Boolean(hasNextPage),
        sortOrder: displaySortOrder,
      }),
    [displayRepliesData?.pages, displaySortOrder, hasNextPage, topic?.replies],
  );

  const visibleFloorScopeKey = `${topicId}:${displaySortOrder}`;
  const [scrollProgressTracker, setScrollProgressTracker] = useState<{
    scopeKey: string;
    progress: number;
  }>(() => ({
    scopeKey: visibleFloorScopeKey,
    progress: 0,
  }));
  const currentScrollProgress =
    scrollProgressTracker.scopeKey === visibleFloorScopeKey ? scrollProgressTracker.progress : 0;
  const currentVisibleFloor = resolveFloorFromScrollProgress(
    currentScrollProgress,
    floorScrubMeta.totalFloors,
    displaySortOrder,
  );

  const [jumpingFloorTracker, setJumpingFloorTracker] = useState<{
    scopeKey: string;
    targetFloor: number | null;
  }>({
    scopeKey: visibleFloorScopeKey,
    targetFloor: null,
  });
  const jumpingTargetFloor =
    jumpingFloorTracker.scopeKey === visibleFloorScopeKey ? jumpingFloorTracker.targetFloor : null;

  const lastReportedProgressRef = useRef(currentScrollProgress);
  const jumpAutoFetchCountRef = useRef(0);
  const floorScrubMetaRef = useRef({
    scopeKey: visibleFloorScopeKey,
    totalFloors: floorScrubMeta.totalFloors,
    loadedCount: displayReplies.length,
    hasNextPage: Boolean(hasNextPage),
    hasRepliesError: Boolean(repliesError),
  });
  useEffect(() => {
    lastReportedProgressRef.current = currentScrollProgress;
  }, [currentScrollProgress]);
  useEffect(() => {
    floorScrubMetaRef.current = {
      scopeKey: visibleFloorScopeKey,
      totalFloors: floorScrubMeta.totalFloors,
      loadedCount: displayReplies.length,
      hasNextPage: Boolean(hasNextPage),
      hasRepliesError: Boolean(repliesError),
    };
  }, [
    displayReplies.length,
    floorScrubMeta.totalFloors,
    hasNextPage,
    repliesError,
    visibleFloorScopeKey,
  ]);

  const updateScrollProgressFromScroll = useCallback((nextProgress: number) => {
    const quantized =
      nextProgress <= 0 ? 0 : nextProgress >= 1 ? 1 : Math.round(nextProgress * 200) / 200;
    if (quantized !== lastReportedProgressRef.current) {
      lastReportedProgressRef.current = quantized;
      setScrollProgressTracker({
        scopeKey: floorScrubMetaRef.current.scopeKey,
        progress: quantized,
      });
    }
  }, []);

  const triggerReplyHighlight = useCallback((replyId: number, durationMs = 1800) => {
    setHighlightedReplyId(replyId);
    if (highlightTimerRef.current) {
      clearTimeout(highlightTimerRef.current);
    }
    highlightTimerRef.current = setTimeout(() => {
      setHighlightedReplyId((curr) => (curr === replyId ? null : curr));
    }, durationMs);
  }, []);

  const loadedProgressFraction =
    !hasNextPage ||
    Boolean(repliesError) ||
    floorScrubMeta.totalFloors <= 1 ||
    displayReplies.length >= floorScrubMeta.totalFloors
      ? 1
      : Math.min(1, displayReplies.length / floorScrubMeta.totalFloors);

  const scrollToFloorNow = useCallback(
    (targetFloor: number, fallbackMode: 'top' | 'end' = 'top', animated = true) => {
      clearPendingScrubAlign();
      const isBottomTarget =
        !hasNextPage &&
        (displaySortOrder === 'latest'
          ? targetFloor <= 1
          : targetFloor >= floorScrubMeta.totalFloors);
      if (isBottomTarget) {
        listRef.current?.scrollToEnd({ animated });
        lastReportedProgressRef.current = 1;
        setScrollProgressTracker({ scopeKey: visibleFloorScopeKey, progress: 1 });
        return;
      }

      const idx = findTargetIndexForFloor({
        displayReplies,
        targetFloor,
        sortOrder: displaySortOrder,
        totalFloors: floorScrubMeta.totalFloors,
      });
      if (idx < 0) return;

      const targetReply = displayReplies[idx];
      const viewPosition = 0.2;
      safeScrollToIndex(listRef, { index: idx, animated, viewPosition }, fallbackMode);
      if (targetReply) {
        triggerReplyHighlight(targetReply.id, 1400);
      }

      // LegendList estimates unmeasured item heights with `estimatedItemSize`. Once the initial
      // jump renders and measures items near `idx`, do one quiet corrective snap if the user has
      // not started scrolling again.
      const refineDelayMs = animated ? 260 : 100;
      scrubAlignTimerRef.current = setTimeout(() => {
        scrubAlignTimerRef.current = null;
        if (isDraggingListRef.current || isScrubberTouchedRef.current) return;
        safeScrollToIndex(listRef, { index: idx, animated: false, viewPosition }, fallbackMode);
      }, refineDelayMs);

      const rawProgress = computeFloorProgress(targetFloor, floorScrubMeta.totalFloors);
      const targetProgress = displaySortOrder === 'latest' ? 1 - rawProgress : rawProgress;
      lastReportedProgressRef.current = targetProgress;
      setScrollProgressTracker({ scopeKey: visibleFloorScopeKey, progress: targetProgress });
    },
    [
      clearPendingScrubAlign,
      displayReplies,
      displaySortOrder,
      floorScrubMeta.totalFloors,
      hasNextPage,
      triggerReplyHighlight,
      visibleFloorScopeKey,
    ],
  );

  const checkFloorLoaded = useCallback(
    (floor: number) =>
      isFloorLoaded({
        targetFloor: floor,
        minLoadedFloor: floorScrubMeta.minLoadedFloor,
        maxLoadedFloor: floorScrubMeta.maxLoadedFloor,
        sortOrder: displaySortOrder,
        displayRepliesCount: displayReplies.length,
      }),
    [
      displayReplies.length,
      displaySortOrder,
      floorScrubMeta.maxLoadedFloor,
      floorScrubMeta.minLoadedFloor,
    ],
  );

  const pendingLiveScrubProgressRef = useRef<number | null>(null);
  const liveScrubRafRef = useRef<number | null>(null);
  const scrubGeometryRef = useRef({
    totalFloors: floorScrubMeta.totalFloors,
    displayRepliesCount: displayReplies.length,
    hasNextPage: Boolean(hasNextPage),
  });
  useEffect(() => {
    scrubGeometryRef.current = {
      totalFloors: floorScrubMeta.totalFloors,
      displayRepliesCount: displayReplies.length,
      hasNextPage: Boolean(hasNextPage),
    };
  }, [displayReplies.length, floorScrubMeta.totalFloors, hasNextPage]);

  const clearPendingLiveScrub = useCallback(() => {
    pendingLiveScrubProgressRef.current = null;
    if (liveScrubRafRef.current !== null) {
      cancelAnimationFrame(liveScrubRafRef.current);
      liveScrubRafRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      clearPendingLiveScrub();
      clearPendingScrubAlign();
    };
  }, [clearPendingLiveScrub, clearPendingScrubAlign, topicId, displaySortOrder]);

  const handleLiveScrubProgress = useCallback((progress: number) => {
    pendingLiveScrubProgressRef.current = progress;
    if (liveScrubRafRef.current !== null) return;
    liveScrubRafRef.current = requestAnimationFrame(() => {
      liveScrubRafRef.current = null;
      const latestProgress = pendingLiveScrubProgressRef.current;
      pendingLiveScrubProgressRef.current = null;
      if (latestProgress === null) return;

      const geom = scrubGeometryRef.current;
      const fallbackContentHeight = headerHeightRef.current + geom.displayRepliesCount * 96;
      const contentHeight =
        listContentHeightRef.current > headerHeightRef.current
          ? listContentHeightRef.current
          : fallbackContentHeight;
      const offset = computeScrubScrollOffset({
        progress: latestProgress,
        totalFloors: geom.totalFloors,
        displayRepliesCount: geom.displayRepliesCount,
        hasNextPage: geom.hasNextPage,
        contentHeight,
        layoutHeight: listLayoutHeightRef.current,
        bottomInset: listBottomInsetRef.current,
      });
      listRef.current?.scrollToOffset({ offset, animated: false });
    });
  }, []);

  const isInitialTargetLocating = Boolean(
    initialTargetKey && settledInitialTargetKey !== initialTargetKey,
  );
  const isRefetchingInitialTarget = Boolean(
    initialTargetKey && refetchingInitialTargetKey === initialTargetKey,
  );

  useEffect(() => {
    if (!initialTargetKey || !isInitialTargetLocating) return;
    const timer = setTimeout(() => {
      setLocateDelayElapsedKey(initialTargetKey);
    }, INITIAL_REPLY_LOCATE_BANNER_DELAY_MS);
    return () => clearTimeout(timer);
  }, [initialTargetKey, isInitialTargetLocating]);

  const dismissInitialReplyLocate = useCallback(() => {
    pendingInitialReplyRef.current = null;
    if (initialLocateSettleRafRef.current !== null) {
      cancelAnimationFrame(initialLocateSettleRafRef.current);
      initialLocateSettleRafRef.current = null;
    }
    if (initialLocateRefetchRafRef.current !== null) {
      cancelAnimationFrame(initialLocateRefetchRafRef.current);
      initialLocateRefetchRafRef.current = null;
    }
    if (!initialTargetKey) return;
    setSettledInitialTargetKey((curr) => (curr === initialTargetKey ? curr : initialTargetKey));
    setRefetchingInitialTargetKey((curr) => (curr === initialTargetKey ? null : curr));
  }, [initialTargetKey]);

  useEffect(() => {
    if (__DEV__) {
      const { subscribeDevLocateBannerPreview } =
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        require('@/dev/mockUpdates') as typeof import('@/dev/mockUpdates');
      return subscribeDevLocateBannerPreview(setDevLocateBannerPreviewState);
    }
    return undefined;
  }, []);

  const handleCancelInitialReplyLocate = useCallback(() => {
    void Haptics.selectionAsync();
    if (initialTargetKey && isInitialTargetLocating) {
      dismissInitialReplyLocate();
    }
    if (__DEV__ && devLocateBannerPreview) {
      const { setDevLocateBannerPreview } =
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        require('@/dev/mockUpdates') as typeof import('@/dev/mockUpdates');
      setDevLocateBannerPreview(false);
    }
  }, [devLocateBannerPreview, dismissInitialReplyLocate, initialTargetKey, isInitialTargetLocating]);

  const shouldShowInitialLocateBanner = Boolean(
    initialReplyTarget &&
      isInitialTargetLocating &&
      Boolean(topic) &&
      !isTopicModerated &&
      (isFetchingNextPage ||
        isRefetchingInitialTarget ||
        (repliesData?.pages.length ?? 0) > 1 ||
        (locateDelayElapsedKey === initialTargetKey &&
          (deferDefaultRepliesForDirection ||
            isPendingReplies ||
            isLoadingReplies ||
            isRefetchingReplies ||
            isSwitchingSort ||
            Boolean(repliesData)))),
  );

  const locatingReplyMessage = useMemo(() => {
    if (!shouldShowInitialLocateBanner || !initialReplyTarget) return null;
    const activeSource = repliesData?.pages[0]?.source ?? expectedReplySource;
    return formatInitialReplyLocateMessage({
      target: initialReplyTarget,
      source: activeSource,
      sortOrder: effectiveReplySortOrder,
      loadedPagesCount: repliesData?.pages.length ?? 0,
      totalReplies: topic?.replies,
      isRefetching: isRefetchingInitialTarget && isRefetchingReplies,
      isWaitingForDirection: deferDefaultRepliesForDirection,
    });
  }, [
    deferDefaultRepliesForDirection,
    effectiveReplySortOrder,
    expectedReplySource,
    initialReplyTarget,
    isRefetchingInitialTarget,
    isRefetchingReplies,
    repliesData?.pages,
    shouldShowInitialLocateBanner,
    topic?.replies,
  ]);

  const effectiveLocatingReplyMessage =
    locatingReplyMessage ??
    (__DEV__ && devLocateBannerPreview && Boolean(topic) && !isTopicModerated
      ? '正在前往 #248 楼 · 2/4 页'
      : null);

  const handleCancelFloorJump = useCallback(() => {
    clearPendingLiveScrub();
    clearPendingScrubAlign();
    jumpAutoFetchCountRef.current = 0;
    setJumpingFloorTracker({ scopeKey: visibleFloorScopeKey, targetFloor: null });
    if (jumpingTargetFloor === null && isInitialTargetLocating) {
      dismissInitialReplyLocate();
    }
  }, [
    clearPendingLiveScrub,
    clearPendingScrubAlign,
    dismissInitialReplyLocate,
    isInitialTargetLocating,
    jumpingTargetFloor,
    visibleFloorScopeKey,
  ]);

  const handleJumpToTopicTop = useCallback(() => {
    clearPendingLiveScrub();
    clearPendingScrubAlign();
    dismissInitialReplyLocate();
    jumpAutoFetchCountRef.current = 0;
    setJumpingFloorTracker({ scopeKey: visibleFloorScopeKey, targetFloor: null });
    listRef.current?.scrollToOffset({ offset: 0, animated: true });
    lastReportedProgressRef.current = 0;
    setScrollProgressTracker({ scopeKey: visibleFloorScopeKey, progress: 0 });
  }, [clearPendingLiveScrub, clearPendingScrubAlign, dismissInitialReplyLocate, visibleFloorScopeKey]);

  const handleJumpToFloor = useCallback(
    (rawFloor: number) => {
      clearPendingLiveScrub();
      dismissInitialReplyLocate();
      const targetFloor = Math.min(Math.max(1, Math.floor(rawFloor)), floorScrubMeta.totalFloors);
      const needsFetch = shouldFetchMoreForTargetFloor({
        targetFloor,
        totalFloors: floorScrubMeta.totalFloors,
        minLoadedFloor: floorScrubMeta.minLoadedFloor,
        maxLoadedFloor: floorScrubMeta.maxLoadedFloor,
        hasNextPage: Boolean(hasNextPage),
        sortOrder: displaySortOrder,
        displayRepliesCount: displayReplies.length,
      });

      if (!needsFetch) {
        jumpAutoFetchCountRef.current = 0;
        setJumpingFloorTracker({ scopeKey: visibleFloorScopeKey, targetFloor: null });
        scrollToFloorNow(targetFloor, 'top', true);
        return;
      }

      jumpAutoFetchCountRef.current = 0;
      setJumpingFloorTracker({ scopeKey: visibleFloorScopeKey, targetFloor });
      if (!isFetchingNextPage && !repliesError) {
        jumpAutoFetchCountRef.current = 1;
        void fetchNextPage({ cancelRefetch: false });
      }
    },
    [
      clearPendingLiveScrub,
      dismissInitialReplyLocate,
      displayReplies.length,
      displaySortOrder,
      fetchNextPage,
      floorScrubMeta.maxLoadedFloor,
      floorScrubMeta.minLoadedFloor,
      floorScrubMeta.totalFloors,
      hasNextPage,
      isFetchingNextPage,
      repliesError,
      scrollToFloorNow,
      visibleFloorScopeKey,
    ],
  );

  const handleCommitScrubProgress = useCallback(
    (rawProgress: number) => {
      clearPendingLiveScrub();
      clearPendingScrubAlign();
      const clamped = Math.min(1, Math.max(0, Number.isFinite(rawProgress) ? rawProgress : 0));
      if (clamped <= SCRUB_TOP_PROGRESS_THRESHOLD) {
        handleJumpToTopicTop();
        return;
      }
      if (!hasNextPage || Boolean(repliesError) || clamped <= loadedProgressFraction + 0.005) {
        if (clamped >= 1 - SCRUB_TOP_PROGRESS_THRESHOLD) {
          listRef.current?.scrollToEnd({ animated: false });
          lastReportedProgressRef.current = 1;
          setScrollProgressTracker({ scopeKey: visibleFloorScopeKey, progress: 1 });
          return;
        }
        lastReportedProgressRef.current = clamped;
        setScrollProgressTracker({ scopeKey: visibleFloorScopeKey, progress: clamped });
        return;
      }
      const targetFloor = resolveFloorFromScrollProgress(
        clamped,
        floorScrubMeta.totalFloors,
        displaySortOrder,
      );
      handleJumpToFloor(targetFloor);
    },
    [
      clearPendingLiveScrub,
      clearPendingScrubAlign,
      displaySortOrder,
      floorScrubMeta.totalFloors,
      handleJumpToFloor,
      handleJumpToTopicTop,
      hasNextPage,
      loadedProgressFraction,
      repliesError,
      visibleFloorScopeKey,
    ],
  );

  useEffect(() => {
    if (jumpingTargetFloor === null) return;
    if (repliesError) {
      const rafId = requestAnimationFrame(() => {
        setJumpingFloorTracker({ scopeKey: visibleFloorScopeKey, targetFloor: null });
        toastError('定位失败', getErrorMessage(repliesError));
      });
      return () => cancelAnimationFrame(rafId);
    }

    const needsFetch = shouldFetchMoreForTargetFloor({
      targetFloor: jumpingTargetFloor,
      totalFloors: floorScrubMeta.totalFloors,
      minLoadedFloor: floorScrubMeta.minLoadedFloor,
      maxLoadedFloor: floorScrubMeta.maxLoadedFloor,
      hasNextPage: Boolean(hasNextPage),
      sortOrder: displaySortOrder,
      displayRepliesCount: displayReplies.length,
    });

    if (needsFetch) {
      if (jumpAutoFetchCountRef.current >= MAX_JUMP_AUTO_PAGES) {
        const targetFloor = jumpingTargetFloor;
        const rafId = requestAnimationFrame(() => {
          jumpAutoFetchCountRef.current = 0;
          setJumpingFloorTracker({ scopeKey: visibleFloorScopeKey, targetFloor: null });
          scrollToFloorNow(targetFloor, 'end', true);
          toastInfo('已加载部分楼层', '目标楼层较远，可继续下滑或再次点击定位');
        });
        return () => cancelAnimationFrame(rafId);
      }
      if (!isFetchingNextPage) {
        jumpAutoFetchCountRef.current += 1;
        void fetchNextPage({ cancelRefetch: false });
      }
      return;
    }

    const targetFloor = jumpingTargetFloor;
    const rafId = requestAnimationFrame(() => {
      jumpAutoFetchCountRef.current = 0;
      setJumpingFloorTracker({ scopeKey: visibleFloorScopeKey, targetFloor: null });
      scrollToFloorNow(targetFloor, 'end', true);
    });
    return () => cancelAnimationFrame(rafId);
  }, [
    displayReplies.length,
    displaySortOrder,
    fetchNextPage,
    floorScrubMeta.maxLoadedFloor,
    floorScrubMeta.minLoadedFloor,
    floorScrubMeta.totalFloors,
    hasNextPage,
    isFetchingNextPage,
    jumpingTargetFloor,
    repliesError,
    scrollToFloorNow,
    visibleFloorScopeKey,
  ]);

  const quickPagination = useMemo<ReplyQuickPaginationState | null>(() => {
    if (!replyQuickScrubber || !floorScrubMeta.showScrubber) return null;
    return {
      currentFloor: currentVisibleFloor,
      totalFloors: floorScrubMeta.totalFloors,
      scrollProgress: currentScrollProgress,
      loadedProgressFraction,
      sortOrder: displaySortOrder,
      isFloorLoaded: checkFloorLoaded,
      jumpingTargetFloor,
      onJumpToFloor: handleJumpToFloor,
      onLiveScrubProgress: handleLiveScrubProgress,
      onCommitScrubProgress: handleCommitScrubProgress,
      onJumpToTopicTop: handleJumpToTopicTop,
      onCancelJump: handleCancelFloorJump,
    };
  }, [
    checkFloorLoaded,
    currentScrollProgress,
    currentVisibleFloor,
    displaySortOrder,
    floorScrubMeta.showScrubber,
    floorScrubMeta.totalFloors,
    handleCancelFloorJump,
    handleCommitScrubProgress,
    handleJumpToFloor,
    handleJumpToTopicTop,
    handleLiveScrubProgress,
    jumpingTargetFloor,
    loadedProgressFraction,
    replyQuickScrubber,
  ]);

  const linesLayout = useMemo(
    () => (pageThreadStyle === 'lines' ? buildReplyLinesLayout(displayReplies, 5) : null),
    [pageThreadStyle, displayReplies],
  );

  const nestedLayout = useMemo(
    () => (pageThreadStyle === 'nested' ? buildNestedGroupsLayout(displayReplies) : null),
    [pageThreadStyle, displayReplies],
  );

  const quotedRepliesMap = useMemo(() => {
    if (isWebThreaded || !replyQuoteMode) return null;
    const chronologicalReplies =
      displaySortOrder === 'default' ? replies : sortRepliesAscending(replies);
    return buildReplyQuotesMap(chronologicalReplies, topic?.member?.username);
  }, [displaySortOrder, isWebThreaded, replyQuoteMode, replies, topic?.member?.username]);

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
      webUsername: webSession?.username,
      replyQuoteMode,
      pageThreadStyle,
      highlightedReplyId,
      newlyArrivedReplyIds,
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
      webSession?.username,
      replyQuoteMode,
      pageThreadStyle,
      highlightedReplyId,
      newlyArrivedReplyIds,
      quotedRepliesMap,
      treeRowById,
      linesLayout,
      nestedLayout,
      pinnedLineState,
      treeConfig,
      lineConfig,
    ],
  );

  const handleScrollToNewReply = useCallback(
    (replyId: number) => {
      pendingScrollReplyIdRef.current = replyId;
      triggerReplyHighlight(replyId, 1800);
    },
    [triggerReplyHighlight],
  );

  const handleAutoLatestHeadUpdated = useCallback(
    (count: number) => {
      showFeedback({ message: `更新了 ${count} 条`, tone: 'updated' });
    },
    [showFeedback],
  );

  const {
    pendingReplyUpdate,
    bottomRefreshState,
    isRefreshingLatestHead,
    applyPendingReplyUpdate,
    dismissPendingReplyUpdate,
    notifyReachedBottom,
    triggerManualBottomRefresh,
    notifyReachedLatestHead,
    triggerManualLatestHeadRefresh,
    resetOnManualPullRefresh,
  } = useTopicReplyRefresh({
    topicId,
    enabled: !isTopicModerated && topicId > 0,
    sortOrder: effectiveReplySortOrder,
    repliesData,
    repliesDataUpdatedAt,
    hasNextPage: Boolean(hasNextPage),
    isLoadingOrRefetching: isPendingReplies || isLoadingReplies || isRefetchingReplies,
    isFetchingNextPage,
    isSubmittingReply: createReplyMutation.isPending,
    excludedReplyIds: excludedNewReplyIds,
    isReplyHidden,
    isUserBlocked,
    isNearBottomRef,
    isNearTopRef,
    onScrollToNewReply: handleScrollToNewReply,
    onAutoLatestHeadUpdated: handleAutoLatestHeadUpdated,
    onNewRepliesCommitted: triggerNewlyArrivedReplies,
  });

  useEffect(() => {
    resetReplyRefreshRef.current = resetOnManualPullRefresh;
  }, [resetOnManualPullRefresh]);

  const devMockRepliesContextRef = useRef({
    navigation,
    topicId,
    isLatestSort,
    repliesData,
    hasToken,
    accountKey,
    webUsername: webSession?.username,
    triggerNewlyArrivedReplies,
    showFeedback,
  });

  useEffect(() => {
    devMockRepliesContextRef.current = {
      navigation,
      topicId,
      isLatestSort,
      repliesData,
      hasToken,
      accountKey,
      webUsername: webSession?.username,
      triggerNewlyArrivedReplies,
      showFeedback,
    };
  }, [
    accountKey,
    hasToken,
    isLatestSort,
    navigation,
    repliesData,
    showFeedback,
    topicId,
    triggerNewlyArrivedReplies,
    webSession?.username,
  ]);

  useEffect(() => {
    if (__DEV__) {
      const { buildMockIncomingReplies } =
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        require('@/dev/mockUpdatePayloads') as typeof import('@/dev/mockUpdatePayloads');
      const { subscribeDevMockTopicRepliesUpdate } =
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        require('@/dev/mockUpdates') as typeof import('@/dev/mockUpdates');
      return subscribeDevMockTopicRepliesUpdate((count) => {
        const ctx = devMockRepliesContextRef.current;
        if (!ctx.navigation.isFocused() || ctx.topicId <= 0 || !ctx.repliesData?.pages.length) {
          return false;
        }

        const existingReplies = ctx.repliesData.pages.flatMap((page) => page.items);
        const mockReplies = buildMockIncomingReplies(existingReplies, count);
        if (mockReplies.length === 0) return false;

        const queryKey = ctx.isLatestSort
          ? latestReplyOptions(ctx.topicId, {
              hasToken: ctx.hasToken,
              accountKey: ctx.accountKey,
              webUsername: ctx.webUsername,
            }).queryKey
          : replyOptions(ctx.topicId, {
              hasToken: ctx.hasToken,
              accountKey: ctx.accountKey,
              webUsername: ctx.webUsername,
            }).queryKey;

        queryClient.setQueryData<InfiniteData<PaginatedResult<Reply>>>(queryKey, (prev) => {
          if (!prev?.pages.length) return prev;
          if (ctx.isLatestSort) {
            const [head, ...rest] = prev.pages;
            return {
              ...prev,
              pages: [
                { ...head, items: [...sortRepliesDescending(mockReplies), ...head.items] },
                ...rest,
              ],
            };
          }
          const lastIndex = prev.pages.length - 1;
          const lastPage = prev.pages[lastIndex];
          return {
            ...prev,
            pages: [
              ...prev.pages.slice(0, lastIndex),
              { ...lastPage, items: [...lastPage.items, ...mockReplies] },
            ],
          };
        });

        ctx.triggerNewlyArrivedReplies(mockReplies.map((item) => item.id));
        ctx.showFeedback({ message: `更新了 ${mockReplies.length} 条新回复`, tone: 'updated' });
        return true;
      });
    }
    return undefined;
  }, [queryClient]);

  const handleListTouchStart = useCallback(() => {
    bottomBarRef.current?.closeActionsMenu();
  }, []);

  const handleListScrollBeginDrag = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      clearPendingScrubAlign();
      bottomBarRef.current?.closeActionsMenu();
      if (!embedded) {
        handleTopicScrollBeginDrag(event);
      }
      isDraggingListRef.current = true;
      hasUserScrolledBodyRef.current = true;
      dismissInitialReplyLocate();
      setJumpingFloorTracker((prev) =>
        prev.targetFloor !== null ? { ...prev, targetFloor: null } : prev,
      );
      pullUpReadyRef.current = false;
      setPullUpReady(false);
      const y = event.nativeEvent.contentOffset.y;
      const expectedRestY = useFrostedIosHeader ? -(insets.top + IOS_NAV_BAR_ESTIMATED_HEIGHT) : 0;
      if (restScrollOffsetYRef.current === null && Math.abs(y - expectedRestY) <= 28) {
        restScrollOffsetYRef.current = y;
      }
    },
    [
      clearPendingScrubAlign,
      dismissInitialReplyLocate,
      embedded,
      handleTopicScrollBeginDrag,
      insets.top,
      useFrostedIosHeader,
    ],
  );

  const handleListScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      if (!embedded) {
        handleTopicScroll(event);
      }
      const { contentOffset, contentSize, layoutMeasurement, contentInset } = event.nativeEvent;
      if (contentSize.height > 0) {
        listContentHeightRef.current = contentSize.height;
      }
      if (layoutMeasurement.height > 0) {
        listLayoutHeightRef.current = layoutMeasurement.height;
      }
      const bottomInset =
        contentInset && Number.isFinite(contentInset.bottom) && contentInset.bottom > 0
          ? contentInset.bottom
          : 0;
      listBottomInsetRef.current = bottomInset;
      const prevScrollY = currentScrollOffsetYRef.current;
      currentScrollOffsetYRef.current = contentOffset.y;
      const isScrollingUp = prevScrollY !== null && contentOffset.y < prevScrollY - 1;
      const expectedRestY = useFrostedIosHeader ? -(insets.top + IOS_NAV_BAR_ESTIMATED_HEIGHT) : 0;
      const restOffsetY = restScrollOffsetYRef.current ?? expectedRestY;
      const geometry = {
        contentOffsetY: contentOffset.y,
        layoutHeight: layoutMeasurement.height,
        contentHeight: contentSize.height,
        restOffsetY,
      };

      if (!isScrubberTouchedRef.current) {
        const meta = floorScrubMetaRef.current;
        const nextProgress = computeScrollProgress({
          contentOffsetY: contentOffset.y,
          restOffsetY,
          contentHeight: contentSize.height,
          layoutHeight: layoutMeasurement.height,
          bottomInset,
          totalFloors: meta.totalFloors,
          loadedCount: meta.loadedCount,
          hasNextPage: meta.hasNextPage,
          hasRepliesError: meta.hasRepliesError,
        });
        updateScrollProgressFromScroll(nextProgress);
      }

      const nearBottom = isScrollNearBottom(geometry);
      isNearBottomRef.current = nearBottom;
      const latestHeadGeometry = {
        contentOffsetY: contentOffset.y,
        repliesStartY: headerHeightRef.current,
        layoutHeight: layoutMeasurement.height,
        restOffsetY,
      };
      const nearLatestHead = isScrollNearLatestHead(latestHeadGeometry);
      isNearTopRef.current = isScrollNearTop(geometry) || (isLatestSort && nearLatestHead);

      if (
        !markedBodyReadRef.current &&
        !bodyReadOnEntry &&
        hasScrolledPastTopicBody({
          isTopicPreview,
          hasUserScrolled: hasUserScrolledBodyRef.current,
          bodyHeight: measuredBodyHeightRef.current,
          repliesStartY: headerHeightRef.current,
          contentOffsetY: contentOffset.y,
          layoutHeight: layoutMeasurement.height,
          hasReplies: (topic?.replies ?? 0) > 0 || replies.length > 0,
        })
      ) {
        markedBodyReadRef.current = true;
        markTopicBodyRead(topicId);
      }

      if (
        isLatestSort &&
        isScrollingUp &&
        nearLatestHead &&
        !isSwitchingSort &&
        !isFetchingNextPage &&
        !isRefetchingReplies &&
        !repliesError &&
        contentSize.height > 0
      ) {
        notifyReachedLatestHead();
      }

      if (
        !isLatestSort &&
        nearBottom &&
        !hasNextPage &&
        !isFetchingNextPage &&
        !isRefetchingReplies &&
        !repliesError &&
        contentSize.height > 0
      ) {
        notifyReachedBottom();
      }

      if (
        !isLatestSort &&
        Platform.OS === 'ios' &&
        isDraggingListRef.current &&
        !hasNextPage &&
        !isFetchingNextPage &&
        !isRefetchingReplies &&
        !repliesError &&
        replies.length > 0 &&
        bottomRefreshState.kind !== 'checking'
      ) {
        const overscroll = computeBottomOverscroll(geometry);
        const nextReady = overscroll >= TOPIC_PULL_UP_TRIGGER_OFFSET;
        if (nextReady !== pullUpReadyRef.current) {
          pullUpReadyRef.current = nextReady;
          setPullUpReady(nextReady);
          if (nextReady) {
            void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
          }
        }
      }
    },
    [
      bodyReadOnEntry,
      bottomRefreshState.kind,
      embedded,
      handleTopicScroll,
      hasNextPage,
      insets.top,
      isFetchingNextPage,
      isLatestSort,
      isRefetchingReplies,
      isSwitchingSort,
      isTopicPreview,
      notifyReachedBottom,
      notifyReachedLatestHead,
      replies.length,
      repliesError,
      topic?.replies,
      topicId,
      updateScrollProgressFromScroll,
      useFrostedIosHeader,
    ],
  );

  const handleListScrollEndDrag = useCallback(() => {
    isDraggingListRef.current = false;
    if (pullUpReadyRef.current) {
      pullUpReadyRef.current = false;
      setPullUpReady(false);
      if (!isLatestSort) {
        triggerManualBottomRefresh();
      }
    }
  }, [isLatestSort, triggerManualBottomRefresh]);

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
        safeScrollToIndex(listRef, {
          index: 0,
          animated: true,
          viewPosition: 0.45,
        });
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
      safeScrollToIndex(
        listRef,
        {
          index: idx,
          animated: true,
          viewPosition: isLatestSort ? 0.2 : 0.5,
        },
        isLatestSort ? 'top' : 'end',
      );
    });
    return () => cancelAnimationFrame(rafId);
  }, [displayReplies, isLatestSort]);

  const handleToggleQuoteMode = useCallback(() => {
    void Haptics.selectionAsync();
    setReplyQuoteMode(!replyQuoteMode);
  }, [replyQuoteMode, setReplyQuoteMode]);

  const handleSelectReplySort = useCallback(
    (next: ReplySortOrder) => {
      if (next === effectiveReplySortOrder) return;
      void Haptics.selectionAsync();
      userToggledSortRef.current = true;
      dismissInitialReplyLocate();
      setHasManualSortOverride(true);
      pullUpReadyRef.current = false;
      setPullUpReady(false);
      setPinnedLine(null);
      if (currentScrollOffsetYRef.current !== null) {
        pendingPreserveScrollYRef.current = currentScrollOffsetYRef.current;
      }
      setTopicReplySort(topicId, next);
      setReplySortOrder(next);
    },
    [dismissInitialReplyLocate, effectiveReplySortOrder, topicId],
  );

  const handleHeaderLayout = useCallback((event: LayoutChangeEvent) => {
    headerHeightRef.current = event.nativeEvent.layout.height;
  }, []);

  const handleBodyLayout = useCallback((height: number) => {
    if (!Number.isFinite(height) || height <= 0) return;
    measuredBodyHeightRef.current = height;
  }, []);

  const handleToggleBodyExpanded = useCallback(() => {
    setIsBodyExpanded((prev) => !prev);
  }, []);

  const handleManualLatestHeadRefresh = useCallback(() => {
    void Haptics.selectionAsync();
    void triggerManualLatestHeadRefresh().then((result) => {
      if (result.outcome === 'updated') {
        showFeedback({ message: `更新了 ${result.count} 条`, tone: 'updated' });
      } else if (result.outcome === 'upToDate') {
        showFeedback({ message: '已是最新', tone: 'upToDate' });
      } else if (result.outcome === 'error') {
        toastError('刷新失败', '请检查网络连接后重试');
      }
    });
  }, [showFeedback, triggerManualLatestHeadRefresh]);

  useEffect(() => {
    if (isSwitchingSort) return;
    const savedY = pendingPreserveScrollYRef.current;
    if (savedY === null) return;
    pendingPreserveScrollYRef.current = null;
    if (preserveScrollRafRef.current !== null) {
      cancelAnimationFrame(preserveScrollRafRef.current);
    }
    preserveScrollRafRef.current = requestAnimationFrame(() => {
      preserveScrollRafRef.current = null;
      const currentY = currentScrollOffsetYRef.current;
      if (currentY === null || Math.abs(currentY - savedY) > 2) {
        listRef.current?.scrollToOffset({ offset: savedY, animated: false });
      }
    });
  }, [displaySortOrder, displayReplies, isSwitchingSort]);

  const handleSelectWebThreadStyle = useCallback(
    async (nextStyle: ReplyThreadStyle): Promise<boolean> => {
      if (nextStyle === activeWebThreadStyle) {
        return true;
      }
      const successMsg = `已切换为「${getReplyThreadStyleMeta(nextStyle).shortLabel}」`;
      try {
        await updateWebThreadStyleMutation.mutateAsync(nextStyle);
        setCollapsedTreeIds(new Set());
        setPinnedLine(null);
        toastSuccess(successMsg, {
          iosIcon: 'checkmark.circle.fill',
          iosIconColor: colors.brand,
        });
        return true;
      } catch (err) {
        toastError('切换楼中楼样式失败', getErrorMessage(err));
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
      const targetIndex = displayReplies.findIndex((item) => item.id === quoted.reply.id);
      const scrollIndex = targetIndex !== -1 ? targetIndex : quoted.listIndex;
      safeScrollToIndex(listRef, {
        index: scrollIndex,
        animated: true,
        viewPosition: 0.2,
      });
      triggerReplyHighlight(quoted.reply.id, 1400);
    },
    [displayReplies, triggerReplyHighlight],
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
        safeScrollToIndex(listRef, {
          index: idx,
          animated: true,
          viewPosition: 0.25,
        });
        triggerReplyHighlight(target.id, 1600);
        return;
      }

      const loadedPagesCount = repliesData?.pages.length ?? 0;
      const lastLoadedPageNum =
        loadedPagesCount > 0 ? repliesData?.pages[loadedPagesCount - 1]?.page : undefined;
      const canFetchAdjacentPage = isLatestSort
        ? Boolean(lastLoadedPageNum && targetPage === lastLoadedPageNum - 1)
        : targetPage === loadedPagesCount + 1;
      if (targetReplyId && canFetchAdjacentPage && hasNextPage && !isFetchingNextPage) {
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
      isLatestSort,
      pageThreadStyle,
      replies,
      repliesData?.pages,
      triggerReplyHighlight,
    ],
  );

  const scheduleInitialScrollToReply = useCallback(
    (replyId: number, idx: number, fallbackMode: 'top' | 'end') => {
      triggerReplyHighlight(replyId, 2400);
      if (initialScrollRafRef.current !== null) {
        cancelAnimationFrame(initialScrollRafRef.current);
      }
      if (initialScrollInnerRafRef.current !== null) {
        cancelAnimationFrame(initialScrollInnerRafRef.current);
      }
      initialScrollRafRef.current = requestAnimationFrame(() => {
        initialScrollRafRef.current = null;
        initialScrollInnerRafRef.current = requestAnimationFrame(() => {
          initialScrollInnerRafRef.current = null;
          safeScrollToIndex(
            listRef,
            {
              index: idx,
              animated: true,
              viewPosition: 0.25,
            },
            fallbackMode,
          );
        });
      });
    },
    [triggerReplyHighlight],
  );

  useEffect(() => {
    const pending = pendingInitialReplyRef.current;
    if (!pending) return;

    const settleLocate = () => {
      pendingInitialReplyRef.current = null;
      if (!initialTargetKey) return;
      if (initialLocateSettleRafRef.current !== null) {
        cancelAnimationFrame(initialLocateSettleRafRef.current);
      }
      initialLocateSettleRafRef.current = requestAnimationFrame(() => {
        initialLocateSettleRafRef.current = null;
        setSettledInitialTargetKey((curr) =>
          curr === initialTargetKey ? curr : initialTargetKey,
        );
        setRefetchingInitialTargetKey((curr) => (curr === initialTargetKey ? null : curr));
      });
    };

    if (userToggledSortRef.current || hasUserScrolledBodyRef.current) {
      settleLocate();
      return;
    }

    if (
      deferDefaultRepliesForDirection ||
      isSwitchingSort ||
      isPendingReplies ||
      isLoadingReplies ||
      isRefetchingReplies
    ) {
      return;
    }
    if (repliesError) {
      settleLocate();
      toastError('定位目标回复失败', getErrorMessage(repliesError));
      return;
    }
    if (!repliesData || repliesData.pages.length === 0) return;

    const jumpToMatched = (matched: Reply): boolean => {
      if (pageThreadStyle === 'tree') {
        const toUnfold = findAncestorsToUnfold(replies, matched.id, collapsedTreeIds);
        if (toUnfold.length > 0) {
          setCollapsedTreeIds((prev) => {
            const next = new Set(prev);
            for (const id of toUnfold) next.delete(id);
            return next;
          });
          return true;
        }
      }

      const idx = displayReplies.findIndex((item) => item.id === matched.id);
      if (idx === -1) return false;
      settleLocate();
      scheduleInitialScrollToReply(matched.id, idx, isLatestSort ? 'top' : 'end');
      return true;
    };

    const matched = findMatchingReply(replies, pending, { allowFloorFallback: false });
    if (matched && jumpToMatched(matched)) {
      return;
    }

    const activeSource = repliesData.pages[0].source;
    const estimatedTargetPage = resolveTargetPageForSource(pending, activeSource);

    const shouldFetchMore = shouldAutoFetchMoreForTarget({
      target: pending,
      sortOrder: effectiveReplySortOrder,
      loadedPages: repliesData.pages,
      hasNextPage: Boolean(hasNextPage),
    });

    if (shouldFetchMore) {
      if (!isFetchingNextPage) {
        void fetchNextPage({ cancelRefetch: false });
      }
      return;
    }

    if (!isFetchingNextPage) {
      if (
        !hasRefetchedForTargetRef.current &&
        repliesDataUpdatedAt > 0 &&
        repliesDataUpdatedAt < targetRequestedAtRef.current
      ) {
        hasRefetchedForTargetRef.current = true;
        if (initialTargetKey) {
          if (initialLocateRefetchRafRef.current !== null) {
            cancelAnimationFrame(initialLocateRefetchRafRef.current);
          }
          initialLocateRefetchRafRef.current = requestAnimationFrame(() => {
            initialLocateRefetchRafRef.current = null;
            setRefetchingInitialTargetKey(initialTargetKey);
          });
        }
        if (pending.floor && topic && pending.floor > topic.replies) {
          void refetchTopic();
        }
        void refetchReplies();
        return;
      }

      const fallbackMatched = findMatchingReply(replies, pending, { allowFloorFallback: true });
      if (fallbackMatched && jumpToMatched(fallbackMatched)) {
        return;
      }
      settleLocate();
      const floorHint = pending.floor ? ` #${pending.floor}` : '';
      toastInfo(
        estimatedTargetPage
          ? `目标回复${floorHint} 位于第 ${estimatedTargetPage} 页`
          : `未找到目标回复${floorHint}`,
        hasNextPage ? '请继续翻页加载更多回复后查看' : undefined,
      );
    }
  }, [
    collapsedTreeIds,
    deferDefaultRepliesForDirection,
    displayReplies,
    effectiveReplySortOrder,
    fetchNextPage,
    hasNextPage,
    initialReplyTarget,
    initialTargetKey,
    isFetchingNextPage,
    isLatestSort,
    isLoadingReplies,
    isPendingReplies,
    isRefetchingReplies,
    isSwitchingSort,
    pageThreadStyle,
    refetchReplies,
    refetchTopic,
    replies,
    repliesData,
    repliesDataUpdatedAt,
    repliesError,
    scheduleInitialScrollToReply,
    topic,
    topicId,
  ]);

  const handlePressPreviewChip = useCallback((chip: ReplyChipRef) => {
    setPreviewChipTarget({
      replyId: chip.targetReplyId,
      page: chip.targetPage,
      floor: chip.floor,
    });
  }, []);

  /** Opens the composer, or forwards the intent to it when it is already open. */
  const openComposerWith = useCallback(
    (intent: ReplyComposerIntent | null) => {
      if (!hasWebSession) {
        promptWebLoginForAction('发表回复');
        return;
      }
      bottomBarRef.current?.open(intent);
    },
    [hasWebSession, promptWebLoginForAction],
  );

  const handleOpenComposer = useCallback(() => openComposerWith(null), [openComposerWith]);

  const handleReplyToUser = useCallback(
    (username: string) => {
      openComposerWith({ type: 'mention', username });
    },
    [openComposerWith],
  );

  const handleReplyToReply = useCallback(
    (target: Reply) => {
      openComposerWith({ type: 'reply', target });
    },
    [openComposerWith],
  );

  const submitReplyNow = async (trimmed: string, parentReplyId?: number) => {
    if (submittingReplyRef.current || createReplyMutation.isPending) return;
    submittingReplyRef.current = true;
    const brandColor = colors.brand;
    await createReplyMutation
      .mutateAsync({
        content: trimmed,
        parentReplyId,
        sortOrder: effectiveReplySortOrder,
      })
      .then(({ reply, insertedIntoList }) => {
        // Drop any pre-reply buffered snapshot so edge auto-refresh or banner tap cannot
        // overwrite the freshly inserted reply.
        dismissPendingReplyUpdate();
        bottomBarRef.current?.close({ clearDraft: true });

        if (insertedIntoList) {
          dismissJustPostedBanner();
          pendingScrollReplyIdRef.current = reply.id;
          triggerReplyHighlight(reply.id, 1800);
          toastSuccess('回复已发布', {
            iosIcon: 'bubble.left.fill',
            iosIconColor: brandColor,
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
      })
      .catch((err) => {
        toastError('回复失败', getErrorMessage(err));
      })
      .finally(() => {
        submittingReplyRef.current = false;
      });
  };

  const handleSubmitReply = (payload: string, parentReplyId?: number) => {
    if (submittingReplyRef.current || createReplyMutation.isPending) return;
    if (!payload) return;
    if (!hasWebSession) {
      promptWebLoginForAction('发表回复');
      return;
    }

    if (!eulaAccepted) {
      promptEulaConsent(
        () => {
          void acceptEula().then(() => submitReplyNow(payload, parentReplyId));
        },
        () => {
          router.push({ pathname: '/legal', params: { tab: 'terms' } });
        },
      );
      return;
    }

    void submitReplyNow(payload, parentReplyId);
  };

  const runLotteryDraw = useCallback(
    async ({
      count,
      template,
      signal,
      onProgress,
    }: ReplyLotteryTestPayload): Promise<ReplyLotteryTestResult> => {
      const cachedPages: PaginatedResult<Reply>[] = [];
      for (const sourceData of [defaultRepliesData, latestRepliesData]) {
        for (const page of sourceData?.pages ?? []) {
          cachedPages.push(page);
        }
      }

      const allReplies = await collectAllTopicRepliesForLottery({
        cachedPages,
        totalRepliesHint: topic?.replies,
        defaultSource: hasWebSession || !hasToken ? 'web' : 'v2',
        fetchPage: (pageNum, source) =>
          topics.replies(topicId, { page: pageNum, source }, () => Boolean(topic?.replies)),
        signal,
        onProgress,
      });

      const candidates = buildLotteryCandidates(allReplies, topic?.member?.username);
      const winners = drawLotteryWinners(candidates, count);
      const content = formatLotteryPublishContent(winners, template);

      return {
        content,
        totalRepliesCount: allReplies.length,
        validCandidatesCount: candidates.length,
        winnersCount: winners.length,
      };
    },
    [
      defaultRepliesData,
      hasToken,
      hasWebSession,
      latestRepliesData,
      topic?.member?.username,
      topic?.replies,
      topicId,
    ],
  );

  const handleExecuteLottery = useCallback(
    async ({
      count,
      publishMode,
      template,
      signal,
      onProgress,
      onPublishing,
    }: ReplyLotterySubmitPayload) => {
      if (!hasWebSession) {
        setLotteryModalOpen(false);
        promptWebLoginForAction('开奖');
        return;
      }

      const { content } = await runLotteryDraw({ count, template, signal, onProgress });

      onPublishing();

      const publishOutcome = await publishLotteryResult({
        publishMode,
        content,
        publishAppend: async (body) => {
          await appendTopicMutation.mutateAsync({
            content: body,
            syntax: 'markdown',
          });
        },
        publishReply: (body) =>
          createReplyMutation.mutateAsync({
            content: body,
            sortOrder: effectiveReplySortOrder,
          }),
      });

      if (publishOutcome.actualMode === 'append') {
        setLotteryModalOpen(false);
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        toastSuccess('开奖结果已添加附言', {
          iosIcon: 'gift.fill',
          iosIconColor: colors.brand,
        });
        return;
      }

      const { reply, insertedIntoList } = publishOutcome.replyResult!;
      const successTitle = publishOutcome.fellBackFromAppend
        ? '附言失败，已改为发表回复'
        : '开奖结果已发表回复';
      dismissPendingReplyUpdate();
      setLotteryModalOpen(false);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);

      if (insertedIntoList) {
        dismissJustPostedBanner();
        pendingScrollReplyIdRef.current = reply.id;
        triggerReplyHighlight(reply.id, 1800);
        toastSuccess(successTitle, {
          iosIcon: 'gift.fill',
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
        toastSuccess(successTitle, {
          iosIcon: 'gift.fill',
          iosIconColor: colors.brand,
        });
      }
    },
    [
      appendTopicMutation,
      colors.brand,
      createReplyMutation,
      dismissJustPostedBanner,
      dismissPendingReplyUpdate,
      effectiveReplySortOrder,
      hasWebSession,
      promptWebLoginForAction,
      runLotteryDraw,
      triggerReplyHighlight,
    ],
  );

  const showInlineLotteryEntry = useMemo(
    () =>
      isSelfAuthor &&
      shouldShowTopicLotteryEntry({
        topic,
        supplements,
        replies,
      }),
    [isSelfAuthor, replies, supplements, topic],
  );

  const headerComponent = topic ? (
    <TopicDetailHeader
      topicId={topicId}
      topic={topic}
      supplements={supplements}
      tags={topicTags}
      embedded={embedded}
      useFrostedIosHeader={useFrostedIosHeader}
      isTopicPreview={isTopicPreview}
      isTopicPaused={isTopicPaused}
      isSelfAuthor={isSelfAuthor}
      hasWebSession={hasWebSession}
      activeWebThreadStyle={activeWebThreadStyle}
      isSavingThreadStyle={updateWebThreadStyleMutation.isPending}
      replyQuoteMode={replyQuoteMode}
      replySortOrder={effectiveReplySortOrder}
      isSwitchingSort={isSwitchingSort}
      isRefreshingLatestHead={isRefreshingLatestHead}
      visibleJustPostedReplies={visibleJustPostedReplies}
      highlightedReplyId={highlightedReplyId}
      bodyReadOnEntry={bodyReadOnEntry}
      isBodyExpanded={isBodyExpanded}
      onHeaderLayout={handleHeaderLayout}
      onTopicTitleLayout={handleTopicTitleLayout}
      onBodyLayout={handleBodyLayout}
      onToggleBodyExpanded={handleToggleBodyExpanded}
      onOpenMember={handleOpenMember}
      onJumpToReply={handleJumpToReply}
      onOpenAppendTopic={handleOpenAppendTopic}
      onOpenLottery={showInlineLotteryEntry ? handleOpenLotteryRequest : undefined}
      onSelectWebThreadStyle={handleSelectWebThreadStyle}
      onToggleQuoteMode={handleToggleQuoteMode}
      onSelectReplySort={handleSelectReplySort}
      onRefreshLatestHead={handleManualLatestHeadRefresh}
      onCollapseJustPosted={() => setJustPostedReplies([])}
      onReplyToUser={handleReplyToUser}
      onReplyToReply={handleReplyToReply}
    />
  ) : null;

  const composerReplies = useMemo(
    () =>
      visibleJustPostedReplies.length === 0 ? replies : [...replies, ...visibleJustPostedReplies],
    [replies, visibleJustPostedReplies],
  );
  const handleLoadMoreMentionReplies = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage && !isRefetchingReplies) {
      void fetchNextPage({ cancelRefetch: false });
    }
  }, [fetchNextPage, hasNextPage, isFetchingNextPage, isRefetchingReplies]);
  const hideIdleBottomBar = isDuo && !embedded;
  const bannerBottomOffset = hideIdleBottomBar ? bottomSafeInset + 12 : bottomSafeInset + 58;

  const handleToolbarScrubberTap = useCallback(() => {
    bottomBarRef.current?.tapScrubber();
  }, []);

  const handleToolbarScrubStart = useCallback((percent: number) => {
    bottomBarRef.current?.startScrub(percent);
  }, []);

  const handleToolbarScrubPercentChange = useCallback((percent: number) => {
    bottomBarRef.current?.updateScrubPercent(percent);
  }, []);

  const handleToolbarScrubEnd = useCallback((finalProgress: number, shouldCommit: boolean) => {
    bottomBarRef.current?.endScrub(finalProgress, shouldCommit);
  }, []);

  const getReplyItemType = useCallback(
    (item: Reply) =>
      computeReplyItemType(item, pageThreadStyle, Boolean(quotedRepliesMap?.get(item.id)?.length)),
    [pageThreadStyle, quotedRepliesMap],
  );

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
        <ReplyMenuReadyContext.Provider value={replyMenuReady}>
          <LegendList
            key={`${topicId}-${listStyleEpoch}`}
          ref={listRef}
          data={displayReplies}
          extraData={listExtraData}
          keyExtractor={(item) => String(item.id)}
          getItemType={getReplyItemType}
          estimatedItemSize={96}
          recycleItems
          contentInsetAdjustmentBehavior={embedded ? 'never' : 'automatic'}
          keyboardDismissMode="interactive"
          keyboardShouldPersistTaps="handled"
          onScroll={handleListScroll}
          onContentSizeChange={(_w, h) => {
            if (h > 0) listContentHeightRef.current = h;
          }}
          onLayout={(event) => {
            const h = event.nativeEvent.layout.height;
            if (h > 0) listLayoutHeightRef.current = h;
          }}
          onTouchStart={handleListTouchStart}
          onScrollBeginDrag={handleListScrollBeginDrag}
          onScrollEndDrag={handleListScrollEndDrag}
          onScrollToTop={embedded ? undefined : handleTopicScrollToTop}
          scrollEventThrottle={16}
          ListHeaderComponent={headerComponent}
          contentContainerStyle={[
            styles.listContent,
            useLiquidGlass && !hideIdleBottomBar
              ? { paddingBottom: Math.max(insets.bottom, spacing.md) + 84 }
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
              isNewlyArrived={newlyArrivedReplyIds.has(item.id)}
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
              currentUsername={webSession?.username}
              onMoreAction={handleReplyMoreAction}
            />
          )}
          onEndReached={() => {
            if (hasNextPage && !isFetchingNextPage && !isRefetchingReplies && !repliesError) {
              void fetchNextPage({ cancelRefetch: false });
            } else if (
              !isLatestSort &&
              !hasNextPage &&
              !isFetchingNextPage &&
              !isRefetchingReplies &&
              !repliesError
            ) {
              notifyReachedBottom();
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
            <TopicRepliesFooter
              isLoadingMore={isFetchingNextPage}
              hasMore={Boolean(hasNextPage) && !repliesError}
              hasItems={replies.length > 0}
              hasError={Boolean(repliesError)}
              pullUpReady={isLatestSort ? false : pullUpReady}
              bottomRefreshState={bottomRefreshState}
              sortOrder={effectiveReplySortOrder}
              onRetryError={() => void refetchReplies()}
              onManualRefresh={triggerManualBottomRefresh}
            />
          }
          />
        </ReplyMenuReadyContext.Provider>
      )}

      {/* Bottom action / reply bar: owns composer open state to avoid full-screen re-renders */}
      {!isTopicModerated ? (
        <TopicBottomBar
          ref={bottomBarRef}
          topicId={topicId}
          useLiquidGlass={useLiquidGlass}
          glassColorScheme={glassColorScheme}
          bottomSafeInset={bottomSafeInset}
          hideIdleBar={hideIdleBottomBar}
          isCollected={isCollected}
          isTopicThanked={isTopicThanked}
          isTogglingFavorite={isTogglingFavorite}
          isThankingTopic={isThankingTopic}
          replies={composerReplies}
          opUsername={topic?.member?.username}
          hasMoreReplies={Boolean(hasNextPage) && !repliesError}
          isLoadingMoreReplies={isFetchingNextPage}
          onLoadMoreReplies={handleLoadMoreMentionReplies}
          isSubmittingReply={createReplyMutation.isPending}
          justPostedBanner={justPostedBanner}
          pendingRepliesCount={pendingReplyUpdate?.count ?? 0}
          bannerBottomOffset={bannerBottomOffset}
          onViewJustPostedReply={handleViewJustPostedReply}
          onDismissJustPostedBanner={dismissJustPostedBanner}
          onApplyPendingReplies={applyPendingReplyUpdate}
          onDismissPendingReplies={dismissPendingReplyUpdate}
          onRequestOpenComposer={handleOpenComposer}
          onSubmitReply={handleSubmitReply}
          onComposerOpenChange={hideIdleBottomBar ? setDuoComposerOpen : undefined}
          onToggleFavorite={() => void handleToggleFavorite()}
          onThankTopic={handleThankTopic}
          pagination={quickPagination}
          onScrubberTouchChange={handleScrubberTouchChange}
        />
      ) : null}

      {effectiveLocatingReplyMessage ? (
        <LocatingReplyBanner
          message={effectiveLocatingReplyMessage}
          topOffset={
            useFrostedIosHeader ? insets.top + IOS_NAV_BAR_ESTIMATED_HEIGHT + spacing.xxl : spacing.xl
          }
          useLiquidGlass={useLiquidGlass}
          onCancel={handleCancelInitialReplyLocate}
        />
      ) : null}

      <RefreshFeedbackPill
        feedback={effectiveLocatingReplyMessage ? null : feedback}
        onHidden={clearFeedback}
        topOffset={
          useFrostedIosHeader ? insets.top + IOS_NAV_BAR_ESTIMATED_HEIGHT + spacing.sm : spacing.sm
        }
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

      {isSelfAuthor ? (
        <ReplyLotteryModal
          visible={lotteryModalOpen}
          totalReplies={topic?.replies}
          canAppend={actionState?.canAppend}
          onClose={() => setLotteryModalOpen(false)}
          onSubmit={handleExecuteLottery}
          onTestDraw={__DEV__ ? runLotteryDraw : undefined}
        />
      ) : null}
    </>
  );

  const effectiveStackScreenOptions = useMemo(
    () => ({
      ...stackScreenOptions,
      gestureEnabled: !isScrubberTouched,
    }),
    [isScrubberTouched, stackScreenOptions],
  );

  const moreMenu = !isTopicModerated ? (
    <TopicMoreMenu menu={topicMenu} embedded={embedded} />
  ) : null;

  if (embedded) {
    return (
      <TopicEmbeddedHeader
        topicId={topicId}
        nodeTitle={topic?.node?.title}
        showEmbeddedBack={showEmbeddedBack}
        onEmbeddedBack={onEmbeddedBack}
        embeddedBackLabel={embeddedBackLabel}
        embeddedSinglePane={embeddedSinglePane}
        moreMenu={moreMenu}
      >
        {mainBody}
      </TopicEmbeddedHeader>
    );
  }

  return (
    <SafeScreen>
      <Stack.Screen options={effectiveStackScreenOptions} />
      {moreMenu}
      {!isTopicModerated && isDuo && !duoComposerOpen ? (
        <Stack.Toolbar
          placement="bottom"
          tintColor={colors.textPrimary}
          backgroundColor={colors.card}
        >
          <Stack.Toolbar.Menu
            icon="star"
            tintColor={isCollected || isTopicThanked ? colors.brand : undefined}
            accessibilityLabel="收藏与感谢"
          >
            <Stack.Toolbar.MenuAction
              icon={isCollected ? 'bookmark.fill' : 'bookmark'}
              disabled={isTogglingFavorite}
              onPress={() => {
                void Haptics.selectionAsync();
                void handleToggleFavorite();
              }}
            >
              {isCollected ? '取消收藏' : '收藏'}
            </Stack.Toolbar.MenuAction>
            <Stack.Toolbar.MenuAction
              icon={isTopicThanked ? 'heart.fill' : 'heart'}
              disabled={isTopicThanked || isThankingTopic}
              onPress={() => {
                void Haptics.selectionAsync();
                handleThankTopic();
              }}
            >
              {isTopicThanked ? '已感谢' : '感谢'}
            </Stack.Toolbar.MenuAction>
          </Stack.Toolbar.Menu>
          {replyQuickScrubber && floorScrubMeta.showScrubber && floorScrubMeta.totalFloors > 1 ? (
            <>
              <Stack.Toolbar.Spacer />
              <Stack.Toolbar.View hidesSharedBackground>
                <ToolbarReplyProgressScrubber
                  pagination={quickPagination}
                  useLiquidGlass={useLiquidGlass}
                  glassColorScheme={glassColorScheme}
                  onTap={handleToolbarScrubberTap}
                  onTouchActiveChange={handleScrubberTouchChange}
                  onScrubStart={handleToolbarScrubStart}
                  onScrubProgress={handleLiveScrubProgress}
                  onScrubPercentChange={handleToolbarScrubPercentChange}
                  onScrubEnd={handleToolbarScrubEnd}
                />
              </Stack.Toolbar.View>
            </>
          ) : null}
          <Stack.Toolbar.Spacer />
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
        </Stack.Toolbar>
      ) : null}
      {mainBody}
      {useFrostedIosHeader && headerBackdropMounted ? (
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
  listContent: {
    paddingBottom: spacing.xl,
  },
});
