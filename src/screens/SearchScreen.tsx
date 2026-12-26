import Ionicons from '@react-native-vector-icons/ionicons';
import { LegendList } from '@legendapp/list/react-native';
import * as Haptics from '@/utils/haptics';
import { Image } from 'expo-image';
import { router, Stack } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Keyboard,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import type { SearchBarCommands } from 'react-native-screens';

import {
  useAllNodes,
  useHotTopicsApi,
  useSearchTopics,
  type NodeSummary,
  type SearchSortMode,
  type TopicSummary,
} from '@/api';
import { EmptyState } from '@/components/EmptyState';
import { FilterPills, type FilterPillOption } from '@/components/FilterPills';
import { ListFooter } from '@/components/ListFooter';
import { NodeRow } from '@/components/NodeRow';
import { RefreshFeedbackPill } from '@/components/RefreshFeedbackPill';
import { SafeScreen } from '@/components/SafeScreen';
import {
  SearchHeaderBar,
  type SearchHeaderInputInstance,
} from '@/components/SearchHeaderBar';
import { TopicCard } from '@/components/TopicCard';
import { HotTopicListSkeleton, TopicListSkeleton } from '@/components/TopicListSkeleton';
import { useHasVisitedScreen } from '@/hooks/useHasVisitedScreen';
import { useOpenTopic } from '@/hooks/useOpenTopic';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { useAuth } from '@/store/AuthProvider';
import { useBrowsingHistoryViewedStore } from '@/store/BrowsingHistoryProvider';
import { useModeration } from '@/store/ModerationProvider';
import { useCloudRevision } from '@/store/cloudEvents';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing, typography } from '@/theme/tokens';
import { formatCount } from '@/utils/format';
import { extractQueryDataIds } from '@/utils/refreshResult';
import {
  consumePendingSearchFocusRequest,
  SEARCH_BAR_PLACEHOLDER,
  shouldUseInlineIosSearchBar,
  subscribeSearchFocusRequest,
} from '@/utils/searchFocusEvent';
import {
  getCachedSearchHistory,
  loadSearchHistory,
  persistSearchHistory,
} from '@/utils/searchHistoryCache';
import { openTabTarget } from '@/utils/tabBarNavigation';
import { scheduleTabBarScrollSync } from '@/utils/tabBarScrollSync';

type SearchScope = 'sumup' | 'created' | 'nodes';

const SEARCH_SCOPES: FilterPillOption[] = [
  { key: 'sumup', label: '相关主题' },
  { key: 'created', label: '最新主题' },
  { key: 'nodes', label: '节点' },
];

const MAX_HISTORY = 12;
const HOT_NODES_LIMIT = 8;
const HOT_TOPICS_LIMIT = 5;
const NODES_PAGE_SIZE = 30;
// When pushed via `/tab-search`, stagger keyboard activation slightly past frame 0 so the
// native push animation, header transition, and tab bar hiding don't compete with IME IPC.
const PUSH_INITIAL_FOCUS_DELAY_MS = 64;
const INLINE_SEARCH_FOCUS_RETRY_DELAYS_MS = [140, 280];
const PUSH_SEARCH_FOCUS_RETRY_DELAYS_MS = [PUSH_INITIAL_FOCUS_DELAY_MS, 220];
const SEARCH_SCREEN_OPTIONS =
  Platform.OS === 'android' ? ({ headerShown: false } as const) : ({ title: '搜索' } as const);

export interface SearchScreenProps {
  mode?: 'tab' | 'push';
}

