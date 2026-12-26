import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { Children } from 'react';
import * as jsx from 'react/jsx-runtime';
import ts from 'typescript';

import { resolveDrawerProfileState } from '../src/utils/drawerProfileState.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');

function readRepoFile(relativePath) {
  return readFileSync(path.join(REPO_ROOT, relativePath), 'utf8');
}

test('resolveDrawerProfileState reserves subtitle and balance slots while async profile and balance load', () => {
  // Initial open on web/hybrid session before member and balance finish loading
  const initial = resolveDrawerProfileState({
    accountKey: 'user:alice',
    activeUsername: 'alice',
    localAvatar: 'https://cdn.v2ex.com/avatar/alice_normal.png',
    member: undefined,
    isMemberError: false,
    hasWebSession: true,
    webSessionExpired: false,
    liveBalance: undefined,
    cachedBalance: null,
    isBalancePending: true,
  });

  assert.equal(initial.avatarUri, 'https://cdn.v2ex.com/avatar/alice_normal.png');
  assert.equal(initial.avatarRecyclingKey, 'user:alice');
  assert.equal(initial.usernameText, 'alice');
  assert.equal(initial.showUsernameSkeleton, false);
  assert.equal(initial.subtitleText, undefined);
  assert.equal(initial.showSubtitleSkeleton, true);
  assert.equal(initial.reserveBalanceSlot, true);
  assert.equal(initial.displayBalance, null);
  assert.equal(initial.showBalanceSkeleton, true);

  // Cached snapshot balance immediately fills balance slot without waiting for live request
  const withCachedBalance = resolveDrawerProfileState({
    accountKey: 'user:alice',
    activeUsername: 'alice',
    localAvatar: 'https://cdn.v2ex.com/avatar/alice_normal.png',
    member: undefined,
    isMemberError: false,
    hasWebSession: true,
    webSessionExpired: false,
    liveBalance: undefined,
    cachedBalance: { gold: 1, silver: 12, bronze: 34, unreadNotifications: 0 },
    isBalancePending: true,
  });
  assert.deepEqual(withCachedBalance.displayBalance, {
    gold: 1,
    silver: 12,
    bronze: 34,
    unreadNotifications: 0,
  });
  assert.equal(withCachedBalance.showBalanceSkeleton, false);

  // After member resolves with larger avatar URL, avatarRecyclingKey stays pinned to accountKey
  const loadedWithTagline = resolveDrawerProfileState({
    accountKey: 'user:alice',
    activeUsername: 'alice',
    localAvatar: 'https://cdn.v2ex.com/avatar/alice_normal.png',
    member: {
      id: 42,
      username: 'Alice',
      avatar: 'https://cdn.v2ex.com/avatar/alice_large.png',
      tagline: 'Build cool apps',
      bio: 'Longer bio',
    },
    isMemberError: false,
    hasWebSession: true,
    webSessionExpired: false,
    liveBalance: { gold: 1, silver: 15, bronze: 50, unreadNotifications: 2 },
    cachedBalance: { gold: 1, silver: 12, bronze: 34, unreadNotifications: 0 },
    isBalancePending: false,
  });

  assert.equal(loadedWithTagline.avatarUri, 'https://cdn.v2ex.com/avatar/alice_large.png');
  assert.equal(
    loadedWithTagline.avatarRecyclingKey,
    initial.avatarRecyclingKey,
    'same-account avatar refresh must keep recyclingKey stable to avoid blank image flash',
  );
  assert.equal(loadedWithTagline.usernameText, 'Alice');
  assert.equal(loadedWithTagline.subtitleText, 'Build cool apps');
  assert.equal(loadedWithTagline.subtitleTone, 'secondary');
  assert.equal(loadedWithTagline.showSubtitleSkeleton, false);
  assert.equal(loadedWithTagline.displayBalance?.silver, 15);

  // Member without tagline/bio falls back to tertiary member number
  const loadedWithoutBio = resolveDrawerProfileState({
    accountKey: 'user:alice',
    activeUsername: 'alice',
    member: { id: 9527, username: 'alice' },
    isMemberError: false,
    hasWebSession: true,
    webSessionExpired: false,
    liveBalance: { gold: 0, silver: 0, bronze: 10, unreadNotifications: 0 },
    cachedBalance: null,
    isBalancePending: false,
  });
  assert.equal(loadedWithoutBio.subtitleText, '第 9527 号会员');
  assert.equal(loadedWithoutBio.subtitleTone, 'tertiary');
});

