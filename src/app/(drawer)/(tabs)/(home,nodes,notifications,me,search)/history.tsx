import { LegendList } from '@legendapp/list/react-native';
import * as Haptics from '@/utils/haptics';
import { router, Stack } from 'expo-router';
import React, { useCallback, useMemo } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { TopicSummary } from '@/api';
import { EmptyState } from '@/components/EmptyState';
import { HeaderToolbar } from '@/components/HeaderToolbar';
import { ListFooter } from '@/components/ListFooter';
import { SafeScreen } from '@/components/SafeScreen';
import { TopicCard } from '@/components/TopicCard';
import { TopicListSkeleton } from '@/components/TopicListSkeleton';
import { useOpenTopic } from '@/hooks/useOpenTopic';
import {
  MAX_HISTORY_ITEMS,
  useBrowsingHistory,
  type BrowsingHistoryItem,
} from '@/store/BrowsingHistoryProvider';
import { useModeration } from '@/store/ModerationProvider';
import { useAppTheme } from '@/theme/ThemeProvider';
import { spacing, typography } from '@/theme/tokens';
import { formatViewedTime } from '@/utils/format';
import { showActionMenu } from '@/utils/moderationActions';
import { toastSuccess } from '@/utils/toast';

export default function BrowsingHistoryScreen() {
  const { colors, viewMode } = useAppTheme();
  const { items, isLoaded, removeHistoryItem, clearHistory } = useBrowsingHistory();
  const { isTopicHidden, isUserBlocked } = useModeration();
  const insets = useSafeAreaInsets();

  const historyItems = useMemo<BrowsingHistoryItem[]>(
    () =>
      items.filter(
        (item) => !isTopicHidden(item.id) && !isUserBlocked(item.member?.username, item.member?.id),
      ),
    [items, isTopicHidden, isUserBlocked],
  );

  const handleOpenTopic = useOpenTopic();

  const handleOpenNode = useCallback((nodeName: string) => {
    router.push({ pathname: '/node/[name]', params: { name: nodeName } });
  }, []);

  const handleOpenMember = useCallback((username: string) => {
    router.push({ pathname: '/member/[username]', params: { username } });
  }, []);

  const handleLongPressItem = useCallback(
    (topic: TopicSummary) => {
      showActionMenu(topic.title, undefined, [
        {
          label: '打开主题',
          onPress: () => handleOpenTopic(topic),
        },
        {
          label: '删除此条记录',
          destructive: true,
          onPress: () => {
            removeHistoryItem(topic.id);
            toastSuccess('已删除该条浏览记录');
          },
        },
      ]);
    },
    [handleOpenTopic, removeHistoryItem],
  );

  const handleConfirmClear = useCallback(() => {
    if (historyItems.length === 0) return;
    void Haptics.selectionAsync();
    Alert.alert('清空浏览历史', `确定要清空全部 ${historyItems.length} 条本地浏览记录吗？`, [
      { text: '取消', style: 'cancel' },
      {
        text: '确认清空',
        style: 'destructive',
        onPress: () => {
          void clearHistory();
          toastSuccess('已清空浏览历史');
        },
      },
    ]);
  }, [historyItems.length, clearHistory]);

  return (
    <SafeScreen>
      <Stack.Screen options={{ title: '浏览历史' }} />
      {historyItems.length > 0 ? (
        <HeaderToolbar
          placement="right"
          items={[
            {
              key: 'clear',
              label: '清空',
              sfIcon: 'trash',
              androidIcon: 'trash-outline',
              onPress: handleConfirmClear,
            },
          ]}
        />
      ) : null}

      <LegendList
        data={historyItems}
        keyExtractor={(item) => String(item.id)}
        recycleItems
        estimatedItemSize={viewMode === 'card' ? 104 : 76}
        style={{ flex: 1, backgroundColor: colors.canvas }}
        contentContainerStyle={[
          viewMode === 'card' ? styles.cardListContent : styles.classicListContent,
          { paddingBottom: insets.bottom + spacing.xl },
        ]}
        ListHeaderComponent={
          historyItems.length > 0 ? (
            <View style={styles.summaryBar}>
              <Text
                style={[typography.metadata, { color: colors.textTertiary }]}
                allowFontScaling={false}
              >
                共 {historyItems.length} 条记录 · 长按单条可删除
              </Text>
            </View>
          ) : null
        }
        renderItem={({ item }) => (
          <TopicCard
            topic={item}
            onPress={handleOpenTopic}
            onLongPress={handleLongPressItem}
            onPressNode={handleOpenNode}
            onPressMember={handleOpenMember}
            showPreview={false}
            dimWhenViewed={false}
            timestampLabel={formatViewedTime(item.viewedAt)}
          />
        )}
        ListEmptyComponent={
          !isLoaded ? (
            <TopicListSkeleton count={6} showPreview={false} />
          ) : (
            <EmptyState
              icon="time-outline"
              title="暂无浏览历史"
              description="浏览过的主题会自动保存在本地，方便随时回看"
            />
          )
        }
        ListFooterComponent={
          <ListFooter
            isLoadingMore={false}
            hasMore={false}
            hasItems={historyItems.length > 0}
            endLabel={`仅保留最近 ${MAX_HISTORY_ITEMS} 条浏览记录`}
          />
        }
      />
    </SafeScreen>
  );
}

const styles = StyleSheet.create({
  cardListContent: {
    paddingVertical: spacing.sm,
    paddingBottom: spacing.xl,
  },
  classicListContent: {
    paddingBottom: spacing.xl,
  },
  summaryBar: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.xs,
    paddingBottom: spacing.xs,
  },
});