function extractTopicId(query: string): number {
  const trimmed = query.trim();
  if (/^\d{1,10}$/.test(trimmed)) {
    return Number(trimmed);
  }
  const urlMatch = trimmed.match(/(?:v2ex\.com\/t\/|^\/?t\/|^#)(\d{1,10})/i);
  return urlMatch ? Number(urlMatch[1]) : 0;
}

export default function SearchScreen({ mode = 'tab' }: SearchScreenProps = {}) {
  const { colors, viewMode } = useAppTheme();
  const viewedStore = useBrowsingHistoryViewedStore();
  const { accountKey, isHydrated } = useAuth();
  const { isFocused, hasVisited } = useHasVisitedScreen();
  const isFallbackPushScreen = mode === 'push';
  const useInlineIosSearchBar = shouldUseInlineIosSearchBar({
    os: Platform.OS,
    version: Platform.Version,
    isFallbackPushScreen,
  });
  const { isUserBlocked, isTopicHidden } = useModeration();
  const searchBarRef = useRef<SearchBarCommands | null>(null);
  const inlineSearchInputRef = useRef<SearchHeaderInputInstance | null>(null);
  const pendingSearchFocusIdRef = useRef<number | null>(null);
  const isFocusedRef = useRef(isFocused);
  const searchFocusFrameRef = useRef<number | null>(null);
  const searchFocusRetryTimersRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  const [inputText, setInputText] = useState('');
  const [submittedQuery, setSubmittedQuery] = useState('');
  const [scope, setScope] = useState<SearchScope>('sumup');
  const [historyState, setHistoryState] = useState<{ key: string; items: string[] }>(() => ({
    key: accountKey,
    items: getCachedSearchHistory(accountKey) ?? [],
  }));
  if (historyState.key !== accountKey) {
    setHistoryState({
      key: accountKey,
      items: getCachedSearchHistory(accountKey) ?? [],
    });
  }
  const history = historyState.items;
  const [visibleNodeCount, setVisibleNodeCount] = useState(NODES_PAGE_SIZE);
  const [keyboardHeight, setKeyboardHeight] = useState(0);

  useEffect(() => {
    isFocusedRef.current = isFocused;
  }, [isFocused]);

  const clearSearchFocusTimers = useCallback(() => {
    if (searchFocusFrameRef.current !== null) {
      cancelAnimationFrame(searchFocusFrameRef.current);
      searchFocusFrameRef.current = null;
    }
    if (searchFocusRetryTimersRef.current.length > 0) {
      for (const timer of searchFocusRetryTimersRef.current) {
        clearTimeout(timer);
      }
      searchFocusRetryTimersRef.current = [];
    }
  }, []);

  const scheduleSearchFocus = useCallback(() => {
    clearSearchFocusTimers();
    const attemptFocus = () => {
      if (!isFocusedRef.current) return;
      if (Platform.OS === 'android' || useInlineIosSearchBar) {
        inlineSearchInputRef.current?.focus();
      } else {
        searchBarRef.current?.focus();
      }
    };

    if (isFallbackPushScreen) {
      for (const delay of PUSH_SEARCH_FOCUS_RETRY_DELAYS_MS) {
        searchFocusRetryTimersRef.current.push(setTimeout(attemptFocus, delay));
      }
      return;
    }

    searchFocusFrameRef.current = requestAnimationFrame(() => {
      searchFocusFrameRef.current = null;
      attemptFocus();
    });
    for (const delay of INLINE_SEARCH_FOCUS_RETRY_DELAYS_MS) {
      searchFocusRetryTimersRef.current.push(setTimeout(attemptFocus, delay));
    }
  }, [clearSearchFocusTimers, isFallbackPushScreen, useInlineIosSearchBar]);

  useEffect(() => {
    return subscribeSearchFocusRequest((requestId) => {
      if (isFocusedRef.current) {
        pendingSearchFocusIdRef.current = null;
        scheduleSearchFocus();
        return true;
      }
      pendingSearchFocusIdRef.current = requestId;
      return false;
    });
  }, [scheduleSearchFocus]);

  useEffect(() => {
    if (isFocused && consumePendingSearchFocusRequest(pendingSearchFocusIdRef.current)) {
      pendingSearchFocusIdRef.current = null;
      scheduleSearchFocus();
    }
    return clearSearchFocusTimers;
  }, [isFocused, scheduleSearchFocus, clearSearchFocusTimers]);

  // Track keyboard height purely for bottom padding — avoid iOS automaticallyAdjustKeyboardInsets,
  // which can auto-scroll contentOffset down when a native UISearchBar outside the ScrollView focuses.
  // Listen to keyboardDidShow/Hide (not keyboardWillShow) and ignore events while unfocused so
  // SearchScreen does not re-render on frame 1 of keyboard presentation or while in the background.
  useEffect(() => {
    const showSub = Keyboard.addListener('keyboardDidShow', (event) => {
      if (!isFocusedRef.current) return;
      const nextHeight = event.endCoordinates?.height ?? 0;
      setKeyboardHeight((prev) => (prev === nextHeight ? prev : nextHeight));
    });
    const hideSub = Keyboard.addListener('keyboardDidHide', () => {
      setKeyboardHeight((prev) => (prev === 0 ? prev : 0));
    });
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  const cloudRevision = useCloudRevision('search');
  const lastCloudRevisionRef = useRef(cloudRevision);
  // Load persisted search history scoped to current account (served synchronously from memory
  // cache on repeat/warmed mounts to avoid mid-transition layout jumps on `/tab-search`).
  useEffect(() => {
    if (!isHydrated) return;
    const forceReload = lastCloudRevisionRef.current !== cloudRevision;
    lastCloudRevisionRef.current = cloudRevision;
    if (!forceReload && getCachedSearchHistory(accountKey) !== null) {
      return;
    }
    let active = true;
    void loadSearchHistory(accountKey, { force: forceReload }).then((loaded) => {
      if (!active) return;
      setHistoryState((prev) =>
        prev.key === accountKey &&
        prev.items.length === loaded.length &&
        prev.items.every((v, i) => v === loaded[i])
          ? prev
          : { key: accountKey, items: loaded },
      );
    });
    return () => {
      active = false;
    };
  }, [accountKey, isHydrated, cloudRevision]);

  const persistHistory = useCallback(
    (next: string[]) => {
      const normalized = persistSearchHistory(accountKey, next);
      setHistoryState({ key: accountKey, items: normalized });
    },
    [accountKey],
  );

  const recordSearch = useCallback(
    (term: string) => {
      const trimmed = term.trim();
      if (!trimmed) return;
      setSubmittedQuery(trimmed);
      setVisibleNodeCount(NODES_PAGE_SIZE);
      setHistoryState((prev) => {
        const base = prev.key === accountKey ? prev.items : (getCachedSearchHistory(accountKey) ?? []);
        const next = [trimmed, ...base.filter((item) => item !== trimmed)].slice(0, MAX_HISTORY);
        return { key: accountKey, items: persistSearchHistory(accountKey, next) };
      });
    },
    [accountKey],
  );

  // Debounce live typing so users get responsive results even before tapping keyboard Search
  useEffect(() => {
    const trimmed = inputText.trim();
    if (!trimmed) {
      return;
    }
    const timer = setTimeout(() => {
      setSubmittedQuery(trimmed);
    }, 350);
    return () => clearTimeout(timer);
  }, [inputText]);

  const sortMode: SearchSortMode = scope === 'created' ? 'created' : 'sumup';
  const activeQuery = inputText.trim() ? submittedQuery.trim() : '';
  const directTopicId = useMemo(() => extractTopicId(activeQuery), [activeQuery]);
  const searchSurfaceKey = activeQuery.length === 0 ? 'discovery' : scope;

  useEffect(() => {
    if (isFallbackPushScreen || !isFocused) return;
    scheduleTabBarScrollSync({ force: true });
  }, [isFallbackPushScreen, isFocused, searchSurfaceKey]);

  const {
    data: topicsData,
    isLoading: isLoadingTopics,
    isRefetching: isRefetchingTopics,
    isFetchingNextPage: isFetchingMoreTopics,
    hasNextPage: hasMoreTopics,
    error: topicsError,
    refetch: refetchTopics,
    fetchNextPage: fetchMoreTopics,
  } = useSearchTopics(scope === 'nodes' ? '' : activeQuery, sortMode);

  const {
    data: allNodesData,
    isLoading: isLoadingNodes,
    error: nodesError,
    refetch: refetchNodes,
  } = useAllNodes(hasVisited);
  const allNodes = useMemo(() => allNodesData ?? [], [allNodesData]);

  const {
    data: hotTopicsData,
    isLoading: isLoadingHotTopics,
    error: hotTopicsError,
    refetch: refetchHotTopics,
  } = useHotTopicsApi(hasVisited);

  const showNodesLoading = !allNodesData && !nodesError && (!hasVisited || isLoadingNodes);
  const showHotTopicsLoading =
    !hotTopicsData && !hotTopicsError && (!hasVisited || isLoadingHotTopics);

  const hotNodes = useMemo<NodeSummary[]>(() => allNodes.slice(0, HOT_NODES_LIMIT), [allNodes]);

  const hotTopics = useMemo<TopicSummary[]>(() => {
    const items = hotTopicsData?.items ?? [];
    const seen = new Set<number>();
    return items
      .filter((item) => {
        if (seen.has(item.id)) return false;
        if (isTopicHidden(item.id)) return false;
        if (isUserBlocked(item.member?.username, item.member?.id)) return false;
        seen.add(item.id);
        return true;
      })
      .slice(0, HOT_TOPICS_LIMIT);
  }, [hotTopicsData, isTopicHidden, isUserBlocked]);

  const topics = useMemo<TopicSummary[]>(() => {
    const all = topicsData?.pages.flatMap((p) => p.items) ?? [];
    const seen = new Set<number>();
    return all.filter((item) => {
      if (seen.has(item.id)) return false;
      if (isTopicHidden(item.id)) return false;
      if (isUserBlocked(item.member?.username, item.member?.id)) return false;
      seen.add(item.id);
      return true;
    });
  }, [topicsData, isTopicHidden, isUserBlocked]);

  const matchedNodes = useMemo<NodeSummary[]>(() => {
    if (!activeQuery) return [];
    const lower = activeQuery.toLowerCase();
    return allNodes.filter(
      (n) => n.title.toLowerCase().includes(lower) || n.name.toLowerCase().includes(lower),
    );
  }, [allNodes, activeQuery]);

  const visibleNodes = useMemo(
    () => matchedNodes.slice(0, visibleNodeCount),
    [matchedNodes, visibleNodeCount],
  );
  const hasMoreNodes = visibleNodes.length < matchedNodes.length;

  const rawOpenTopic = useOpenTopic();
  const openTopic = useCallback(
    (topic: TopicSummary | number) => {
      clearSearchFocusTimers();
      Keyboard.dismiss();
      rawOpenTopic(topic);
    },
    [clearSearchFocusTimers, rawOpenTopic],
  );
  const handleOpenTopic = useCallback(
    (topic: TopicSummary | number) => {
      void Haptics.selectionAsync();
      openTopic(topic);
    },
    [openTopic],
  );

  const handleOpenNode = useCallback(
    (nodeName: string) => {
      void Haptics.selectionAsync();
      clearSearchFocusTimers();
      Keyboard.dismiss();
      router.push({ pathname: '/node/[name]', params: { name: nodeName } });
    },
    [clearSearchFocusTimers],
  );

  const handleOpenMember = useCallback(
    (username: string) => {
      void Haptics.selectionAsync();
      clearSearchFocusTimers();
      Keyboard.dismiss();
      router.push({ pathname: '/member/[username]', params: { username } });
    },
    [clearSearchFocusTimers],
  );

  const handleSelectChip = useCallback(
    (term: string) => {
      void Haptics.selectionAsync();
      clearSearchFocusTimers();
      Keyboard.dismiss();
      searchBarRef.current?.blur();
      setInputText(term);
      searchBarRef.current?.setText(term);
      recordSearch(term);
    },
    [clearSearchFocusTimers, recordSearch],
  );

  const handleSelectScope = useCallback((key: string) => {
    setScope(key as SearchScope);
    setVisibleNodeCount(NODES_PAGE_SIZE);
  }, []);

  const getRankColor = useCallback(
    (index: number) => {
      if (index === 0) return colors.brand;
      if (index === 1) return colors.accentWarm;
      if (index === 2) return colors.warning;
      return colors.textTertiary;
    },
    [colors.accentWarm, colors.brand, colors.textTertiary, colors.warning],
  );

  const bottomPadding = spacing.lg + (isFocused ? keyboardHeight : 0);

  const isDiscoverySurface = activeQuery.length === 0;
  const discoveryPullRefresh = usePullToRefresh({
    enabled: isDiscoverySurface,
    onRefresh: () => Promise.allSettled([refetchHotTopics(), refetchNodes()]),
    getItemIds: () => extractQueryDataIds(hotTopicsData),
    shouldIgnoreNewKey: (key) => typeof key === 'number' && viewedStore.isViewed(key),
  });
  const nodesPullRefresh = usePullToRefresh({
    enabled: !isDiscoverySurface && scope === 'nodes',
    onRefresh: () => {
      setVisibleNodeCount(NODES_PAGE_SIZE);
      return refetchNodes();
    },
    getItemIds: () => extractQueryDataIds(allNodes),
  });
  const topicsPullRefresh = usePullToRefresh({
    enabled: !isDiscoverySurface && scope !== 'nodes',
    onRefresh: () => refetchTopics(),
    getItemIds: () => extractQueryDataIds(topicsData),
    shouldIgnoreNewKey: (key) => typeof key === 'number' && viewedStore.isViewed(key),
  });
  const activePullRefresh =
    activeQuery.length === 0
      ? discoveryPullRefresh
      : scope === 'nodes'
        ? nodesPullRefresh
        : topicsPullRefresh;

  const handleSearchBarFocus = useCallback(() => {
    clearSearchFocusTimers();
  }, [clearSearchFocusTimers]);

  const handleApplyInputText = useCallback((text: string) => {
    setInputText(text);
    if (!text.trim()) {
      setSubmittedQuery('');
    }
    setVisibleNodeCount(NODES_PAGE_SIZE);
  }, []);

  const handleSearchChangeText = useCallback(
    (event: { nativeEvent: { text: string } }) => {
      handleApplyInputText(event.nativeEvent.text);
    },
    [handleApplyInputText],
  );

  const handleSubmitText = useCallback(
    (text: string) => {
      setInputText(text);
      recordSearch(text);
    },
    [recordSearch],
  );

  const handleSearchButtonPress = useCallback(
    (event: { nativeEvent: { text: string } }) => {
      handleSubmitText(event.nativeEvent.text);
    },
    [handleSubmitText],
  );

  const handleSearchCancelPress = useCallback(() => {
    setInputText('');
    setSubmittedQuery('');
    setVisibleNodeCount(NODES_PAGE_SIZE);
  }, []);

  const handleAndroidBack = useCallback(() => {
    Keyboard.dismiss();
    router.back();
  }, []);

  return (
    <SafeScreen>
      <Stack.Screen options={SEARCH_SCREEN_OPTIONS} />
      {Platform.OS === 'android' ? (
        <SearchHeaderBar
          inputRef={inlineSearchInputRef}
          value={inputText}
          placeholder={SEARCH_BAR_PLACEHOLDER}
          showBackButton={isFallbackPushScreen}
          onBack={handleAndroidBack}
          onFocus={handleSearchBarFocus}
          onChangeText={handleApplyInputText}
          onSubmit={handleSubmitText}
          onClear={handleSearchCancelPress}
        />
      ) : useInlineIosSearchBar ? (
        <View
          style={[
            styles.iosInlineSearchContainer,
            { backgroundColor: colors.card, borderBottomColor: colors.divider },
          ]}
        >
          <View style={[styles.iosInlineSearchBox, { backgroundColor: colors.surface2 }]}>
            <Ionicons name="search" size={16} color={colors.textTertiary} />
            <TextInput
              ref={inlineSearchInputRef}
              value={inputText}
              onFocus={handleSearchBarFocus}
              onChangeText={handleApplyInputText}
              onSubmitEditing={(event) => handleSubmitText(event.nativeEvent.text)}
              placeholder={SEARCH_BAR_PLACEHOLDER}
              placeholderTextColor={colors.textTertiary}
              selectionColor={colors.brand}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="search"
              clearButtonMode="never"
              style={[styles.iosInlineSearchInput, { color: colors.textPrimary }]}
            />
            {inputText.length > 0 ? (
              <Pressable
                hitSlop={8}
                onPress={() => {
                  handleSearchCancelPress();
                  inlineSearchInputRef.current?.focus();
                }}
                accessibilityRole="button"
                accessibilityLabel="清空搜索内容"
              >
                <Ionicons name="close-circle" size={17} color={colors.textTertiary} />
              </Pressable>
            ) : null}
          </View>
        </View>
      ) : (
        <Stack.SearchBar
          ref={searchBarRef}
          placeholder={SEARCH_BAR_PLACEHOLDER}
          cancelButtonText="取消"
          autoCapitalize="none"
          obscureBackground={false}
          hideWhenScrolling={false}
          onFocus={handleSearchBarFocus}
          onChangeText={handleSearchChangeText}
          onSearchButtonPress={handleSearchButtonPress}
          onCancelButtonPress={handleSearchCancelPress}
        />
      )}

      {activeQuery.length === 0 ? (
        <ScrollView
          style={styles.discoveryScroll}
          contentContainerStyle={[styles.discoveryContent, { paddingBottom: bottomPadding }]}
          contentInsetAdjustmentBehavior="automatic"
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          refreshControl={discoveryPullRefresh.refreshControl}
        >
          {/* 1. 最近搜索（优先置顶，横向单行滚动，避免挤占下方空间） */}
          {history.length > 0 ? (
            <View style={styles.section}>
              <View style={[styles.sectionHeaderRow, styles.sectionHeaderPadding]}>
                <View style={styles.sectionTitleGroup}>
                  <Ionicons name="time-outline" size={13} color={colors.textSecondary} />
                  <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>
                    最近搜索
                  </Text>
                </View>
                <Pressable
                  hitSlop={8}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    persistHistory([]);
                  }}
                >
                  <Text style={[typography.metadata, { color: colors.textTertiary }]}>清空</Text>
                </Pressable>
              </View>
              <ScrollView
                horizontal
                nestedScrollEnabled
                showsHorizontalScrollIndicator={false}
                contentInsetAdjustmentBehavior="never"
                automaticallyAdjustContentInsets={false}
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={styles.historyScrollContent}
              >
                {history.map((term) => (
                  <Pressable
                    key={term}
                    onPress={() => handleSelectChip(term)}
                    style={({ pressed }) => [
                      styles.chip,
                      {
                        backgroundColor: pressed ? colors.surface2 : colors.card,
                        borderColor: colors.divider,
                      },
                    ]}
                  >
                    <Text
                      style={[styles.chipText, { color: colors.textPrimary }]}
                      numberOfLines={1}
                    >
                      {term}
                    </Text>
                  </Pressable>
                ))}
              </ScrollView>
            </View>
          ) : null}

          {/* 2. 热门节点（紧凑两行，键盘弹起时与热帖同屏完整可见） */}
          <View style={[styles.section, styles.sectionHorizontalPadding]}>
            <View style={styles.sectionHeaderRow}>
              <View style={styles.sectionTitleGroup}>
                <Ionicons name="grid-outline" size={13} color={colors.link} />
                <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>热门节点</Text>
              </View>
              <Pressable
                hitSlop={8}
                onPress={() => {
                  void Haptics.selectionAsync();
                  openTabTarget('nodes');
                }}
                style={styles.sectionActionRow}
              >
                <Text style={[typography.metadata, { color: colors.textTertiary }]}>全部</Text>
                <Ionicons name="chevron-forward" size={12} color={colors.textTertiary} />
              </Pressable>
            </View>

            {showNodesLoading && hotNodes.length === 0 ? (
              <View style={styles.inlineLoading}>
                <ActivityIndicator size="small" color={colors.brand} />
              </View>
            ) : (
              <View style={styles.chipWrap}>
                {hotNodes.map((node) => (
                  <Pressable
                    key={node.name}
                    onPress={() => handleOpenNode(node.name)}
                    style={({ pressed }) => [
                      styles.nodeChip,
                      {
                        backgroundColor: pressed ? colors.surface2 : colors.card,
                        borderColor: colors.divider,
                      },
                    ]}
                  >
                    {node.avatar ? (
                      <Image
                        source={{ uri: node.avatar }}
                        recyclingKey={node.name}
                        cachePolicy="memory-disk"
                        style={[styles.nodeAvatar, { backgroundColor: colors.surface2 }]}
                        contentFit="cover"
                        transition={isFallbackPushScreen ? 0 : 120}
                      />
                    ) : (
                      <View
                        style={[
                          styles.nodeAvatarPlaceholder,
                          { backgroundColor: `${colors.link}1A` },
                        ]}
                      >
                        <Text style={[styles.nodeAvatarGlyph, { color: colors.link }]}>#</Text>
                      </View>
                    )}
                    <Text
                      style={[styles.chipText, { color: colors.textPrimary }]}
                      numberOfLines={1}
                    >
                      {node.title || node.name}
                    </Text>
                  </Pressable>
                ))}
              </View>
            )}
          </View>

          {/* 3. 今日热帖（精简单行榜单，键盘弹起即可看全） */}
          <View style={[styles.section, styles.sectionHorizontalPadding]}>
            <View style={styles.sectionHeaderRow}>
              <View style={styles.sectionTitleGroup}>
                <Ionicons name="flame" size={13} color={colors.brand} />
                <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>今日热帖</Text>
              </View>
            </View>

            {showHotTopicsLoading && hotTopics.length === 0 ? (
              <HotTopicListSkeleton count={5} />
            ) : hotTopics.length > 0 ? (
              <View
                style={[
                  styles.hotCard,
                  { backgroundColor: colors.card, borderColor: colors.divider },
                ]}
              >
                {hotTopics.map((topic, index) => (
                  <Pressable
                    key={topic.id}
                    onPress={() => handleOpenTopic(topic)}
                    style={({ pressed }) => [
                      styles.hotTopicRow,
                      index < hotTopics.length - 1 && {
                        borderBottomWidth: StyleSheet.hairlineWidth,
                        borderBottomColor: colors.divider,
                      },
                      { backgroundColor: pressed ? colors.surface2 : colors.card },
                    ]}
                  >
                    <Text
                      style={[styles.hotRank, { color: getRankColor(index) }]}
                      allowFontScaling={false}
                    >
                      {index + 1}
                    </Text>
                    <Text
                      style={[styles.hotTopicTitle, { color: colors.textPrimary }]}
                      numberOfLines={1}
                    >
                      {topic.title}
                    </Text>
                    <Text
                      style={[styles.hotReplies, { color: colors.textTertiary }]}
                      allowFontScaling={false}
                    >
                      {formatCount(topic.replies)}
                    </Text>
                  </Pressable>
                ))}
              </View>
            ) : null}
          </View>
        </ScrollView>
      ) : scope === 'nodes' ? (
        <LegendList
          data={visibleNodes}
          keyExtractor={(item) => item.name}
          estimatedItemSize={64}
          recycleItems
          contentInsetAdjustmentBehavior="automatic"
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[styles.listContent, { paddingBottom: bottomPadding }]}
          ListHeaderComponent={
            <FilterPills options={SEARCH_SCOPES} selectedKey={scope} onSelect={handleSelectScope} />
          }
          refreshControl={nodesPullRefresh.refreshControl}
          renderItem={({ item }) => (
            <NodeRow node={item} onPress={(node) => handleOpenNode(node.name)} />
          )}
          onEndReached={() => {
            if (hasMoreNodes) {
              setVisibleNodeCount((prev) => prev + NODES_PAGE_SIZE);
            }
          }}
          onEndReachedThreshold={0.4}
          ListEmptyComponent={
            showNodesLoading ? (
              <EmptyState loading align="top" title="正在加载节点..." />
            ) : (
              <EmptyState
                align="top"
                icon="albums-outline"
                title="未找到相关节点"
                description={`没有匹配「${activeQuery}」的节点`}
              />
            )
          }
          ListFooterComponent={
            <ListFooter
              isLoadingMore={false}
              hasMore={hasMoreNodes}
              hasItems={visibleNodes.length > 0}
              endLabel="已加载全部匹配节点"
            />
          }
        />
      ) : (
        <LegendList
          data={topics}
          keyExtractor={(item) => String(item.id)}
          estimatedItemSize={120}
          recycleItems
          contentInsetAdjustmentBehavior="automatic"
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[
            viewMode === 'card' ? styles.cardListContent : styles.classicListContent,
            { paddingBottom: bottomPadding },
          ]}
          ListHeaderComponent={
            <View>
              <FilterPills
                options={SEARCH_SCOPES}
                selectedKey={scope}
                onSelect={handleSelectScope}
              />
              {directTopicId > 0 ? (
                <Pressable
                  onPress={() => handleOpenTopic(directTopicId)}
                  style={({ pressed }) => [
                    styles.memberShortcut,
                    {
                      backgroundColor: pressed ? colors.surface2 : colors.card,
                      borderBottomColor: colors.divider,
                    },
                  ]}
                >
                  <Ionicons name="document-text-outline" size={20} color={colors.brand} />
                  <Text
                    style={[typography.body, { color: colors.textPrimary, flex: 1 }]}
                    numberOfLines={1}
                  >
                    查看主题 #{directTopicId}
                  </Text>
                  <Ionicons name="chevron-forward" size={15} color={colors.textTertiary} />
                </Pressable>
              ) : null}
            </View>
          }
          refreshControl={topicsPullRefresh.refreshControl}
          renderItem={({ item }) => (
            <TopicCard
              topic={item}
              onPress={openTopic}
              onPressNode={handleOpenNode}
              onPressMember={handleOpenMember}
            />
          )}
          onEndReached={() => {
            if (hasMoreTopics && !isFetchingMoreTopics && !isRefetchingTopics && !topicsError) {
              void fetchMoreTopics({ cancelRefetch: false });
            }
          }}
          onEndReachedThreshold={0.8}
          ListEmptyComponent={
            isLoadingTopics || isRefetchingTopics ? (
              <TopicListSkeleton count={6} />
            ) : topicsError ? (
              <EmptyState
                align="top"
                icon="cloud-offline-outline"
                title="搜索失败"
                description={topicsError instanceof Error ? topicsError.message : '请稍后重试'}
                actionLabel="重试"
                onAction={() => void refetchTopics()}
              />
            ) : (
              <EmptyState
                align="top"
                icon="search-outline"
                title="未找到相关主题"
                description="试试更换关键词，或切换到「节点」查找"
              />
            )
          }
          ListFooterComponent={
            <ListFooter
              isLoadingMore={isFetchingMoreTopics}
              hasMore={Boolean(hasMoreTopics) && !topicsError}
              hasItems={topics.length > 0}
              loadingComponent={
                <TopicListSkeleton count={2} accessibilityLabel="正在加载更多搜索结果" />
              }
              actionLabel={topicsError ? '加载失败，点击重试' : undefined}
              onAction={() => void refetchTopics()}
              endLabel="已加载全部搜索结果"
            />
          }
        />
      )}
      <RefreshFeedbackPill
        feedback={activePullRefresh.feedback}
        onHidden={activePullRefresh.clearFeedback}
      />
    </SafeScreen>
  );
}

