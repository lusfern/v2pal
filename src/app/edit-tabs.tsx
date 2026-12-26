import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from '@/utils/haptics';
import { router, Stack } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  type SharedValue,
} from 'react-native-reanimated';

import {
  DEFAULT_HOME_TAB_KEY,
  getDefaultHomeTabs,
  HOME_FEED_TABS,
  LATEST_FEED_TAB,
  V2EX_SECTION_TABS,
  useAllNodes,
  type FeedTabConfig,
  type NodeSummary,
} from '@/api';
import { HeaderToolbar } from '@/components/HeaderToolbar';
import { SafeScreen } from '@/components/SafeScreen';
import { useDuo } from '@/hooks/useDuo';
import { mergeTabValues } from '@/services/cloud/merge';
import { useAuth } from '@/store/AuthProvider';
import { resolveDefaultTabKey, useHomeTabs } from '@/store/HomeTabsProvider';
import { getScopedPrefItem, setScopedPrefItem, STORAGE_KEYS } from '@/store/storage';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing, typography } from '@/theme/tokens';

const ALL_CHANNEL_TABS: FeedTabConfig[] = V2EX_SECTION_TABS;
const WEB_LOGIN_REQUIRED_TABS = new Set(['nodes', 'members']);
const MAX_SAVED_SEARCHED_NODES = 20;
const ROW_HEIGHT = 48;
const SPRING_CONFIG = { damping: 24, stiffness: 280, mass: 0.8 };

interface SavedSearchedNode {
  name: string;
  title: string;
}

function parseSavedSearchedNodes(raw: string | null): SavedSearchedNode[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const items: SavedSearchedNode[] = [];
    for (const entry of parsed) {
      if (!entry || typeof entry !== 'object') continue;
      const candidate = entry as Partial<SavedSearchedNode>;
      const name = typeof candidate.name === 'string' ? candidate.name.trim() : '';
      if (!name || seen.has(name)) continue;
      seen.add(name);
      const title =
        typeof candidate.title === 'string' && candidate.title.trim()
          ? candidate.title.trim()
          : name;
      items.push({ name, title });
      if (items.length >= MAX_SAVED_SEARCHED_NODES) break;
    }
    return items;
  } catch {
    return [];
  }
}

function buildPositionsMap(list: FeedTabConfig[]): Record<string, number> {
  const map: Record<string, number> = {};
  for (let i = 0; i < list.length; i += 1) {
    map[list[i].key] = i;
  }
  return map;
}

interface DraggableTabRowProps {
  tab: FeedTabConfig;
  totalCount: number;
  isPinned: boolean;
  isDefault: boolean;
  canRemove: boolean;
  positions: SharedValue<Record<string, number>>;
  activeKey: SharedValue<string | null>;
  activeStartSlot: SharedValue<number>;
  activeTranslationY: SharedValue<number>;
  onDragStart: () => void;
  onDragEnd: (finalPositions: Record<string, number>) => void;
  onSwapHaptic: () => void;
  onRemove: (key: string) => void;
  onSetDefault: (key: string) => void;
}

