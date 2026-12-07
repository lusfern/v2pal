import Ionicons from '@react-native-vector-icons/ionicons';
import { LegendList } from '@legendapp/list/react-native';
import * as Haptics from 'expo-haptics';
import { router, Stack } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import {
  useAllNodes,
  useSearchTopics,
  type NodeSummary,
  type SearchSortMode,
  type TopicSummary,
} from '@/api';
import { EmptyState } from '@/components/EmptyState';
import { FilterPills, type FilterPillOption } from '@/components/FilterPills';
import { ListFooter } from '@/components/ListFooter';
import { NodeRow } from '@/components/NodeRow';
import { SafeScreen } from '@/components/SafeScreen';
import { TopicCard } from '@/components/TopicCard';
import { useAuth } from '@/store/AuthProvider';
import { useModeration } from '@/store/ModerationProvider';
import { getScopedPrefItem, setScopedPrefItem, STORAGE_KEYS } from '@/store/storage';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing, typography } from '@/theme/tokens';

type SearchScope = 'sumup' | 'created' | 'nodes';

const SEARCH_SCOPES: FilterPillOption[] = [
  { key: 'sumup', label: '相关主题' },
  { key: 'created', label: '最新主题' },
  { key: 'nodes', label: '节点' },
];

const MAX_HISTORY = 12;
const NODES_PAGE_SIZE = 30;