const styles = StyleSheet.create({
  iosInlineSearchContainer: {
    paddingHorizontal: spacing.lg,
    paddingTop: 4,
    paddingBottom: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  iosInlineSearchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    height: 36,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.md,
  },
  iosInlineSearchInput: {
    flex: 1,
    fontSize: 15,
    paddingVertical: 0,
  },
  discoveryScroll: {
    flex: 1,
  },
  discoveryContent: {
    paddingTop: spacing.sm,
    gap: 12,
  },
  section: {
    gap: 6,
  },
  sectionHorizontalPadding: {
    paddingHorizontal: spacing.lg,
  },
  sectionHeaderPadding: {
    paddingHorizontal: spacing.lg,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sectionTitleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  sectionTitle: {
    fontSize: 12,
    fontWeight: '600',
    lineHeight: 16,
  },
  sectionActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  historyScrollContent: {
    paddingHorizontal: spacing.lg,
    gap: 6,
  },
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
  },
  nodeChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingLeft: 5,
    paddingRight: 10,
    paddingVertical: 4,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
  },
  nodeAvatar: {
    width: 16,
    height: 16,
    borderRadius: 8,
  },
  nodeAvatarPlaceholder: {
    width: 16,
    height: 16,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  nodeAvatarGlyph: {
    fontSize: 10,
    fontWeight: '700',
  },
  chipText: {
    fontSize: 12.5,
    lineHeight: 17,
  },
  inlineLoading: {
    paddingVertical: spacing.sm,
    alignItems: 'center',
  },
  hotCard: {
    borderRadius: radius.card,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  hotTopicRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 11,
    paddingVertical: 8,
  },
  hotRank: {
    width: 16,
    fontSize: 12.5,
    fontWeight: '700',
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
  hotTopicTitle: {
    flex: 1,
    fontSize: 13.5,
    fontWeight: '400',
    lineHeight: 18,
  },
  hotReplies: {
    fontSize: 11.5,
    fontVariant: ['tabular-nums'],
  },
  memberShortcut: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    marginBottom: spacing.xs,
  },
  cardListContent: {
    paddingBottom: spacing.xl,
  },
  classicListContent: {
    paddingBottom: spacing.xl,
  },
  listContent: {
    paddingBottom: spacing.xl,
  },
});
