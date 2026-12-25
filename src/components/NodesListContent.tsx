import Ionicons from '@react-native-vector-icons/ionicons';
import { LegendList } from '@legendapp/list/react-native';
import { noop, useQueryClient } from '@tanstack/react-query';
import * as Haptics from '@/utils/haptics';
import { Image } from 'expo-image';
import { router, Stack } from 'expo-router';
import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useAllNodes, useFavoriteNodes, type NodeSummary } from '@/api';
import { nodeDetailOptions } from '@/api/readingQueries';
import { EmptyState } from '@/components/EmptyState';
import { FilterPills, type FilterPillOption } from '@/components/FilterPills';
import { ListFooter } from '@/components/ListFooter';
import { NodeRow } from '@/components/NodeRow';
import { RefreshFeedbackPill } from '@/components/RefreshFeedbackPill';
import { SafeScreen } from '@/components/SafeScreen';
import { useHasVisitedScreen } from '@/hooks/useHasVisitedScreen';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { useAuth } from '@/store/AuthProvider';
import { useNodeHistory } from '@/store/NodeHistoryProvider';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing } from '@/theme/tokens';
import { isDrawerGestureBlockingTap } from '@/utils/drawerGestureGuard';
import { showActionMenu } from '@/utils/moderationActions';
import { extractQueryDataIds } from '@/utils/refreshResult';
import {
  isNodesListScrollMounted,
  scheduleTabBarScrollSync,
} from '@/utils/tabBarScrollSync';
import { toastSuccess } from '@/utils/toast';

type NodeCategoryKey =
  'hot' | 'favorites' | 'tech' | 'creative' | 'apple' | 'play' | 'life' | 'city' | 'all';

const NODE_CATEGORIES: FilterPillOption[] = [
  { key: 'hot', label: '热门' },
  { key: 'favorites', label: '已关注' },
  { key: 'tech', label: '技术' },
  { key: 'creative', label: '创意' },
  { key: 'apple', label: 'Apple' },
  { key: 'play', label: '好玩' },
  { key: 'life', label: '生活' },
  { key: 'city', label: '城市' },
  { key: 'all', label: '全部' },
];

const CATEGORY_NODE_NAMES: Record<
  Exclude<NodeCategoryKey, 'hot' | 'favorites' | 'all'>,
  Set<string>
> = {
  tech: new Set([
    'programmer',
    'python',
    'idev',
    'android',
    'linux',
    'nodejs',
    'cloud',
    'bb',
    'js',
    'java',
    'go',
    'rust',
    'swift',
    'typescript',
    'react',
    'vue',
    'docker',
    'k8s',
    'git',
    'mysql',
    'postgresql',
    'redis',
    'mongodb',
    'security',
    'hardware',
    'server',
    'fe',
    'ai',
    'llm',
    'openai',
    'claude',
    'cursor',
    'vibe',
    'tech',
    'internet',
    'dns',
    'nginx',
    'vscode',
    'vim',
  ]),
  creative: new Set([
    'create',
    'creative',
    'design',
    'ideas',
    'share',
    'blog',
    'writing',
    'typography',
    'ui',
    'ux',
    'photography',
    'video',
    'figma',
    'indie',
    'autodidact',
    'show',
    'weekly',
  ]),
  apple: new Set([
    'apple',
    'macos',
    'ios',
    'iphone',
    'ipad',
    'mbp',
    'macbook',
    'imac',
    'macmini',
    'macpro',
    'watch',
    'airpods',
    'visionpro',
    'icloud',
    'xcode',
    'homebrew',
    'appstore',
    'mactype',
  ]),
  play: new Set([
    'play',
    'games',
    'steam',
    'switch',
    'ps5',
    'ps4',
    'xbox',
    'minecraft',
    'lol',
    'dota',
    'wow',
    'movie',
    'tv',
    'music',
    'acg',
    'anime',
    'reading',
    'book',
    'kindle',
    'podcast',
    'boardgame',
    'lego',
    'bike',
    'running',
    'fitness',
    'travel',
  ]),
  life: new Set([
    'qna',
    'jobs',
    'career',
    'cv',
    'deals',
    'all4all',
    'free',
    'exchange',
    'life',
    'chamber',
    'invest',
    'creditcard',
    'visa',
    'immigration',
    'house',
    'car',
    'ev',
    'coffee',
    'taste',
    'pet',
    'cat',
    'dog',
    'baby',
    'health',
    'psychology',
    'afterdark',
    'random',
    'sandbox',
  ]),
  city: new Set([
    'beijing',
    'shanghai',
    'shenzhen',
    'guangzhou',
    'hangzhou',
    'chengdu',
    'nanjing',
    'wuhan',
    'xian',
    'suzhou',
    'chongqing',
    'tianjin',
    'changsha',
    'xiamen',
    'qingdao',
    'dalian',
    'zhengzhou',
    'hongkong',
    'taipei',
    'singapore',
    'tokyo',
    'nyc',
    'bayarea',
    'la',
    'seattle',
    'london',
    'sydney',
    'melbourne',
    'vancouver',
    'toronto',
    'remote',
  ]),
};

