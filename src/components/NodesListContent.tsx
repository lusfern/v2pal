import Ionicons from '@react-native-vector-icons/ionicons';
import { LegendList } from '@legendapp/list/react-native';
import * as Haptics from 'expo-haptics';
import { router, Stack } from 'expo-router';
import React, { useCallback, useMemo, useState } from 'react';
import { Pressable, RefreshControl, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useAllNodes, type NodeSummary } from '@/api';
import { EmptyState } from '@/components/EmptyState';
import { FilterPills, type FilterPillOption } from '@/components/FilterPills';
import { ListFooter } from '@/components/ListFooter';
import { NodeRow } from '@/components/NodeRow';
import { SafeScreen } from '@/components/SafeScreen';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing } from '@/theme/tokens';
import { isDrawerGestureBlockingTap } from '@/utils/drawerGestureGuard';

type NodeCategoryKey = 'hot' | 'tech' | 'creative' | 'apple' | 'play' | 'life' | 'city' | 'all';

const NODE_CATEGORIES: FilterPillOption[] = [
  { key: 'hot', label: '热门' },
  { key: 'tech', label: '技术' },
  { key: 'creative', label: '创意' },
  { key: 'apple', label: 'Apple' },
  { key: 'play', label: '好玩' },
  { key: 'life', label: '生活' },
  { key: 'city', label: '城市' },
  { key: 'all', label: '全部' },
];

const CATEGORY_NODE_NAMES: Record<Exclude<NodeCategoryKey, 'hot' | 'all'>, Set<string>> = {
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
  const insets = useSafeAreaInsets();
  const [category, setCategory] = useState<NodeCategoryKey>('hot');
  const [searchQuery, setSearchQuery] = useState('');
  const [visibleCount, setVisibleCount] = useState(NODES_PAGE_SIZE);

  const { data: allNodes = [], isLoading, isRefetching, error, refetch } = useAllNodes();

  const trimmedQuery = searchQuery.trim().toLowerCase();

  const handleSearchChange = useCallback((text: string) => {
    setSearchQuery(text);
    setVisibleCount(NODES_PAGE_SIZE);
  }, []);

  const handleSelectCategory = useCallback((key: string) => {
    setCategory(key as NodeCategoryKey);
    setVisibleCount(NODES_PAGE_SIZE);
  }, []);

  const displayedNodes = useMemo<NodeSummary[]>(() => {
    if (trimmedQuery.length > 0) {
      return allNodes.filter(
        (node) =>
          node.title.toLowerCase().includes(trimmedQuery) ||
          node.name.toLowerCase().includes(trimmedQuery),
      );
    }

    if (category === 'all') {
      return allNodes;
    }

    if (category === 'hot') {
      return allNodes.slice(0, 60);
    }

    const curatedSet = CATEGORY_NODE_NAMES[category];
    return allNodes.filter(
      (node) =>
        curatedSet.has(node.name.toLowerCase()) ||
        (node.parentNodeName && curatedSet.has(node.parentNodeName.toLowerCase())),
    );
  }, [allNodes, category, trimmedQuery]);

  const visibleNodes = useMemo(
    () => displayedNodes.slice(0, visibleCount),
    [displayedNodes, visibleCount],
  );
  const hasMoreNodes = visibleNodes.length < displayedNodes.length;

  const handleLoadMore = useCallback(() => {
    if (hasMoreNodes) {
      setVisibleCount((prev) => prev + NODES_PAGE_SIZE);
    }
  }, [hasMoreNodes]);

  const handleRefresh = useCallback(() => {
    setVisibleCount(NODES_PAGE_SIZE);
    void refetch();
  }, [refetch]);

  const handleOpenNode = useCallback(
    (node: NodeSummary) => {
      if (isDrawerGestureBlockingTap()) return;
      void Haptics.selectionAsync();
      if (isSplitPrimary && onSelectNode) {
        onSelectNode(node);
        return;
      }
      router.push({ pathname: '/node/[name]', params: { name: node.name } });
    },
    [isSplitPrimary, onSelectNode],
  );

  const activeSelectedNode = isSplitPrimary ? selectedNodeName : null;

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

      {isLoading && allNodes.length === 0 ? (
        <EmptyState loading title="正在加载节点列表..." />
      ) : error && allNodes.length === 0 ? (
        <EmptyState
          icon="cloud-offline-outline"
          title="加载节点失败"
          description={error instanceof Error ? error.message : '请检查网络后重试'}
          actionLabel="重试"
          onAction={() => void refetch()}
        />
      ) : (
        <LegendList
          data={visibleNodes}
          extraData={activeSelectedNode}
          keyExtractor={(item) => item.name}
          estimatedItemSize={64}
          recycleItems
          contentInsetAdjustmentBehavior={isSplitPrimary ? 'never' : 'automatic'}
          keyboardDismissMode="on-drag"
          contentContainerStyle={[
            styles.listContent,
            { paddingBottom: insets.bottom + spacing.xl },
          ]}
          refreshControl={
            <RefreshControl
              refreshing={isRefetching}
              onRefresh={handleRefresh}
              tintColor={colors.brand}
            />
          }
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
            <EmptyState
              icon="search-outline"
              title="未找到匹配的节点"
              description={
                trimmedQuery.length > 0
                  ? `没有找到包含「${searchQuery.trim()}」的节点`
                  : '该分类下暂无节点'
              }
            />
          }
        />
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
      <Stack.Screen options={{ title: '节点' }} />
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
});
