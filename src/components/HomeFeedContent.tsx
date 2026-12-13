import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { router, Stack, useNavigation } from 'expo-router';
import { useVerticalBarEdgeIOS } from 'expo-status-bar';
import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import {
  DefaultTabBar,
  Tabs,
  type CollapsingTabsRef,
  type TabBarRenderProps,
} from 'react-native-collapsible-tab';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { LATEST_FEED_TAB, useCurrentMember, type TopicSummary } from '@/api';
import { FeedTabPanel } from '@/components/FeedTabPanel';
import { HeaderToolbar } from '@/components/HeaderToolbar';
import { HotTopicsHeader } from '@/components/HotTopicsHeader';
import { SafeScreen } from '@/components/SafeScreen';
import { TopicListSkeleton } from '@/components/TopicListSkeleton';
import { useDuo } from '@/hooks/useDuo';
import { useAuth } from '@/store/AuthProvider';
import { useHomeTabs } from '@/store/HomeTabsProvider';
import { useAppTheme } from '@/theme/ThemeProvider';
import { spacing } from '@/theme/tokens';
import { subscribeHomeTabRefresh, subscribeHomeTabSelect } from '@/utils/homeRefreshEvent';
import { scheduleTabBarScrollSync } from '@/utils/tabBarScrollSync';

const HOME_TAB_WINDOW_CONFIG = { ahead: 2, behind: 2 };

interface HomeFeedContentProps {
  mode?: 'screen' | 'split-primary';
  selectedTopicId?: number | null;
  onSelectTopic?: (topic: TopicSummary) => void;
  onReselectHome?: () => void;
}