test('resolveDrawerProfileState handles token-only mode, missing legacy username, expired session, and account switch', () => {
  // Legacy token-only session before username backfill finishes: shows username skeleton instead of CJK jump
  const legacyPending = resolveDrawerProfileState({
    accountKey: 'guest',
    activeUsername: undefined,
    localAvatar: undefined,
    member: undefined,
    isMemberError: false,
    hasWebSession: false,
    webSessionExpired: false,
    liveBalance: undefined,
    cachedBalance: { gold: 9, silver: 9, bronze: 9, unreadNotifications: 0 },
    isBalancePending: false,
  });
  assert.equal(legacyPending.usernameText, undefined);
  assert.equal(legacyPending.showUsernameSkeleton, true);
  assert.equal(legacyPending.reserveBalanceSlot, false);
  assert.equal(legacyPending.displayBalance, null);
  assert.equal(legacyPending.showBalanceSkeleton, false);

  // If member fetch errors offline without cached username, falls back to "已登录" and hides skeletons
  const legacyOfflineError = resolveDrawerProfileState({
    accountKey: 'guest',
    activeUsername: undefined,
    localAvatar: undefined,
    member: undefined,
    isMemberError: true,
    hasWebSession: false,
    webSessionExpired: false,
    liveBalance: undefined,
    cachedBalance: null,
    isBalancePending: false,
  });
  assert.equal(legacyOfflineError.usernameText, '已登录');
  assert.equal(legacyOfflineError.showUsernameSkeleton, false);
  assert.equal(legacyOfflineError.showSubtitleSkeleton, false);

  // Expired web session keeps balance slot reserved (no vertical collapse) without showing a stuck skeleton
  const expiredWeb = resolveDrawerProfileState({
    accountKey: 'user:bob',
    activeUsername: 'bob',
    member: undefined,
    isMemberError: true,
    hasWebSession: true,
    webSessionExpired: true,
    liveBalance: undefined,
    cachedBalance: null,
    isBalancePending: true,
  });
  assert.equal(expiredWeb.avatarRecyclingKey, 'user:bob');
  assert.equal(expiredWeb.reserveBalanceSlot, true);
  assert.equal(expiredWeb.showBalanceSkeleton, false);
});