const NODES_PAGE_SIZE = 30;

interface NodesListContentProps {
  mode?: 'screen' | 'split-primary';
  selectedNodeName?: string | null;
  onSelectNode?: (node: NodeSummary) => void;
}

export function NodesListContent({
  mode = 'screen',
  selectedNodeName = null,
  onSelectNode,
}: NodesListContentProps) {
  const isSplitPrimary = mode === 'split-primary';
  const { colors, typography } = useAppTheme();
  const { hasWebSession, accountKey, hasToken, isHydrated } = useAuth();
  const queryClient = useQueryClient();
  const { isFocused, hasVisited } = useHasVisitedScreen(
    `${accountKey}|${hasWebSession ? 1 : 0}`,
  );
  const { items: nodeHistoryItems, removeNodeHistoryItem, clearNodeHistory } = useNodeHistory();
  const insets = useSafeAreaInsets();
  const [category, setCategory] = useState<NodeCategoryKey>('hot');
  const [searchQuery, setSearchQuery] = useState('');
  const [visibleCount, setVisibleCount] = useState(NODES_PAGE_SIZE);

  const { data: allNodesData, isLoading, error, refetch } = useAllNodes(hasVisited);
  const allNodes = useMemo(() => allNodesData ?? [], [allNodesData]);
  const {
    data: favoriteNodesData,
    isLoading: isLoadingFavorites,
    error: favoritesError,
    refetch: refetchFavorites,
  } = useFavoriteNodes(hasWebSession && hasVisited);
  const favoriteNodes = useMemo(() => favoriteNodesData ?? [], [favoriteNodesData]);
  const isNodesLoading = !hasVisited || isLoading || (!allNodesData && !error);
  const isFavoritesLoading =
    !hasVisited || isLoadingFavorites || (hasWebSession && !favoriteNodesData && !favoritesError);

  const searchableAllNodes = useMemo(
    () =>
      allNodes.map((node) => ({
        node,
        nameLower: node.name.toLowerCase(),
        titleLower: (node.title || node.name).toLowerCase(),
        parentLower: node.parentNodeName?.toLowerCase() ?? '',
      })),
    [allNodes],
  );

  const allNodesByName = useMemo(() => {
    const map = new Map<string, NodeSummary>();
    for (const entry of searchableAllNodes) {
      map.set(entry.nameLower, entry.node);
    }
    return map;
  }, [searchableAllNodes]);

  const enrichedFavoriteNodes = useMemo<NodeSummary[]>(() => {
    if (!hasWebSession || favoriteNodes.length === 0) return [];
    return favoriteNodes.map((fav) => {
      const matched = allNodesByName.get(fav.name.toLowerCase());
      if (!matched) return fav;
      return {
        ...matched,
        ...fav,
        title: fav.title || matched.title,
        avatar: fav.avatar ?? matched.avatar,
        header: fav.header ?? matched.header,
        topics: fav.topics ?? matched.topics,
      };
    });
  }, [hasWebSession, favoriteNodes, allNodesByName]);

  const enrichedHistoryNodes = useMemo<NodeSummary[]>(() => {
    if (nodeHistoryItems.length === 0) return [];
    return nodeHistoryItems.map((item) => {
      const matched = allNodesByName.get(item.name.toLowerCase());
      if (!matched) {
        return {
          name: item.name,
          title: item.title || item.name,
          avatar: item.avatar,
        };
      }
      return {
        ...matched,
        title: matched.title || item.title || item.name,
        avatar: matched.avatar ?? item.avatar,
      };
    });
  }, [nodeHistoryItems, allNodesByName]);

  const deferredSearchQuery = useDeferredValue(searchQuery);
  const trimmedQuery = deferredSearchQuery.trim().toLowerCase();

  const handleSearchChange = useCallback((text: string) => {
    setSearchQuery(text);
    setVisibleCount(NODES_PAGE_SIZE);
  }, []);

  const handleSelectCategory = useCallback(
    (key: string) => {
      setCategory(key as NodeCategoryKey);
      setVisibleCount(NODES_PAGE_SIZE);
      if (!isSplitPrimary) {
        scheduleTabBarScrollSync();
      }
    },
    [isSplitPrimary],
  );

  const displayedNodes = useMemo<NodeSummary[]>(() => {
    if (trimmedQuery.length > 0) {
      const matchedFromAll: NodeSummary[] = [];
      const seen = new Set<string>();
      for (const entry of searchableAllNodes) {
        if (entry.titleLower.includes(trimmedQuery) || entry.nameLower.includes(trimmedQuery)) {
          matchedFromAll.push(entry.node);
          seen.add(entry.nameLower);
        }
      }
      const extras: NodeSummary[] = [];
      for (const node of [...enrichedFavoriteNodes, ...enrichedHistoryNodes]) {
        const lower = node.name.toLowerCase();
        if (seen.has(lower)) continue;
        if (node.title?.toLowerCase().includes(trimmedQuery) || lower.includes(trimmedQuery)) {
          seen.add(lower);
          extras.push(node);
        }
      }
      return extras.length > 0 ? [...matchedFromAll, ...extras] : matchedFromAll;
    }

    if (category === 'favorites') {
      return enrichedFavoriteNodes;
    }

    if (category === 'all') {
      return allNodes;
    }

    if (category === 'hot') {
      return allNodes.slice(0, 60);
    }

    const curatedSet = CATEGORY_NODE_NAMES[category];
    const filtered: NodeSummary[] = [];
    for (const entry of searchableAllNodes) {
      if (
        curatedSet.has(entry.nameLower) ||
        (entry.parentLower.length > 0 && curatedSet.has(entry.parentLower))
      ) {
        filtered.push(entry.node);
      }
    }
    return filtered;
  }, [
    allNodes,
    category,
    enrichedFavoriteNodes,
    enrichedHistoryNodes,
    searchableAllNodes,
    trimmedQuery,
  ]);

  const visibleNodes = useMemo(
    () => displayedNodes.slice(0, visibleCount),
    [displayedNodes, visibleCount],
  );
  const hasMoreNodes = visibleNodes.length < displayedNodes.length;
  const isFavoritesCategory = trimmedQuery.length === 0 && category === 'favorites';
  const isListMounted = isNodesListScrollMounted({
    isFavoritesCategory,
    hasWebSession,
    isFavoritesLoading,
    enrichedFavoriteCount: enrichedFavoriteNodes.length,
    hasFavoritesError: Boolean(favoritesError),
    isNodesLoading,
    allNodesCount: allNodes.length,
    hasNodesError: Boolean(error),
  });
  const canSyncTabBarScroll = !isSplitPrimary && isFocused && isListMounted;

  const wasSyncEligibleRef = useRef(false);
  const hasSyncedLayoutRef = useRef(false);
  const prevSyncQueryKeyRef = useRef<string | null>(null);
  const syncQueryKey = `${category}|${trimmedQuery}`;
  useEffect(() => {
    if (!canSyncTabBarScroll) {
      wasSyncEligibleRef.current = false;
      hasSyncedLayoutRef.current = false;
      prevSyncQueryKeyRef.current = null;
      return;
    }

    const becameEligible = !wasSyncEligibleRef.current;
    const queryChanged = prevSyncQueryKeyRef.current !== syncQueryKey;
    wasSyncEligibleRef.current = true;
    prevSyncQueryKeyRef.current = syncQueryKey;

    if (becameEligible || queryChanged) {
      hasSyncedLayoutRef.current = false;
      scheduleTabBarScrollSync({ force: true });
    }
  }, [canSyncTabBarScroll, syncQueryKey]);

  const handleLoadMore = useCallback(() => {
    if (hasMoreNodes) {
      setVisibleCount((prev) => prev + NODES_PAGE_SIZE);
    }
  }, [hasMoreNodes]);

  const handleRefresh = useCallback(async () => {
    setVisibleCount(NODES_PAGE_SIZE);
    const tasks: Promise<unknown>[] = [];
    if (category !== 'favorites' || allNodes.length === 0) {
      tasks.push(refetch());
    }
    if (hasWebSession) {
      tasks.push(refetchFavorites());
    }
    if (tasks.length > 0) {
      return Promise.allSettled(tasks);
    }
  }, [allNodes.length, category, hasWebSession, refetch, refetchFavorites]);

  const { refreshControl, feedback, clearFeedback } = usePullToRefresh({
    onRefresh: handleRefresh,
    getItemIds: () =>
      extractQueryDataIds(
        category === 'favorites' && allNodes.length > 0 ? favoriteNodes : allNodes,
      ),
  });

  const handleOpenNode = useCallback(
    (node: NodeSummary) => {
      if (isDrawerGestureBlockingTap()) return;
      void Haptics.selectionAsync();
      if (isHydrated) {
        void queryClient
          .query(nodeDetailOptions(queryClient, node, { hasToken, accountKey }))
          .catch(noop);
      }
      if (isSplitPrimary && onSelectNode) {
        onSelectNode(node);
        return;
      }
      router.push({ pathname: '/node/[name]', params: { name: node.name } });
    },
    [isHydrated, queryClient, hasToken, accountKey, isSplitPrimary, onSelectNode],
  );

  const handleLongPressHistoryNode = useCallback(
    (node: NodeSummary) => {
      void Haptics.selectionAsync();
      showActionMenu(node.title || node.name, `/${node.name}`, [
        {
          label: '打开节点',
          onPress: () => handleOpenNode(node),
        },
        {
          label: '从历史中移除',
          destructive: true,
          onPress: () => {
            removeNodeHistoryItem(node.name);
            toastSuccess('已移除该历史节点');
          },
        },
      ]);
    },
    [handleOpenNode, removeNodeHistoryItem],
  );

  const handleConfirmClearNodeHistory = useCallback(() => {
    if (enrichedHistoryNodes.length === 0) return;
    void Haptics.selectionAsync();
    Alert.alert('清空历史节点', `确定要清空全部 ${enrichedHistoryNodes.length} 个历史节点吗？`, [
      { text: '取消', style: 'cancel' },
      {
        text: '确认清空',
        style: 'destructive',
        onPress: () => {
          void clearNodeHistory();
          toastSuccess('已清空历史节点');
        },
      },
    ]);
  }, [clearNodeHistory, enrichedHistoryNodes.length]);

  const activeSelectedNode = isSplitPrimary ? selectedNodeName : null;
  const showHotFavoritesHeader =
    trimmedQuery.length === 0 &&
    category === 'hot' &&
    hasWebSession &&
    enrichedFavoriteNodes.length > 0;
  const showHotHistoryHeader =
    trimmedQuery.length === 0 && category === 'hot' && enrichedHistoryNodes.length > 0;

  const renderNodeChip = (node: NodeSummary, onLongPress?: (target: NodeSummary) => void) => {
    const selected = activeSelectedNode === node.name;
    return (
      <Pressable
        key={node.name}
        onPress={() => handleOpenNode(node)}
        onLongPress={onLongPress ? () => onLongPress(node) : undefined}
        style={({ pressed }) => [
          styles.favChip,
          {
            backgroundColor: selected ? `${colors.brand}16` : colors.surface2,
            borderColor: selected ? colors.brand : colors.divider,
            opacity: pressed ? 0.72 : 1,
          },
        ]}
      >
        {node.avatar ? (
          <Image
            source={{ uri: node.avatar }}
            cachePolicy="memory-disk"
            style={[styles.favChipAvatar, { backgroundColor: colors.card }]}
            contentFit="cover"
            transition={100}
          />
        ) : (
          <View
            style={[
              styles.favChipAvatar,
              styles.favChipAvatarPlaceholder,
              { backgroundColor: colors.card },
            ]}
          >
            <Text
              style={[styles.favChipAvatarLetter, { color: colors.textSecondary }]}
              allowFontScaling={false}
            >
              {(node.title || node.name).slice(0, 1).toUpperCase()}
            </Text>
          </View>
        )}
        <Text
          style={[styles.favChipLabel, { color: selected ? colors.brand : colors.textPrimary }]}
          numberOfLines={1}
        >
          {node.title || node.name}
        </Text>
      </Pressable>
    );
  };

  const listHeaderComponent =
    showHotHistoryHeader || showHotFavoritesHeader ? (
      <View>
        {showHotHistoryHeader ? (
          <View
            style={[
              styles.favStripSection,
              { backgroundColor: colors.card, borderBottomColor: colors.divider },
            ]}
          >
            <View style={styles.favStripHeader}>
              <View style={styles.favStripTitleRow}>
                <Ionicons name="time-outline" size={14} color={colors.textSecondary} />
                <Text style={[typography.sectionHeader, { color: colors.textPrimary }]}>
                  历史节点
                </Text>
                <Text
                  style={[typography.metadata, { color: colors.textTertiary }]}
                  allowFontScaling={false}
                >
                  {enrichedHistoryNodes.length}
                </Text>
              </View>
              <Pressable
                hitSlop={8}
                onPress={handleConfirmClearNodeHistory}
                accessibilityRole="button"
                accessibilityLabel="清空历史节点"
                style={({ pressed }) => [styles.favStripClearBtn, pressed && { opacity: 0.65 }]}
              >
                <Text
                  style={[typography.metadata, { color: colors.textTertiary }]}
                  allowFontScaling={false}
                >
                  清空
                </Text>
              </Pressable>
            </View>

            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.favStripScroll}
            >
              {enrichedHistoryNodes.map((node) => renderNodeChip(node, handleLongPressHistoryNode))}
            </ScrollView>
          </View>
        ) : null}

        {showHotFavoritesHeader ? (
          <View
            style={[
              styles.favStripSection,
              { backgroundColor: colors.card, borderBottomColor: colors.divider },
            ]}
          >
            <View style={styles.favStripHeader}>
              <View style={styles.favStripTitleRow}>
                <Ionicons name="star" size={14} color={colors.brand} />
                <Text style={[typography.sectionHeader, { color: colors.textPrimary }]}>
                  已关注节点
                </Text>
                <Text
                  style={[typography.metadata, { color: colors.textTertiary }]}
                  allowFontScaling={false}
                >
                  {enrichedFavoriteNodes.length}
                </Text>
              </View>
              <Pressable
                hitSlop={8}
                onPress={() => {
                  void Haptics.selectionAsync();
                  handleSelectCategory('favorites');
                }}
                accessibilityRole="button"
                accessibilityLabel="查看全部已关注节点"
                style={({ pressed }) => [styles.favStripMoreBtn, pressed && { opacity: 0.65 }]}
              >
                <Text
                  style={[styles.favStripMoreText, { color: colors.brand }]}
                  allowFontScaling={false}
                >
                  全部
                </Text>
                <Ionicons name="chevron-forward" size={13} color={colors.brand} />
              </Pressable>
            </View>

            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.favStripScroll}
            >
              {enrichedFavoriteNodes.map((node) => renderNodeChip(node))}
            </ScrollView>
          </View>
        ) : null}
      </View>
    ) : null;

  const body = (
    <>
      {/* Search Bar */}
      <View
        style={[
          styles.searchContainer,
          { backgroundColor: colors.card, borderBottomColor: colors.divider },
        ]}
      >
        <View style={[styles.searchBox, { backgroundColor: colors.surface2 }]}>
          <Ionicons name="search" size={16} color={colors.textTertiary} />
          <TextInput
            value={searchQuery}
            onChangeText={handleSearchChange}
            placeholder="搜索节点名称或英文标识..."
            placeholderTextColor={colors.textTertiary}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="search"
            style={[styles.searchInput, { color: colors.textPrimary }]}
          />
          {searchQuery.length > 0 ? (
            <Pressable hitSlop={8} onPress={() => handleSearchChange('')}>
              <Ionicons name="close-circle" size={16} color={colors.textTertiary} />
            </Pressable>
          ) : null}
        </View>
      </View>

      {/* Category Filter Pills */}
      {trimmedQuery.length === 0 ? (
        <FilterPills
          options={NODE_CATEGORIES}
          selectedKey={category}
          onSelect={handleSelectCategory}
        />
      ) : null}

      {isFavoritesCategory && !hasWebSession ? (
        <EmptyState
          icon="person-circle-outline"
          title="需要网页登录"
          description="已关注节点依赖 V2EX 网页登录，登录后即可查看并快速访问"
          actionLabel="去登录"
          onAction={() => router.push({ pathname: '/web-signin', params: { mode: 'web' } })}
        />
      ) : isFavoritesCategory && isFavoritesLoading && enrichedFavoriteNodes.length === 0 ? (
        <EmptyState loading title="正在加载已关注节点..." />
      ) : isFavoritesCategory && favoritesError && enrichedFavoriteNodes.length === 0 ? (
        <EmptyState
          icon="cloud-offline-outline"
          title="加载已关注节点失败"
          description={
            favoritesError instanceof Error ? favoritesError.message : '请检查网络后重试'
          }
          actionLabel="重试"
          onAction={() => void refetchFavorites()}
        />
      ) : !isFavoritesCategory && isNodesLoading && allNodes.length === 0 ? (
        <EmptyState loading title="正在加载节点列表..." />
      ) : !isFavoritesCategory && error && allNodes.length === 0 ? (
        <EmptyState
          icon="cloud-offline-outline"
          title="加载节点失败"
          description={error instanceof Error ? error.message : '请检查网络后重试'}
          actionLabel="重试"
          onAction={() => void refetch()}
        />
      ) : (
        <View style={styles.splitContainer}>
          <LegendList
            style={styles.splitContainer}
            data={visibleNodes}
            extraData={activeSelectedNode}
            keyExtractor={(item) => item.name}
            estimatedItemSize={64}
            recycleItems
            onLayout={(event) => {
              if (
                canSyncTabBarScroll &&
                !hasSyncedLayoutRef.current &&
                event.nativeEvent.layout.height > 0
              ) {
                hasSyncedLayoutRef.current = true;
                scheduleTabBarScrollSync({ force: true });
              }
            }}
            contentInsetAdjustmentBehavior={isSplitPrimary ? 'never' : 'automatic'}
            keyboardDismissMode="on-drag"
            ListHeaderComponent={listHeaderComponent}
            contentContainerStyle={[
              styles.listContent,
              { paddingBottom: insets.bottom + spacing.xl },
            ]}
            refreshControl={refreshControl}
            onEndReached={handleLoadMore}
            onEndReachedThreshold={0.4}
            ListFooterComponent={
              <ListFooter
                isLoadingMore={false}
                hasMore={hasMoreNodes}
                hasItems={visibleNodes.length > 0}
                endLabel="已加载全部节点"
              />
            }
            renderItem={({ item }) => (
              <NodeRow
                node={item}
                selected={activeSelectedNode === item.name}
                onPress={handleOpenNode}
              />
            )}
            ListEmptyComponent={
              trimmedQuery.length > 0 ? (
                <EmptyState
                  icon="search-outline"
                  title="未找到匹配的节点"
                  description={`没有找到包含「${searchQuery.trim()}」的节点`}
                />
              ) : isFavoritesCategory ? (
                <EmptyState
                  icon="star-outline"
                  title="暂无已关注节点"
                  description="进入任意节点详情页点击关注，即可在这里快速访问"
                />
              ) : (
                <EmptyState
                  icon="search-outline"
                  title="未找到匹配的节点"
                  description="该分类下暂无节点"
                />
              )
            }
          />
          <RefreshFeedbackPill feedback={feedback} onHidden={clearFeedback} />
        </View>
      )}
    </>
  );

  if (isSplitPrimary) {
    return (
      <View style={[styles.splitContainer, { backgroundColor: colors.canvas }]}>
        <View
          style={[
            styles.splitHeader,
            {
              backgroundColor: colors.card,
              borderBottomColor: colors.divider,
            },
          ]}
        >
          <View style={styles.splitHeaderRow}>
            <Text style={[typography.navTitle, { color: colors.textPrimary }]}>节点</Text>
            {displayedNodes.length > 0 ? (
              <Text style={[typography.metadata, { color: colors.textTertiary }]}>
                {displayedNodes.length} 个节点
              </Text>
            ) : null}
          </View>
        </View>
        {body}
      </View>
    );
  }

  return (
    <SafeScreen>
      <Stack.Screen options={{ title: '节点', headerShown: true }} />
      {body}
    </SafeScreen>
  );
}

const styles = StyleSheet.create({
  splitContainer: {
    flex: 1,
  },
  splitHeader: {
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  splitHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 44,
    paddingHorizontal: spacing.lg,
  },
  searchContainer: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    height: 36,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.md,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    paddingVertical: 0,
  },
  listContent: {
    paddingBottom: spacing.xl,
  },
  favStripSection: {
    paddingTop: spacing.md,
    paddingBottom: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: spacing.sm,
  },
  favStripHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
  },
  favStripTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  favStripMoreBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingVertical: 2,
    paddingLeft: 6,
  },
  favStripClearBtn: {
    paddingVertical: 2,
    paddingHorizontal: 4,
  },
  favStripMoreText: {
    fontSize: 12,
    fontWeight: '600',
  },
  favStripScroll: {
    paddingHorizontal: spacing.lg,
    gap: spacing.sm,
  },
  favChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
  },
  favChipAvatar: {
    width: 20,
    height: 20,
    borderRadius: 6,
  },
  favChipAvatarPlaceholder: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  favChipAvatarLetter: {
    fontSize: 10,
    fontWeight: '600',
  },
  favChipLabel: {
    fontSize: 13,
    fontWeight: '500',
    maxWidth: 112,
  },
});