export function HomeFeedContent({
  mode = 'screen',
  selectedTopicId = null,
  onSelectTopic,
  onReselectHome,
}: HomeFeedContentProps) {
  const isSplitPrimary = mode === 'split-primary';
  const { colors, typography, showHotTopics, viewMode } = useAppTheme();
  const { isDuo } = useDuo();
  const insets = useSafeAreaInsets();
  const verticalBarEdge = useVerticalBarEdgeIOS();
  const usesDuoRail = !isSplitPrimary && isDuo && verticalBarEdge !== null;
  const extendHotTopicsRight = !isSplitPrimary && isDuo && insets.right > 0;
  const rightSafeInset = extendHotTopicsRight ? insets.right : 0;
  const { isAuthenticated } = useAuth();
  const { tabs, defaultTabKey, isLoaded } = useHomeTabs();
  const { data: member } = useCurrentMember();
  const navigation = useNavigation();

  const tabsSignature = useMemo(() => tabs.map((t) => t.key).join('|'), [tabs]);
  const hasLatestTab = useMemo(() => tabs.some((t) => t.key === LATEST_FEED_TAB.key), [tabs]);
  const tabsRef = useRef<CollapsingTabsRef>(null);
  const feedRefreshHandlersRef = useRef(new Map<string, () => void>());

  const registerFeedRefresh = useCallback((feedKey: string, handler: (() => void) | null) => {
    if (handler) {
      feedRefreshHandlersRef.current.set(feedKey, handler);
    } else {
      feedRefreshHandlersRef.current.delete(feedKey);
    }
  }, []);

  useEffect(() => {
    if (isSplitPrimary || !isLoaded) return;
    scheduleTabBarScrollSync();
  }, [isLoaded, isSplitPrimary]);

  useEffect(() => {
    return subscribeHomeTabRefresh(() => {
      void Haptics.selectionAsync();
      // When a resized iPad only shows the detail, return to the list before refreshing it.
      if (onReselectHome) return onReselectHome();
      tabsRef.current?.scrollToTop(true);
      const activeFeedKey = tabsRef.current?.getFocusedTab() || defaultTabKey || tabs[0]?.key;
      if (activeFeedKey) {
        feedRefreshHandlersRef.current.get(activeFeedKey)?.();
      }
    });
  }, [defaultTabKey, onReselectHome, tabs]);

  useEffect(() => {
    if (!isLoaded) return;
    return subscribeHomeTabSelect((tabKey) => {
      if (onReselectHome) {
        onReselectHome();
      }
      if (tabs.some((tab) => tab.key === tabKey)) {
        tabsRef.current?.jumpToTab(tabKey, true);
      } else {
        tabsRef.current?.scrollToTop(true);
      }
    });
  }, [isLoaded, onReselectHome, tabs]);

  const handleOpenDrawer = useCallback(() => {
    void Haptics.selectionAsync();
    navigation.dispatch({ type: 'OPEN_DRAWER' });
  }, [navigation]);

  const handleOpenEditTabs = useCallback(() => {
    void Haptics.selectionAsync();
    router.push('/edit-tabs');
  }, []);

  const handleCreateTopic = useCallback(() => {
    void Haptics.selectionAsync();
    router.push('/create-topic');
  }, []);

  const handleJumpToLatest = useCallback(() => {
    tabsRef.current?.jumpToTab(LATEST_FEED_TAB.key, true);
  }, []);

  const renderHeader = useCallback(
    () => (
      <HotTopicsHeader
        onSelectTopic={isSplitPrimary ? onSelectTopic : undefined}
        rightSafeInset={rightSafeInset}
      />
    ),
    [isSplitPrimary, onSelectTopic, rightSafeInset],
  );

  const pagerProps = useMemo(
    () => (rightSafeInset > 0 ? { style: { marginRight: rightSafeInset } } : undefined),
    [rightSafeInset],
  );

  const renderTabBar = useCallback(
    (props: TabBarRenderProps) => (
      <View
        style={[
          styles.tabBarRow,
          {
            backgroundColor: colors.card,
            paddingRight: rightSafeInset,
          },
        ]}
      >
        <View style={styles.tabBarFlex}>
          <DefaultTabBar
            {...props}
            scrollable
            activeColor={colors.brand}
            inactiveColor={colors.textSecondary}
            indicatorColor={colors.brand}
            indicatorStyle={{
              height: 2.5,
              borderRadius: 2,
            }}
            style={{ backgroundColor: colors.card, borderBottomWidth: 0 }}
            tabStyle={styles.tabItem}
            labelStyle={styles.tabLabel}
          />
        </View>
        <View style={[styles.tabEditDivider, { backgroundColor: colors.divider }]} />
        <Pressable
          onPress={handleOpenEditTabs}
          hitSlop={6}
          accessibilityRole="button"
          accessibilityLabel="编辑首页标签"
          style={({ pressed }) => [
            styles.tabEditButton,
            { backgroundColor: colors.card, opacity: pressed ? 0.6 : 1 },
          ]}
        >
          <Ionicons name="options-outline" size={18} color={colors.textSecondary} />
        </Pressable>
      </View>
    ),
    [
      colors.brand,
      colors.textSecondary,
      colors.card,
      colors.divider,
      handleOpenEditTabs,
      rightSafeInset,
    ],
  );

  const feedBody = !isLoaded ? (
    <View
      style={[styles.loadingBody, { backgroundColor: colors.canvas, marginRight: rightSafeInset }]}
    >
      <TopicListSkeleton
        count={6}
        style={viewMode === 'card' ? styles.loadingSkeletonCard : undefined}
      />
    </View>
  ) : (
    <Tabs.Container
      ref={tabsRef}
      key={tabsSignature}
      initialTabName={defaultTabKey}
      lazy
      windowConfig={HOME_TAB_WINDOW_CONFIG}
      renderHeader={showHotTopics ? renderHeader : undefined}
      renderTabBar={renderTabBar}
      headerBackgroundColor={colors.card}
      containerStyle={extendHotTopicsRight ? { backgroundColor: colors.card } : undefined}
      headerContainerStyle={[styles.headerContainer, { backgroundColor: colors.card }]}
      pagerProps={pagerProps}
      onTabChange={() => {
        void Haptics.selectionAsync();
        if (!isSplitPrimary) {
          scheduleTabBarScrollSync();
        }
      }}
    >
      {tabs.map((tab) => {
        const showMoreLatest = hasLatestTab && (tab.type === 'tab' || tab.type === 'hot');
        return (
          <Tabs.Tab key={tab.key} name={tab.key} label={tab.label}>
            <FeedTabPanel
              feedKey={tab.key}
              selectedTopicId={isSplitPrimary ? selectedTopicId : null}
              onSelectTopic={isSplitPrimary ? onSelectTopic : undefined}
              onRegisterRefresh={registerFeedRefresh}
              onPressMoreLatest={showMoreLatest ? handleJumpToLatest : undefined}
            />
          </Tabs.Tab>
        );
      })}
    </Tabs.Container>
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
            <Pressable
              onPress={handleOpenDrawer}
              accessibilityRole="button"
              accessibilityLabel={isAuthenticated ? '打开用户菜单' : '登录和用户菜单'}
              style={({ pressed }) => [styles.headerActionButton, pressed && { opacity: 0.7 }]}
            >
              {isAuthenticated && member?.avatar ? (
                <Image
                  source={{ uri: member.avatar }}
                  style={[
                    styles.avatarImage,
                    { backgroundColor: colors.surface2, borderColor: colors.divider },
                  ]}
                  contentFit="cover"
                  transition={150}
                />
              ) : (
                <Ionicons name="person-circle-outline" size={26} color={colors.textPrimary} />
              )}
            </Pressable>
            <Text
              style={[typography.navTitle, styles.duoHeaderTitle, { color: colors.textPrimary }]}
            >
              首页
            </Text>
            {isAuthenticated ? (
              <Pressable
                onPress={handleCreateTopic}
                accessibilityRole="button"
                accessibilityLabel="发布新主题"
                style={({ pressed }) => [styles.headerActionButton, pressed && { opacity: 0.7 }]}
              >
                <Ionicons name="create-outline" size={22} color={colors.textPrimary} />
              </Pressable>
            ) : null}
          </View>
        </View>
        {feedBody}
      </View>
    );
  }

  return (
    <SafeScreen ignoreRightInset={extendHotTopicsRight}>
      <Stack.Screen
        options={{
          title: '首页',
          headerShown: true,
          headerTitle: usesDuoRail ? '' : '首页',
          headerTransparent: usesDuoRail,
          headerStyle: { backgroundColor: usesDuoRail ? 'transparent' : colors.card },
          scrollEdgeEffects: { top: 'hidden' },
        }}
      />
      {/* Duo 侧栏态保留透明原生 Header 承载按钮，用户入口与标题在内容区绘制。 */}
      {!usesDuoRail && (
        <Stack.Toolbar placement="left">
          {(isAuthenticated && member?.avatar) || Platform.OS === 'android' ? (
            <Stack.Toolbar.View hidesSharedBackground>
              <Pressable
                hitSlop={8}
                onPress={handleOpenDrawer}
                accessibilityRole="button"
                accessibilityLabel={isAuthenticated ? '打开用户菜单' : '登录和用户菜单'}
                style={({ pressed }) => [
                  Platform.OS === 'android' ? styles.headerActionButton : styles.avatarButton,
                  pressed && { opacity: 0.7 },
                ]}
              >
                {isAuthenticated && member?.avatar ? (
                  <Image
                    source={{ uri: member.avatar }}
                    style={[
                      styles.avatarImage,
                      { backgroundColor: colors.surface2, borderColor: colors.divider },
                    ]}
                    contentFit="cover"
                    transition={150}
                  />
                ) : (
                  <Ionicons name="person-circle-outline" size={28} color={colors.textPrimary} />
                )}
              </Pressable>
            </Stack.Toolbar.View>
          ) : (
            <Stack.Toolbar.Button icon="person.crop.circle" onPress={handleOpenDrawer}>
              用户
            </Stack.Toolbar.Button>
          )}
        </Stack.Toolbar>
      )}
      {isAuthenticated ? (
        <HeaderToolbar
          placement="right"
          items={[
            {
              key: 'create-topic',
              label: '发帖',
              sfIcon: 'square.and.pencil',
              androidIcon: 'create-outline',
              iconSize: 24,
              accessibilityLabel: '发布新主题',
              tintColor: isDuo ? colors.textPrimary : undefined,
              onPress: handleCreateTopic,
            },
          ]}
        />
      ) : null}
      {usesDuoRail && (
        <View
          style={[
            styles.duoHeader,
            {
              backgroundColor: colors.card,
              paddingRight: 8 + rightSafeInset,
            },
          ]}
        >
          <Pressable
            onPress={handleOpenDrawer}
            accessibilityRole="button"
            accessibilityLabel={isAuthenticated ? '打开用户菜单' : '登录和用户菜单'}
            style={({ pressed }) => [styles.headerActionButton, pressed && { opacity: 0.7 }]}
          >
            {isAuthenticated && member?.avatar ? (
              <Image
                source={{ uri: member.avatar }}
                style={[
                  styles.avatarImage,
                  { backgroundColor: colors.surface2, borderColor: colors.divider },
                ]}
                contentFit="cover"
                transition={150}
              />
            ) : (
              <Ionicons name="person-circle-outline" size={28} color={colors.textPrimary} />
            )}
          </Pressable>
          <Text style={[typography.navTitle, styles.duoHeaderTitle, { color: colors.textPrimary }]}>
            首页
          </Text>
        </View>
      )}
      {feedBody}
    </SafeScreen>
  );
}

const styles = StyleSheet.create({
  loadingBody: {
    flex: 1,
  },
  loadingSkeletonCard: {
    paddingTop: spacing.sm,
  },
  splitContainer: {
    flex: 1,
  },
  splitHeader: {
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  splitHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 44,
    paddingHorizontal: 8,
    gap: 6,
  },
  duoHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 44,
    paddingHorizontal: 8,
    gap: 8,
  },
  headerActionButton: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  duoHeaderTitle: {
    flex: 1,
  },
  avatarButton: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarImage: {
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
  },
  headerContainer: {
    shadowOpacity: 0,
    elevation: 0,
  },
  tabBarRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  tabBarFlex: {
    flex: 1,
    overflow: 'hidden',
  },
  tabEditDivider: {
    width: StyleSheet.hairlineWidth,
    height: 18,
  },
  tabEditButton: {
    width: 42,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabItem: {
    paddingHorizontal: 10,
  },
  tabLabel: {
    fontSize: 14,
    fontWeight: '600',
  },
});