function DraggableTabRow({
  tab,
  totalCount,
  isPinned,
  isDefault,
  canRemove,
  positions,
  activeKey,
  activeStartSlot,
  activeTranslationY,
  onDragStart,
  onDragEnd,
  onSwapHaptic,
  onRemove,
  onSetDefault,
}: DraggableTabRowProps) {
  const { colors } = useAppTheme();

  const panGesture = useMemo(
    () =>
      Gesture.Pan()
        .enabled(!isPinned && totalCount > 2)
        .minDistance(2)
        .onStart(() => {
          'worklet';
          const currentSlot = positions.value[tab.key] ?? 0;
          activeKey.set(tab.key);
          activeStartSlot.set(currentSlot);
          activeTranslationY.set(0);
          runOnJS(onDragStart)();
        })
        .onUpdate((event) => {
          'worklet';
          if (activeKey.value !== tab.key) return;
          activeTranslationY.set(event.translationY);

          const startY = activeStartSlot.value * ROW_HEIGHT;
          const currentY = startY + event.translationY;
          const clampedSlot = Math.max(
            1,
            Math.min(Math.max(1, totalCount - 1), Math.round(currentY / ROW_HEIGHT)),
          );
          const oldSlot = positions.value[tab.key];

          if (oldSlot !== undefined && clampedSlot !== oldSlot) {
            const nextMap: Record<string, number> = { ...positions.value };
            for (const key in nextMap) {
              const slot = nextMap[key];
              if (key === tab.key) {
                nextMap[key] = clampedSlot;
              } else if (oldSlot < clampedSlot && slot > oldSlot && slot <= clampedSlot) {
                nextMap[key] = slot - 1;
              } else if (oldSlot > clampedSlot && slot >= clampedSlot && slot < oldSlot) {
                nextMap[key] = slot + 1;
              }
            }
            positions.set(nextMap);
            runOnJS(onSwapHaptic)();
          }
        })
        .onFinalize(() => {
          'worklet';
          if (activeKey.value !== tab.key) return;
          const finalMap = { ...positions.value };
          activeKey.set(null);
          activeTranslationY.set(0);
          runOnJS(onDragEnd)(finalMap);
        }),
    [
      isPinned,
      tab.key,
      totalCount,
      positions,
      activeKey,
      activeStartSlot,
      activeTranslationY,
      onDragStart,
      onDragEnd,
      onSwapHaptic,
    ],
  );

  const animatedStyle = useAnimatedStyle(() => {
    const isActive = activeKey.value === tab.key;
    const slot = positions.value[tab.key] ?? 0;
    const maxY = Math.max(ROW_HEIGHT, (totalCount - 1) * ROW_HEIGHT);
    const translateY = isActive
      ? Math.max(
          ROW_HEIGHT,
          Math.min(maxY, activeStartSlot.value * ROW_HEIGHT + activeTranslationY.value),
        )
      : withSpring(slot * ROW_HEIGHT, SPRING_CONFIG);

    return {
      transform: [{ translateY }, { scale: withSpring(isActive ? 1.02 : 1, SPRING_CONFIG) }],
      zIndex: isActive ? 100 : 1,
      shadowOpacity: withSpring(isActive ? 0.16 : 0, SPRING_CONFIG),
      elevation: isActive ? 6 : 0,
    };
  });

  return (
    <Animated.View
      style={[
        styles.tabRow,
        {
          backgroundColor: colors.card,
          borderBottomColor: colors.divider,
        },
        animatedStyle,
      ]}
    >
      {isPinned ? (
        <View style={styles.removeBtn} accessibilityLabel="固定在首位">
          <Ionicons name="pin" size={16} color={colors.textTertiary} />
        </View>
      ) : (
        <Pressable
          disabled={!canRemove}
          onPress={() => onRemove(tab.key)}
          hitSlop={6}
          accessibilityLabel={`移除 ${tab.label}`}
          style={({ pressed }) => [
            styles.removeBtn,
            { opacity: !canRemove ? 0.25 : pressed ? 0.6 : 1 },
          ]}
        >
          <Ionicons name="remove-circle" size={22} color={colors.brand} />
        </Pressable>
      )}

      <Pressable
        onPress={() => {
          if (!isDefault) {
            onSetDefault(tab.key);
          }
        }}
        accessibilityRole="radio"
        accessibilityState={{ selected: isDefault }}
        accessibilityLabel={
          isDefault ? `${tab.label}，当前默认进入标签` : `将 ${tab.label} 设为默认进入标签`
        }
        style={({ pressed }) => [styles.rowContent, { opacity: pressed && !isDefault ? 0.6 : 1 }]}
      >
        <View style={styles.tabMeta}>
          <Text
            style={[
              typography.body,
              styles.tabTitle,
              { color: colors.textPrimary, fontWeight: '600' },
            ]}
            numberOfLines={1}
          >
            {tab.label}
          </Text>
          <Text style={[typography.metadata, { color: colors.textTertiary }]} numberOfLines={1}>
            {isPinned ? '固定' : tab.type === 'node' ? '节点' : '板块'}
          </Text>
        </View>

        {isDefault ? (
          <View style={[styles.defaultBadge, { backgroundColor: `${colors.brand}1A` }]}>
            <Text style={[styles.defaultBadgeText, { color: colors.brand }]}>默认</Text>
          </View>
        ) : null}
      </Pressable>

      {isPinned ? (
        <View style={styles.dragHandle} accessibilityLabel="固定顺序，不可拖动">
          <Ionicons name="lock-closed-outline" size={18} color={colors.textTertiary} />
        </View>
      ) : (
        <GestureDetector gesture={panGesture}>
          <View style={styles.dragHandle} accessibilityLabel={`拖动排序 ${tab.label}`}>
            <Ionicons name="reorder-three-outline" size={24} color={colors.textTertiary} />
          </View>
        </GestureDetector>
      )}
    </Animated.View>
  );
}

