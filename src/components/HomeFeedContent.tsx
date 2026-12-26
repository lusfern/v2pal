import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from '@/utils/haptics';
import { Image } from 'expo-image';
import { router, Stack, useNavigation } from 'expo-router';
import { useVerticalBarEdgeIOS } from 'expo-status-bar';
import { SymbolView } from 'expo-symbols';
import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import {
  DefaultTabBar,
  Tabs,
  useHeaderScrollY,
  type CollapsingTabsRef,
  type TabBarRenderProps,
} from 'react-native-collapsible-tab';
import Animated, { Extrapolation, interpolate, useAnimatedStyle } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { LATEST_FEED_TAB, useCurrentMember, useMyBalance, type TopicSummary } from '@/api';
import { echAvailable } from '@/api/ech';
import { proxyAvailable } from '@/api/proxy';
import { FeedTabPanel } from '@/components/FeedTabPanel';
import { HotTopicsHeader } from '@/components/HotTopicsHeader';
import { SafeScreen } from '@/components/SafeScreen';
import { SessionExpiredBanner } from '@/components/SessionExpiredBanner';
import { TopicListSkeleton } from '@/components/TopicListSkeleton';
import { useDuo } from '@/hooks/useDuo';
import { useHeaderlessScreenOptions } from '@/hooks/useHeaderlessScreenOptions';
import { useTokenUnreadCount } from '@/services/backgroundNotifications';
import { openWorld } from '@/services/world/state';
import { useAuth } from '@/store/AuthProvider';
import { useHomeTabs } from '@/store/HomeTabsProvider';
import { useAppTheme } from '@/theme/ThemeProvider';
import { spacing } from '@/theme/tokens';
import {
  formatHomeHeaderUnreadBadge,
  resolveVisibleHomeHeaderActions,
  type HomeHeaderActionId,
} from '@/utils/homeHeaderActions';
import { warmupSearchHistory } from '@/utils/searchHistoryCache';
import { subscribeHomeTabRefresh, subscribeHomeTabSelect } from '@/utils/homeRefreshEvent';
import { openTabTarget } from '@/utils/tabBarNavigation';
import { scheduleTabBarScrollSync } from '@/utils/tabBarScrollSync';
import { matchMemberForUsername, shouldFetchCurrentMemberForHome } from '@/utils/memberProfilePolicy';

const HOME_TAB_WINDOW_CONFIG = { ahead: 1, behind: 1 };
const HOME_HEADER_HEIGHT = 44;
const HOME_AVATAR_TRANSITION = { duration: 150, skipOnCacheHit: 'all' } as const;
const WORLD_ICON = require('@/assets/images/world.webp');