test('AppDrawerContent, HomeFeedContent, and DrawerLayout enforce zero-shift slots and memory-disk avatar cache', () => {
  const drawerContent = readRepoFile('src/components/AppDrawerContent.tsx');
  const homeContent = readRepoFile('src/components/HomeFeedContent.tsx');
  const drawerLayout = readRepoFile('src/app/(drawer)/_layout.tsx');

  // Subtitle row is unconditionally rendered inside authenticated header with non-breaking measure fallback
  assert.match(
    drawerContent,
    /<View style=\{styles\.subtitleSlot\}>[\s\S]*?\{profileView\.subtitleText \?\? '\\u00A0'\}/,
    'AppDrawerContent must always reserve the subtitle line height',
  );

  // Balance row reserves exact BalanceBadge compact height whenever reserveBalanceSlot is active
  assert.match(
    drawerContent,
    /\{profileView\.reserveBalanceSlot \? \([\s\S]*?balance=\{ZERO_BALANCE_PLACEHOLDER\}\s+compact/,
    'AppDrawerContent must reserve compact BalanceBadge height while web balance is loading',
  );

  // Both Home and Drawer avatars share memory-disk cache and skip transition fade on cache hit
  assert.match(
    drawerContent,
    /DRAWER_AVATAR_TRANSITION = \{ duration: 150, skipOnCacheHit: 'all' \} as const/,
  );
  assert.match(drawerContent, /cachePolicy="memory-disk"/);
  assert.match(drawerContent, /recyclingKey=\{profileView\.avatarRecyclingKey\}/);

  assert.match(
    homeContent,
    /HOME_AVATAR_TRANSITION = \{ duration: 150, skipOnCacheHit: 'all' \} as const/,
  );
  assert.match(homeContent, /cachePolicy="memory-disk"/);

  // DrawerLayout mounts content as soon as swipe gesture or open transition begins
  assert.match(
    drawerLayout,
    /gestureStart:\s*\(\)\s*=>\s*\{\s*requestDrawerContentMount\(\);/,
    'DrawerLayout should trigger content mount at gestureStart',
  );
  assert.match(
    drawerLayout,
    /transitionStart:\s*\(\)\s*=>\s*\{\s*requestDrawerContentMount\(\);/,
    'DrawerLayout should trigger content mount at transitionStart',
  );
});

test('AppDrawerContent renders identical 3-row userMeta slot structure before and after member/balance load', () => {
  const { outputText } = ts.transpileModule(
    readRepoFile('src/components/AppDrawerContent.tsx'),
    {
      fileName: 'components/AppDrawerContent.tsx',
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.ReactJSX,
        target: ts.ScriptTarget.ES2022,
      },
    },
  );

  let currentMember = undefined;
  let currentBalance = undefined;
  let balancePending = true;

  const imports = {
    'react/jsx-runtime': jsx,
    react: {
      useRef: (v) => ({ current: v }),
      useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
      useEffect() {},
      useSyncExternalStore: (_sub, getSnap) => getSnap(),
    },
    'react-native': {
      ActivityIndicator: 'ActivityIndicator',
      Alert: { alert() {} },
      Platform: { OS: 'ios' },
      Pressable: 'Pressable',
      StyleSheet: { create: (s) => s, hairlineWidth: 0.5 },
      Text: 'Text',
      View: 'View',
    },
    '@react-native-vector-icons/ionicons': 'Ionicons',
    'expo-image': { Image: 'ExpoImage' },
    'expo-router': { router: { push() {}, navigate() {} } },
    'expo-router/drawer': {
      DrawerContentScrollView: 'DrawerContentScrollView',
      getDrawerStatusFromState: () => 'open',
    },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 44, bottom: 34 }) },
    '@/api': {
      ENABLE_IMAGE_UPLOAD: true,
      useCurrentMember: () => ({ data: currentMember, isError: false }),
      useMemberProfileMeta: () => ({ data: undefined }),
      useMyBalance: () => ({ data: currentBalance, isPending: balancePending }),
      useDailyCheckinStatus: () => ({ data: undefined, refetch: async () => ({}) }),
      useDailyCheckin: () => ({ isPending: false, mutateAsync: async () => ({}) }),
      V2exApiError: class V2exApiError extends Error {},
    },
    '@/api/ech': { echAvailable: false, activeEch: () => null, subscribeEchState: () => () => {} },
    '@/components/BalanceBadge': { BalanceBadge: 'BalanceBadge', DIAMOND_COLOR: '#38BDF8' },
    '@/components/ProBadge': { ProBadge: 'ProBadge' },
    '@/components/ThemeColorDot': { ThemeColorDot: 'ThemeColorDot' },
    '@/constants/googlePlayBeta': {
      GOOGLE_PLAY_BETA_ENTRY_LABEL: 'Beta',
      GOOGLE_PLAY_BETA_TOPIC_ROUTE: '/t/1',
    },
    '@/services/androidAppUpdates': {
      shouldShowGooglePlayBetaEntry: () => false,
    },
    '@/services/autoCheckin': { markDailyCheckinCompleted() {} },
    '@/store/AuthProvider': {
      useAuth: () => ({
        isAuthenticated: true,
        hasWebSession: true,
        webSessionExpired: false,
        webSession: { username: 'alice', avatar: 'https://cdn.v2ex.com/avatar/alice.png', loggedInAt: 1 },
        token: null,
        savedTokenAccounts: [],
        authMode: 'web',
        accountKey: 'user:alice',
      }),
    },
    '@/store/UploadedImagesProvider': { useUploadedImages: () => ({ items: [] }) },
    '@/theme/ThemeProvider': {
      useAppTheme: () => ({
        colors: {
          card: '#fff',
          divider: '#eee',
          surface2: '#f2f3f5',
          textPrimary: '#111',
          textSecondary: '#666',
          textTertiary: '#999',
          brand: '#333',
          success: '#46D160',
          alert: '#FF585B',
        },
      }),
    },
    '@/theme/tokens': {
      radius: { soft: 4, md: 8, pill: 999 },
      spacing: { xs: 4, sm: 8, md: 12, lg: 16 },
      typography: {
        navTitle: { fontSize: 17, lineHeight: 22 },
        metadata: { fontSize: 13, lineHeight: 18 },
        body: { fontSize: 16, lineHeight: 25 },
        button: { fontSize: 15, lineHeight: 20 },
      },
    },
    '@/utils/drawerProfileState': { resolveDrawerProfileState },
    '@/utils/errors': { getErrorMessage: (e) => String(e) },
    '@/utils/haptics': { selectionAsync: async () => {} },
    '@/utils/memberProfilePolicy': { matchMemberForUsername: (m) => m },
    '@/utils/toast': { toastError() {}, toastInfo() {}, toastSuccess() {} },
    '@/utils/userListsSnapshotCache': {
      getCachedSnapshotBalance: () => null,
      subscribeUserListsSnapshot: () => () => {},
    },
    '@/services/world/state': {
      getWorldMode: () => 'closed',
      openWorld() {},
      subscribeWorldMode: () => () => {},
    },
    '@/widgets/syncDailyCheckinWidget': { syncDailyCheckinWidget() {} },
    '@/assets/images/world.webp': 1,
  };

  const exportsObj = {};
  new Function('require', 'exports', '__DEV__', outputText)(
    (id) => imports[id] ?? {},
    exportsObj,
    false,
  );
  const { AppDrawerContent } = exportsObj;

  function collectNodes(node) {
    if (!node || typeof node !== 'object' || !node.props) return [];
    return [node, ...Children.toArray(node.props.children).flatMap(collectNodes)];
  }

  // 1. Before member & balance resolve
  const beforeNodes = collectNodes(
    AppDrawerContent({ state: {}, navigation: { closeDrawer() {} } }),
  );
  const beforeAvatar = beforeNodes.find((n) => n.type === 'ExpoImage');
  assert.ok(beforeAvatar, 'should render ExpoImage avatar immediately from localAvatar');
  assert.equal(beforeAvatar.props.cachePolicy, 'memory-disk');
  assert.equal(beforeAvatar.props.recyclingKey, 'user:alice');

  const beforeBalanceBadges = beforeNodes.filter((n) => n.type === 'BalanceBadge');
  assert.equal(
    beforeBalanceBadges.length,
    1,
    'should render invisible compact BalanceBadge measure placeholder before balance resolves',
  );

  const beforeUserMeta = beforeNodes.find(
    (n) => n.type === 'View' && n.props.style?.gap === 3 && n.props.style?.flex === 1,
  );
  assert.ok(beforeUserMeta, 'should find userMeta container');
  assert.equal(
    Children.toArray(beforeUserMeta.props.children).length,
    3,
    'userMeta must already have all 3 child rows (usernameRow, subtitleSlot, drawerBalanceWrap) before data loads',
  );

  // 2. After member & balance resolve
  currentMember = {
    id: 10001,
    username: 'alice',
    avatar: 'https://cdn.v2ex.com/avatar/alice_large.png',
    tagline: 'Hello V2EX',
  };
  currentBalance = { gold: 1, silver: 20, bronze: 88, unreadNotifications: 0 };
  balancePending = false;

  const afterNodes = collectNodes(
    AppDrawerContent({ state: {}, navigation: { closeDrawer() {} } }),
  );
  const afterUserMeta = afterNodes.find(
    (n) => n.type === 'View' && n.props.style?.gap === 3 && n.props.style?.flex === 1,
  );
  assert.equal(
    Children.toArray(afterUserMeta.props.children).length,
    3,
    'userMeta child row count must remain 3 after member & balance finish loading',
  );
  const afterBalanceBadges = afterNodes.filter((n) => n.type === 'BalanceBadge');
  assert.equal(afterBalanceBadges.length, 1);
  assert.deepEqual(afterBalanceBadges[0].props.balance, currentBalance);
});
