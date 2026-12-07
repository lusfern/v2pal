import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from 'expo-haptics';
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

import { HOME_FEED_TABS, useAllNodes, type FeedTabConfig, type NodeSummary } from '@/api';
import { SafeScreen } from '@/components/SafeScreen';
import { useDuo } from '@/hooks/useDuo';
import { useHomeTabs } from '@/store/HomeTabsProvider';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing, typography } from '@/theme/tokens';

const BUILTIN_TABS: FeedTabConfig[] = HOME_FEED_TABS.filter((t) => t.type !== 'node');
const ROW_HEIGHT = 54;
const SPRING_CONFIG = { damping: 24, stiffness: 280, mass: 0.8 };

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
  canRemove: boolean;
  positions: SharedValue<Record<string, number>>;
  activeKey: SharedValue<string | null>;
  activeStartSlot: SharedValue<number>;
  activeTranslationY: SharedValue<number>;
  onDragStart: () => void;
  onDragEnd: (finalPositions: Record<string, number>) => void;
  onSwapHaptic: () => void;
  onRemove: (key: string) => void;
}

function DraggableTabRow({
  tab,
  totalCount,
  canRemove,
  positions,
  activeKey,
  activeStartSlot,
  activeTranslationY,
  onDragStart,
  onDragEnd,
  onSwapHaptic,
  onRemove,
}: DraggableTabRowProps) {
  const { colors } = useAppTheme();

  const panGesture = useMemo(
    () =>
      Gesture.Pan()
        .minDistance(2)
        .onStart(() => {
          'worklet';
          const currentSlot = positions.value[tab.key] ?? 0;
          activeKey.value = tab.key;
          activeStartSlot.value = currentSlot;
          activeTranslationY.value = 0;
          runOnJS(onDragStart)();
        })
        .onUpdate((event) => {
          'worklet';
          if (activeKey.value !== tab.key) return;
          activeTranslationY.value = event.translationY;

          const startY = activeStartSlot.value * ROW_HEIGHT;
          const currentY = startY + event.translationY;
          const clampedSlot = Math.max(
            0,
            Math.min(totalCount - 1, Math.round(currentY / ROW_HEIGHT)),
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
            positions.value = nextMap;
            runOnJS(onSwapHaptic)();
          }
        })
        .onFinalize(() => {
          'worklet';
          if (activeKey.value !== tab.key) return;
          const finalMap = { ...positions.value };
          activeKey.value = null;
          activeTranslationY.value = 0;
          runOnJS(onDragEnd)(finalMap);
        }),
    [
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
    const translateY = isActive
      ? activeStartSlot.value * ROW_HEIGHT + activeTranslationY.value
      : withSpring(slot * ROW_HEIGHT, SPRING_CONFIG);

    return {
      transform: [
        { translateY },
        { scale: withSpring(isActive ? 1.02 : 1, SPRING_CONFIG) },
      ],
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

      <View style={styles.tabMeta}>
        <Text
          style={[typography.body, { color: colors.textPrimary, fontWeight: '600' }]}
          numberOfLines={1}
        >
          {tab.label}
        </Text>
        <Text
          style={[typography.metadata, { color: colors.textTertiary }]}
          numberOfLines={1}
        >
          {tab.type === 'node' ? `/go/${tab.nodeName}` : '系统频道'}
        </Text>
      </View>

      <GestureDetector gesture={panGesture}>
        <View
          style={styles.dragHandle}
          accessibilityLabel={`拖动排序 ${tab.label}`}
        >
          <Ionicons name="reorder-three-outline" size={24} color={colors.textTertiary} />
        </View>
      </GestureDetector>
    </Animated.View>
  );
}

export default function EditTabsScreen() {
  const { colors } = useAppTheme();
  const { isDuo } = useDuo();
  const insets = useSafeAreaInsets();
  const { tabs, saveTabs } = useHomeTabs();
  const { data: allNodes = [], isLoading: isLoadingNodes } = useAllNodes();

  const [draftTabs, setDraftTabs] = useState<FeedTabConfig[]>(tabs);
  const [searchQuery, setSearchQuery] = useState('');
  const [isDragging, setIsDragging] = useState(false);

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
    positions.value = buildPositionsMap(draftTabs);
  }, [draftTabs, positions]);

  const selectedKeys = useMemo(() => new Set(draftTabs.map((t) => t.key)), [draftTabs]);
  const trimmedQuery = searchQuery.trim().toLowerCase();

  const availableBuiltins = useMemo(
    () => BUILTIN_TABS.filter((t) => !selectedKeys.has(t.key)),
    [selectedKeys],
  );

  const suggestedNodes = useMemo<FeedTabConfig[]>(() => {
    const result: FeedTabConfig[] = [];
    const seen = new Set<string>(selectedKeys);

    if (trimmedQuery.length > 0) {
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

    for (const preset of HOME_FEED_TABS) {
      if (preset.type === 'node' && !seen.has(preset.key)) {
        seen.add(preset.key);
        result.push(preset);
      }
    }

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
      if (result.length >= 30) break;
    }

    return result;
  }, [allNodes, selectedKeys, trimmedQuery]);

  const handleDragStart = useCallback(() => {
    setIsDragging(true);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  }, []);

  const handleSwapHaptic = useCallback(() => {
    void Haptics.selectionAsync();
  }, []);

  const handleDragEnd = useCallback((finalPositions: Record<string, number>) => {
    setIsDragging(false);
    setDraftTabs((prev) =>
      [...prev].sort((a, b) => (finalPositions[a.key] ?? 0) - (finalPositions[b.key] ?? 0)),
    );
  }, []);

  const handleRemove = useCallback(
    (key: string) => {
      if (draftTabs.length <= 1) {
        Alert.alert('提示', '首页至少需要保留 1 个标签');
        return;
      }
      void Haptics.selectionAsync();
      setDraftTabs((prev) => prev.filter((item) => item.key !== key));
    },
    [draftTabs.length],
  );

  const handleAdd = (tab: FeedTabConfig) => {
    if (selectedKeys.has(tab.key)) return;
    void Haptics.selectionAsync();
    setDraftTabs((prev) => [...prev, tab]);
  };

  const handleReset = () => {
    void Haptics.selectionAsync();
    setDraftTabs(HOME_FEED_TABS);
  };

  const handleSave = async () => {
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    await saveTabs(draftTabs);
    router.back();
  };

  const content = (
    <KeyboardAvoidingView
      style={[styles.root, { backgroundColor: colors.canvas }]}
      behavior={Platform.OS === 'android' ? 'height' : undefined}
    >
      <Stack.Screen options={{ title: '编辑首页标签' }} />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button onPress={() => router.back()}>取消</Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button variant="done" onPress={() => void handleSave()}>
          完成
        </Stack.Toolbar.Button>
      </Stack.Toolbar>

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
            当前标签（{draftTabs.length}）· 拖动右侧排序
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
          {draftTabs.map((tab) => (
            <DraggableTabRow
              key={tab.key}
              tab={tab}
              totalCount={draftTabs.length}
              canRemove={draftTabs.length > 1}
              positions={positions}
              activeKey={activeKey}
              activeStartSlot={activeStartSlot}
              activeTranslationY={activeTranslationY}
              onDragStart={handleDragStart}
              onDragEnd={handleDragEnd}
              onSwapHaptic={handleSwapHaptic}
              onRemove={handleRemove}
            />
          ))}
        </View>

        {/* Add Tabs Section */}
        <View
          style={styles.sectionHeaderRow}
          onLayout={(e) => {
            searchSectionYRef.current = e.nativeEvent.layout.y;
          }}
        >
          <Text style={[typography.sectionHeader, { color: colors.textSecondary }]}>
            添加节点标签
          </Text>
        </View>

        <View
          style={[
            styles.searchBox,
            { backgroundColor: colors.card, borderColor: colors.divider },
          ]}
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
            placeholder="搜索全部 V2EX 节点名称或英文标识..."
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

        {availableBuiltins.length > 0 && trimmedQuery.length === 0 ? (
          <View style={styles.chipWrap}>
            {availableBuiltins.map((tab) => (
              <Pressable
                key={tab.key}
                onPress={() => handleAdd(tab)}
                style={({ pressed }) => [
                  styles.chip,
                  {
                    backgroundColor: colors.card,
                    borderColor: colors.brand,
                    opacity: pressed ? 0.7 : 1,
                  },
                ]}
              >
                <Ionicons name="add" size={15} color={colors.brand} />
                <Text style={[styles.chipText, { color: colors.brand }]}>{tab.label}</Text>
              </Pressable>
            ))}
          </View>
        ) : null}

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
  tabMeta: {
    flex: 1,
    gap: 1,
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