function CollapsibleHomeTopBar({ children }: { children: React.ReactNode }) {
  const headerScrollY = useHeaderScrollY();
  const fadeStyle = useAnimatedStyle(() => ({
    opacity: interpolate(
      headerScrollY.value,
      [0, HOME_HEADER_HEIGHT * 0.85],
      [1, 0],
      Extrapolation.CLAMP,
    ),
  }));

  return <Animated.View style={fadeStyle}>{children}</Animated.View>;
}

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
  const screenOptions = useHeaderlessScreenOptions('首页', !isSplitPrimary);
  const { colors, typography, showHotTopics, homeHeaderActions, viewMode } = useAppTheme();
  const { isDuo } = useDuo();
  const insets = useSafeAreaInsets();
  const verticalBarEdge = useVerticalBarEdgeIOS();
  const usesDuoRail = !isSplitPrimary && isDuo && verticalBarEdge !== null;
  const extendHotTopicsRight = !isSplitPrimary && isDuo && insets.right > 0;
  const rightSafeInset = extendHotTopicsRight ? insets.right : 0;
  const {
    accountKey,
    isAuthenticated,
    hasWebSession,
    webSessionExpired,
    token,
    savedTokenAccounts,
    webSession,
  } = useAuth();
  const showExpiredDot = hasWebSession && webSessionExpired;
  const { tabs, defaultTabKey, isLoaded } = useHomeTabs();
  const cachedTokenAccount = token
    ? savedTokenAccounts.find((account) => account.token === token)
    : undefined;
  const localAvatar = cachedTokenAccount?.avatar ?? webSession?.avatar;
  const activeUsername = cachedTokenAccount?.username ?? webSession?.username;
  const { data: rawMember } = useCurrentMember({
    enabled: shouldFetchCurrentMemberForHome(localAvatar),
    deferOnColdStart: true,
  });
  const member = matchMemberForUsername(rawMember, activeUsername);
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

  const handlePressHeaderAction = useCallback((actionId: HomeHeaderActionId) => {
    void Haptics.selectionAsync();
    switch (actionId) {
      case 'create_topic':
        router.push('/create-topic');
        break;
      case 'settings':
        openTabTarget('settings');
        break;
      case 'messages':
        openTabTarget('notifications');
        break;
      case 'search':
        openTabTarget('search');
        break;
      case 'me':
        openTabTarget('me');
        break;
      case 'history':
        router.push('/history');
        break;
      case 'proxy':
        router.push('/settings/proxy');
        break;
      case 'ech':
        router.push('/settings/ech');
        break;
      case 'world':
        openWorld();
        break;
    }
  }, []);

  const handleJumpToLatest = useCallback(() => {
    tabsRef.current?.jumpToTab(LATEST_FEED_TAB.key, true);
  }, []);

  const handleScrollToTop = useCallback(() => {
    tabsRef.current?.scrollToTop(true);
  }, []);

  const useCenteredHeaderTitle = !isSplitPrimary && !usesDuoRail && Platform.OS === 'ios';
  const memberAvatar = member?.avatar ?? localAvatar;
  const visibleHeaderActions = useMemo(
    () =>
      resolveVisibleHomeHeaderActions(homeHeaderActions, {
        isAuthenticated,
        echAvailable,
        proxyAvailable,
      }),
    [homeHeaderActions, isAuthenticated],
  );
  const hasMessagesHeaderAction = useMemo(
    () => visibleHeaderActions.some((action) => action.id === 'messages'),
    [visibleHeaderActions],
  );
  const hasSearchHeaderAction = useMemo(
    () => visibleHeaderActions.some((action) => action.id === 'search'),
    [visibleHeaderActions],
  );

  useEffect(() => {
    if (!hasSearchHeaderAction) return;
    const timer = setTimeout(() => {
      warmupSearchHistory(accountKey);
    }, 600);
    return () => clearTimeout(timer);
  }, [accountKey, hasSearchHeaderAction]);
  const { data: myBalance } = useMyBalance();
  const tokenUnreadCount = useTokenUnreadCount();
  const unreadMessagesCount =
    isAuthenticated && hasMessagesHeaderAction
      ? hasWebSession
        ? (myBalance?.unreadNotifications ?? 0)
        : tokenUnreadCount
      : 0;
  const messagesUnreadBadge = formatHomeHeaderUnreadBadge(unreadMessagesCount);

  const homeHeaderRow = useMemo(
    () => (
      <View
        style={[
          styles.homeHeader,
          {
            backgroundColor: colors.card,
            paddingRight: isSplitPrimary ? 8 : 8 + rightSafeInset,
          },
        ]}
      >
        <Pressable
          hitSlop={8}
          onPress={handleOpenDrawer}
          accessibilityRole="button"
          accessibilityLabel={
            isAuthenticated
              ? showExpiredDot
                ? '打开用户菜单，网页登录已过期'
                : '打开用户菜单'
              : '登录和用户菜单'
          }
          style={({ pressed }) => [styles.headerActionButton, pressed && { opacity: 0.7 }]}
        >
          <View style={styles.avatarWrap}>
            {isAuthenticated && memberAvatar ? (
              <Image
                source={{ uri: memberAvatar }}
                recyclingKey={accountKey}
                cachePolicy="memory-disk"
                style={[
                  styles.avatarImage,
                  { backgroundColor: colors.surface2, borderColor: colors.divider },
                ]}
                contentFit="cover"
                transition={HOME_AVATAR_TRANSITION}
              />
            ) : Platform.OS === 'ios' ? (
              <SymbolView name="person.crop.circle" size={26} tintColor={colors.textPrimary} />
            ) : (
              <Ionicons name="person-circle-outline" size={28} color={colors.textPrimary} />
            )}
            {showExpiredDot ? (
              <View
                style={[
                  styles.avatarExpiredDot,
                  { backgroundColor: colors.alert, borderColor: colors.card },
                ]}
              />
            ) : null}
          </View>
        </Pressable>
        {useCenteredHeaderTitle ? (
          <>
            <Text
              pointerEvents="none"
              style={[
                typography.navTitle,
                styles.homeHeaderCenteredTitle,
                { color: colors.textPrimary },
              ]}
            >
              首页
            </Text>
            <View style={styles.homeHeaderSpacer} />
          </>
        ) : (
          <Text style={[typography.navTitle, styles.duoHeaderTitle, { color: colors.textPrimary }]}>
            首页
          </Text>
        )}
        {visibleHeaderActions.length > 0 ? (
          <View
            style={
              visibleHeaderActions.length > 1 ? styles.headerActionsGroup : undefined
            }
          >
            {visibleHeaderActions.map((action) => {
              const badge = action.id === 'messages' ? messagesUnreadBadge : null;
              return (
                <Pressable
                  key={action.id}
                  hitSlop={
                    visibleHeaderActions.length >= 3
                      ? 2
                      : visibleHeaderActions.length > 1
                        ? 4
                        : 8
                  }
                  onPress={() => handlePressHeaderAction(action.id)}
                  accessibilityRole="button"
                  accessibilityLabel={
                    badge
                      ? `${action.accessibilityLabel}，${badge} 条未读`
                      : action.accessibilityLabel
                  }
                  style={({ pressed }) => [
                    visibleHeaderActions.length >= 3
                      ? styles.headerActionButtonDense
                      : visibleHeaderActions.length > 1
                        ? styles.headerActionButtonCompact
                        : styles.headerActionButton,
                    pressed && { opacity: 0.7 },
                  ]}
                >
                  <View style={styles.headerIconWrap}>
                    {action.id === 'world' ? (
                      <Image
                        source={WORLD_ICON}
                        style={styles.headerWorldIcon}
                        contentFit="cover"
                      />
                    ) : Platform.OS === 'ios' ? (
                      <SymbolView name={action.sfIcon} size={22} tintColor={colors.textPrimary} />
                    ) : (
                      <Ionicons name={action.androidIcon} size={22} color={colors.textPrimary} />
                    )}
                    {badge ? (
                      <View
                        style={[
                          styles.headerUnreadBadge,
                          { backgroundColor: colors.alert, borderColor: colors.card },
                        ]}
                      >
                        <Text style={styles.headerUnreadBadgeText} allowFontScaling={false}>
                          {badge}
                        </Text>
                      </View>
                    ) : null}
                  </View>
                </Pressable>
              );
            })}
          </View>
        ) : null}
      </View>
    ),
    [
      accountKey,
      colors.alert,
      colors.card,
      colors.divider,
      colors.surface2,
      colors.textPrimary,
      handleOpenDrawer,
      handlePressHeaderAction,
      isAuthenticated,
      isSplitPrimary,
      memberAvatar,
      messagesUnreadBadge,
      rightSafeInset,
      showExpiredDot,
      typography.navTitle,
      useCenteredHeaderTitle,
      visibleHeaderActions,
    ],
  );

  const renderHeader = useCallback(
    () => (
      <View style={{ backgroundColor: colors.card }}>
        <CollapsibleHomeTopBar>{homeHeaderRow}</CollapsibleHomeTopBar>
        <SessionExpiredBanner rightSafeInset={rightSafeInset} compactBottom={showHotTopics} />
        {showHotTopics ? (
          <HotTopicsHeader
            onSelectTopic={isSplitPrimary ? onSelectTopic : undefined}
            rightSafeInset={rightSafeInset}
          />
        ) : null}
      </View>
    ),
    [colors.card, homeHeaderRow, isSplitPrimary, onSelectTopic, rightSafeInset, showHotTopics],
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
    <View style={styles.loadingBody}>
      {homeHeaderRow}
      <View
        style={[
          styles.loadingBody,
          { backgroundColor: colors.canvas, marginRight: rightSafeInset },
        ]}
      >
        <TopicListSkeleton
          count={6}
          style={viewMode === 'card' ? styles.loadingSkeletonCard : undefined}
        />
      </View>
    </View>
  ) : (
    <Tabs.Container
      ref={tabsRef}
      key={tabsSignature}
      initialTabName={defaultTabKey}
      lazy
      windowConfig={HOME_TAB_WINDOW_CONFIG}
      renderHeader={renderHeader}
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
              onScrollToTop={handleScrollToTop}
              onPressMoreLatest={showMoreLatest ? handleJumpToLatest : undefined}
            />
          </Tabs.Tab>
        );
      })}
    </Tabs.Container>
  );

  if (isSplitPrimary) {
    return (
      <View style={[styles.splitContainer, { backgroundColor: colors.canvas }]}>{feedBody}</View>
    );
  }

  return (
    <SafeScreen ignoreRightInset={extendHotTopicsRight}>
      <Stack.Screen options={screenOptions} />
      <View style={{ height: insets.top, backgroundColor: colors.card }} />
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
  homeHeader: {
    height: HOME_HEADER_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 8,
    gap: 6,
  },
  headerActionButton: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerActionsGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  headerActionButtonCompact: {
    width: 40,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerActionButtonDense: {
    width: 36,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerWorldIcon: {
    width: 22,
    height: 22,
    borderRadius: 6,
  },
  headerIconWrap: {
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerUnreadBadge: {
    position: 'absolute',
    top: -6,
    right: -8,
    minWidth: 16,
    height: 16,
    paddingHorizontal: 3.5,
    borderRadius: 8,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerUnreadBadgeText: {
    color: '#FFFFFF',
    fontSize: 9.5,
    lineHeight: 12,
    fontWeight: '700',
  },
  duoHeaderTitle: {
    flex: 1,
  },
  homeHeaderCenteredTitle: {
    position: 'absolute',
    left: 56,
    right: 56,
    textAlign: 'center',
  },
  homeHeaderSpacer: {
    flex: 1,
  },
  avatarWrap: {
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarImage: {
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
  },
  avatarExpiredDot: {
    position: 'absolute',
    right: -1,
    bottom: -1,
    width: 9,
    height: 9,
    borderRadius: 4.5,
    borderWidth: 1.5,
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
