import { LegendList } from '@legendapp/list/react-native';
import Ionicons from '@react-native-vector-icons/ionicons';
import { useQueryClient } from '@tanstack/react-query';
import * as Haptics from '@/utils/haptics';
import { router, Stack } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  nodes,
  useAllNodes,
  useFavoriteNodes,
  v2exKeys,
  type PaginatedResult,
  type TopicSummary,
} from '@/api';
import { EmptyState } from '@/components/EmptyState';
import { SafeScreen } from '@/components/SafeScreen';
import { useAuth } from '@/store/AuthProvider';
import { useHomeTabs } from '@/store/HomeTabsProvider';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing, typography } from '@/theme/tokens';
import { toastSuccess } from '@/utils/toast';
import {
  getNodeTopicsWidgetDefaultNode,
  markWidgetPriorityNode,
  syncNodeTopicsToWidget,
} from '@/widgets/syncNodeTopicsWidget';
import { DEFAULT_WIDGET_NODE_NAME, DEFAULT_WIDGET_NODES } from '@/widgets/types';

interface NodeOptionItem {
  name: string;
  title: string;
  badge?: string;
}

const POPULAR_NODES_LIMIT = 60;

export default function NodeWidgetConfigScreen() {
  const { colors } = useAppTheme();
  const { accountKey, hasToken, hasWebSession } = useAuth();
  const { tabs } = useHomeTabs();
  const { data: allNodes = [], isLoading: isLoadingAllNodes } = useAllNodes();
  const { data: favoriteNodes = [] } = useFavoriteNodes(hasWebSession);
  const queryClient = useQueryClient();
  const insets = useSafeAreaInsets();

  const [selectedNode, setSelectedNode] = useState<{ nodeName: string; nodeTitle: string }>({
    nodeName: DEFAULT_WIDGET_NODE_NAME,
    nodeTitle: '程序员',
  });
  const [searchQuery, setSearchQuery] = useState('');
  const [savingNodeName, setSavingNodeName] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void getNodeTopicsWidgetDefaultNode().then((resolved) => {
      if (active) {
        setSelectedNode(resolved);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const homeTabNodes = useMemo(
    () =>
      tabs
        .filter(
          (tab): tab is typeof tab & { nodeName: string } =>
            tab.type === 'node' && Boolean(tab.nodeName),
        )
        .map((tab) => ({ name: tab.nodeName, title: tab.label })),
    [tabs],
  );

  const popularNodes = useMemo(
    () =>
      [...allNodes].sort((a, b) => (b.topics ?? 0) - (a.topics ?? 0)).slice(0, POPULAR_NODES_LIMIT),
    [allNodes],
  );

  const trimmedQuery = searchQuery.trim().toLowerCase();

  const candidateItems = useMemo<NodeOptionItem[]>(() => {
    const seen = new Set<string>();
    const list: NodeOptionItem[] = [];

    const pushItem = (rawName: string, rawTitle: string, badge?: string) => {
      const name = rawName.trim();
      if (!name) return;
      const key = name.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      list.push({
        name,
        title: rawTitle.trim() || name,
        badge,
      });
    };

    if (trimmedQuery.length > 0) {
      const allKnown: NodeOptionItem[] = [];
      for (const node of favoriteNodes) {
        allKnown.push({ name: node.name, title: node.title || node.name, badge: '收藏' });
      }
      for (const node of homeTabNodes) {
        allKnown.push({ name: node.name, title: node.title || node.name, badge: '首页标签' });
      }
      for (const node of DEFAULT_WIDGET_NODES) {
        allKnown.push({ name: node.value, title: node.name, badge: '常用' });
      }
      for (const node of allNodes) {
        allKnown.push({ name: node.name, title: node.title || node.name });
      }

      for (const item of allKnown) {
        if (
          item.title.toLowerCase().includes(trimmedQuery) ||
          item.name.toLowerCase().includes(trimmedQuery)
        ) {
          pushItem(item.name, item.title, item.badge);
        }
      }
      return list;
    }

    const isInDefaultsOrFavorites =
      favoriteNodes.some((n) => n.name.toLowerCase() === selectedNode.nodeName.toLowerCase()) ||
      homeTabNodes.some((n) => n.name.toLowerCase() === selectedNode.nodeName.toLowerCase()) ||
      DEFAULT_WIDGET_NODES.some(
        (n) => n.value.toLowerCase() === selectedNode.nodeName.toLowerCase(),
      );

    if (!isInDefaultsOrFavorites) {
      pushItem(selectedNode.nodeName, selectedNode.nodeTitle, '当前');
    }

    for (const node of favoriteNodes) {
      pushItem(node.name, node.title || node.name, '收藏');
    }
    for (const node of homeTabNodes) {
      pushItem(node.name, node.title || node.name, '首页标签');
    }
    for (const node of DEFAULT_WIDGET_NODES) {
      pushItem(node.value, node.name, '常用');
    }
    for (const node of popularNodes) {
      pushItem(node.name, node.title || node.name);
    }

    return list;
  }, [
    allNodes,
    favoriteNodes,
    homeTabNodes,
    popularNodes,
    selectedNode.nodeName,
    selectedNode.nodeTitle,
    trimmedQuery,
  ]);

  const handleSelectNode = useCallback(
    async (item: NodeOptionItem) => {
      if (savingNodeName) return;
      void Haptics.selectionAsync();
      setSavingNodeName(item.name);
      setSelectedNode({ nodeName: item.name, nodeTitle: item.title });

      try {
        await markWidgetPriorityNode(item.name, item.title);

        const queryKey = v2exKeys.nodeTopics(item.name, hasToken, accountKey);
        const cached = queryClient.getQueryData<{
          pages: PaginatedResult<TopicSummary>[];
        }>(queryKey);
        const cachedItems = cached?.pages[0]?.items;

        if (cachedItems && cachedItems.length > 0) {
          await syncNodeTopicsToWidget(item.name, cachedItems, item.title);
        } else {
          try {
            const page = await nodes.topics(item.name, 1);
            if (page.items.length > 0) {
              await syncNodeTopicsToWidget(item.name, page.items, item.title);
            }
          } catch {
            // Selection still succeeds offline; foreground/widget sync will retry later.
          }
        }

        toastSuccess(`已将节点小组件设为「${item.title}」`);
        router.back();
      } finally {
        setSavingNodeName(null);
      }
    },
    [accountKey, hasToken, queryClient, savingNodeName],
  );

  return (
    <SafeScreen>
      <Stack.Screen options={{ title: '节点小组件' }} />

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
            onChangeText={setSearchQuery}
            placeholder="搜索节点名称或英文标识..."
            placeholderTextColor={colors.textTertiary}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="search"
            style={[styles.searchInput, { color: colors.textPrimary }]}
          />
          {searchQuery.length > 0 ? (
            <Pressable hitSlop={8} onPress={() => setSearchQuery('')}>
              <Ionicons name="close-circle" size={16} color={colors.textTertiary} />
            </Pressable>
          ) : null}
        </View>
        <Text style={[typography.metadata, styles.hintText, { color: colors.textTertiary }]}>
          选择后将立即同步该节点的最新主题到 Android 桌面小组件
        </Text>
      </View>

      {isLoadingAllNodes && candidateItems.length === 0 ? (
        <EmptyState loading title="正在加载节点列表..." />
      ) : candidateItems.length === 0 ? (
        <EmptyState
          icon="search-outline"
          title="未找到匹配的节点"
          description="换个关键词或英文节点标识试试"
        />
      ) : (
        <LegendList
          data={candidateItems}
          extraData={`${selectedNode.nodeName}:${savingNodeName ?? ''}`}
          keyExtractor={(item) => item.name}
          estimatedItemSize={56}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingBottom: insets.bottom + spacing.xl }}
          renderItem={({ item }) => {
            const isSelected = item.name.toLowerCase() === selectedNode.nodeName.toLowerCase();
            const isSaving = savingNodeName === item.name;
            return (
              <Pressable
                disabled={Boolean(savingNodeName)}
                onPress={() => void handleSelectNode(item)}
                style={({ pressed }) => [
                  styles.nodeRow,
                  {
                    backgroundColor: pressed ? colors.surface2 : colors.card,
                    borderBottomColor: colors.divider,
                  },
                ]}
              >
                <View style={styles.nodeMeta}>
                  <View style={styles.nodeTitleRow}>
                    <Text
                      style={[
                        typography.body,
                        {
                          color: isSelected ? colors.brand : colors.textPrimary,
                          fontWeight: isSelected ? '600' : '500',
                        },
                      ]}
                      numberOfLines={1}
                    >
                      {item.title}
                    </Text>
                    {item.badge ? (
                      <View style={[styles.badgePill, { backgroundColor: colors.surface2 }]}>
                        <Text
                          style={[styles.badgeText, { color: colors.textSecondary }]}
                          allowFontScaling={false}
                        >
                          {item.badge}
                        </Text>
                      </View>
                    ) : null}
                  </View>
                  <Text
                    style={[typography.metadata, { color: colors.textTertiary }]}
                    numberOfLines={1}
                  >
                    /go/{item.name}
                  </Text>
                </View>
                {isSaving ? (
                  <ActivityIndicator size="small" color={colors.brand} />
                ) : isSelected ? (
                  <Ionicons name="checkmark-circle" size={20} color={colors.brand} />
                ) : null}
              </Pressable>
            );
          }}
        />
      )}
    </SafeScreen>
  );
}

const styles = StyleSheet.create({
  searchContainer: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.sm,
    gap: spacing.xs,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    height: 38,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
  },
  searchInput: {
    flex: 1,
    fontSize: 15,
    paddingVertical: 0,
  },
  hintText: {
    paddingHorizontal: 2,
  },
  nodeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  nodeMeta: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  nodeTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  badgePill: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: radius.soft,
  },
  badgeText: {
    fontSize: 11,
    fontWeight: '500',
  },
});