export default function EditTabsScreen() {
  const { colors } = useAppTheme();
  const { isDuo } = useDuo();
  const insets = useSafeAreaInsets();
  const { hasWebSession, accountKey } = useAuth();
  const { tabs, defaultTabKey, saveTabs } = useHomeTabs();
  const { data: allNodes = [], isLoading: isLoadingNodes } = useAllNodes();

  const [opened] = useState({ accountKey, tabs, defaultTabKey });
  const [draftTabs, setDraftTabs] = useState<FeedTabConfig[]>(tabs);
  const [draftDefaultTabKey, setDraftDefaultTabKey] = useState<string>(() =>
    resolveDefaultTabKey(tabs, defaultTabKey),
  );
  const [savedSearchedNodes, setSavedSearchedNodes] = useState<SavedSearchedNode[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [isDragging, setIsDragging] = useState(false);

  useEffect(() => {
    let active = true;
    (async () => {
      const raw = await getScopedPrefItem(STORAGE_KEYS.SEARCHED_TAB_NODES, accountKey);
      if (!active) return;
      setSavedSearchedNodes(parseSavedSearchedNodes(raw));
    })();
    return () => {
      active = false;
    };
  }, [accountKey]);

  const scrollViewRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const searchSectionYRef = useRef(0);
  const isSearchFocusedRef = useRef(false);

  const scrollSearchIntoView = useCallback(() => {
    const targetY = Math.max(0, searchSectionYRef.current - spacing.sm);
    scrollViewRef.current?.scrollTo({ y: targetY, animated: true });
  }, []);

  useEffect(() => {
    const eventName = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const sub = Keyboard.addListener(eventName, () => {
      if (isSearchFocusedRef.current) {
        setTimeout(scrollSearchIntoView, 50);
      }
    });
    return () => sub.remove();
  }, [scrollSearchIntoView]);

  const positions = useSharedValue<Record<string, number>>(buildPositionsMap(tabs));
  const activeKey = useSharedValue<string | null>(null);
  const activeStartSlot = useSharedValue<number>(0);
  const activeTranslationY = useSharedValue<number>(0);

  useEffect(() => {
    positions.set(buildPositionsMap(draftTabs));
  }, [draftTabs, positions]);

  const selectedKeys = useMemo(() => new Set(draftTabs.map((t) => t.key)), [draftTabs]);
  const trimmedQuery = searchQuery.trim().toLowerCase();

  const availableSections = useMemo(
    () =>
      ALL_CHANNEL_TABS.filter((t) => {
        if (selectedKeys.has(t.key)) return false;
        if (trimmedQuery.length === 0) return true;
        return (
          t.label.toLowerCase().includes(trimmedQuery) ||
          (t.tabName ?? t.key).toLowerCase().includes(trimmedQuery)
        );
      }),
    [selectedKeys, trimmedQuery],
  );

  const nodeTitleMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const node of allNodes as NodeSummary[]) {
      if (node.name) {
        map.set(node.name, node.title || node.name);
      }
    }
    return map;
  }, [allNodes]);

  const suggestedNodes = useMemo<FeedTabConfig[]>(() => {
    const result: FeedTabConfig[] = [];
    const seen = new Set<string>(selectedKeys);

    if (trimmedQuery.length > 0) {
      for (const saved of savedSearchedNodes) {
        const key = `node:${saved.name}`;
        if (seen.has(key)) continue;
        const title = nodeTitleMap.get(saved.name) ?? saved.title;
        if (
          title.toLowerCase().includes(trimmedQuery) ||
          saved.name.toLowerCase().includes(trimmedQuery)
        ) {
          seen.add(key);
          result.push({
            key,
            label: title,
            type: 'node',
            nodeName: saved.name,
          });
          if (result.length >= 40) return result;
        }
      }

      for (const node of allNodes) {
        const key = `node:${node.name}`;
        if (seen.has(key)) continue;
        if (
          node.title.toLowerCase().includes(trimmedQuery) ||
          node.name.toLowerCase().includes(trimmedQuery)
        ) {
          seen.add(key);
          result.push({
            key,
            label: node.title || node.name,
            type: 'node',
            nodeName: node.name,
          });
          if (result.length >= 40) break;
        }
      }
      return result;
    }

    for (const saved of savedSearchedNodes) {
      const key = `node:${saved.name}`;
      if (seen.has(key)) continue;
      seen.add(key);
      result.push({
        key,
        label: nodeTitleMap.get(saved.name) ?? saved.title,
        type: 'node',
        nodeName: saved.name,
      });
    }

    for (const preset of HOME_FEED_TABS) {
      if (preset.type === 'node' && !seen.has(preset.key)) {
        seen.add(preset.key);
        result.push(preset);
      }
    }

    const maxVisible = Math.max(30, savedSearchedNodes.length + 20);
    for (const node of allNodes as NodeSummary[]) {
      const key = `node:${node.name}`;
      if (seen.has(key)) continue;
      seen.add(key);
      result.push({
        key,
        label: node.title || node.name,
        type: 'node',
        nodeName: node.name,
      });
      if (result.length >= maxVisible) break;
    }

    return result;
  }, [allNodes, nodeTitleMap, savedSearchedNodes, selectedKeys, trimmedQuery]);

  const handleDragStart = useCallback(() => {
    setIsDragging(true);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  }, []);

  const handleSwapHaptic = useCallback(() => {
    void Haptics.selectionAsync();
  }, []);

  const handleDragEnd = useCallback((finalPositions: Record<string, number>) => {
    setIsDragging(false);
    setDraftTabs((prev) => {
      const pinned = prev.find((t) => t.key === LATEST_FEED_TAB.key) ?? LATEST_FEED_TAB;
      const others = prev
        .filter((t) => t.key !== LATEST_FEED_TAB.key)
        .sort((a, b) => (finalPositions[a.key] ?? 0) - (finalPositions[b.key] ?? 0));
      return [pinned, ...others];
    });
  }, []);

  const handleSetDefault = useCallback((key: string) => {
    void Haptics.selectionAsync();
    setDraftDefaultTabKey(key);
  }, []);

  const handleRemove = useCallback(
    (key: string) => {
      if (key === LATEST_FEED_TAB.key) return;
      if (draftTabs.length <= 1) {
        Alert.alert('提示', '首页至少需要保留 1 个标签');
        return;
      }
      void Haptics.selectionAsync();
      const nextTabs = draftTabs.filter((item) => item.key !== key);
      setDraftTabs(nextTabs);
      setDraftDefaultTabKey((prevDefault) => resolveDefaultTabKey(nextTabs, prevDefault));
    },
    [draftTabs],
  );

  const recordSearchedNode = useCallback(
    (nodeName: string, label: string) => {
      setSavedSearchedNodes((prev) => {
        const next: SavedSearchedNode[] = [
          { name: nodeName, title: label || nodeName },
          ...prev.filter((item) => item.name !== nodeName),
        ].slice(0, MAX_SAVED_SEARCHED_NODES);
        void setScopedPrefItem(STORAGE_KEYS.SEARCHED_TAB_NODES, accountKey, JSON.stringify(next));
        return next;
      });
    },
    [accountKey],
  );

  const handleAdd = (tab: FeedTabConfig) => {
    if (selectedKeys.has(tab.key)) return;
    if (tab.type === 'node' && tab.nodeName && trimmedQuery.length > 0) {
      recordSearchedNode(tab.nodeName, tab.label);
    }
    void Haptics.selectionAsync();
    setDraftTabs((prev) => [...prev, tab]);
  };

  const handlePromptWebLogin = (tab: FeedTabConfig) => {
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
    Alert.alert(
      '需要网页登录',
      `「${tab.label}」板块需要完成 V2EX 网页登录后才能使用，是否前往登录？`,
      [
        { text: '取消', style: 'cancel' },
        {
          text: '前往网页登录',
          onPress: () => router.push({ pathname: '/web-signin', params: { mode: 'web' } }),
        },
      ],
    );
  };

  const handleReset = () => {
    Alert.alert('恢复默认标签', '确定要将首页标签和默认进入标签恢复为默认配置吗？', [
      { text: '取消', style: 'cancel' },
      {
        text: '恢复默认',
        style: 'destructive',
        onPress: () => {
          void Haptics.selectionAsync();
          setDraftTabs(getDefaultHomeTabs(accountKey));
          setDraftDefaultTabKey(DEFAULT_HOME_TAB_KEY);
        },
      },
    ]);
  };

  const handleSave = async () => {
    if (opened.accountKey !== accountKey) {
      Alert.alert('账号已切换', '请重新打开标签编辑页，避免把修改保存到其他账号。');
      return;
    }
    try {
      if (
        Platform.OS === 'ios' &&
        (opened.tabs !== tabs || opened.defaultTabKey !== defaultTabKey)
      ) {
        // A push may have updated the provider while the user was editing a draft.
        const [merged, selected] = mergeTabValues(
          [JSON.stringify(draftTabs), draftDefaultTabKey],
          [JSON.stringify(tabs), defaultTabKey],
          [JSON.stringify(opened.tabs), opened.defaultTabKey],
        );
        await saveTabs(JSON.parse(merged), selected ?? undefined);
      } else {
        await saveTabs(draftTabs, draftDefaultTabKey);
      }
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      router.back();
    } catch {
      Alert.alert('保存失败', '请稍后重试。');
    }
  };

  const content = (
    <KeyboardAvoidingView
      style={[styles.root, { backgroundColor: colors.canvas }]}
      behavior={Platform.OS === 'android' ? 'height' : undefined}
    >
      <Stack.Screen options={{ title: '编辑首页标签' }} />
      <HeaderToolbar
        placement="left"
        items={[
          {
            key: 'cancel',
            label: '取消',
            sfIcon: 'xmark',
            androidIcon: 'close',
            accessibilityLabel: '取消',
            onPress: () => router.back(),
          },
        ]}
      />
      <HeaderToolbar
        placement="right"
        items={[
          {
            key: 'done',
            label: '完成',
            sfIcon: 'checkmark',
            androidIcon: 'checkmark',
            tintColor: colors.brand,
            accessibilityLabel: '完成',
            onPress: () => void handleSave(),
          },
        ]}
      />

      <ScrollView
        ref={scrollViewRef}
        style={styles.scroll}
        contentContainerStyle={[
          styles.content,
          { paddingBottom: Math.max(insets.bottom, spacing.xl) + 48 },
        ]}
        scrollEnabled={!isDragging}
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      >
        {/* Current Tabs Section */}
        <View style={styles.sectionHeaderRow}>
          <Text style={[typography.sectionHeader, { color: colors.textSecondary }]}>
            当前标签（{draftTabs.length}）· 点击设为默认
          </Text>
          <Pressable
            onPress={handleReset}
            hitSlop={8}
            style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
          >
            <Text style={[typography.metadata, { color: colors.brand, fontWeight: '600' }]}>
              恢复默认
            </Text>
          </Pressable>
        </View>

        <View
          style={[
            styles.card,
            {
              backgroundColor: colors.card,
              borderColor: colors.divider,
              height: draftTabs.length * ROW_HEIGHT,
            },
          ]}
        >
          {draftTabs.map((tab) => {
            const isPinned = tab.key === LATEST_FEED_TAB.key;
            return (
              <DraggableTabRow
                key={tab.key}
                tab={tab}
                totalCount={draftTabs.length}
                isPinned={isPinned}
                isDefault={tab.key === draftDefaultTabKey}
                canRemove={!isPinned && draftTabs.length > 1}
                positions={positions}
                activeKey={activeKey}
                activeStartSlot={activeStartSlot}
                activeTranslationY={activeTranslationY}
                onDragStart={handleDragStart}
                onDragEnd={handleDragEnd}
                onSwapHaptic={handleSwapHaptic}
                onRemove={handleRemove}
                onSetDefault={handleSetDefault}
              />
            );
          })}
        </View>

        <Text style={[typography.metadata, styles.defaultHint, { color: colors.textTertiary }]}>
          「最新」固定在首位；点击任意标签可设为进入 App 默认页，拖动右侧排序
        </Text>

        {/* Add Tabs Section */}
        <View
          style={styles.sectionHeaderRow}
          onLayout={(e) => {
            searchSectionYRef.current = e.nativeEvent.layout.y;
          }}
        >
          <Text style={[typography.sectionHeader, { color: colors.textSecondary }]}>
            添加板块与节点
          </Text>
        </View>

        <View
          style={[styles.searchBox, { backgroundColor: colors.card, borderColor: colors.divider }]}
        >
          <Ionicons name="search" size={16} color={colors.textTertiary} />
          <TextInput
            value={searchQuery}
            onChangeText={setSearchQuery}
            onFocus={() => {
              isSearchFocusedRef.current = true;
              setTimeout(scrollSearchIntoView, 120);
            }}
            onBlur={() => {
              isSearchFocusedRef.current = false;
            }}
            placeholder="搜索板块或 V2EX 节点名称 / 英文标识..."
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

        {availableSections.length > 0 ? (
          <>
            <Text style={[typography.metadata, { color: colors.textTertiary }]}>
              板块（网页分类）
            </Text>
            <View style={styles.chipWrap}>
              {availableSections.map((tab) => {
                const requiresWebLogin = Boolean(
                  tab.tabName && WEB_LOGIN_REQUIRED_TABS.has(tab.tabName) && !hasWebSession,
                );
                const hint = trimmedQuery.length > 0 ? (tab.tabName ?? tab.key) : null;
                return (
                  <Pressable
                    key={tab.key}
                    onPress={() => (requiresWebLogin ? handlePromptWebLogin(tab) : handleAdd(tab))}
                    style={({ pressed }) => [
                      styles.chip,
                      {
                        backgroundColor: requiresWebLogin ? colors.surface2 : colors.card,
                        borderColor: requiresWebLogin ? colors.divider : colors.brand,
                        opacity: pressed ? 0.7 : 1,
                      },
                    ]}
                  >
                    <Ionicons
                      name="add"
                      size={15}
                      color={requiresWebLogin ? colors.textTertiary : colors.brand}
                    />
                    <Text
                      style={[
                        styles.chipText,
                        { color: requiresWebLogin ? colors.textTertiary : colors.brand },
                      ]}
                    >
                      {tab.label}
                    </Text>
                    {hint ? (
                      <Text style={[styles.chipSub, { color: colors.textTertiary }]}>{hint}</Text>
                    ) : null}
                  </Pressable>
                );
              })}
            </View>
          </>
        ) : null}

        <Text style={[typography.metadata, { color: colors.textTertiary }]}>节点（/go/ 节点）</Text>

        {isLoadingNodes && suggestedNodes.length === 0 ? (
          <View style={styles.loadingRow}>
            <ActivityIndicator size="small" color={colors.brand} />
            <Text style={[typography.metadata, { color: colors.textSecondary }]}>
              正在加载 V2EX 节点列表...
            </Text>
          </View>
        ) : suggestedNodes.length === 0 ? (
          <Text style={[typography.metadata, styles.emptyHint, { color: colors.textTertiary }]}>
            {trimmedQuery.length > 0 ? '未找到可添加的匹配节点' : '暂无更多推荐节点，请搜索添加'}
          </Text>
        ) : (
          <View style={styles.chipWrap}>
            {suggestedNodes.map((tab) => (
              <Pressable
                key={tab.key}
                onPress={() => handleAdd(tab)}
                style={({ pressed }) => [
                  styles.chip,
                  {
                    backgroundColor: colors.card,
                    borderColor: colors.divider,
                    opacity: pressed ? 0.7 : 1,
                  },
                ]}
              >
                <Ionicons name="add" size={15} color={colors.textSecondary} />
                <Text style={[styles.chipText, { color: colors.textPrimary }]}>{tab.label}</Text>
                {trimmedQuery.length > 0 && tab.nodeName ? (
                  <Text style={[styles.chipSub, { color: colors.textTertiary }]}>
                    {tab.nodeName}
                  </Text>
                ) : null}
              </Pressable>
            ))}
          </View>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );

  return isDuo ? <SafeScreen>{content}</SafeScreen> : content;
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  scroll: {
    flex: 1,
  },
  content: {
    padding: spacing.lg,
    paddingBottom: 48,
    gap: spacing.md,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 2,
    marginTop: spacing.xs,
  },
  card: {
    borderRadius: radius.card,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    position: 'relative',
  },
  tabRow: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    height: ROW_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: spacing.md,
    paddingRight: spacing.xs,
    gap: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 4 },
    shadowRadius: 10,
  },
  rowContent: {
    flex: 1,
    height: ROW_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  tabMeta: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  tabTitle: {
    flexShrink: 1,
  },
  removeBtn: {
    width: 30,
    height: 30,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dragHandle: {
    width: 44,
    height: ROW_HEIGHT,
    alignItems: 'center',
    justifyContent: 'center',
  },
  defaultBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.pill,
  },
  defaultBadgeText: {
    fontSize: 12,
    fontWeight: '600',
    lineHeight: 16,
  },
  defaultHint: {
    paddingHorizontal: 2,
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: spacing.md,
    height: 40,
    borderRadius: radius.card,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    paddingVertical: 0,
  },
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
  },
  chipText: {
    fontSize: 13,
    fontWeight: '500',
  },
  chipSub: {
    fontSize: 11,
  },
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: spacing.lg,
  },
  emptyHint: {
    textAlign: 'center',
    paddingVertical: spacing.lg,
  },
});