function extractTopicId(query: string): number {
  const trimmed = query.trim();
  if (/^\d{1,10}$/.test(trimmed)) {
    return Number(trimmed);
  }
  const urlMatch = trimmed.match(/(?:v2ex\.com\/t\/|^\/?t\/|^#)(\d{1,10})/i);
  return urlMatch ? Number(urlMatch[1]) : 0;
}

export default function SearchScreen() {
  const { colors, viewMode } = useAppTheme();
  const { accountKey, isHydrated } = useAuth();
  const { isUserBlocked, isTopicHidden } = useModeration();
  const [inputText, setInputText] = useState('');
  const [submittedQuery, setSubmittedQuery] = useState('');
  const [scope, setScope] = useState<SearchScope>('sumup');
  const [history, setHistory] = useState<string[]>([]);
  const [visibleNodeCount, setVisibleNodeCount] = useState(NODES_PAGE_SIZE);

  // Load persisted search history scoped to current account
  useEffect(() => {
    if (!isHydrated) return;
    let active = true;
    (async () => {
      const raw = await getScopedPrefItem(STORAGE_KEYS.SEARCH_HISTORY, accountKey);
      if (!active) return;
      if (!raw) {
        setHistory([]);
        return;
      }
      try {
        const parsed = JSON.parse(raw) as unknown;
        if (Array.isArray(parsed)) {
          setHistory(parsed.filter((item): item is string => typeof item === 'string'));
        } else {
          setHistory([]);
        }
      } catch {
        setHistory([]);
      }
    })();
    return () => {
      active = false;
    };
  }, [accountKey, isHydrated]);

  const persistHistory = useCallback(
    (next: string[]) => {
      setHistory(next);
      void setScopedPrefItem(STORAGE_KEYS.SEARCH_HISTORY, accountKey, JSON.stringify(next));
    },
    [accountKey],
  );

  const recordSearch = useCallback(
    (term: string) => {
      const trimmed = term.trim();
      if (!trimmed) return;
      setSubmittedQuery(trimmed);
      setHistory((prev) => {
        const next = [trimmed, ...prev.filter((item) => item !== trimmed)].slice(0, MAX_HISTORY);
        void setScopedPrefItem(STORAGE_KEYS.SEARCH_HISTORY, accountKey, JSON.stringify(next));
        return next;
      });
    },
    [accountKey],
  );

  // Debounce live typing slightly so users get responsive results even before tapping keyboard Search
  useEffect(() => {
    const trimmed = inputText.trim();
    if (!trimmed) {
      setSubmittedQuery('');
      return;
    }
    const timer = setTimeout(() => {
      setSubmittedQuery(trimmed);
    }, 350);
    return () => clearTimeout(timer);
  }, [inputText]);

  useEffect(() => {
    setVisibleNodeCount(NODES_PAGE_SIZE);
  }, [submittedQuery, scope]);

  const sortMode: SearchSortMode = scope === 'created' ? 'created' : 'sumup';
  const activeQuery = submittedQuery.trim();
  const directTopicId = useMemo(() => extractTopicId(activeQuery), [activeQuery]);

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
    data: allNodes = [],
    isLoading: isLoadingNodes,
    isRefetching: isRefetchingNodes,
    refetch: refetchNodes,
  } = useAllNodes();

  const topics = useMemo<TopicSummary[]>(() => {
    const all = topicsData?.pages.flatMap((p) => p.items) ?? [];
    const seen = new Set<number>();
    return all.filter((item) => {
      if (seen.has(item.id)) return false;
      if (isTopicHidden(item.id)) return false;
      if (isUserBlocked(item.member?.username)) return false;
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

  const handleOpenTopic = useCallback((topic: TopicSummary) => {
    router.push({ pathname: '/topic/[id]', params: { id: String(topic.id) } });
  }, []);

  const handleOpenNode = useCallback((nodeName: string) => {
    void Haptics.selectionAsync();
    router.push({ pathname: '/node/[name]', params: { name: nodeName } });
  }, []);

  const handleOpenMember = useCallback((username: string) => {
    void Haptics.selectionAsync();
    router.push({ pathname: '/member/[username]', params: { username } });
  }, []);

  const handleSelectChip = (term: string) => {
    void Haptics.selectionAsync();
    setInputText(term);
    recordSearch(term);
  };

  return (
    <SafeScreen>
      <Stack.Screen options={{ title: '搜索' }} />
      <Stack.SearchBar
        placeholder="搜索主题、帖子 ID 或节点"
        cancelButtonText="取消"
        autoCapitalize="none"
        hideWhenScrolling={false}
        onChangeText={(event) => {
          setInputText(event.nativeEvent.text);
        }}
        onSearchButtonPress={(event) => {
          const text = event.nativeEvent.text;
          setInputText(text);
          recordSearch(text);
        }}
        onCancelButtonPress={() => {
          setInputText('');
          setSubmittedQuery('');
        }}
      />

      {activeQuery.length === 0 ? (
        history.length > 0 ? (
          <ScrollView
            style={styles.emptyScroll}
            contentContainerStyle={styles.emptyContent}
            contentInsetAdjustmentBehavior="automatic"
            keyboardDismissMode="on-drag"
            keyboardShouldPersistTaps="handled"
          >
            <View style={styles.section}>
              <View style={styles.sectionHeaderRow}>
                <Text style={[typography.sectionHeader, { color: colors.textSecondary }]}>
                  最近搜索
                </Text>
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
              <View style={styles.chipWrap}>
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
                    <Ionicons name="time-outline" size={13} color={colors.textTertiary} />
                    <Text style={[typography.body, styles.chipText, { color: colors.textPrimary }]}>
                      {term}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </View>
          </ScrollView>
        ) : (
          <EmptyState
            icon="search-outline"
            title="搜索 V2EX"
            description="输入关键词搜索主题与节点，或输入帖子 ID 直达"
          />
        )
      ) : scope === 'nodes' ? (
        <LegendList
          data={visibleNodes}
          keyExtractor={(item) => item.name}
          estimatedItemSize={64}
          recycleItems
          contentInsetAdjustmentBehavior="automatic"
          keyboardDismissMode="on-drag"
          contentContainerStyle={styles.listContent}
          ListHeaderComponent={
            <FilterPills
              options={SEARCH_SCOPES}
              selectedKey={scope}
              onSelect={(key) => setScope(key as SearchScope)}
            />
          }
              refreshControl={
                <RefreshControl
                  refreshing={isRefetchingNodes}
                  onRefresh={() => {
                    setVisibleNodeCount(NODES_PAGE_SIZE);
                    void refetchNodes();
                  }}
                  tintColor={colors.brand}
                />
              }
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
                isLoadingNodes ? (
                  <EmptyState loading title="正在加载节点..." />
                ) : (
                  <EmptyState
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
              contentContainerStyle={
                viewMode === 'card' ? styles.cardListContent : styles.classicListContent
              }
              ListHeaderComponent={
                <View>
                  <FilterPills
                    options={SEARCH_SCOPES}
                    selectedKey={scope}
                    onSelect={(key) => setScope(key as SearchScope)}
                  />
                  {directTopicId > 0 ? (
                    <Pressable
                      onPress={() => {
                        void Haptics.selectionAsync();
                        router.push({
                          pathname: '/topic/[id]',
                          params: { id: String(directTopicId) },
                        });
                      }}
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
              refreshControl={
                <RefreshControl
                  refreshing={isRefetchingTopics && !isFetchingMoreTopics}
                  onRefresh={() => void refetchTopics()}
                  tintColor={colors.brand}
                />
              }
              renderItem={({ item }) => (
                <TopicCard
                  topic={item}
                  onPress={handleOpenTopic}
                  onPressNode={handleOpenNode}
                  onPressMember={handleOpenMember}
                />
              )}
              onEndReached={() => {
                if (hasMoreTopics && !isFetchingMoreTopics) {
                  void fetchMoreTopics();
                }
              }}
              onEndReachedThreshold={0.4}
              ListEmptyComponent={
                isLoadingTopics ? (
                  <EmptyState loading title={`正在搜索「${activeQuery}」...`} />
                ) : topicsError ? (
                  <EmptyState
                    icon="cloud-offline-outline"
                    title="搜索失败"
                    description={topicsError instanceof Error ? topicsError.message : '请稍后重试'}
                    actionLabel="重试"
                    onAction={() => void refetchTopics()}
                  />
                ) : (
                  <EmptyState
                    icon="search-outline"
                    title="未找到相关主题"
                    description={`试试更换关键词，或切换到「节点」查找`}
                  />
                )
              }
              ListFooterComponent={
                <ListFooter
                  isLoadingMore={isFetchingMoreTopics}
                  hasMore={Boolean(hasMoreTopics)}
                  hasItems={topics.length > 0}
                  endLabel="已加载全部搜索结果"
                />
              }
            />
          )}
    </SafeScreen>
  );
}

const styles = StyleSheet.create({
  emptyScroll: {
    flex: 1,
  },
  emptyContent: {
    padding: spacing.lg,
    gap: spacing.xl,
  },
  section: {
    gap: spacing.md,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
  },
  chipText: {
    fontSize: 13,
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
