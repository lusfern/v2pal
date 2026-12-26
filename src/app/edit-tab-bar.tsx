import Ionicons from '@react-native-vector-icons/ionicons';
import { isLiquidGlassAvailable } from 'expo-glass-effect';
import { router, Stack } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  type SharedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { HeaderToolbar } from '@/components/HeaderToolbar';
import { SafeScreen } from '@/components/SafeScreen';
import { useDuo } from '@/hooks/useDuo';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing, typography } from '@/theme/tokens';
import * as Haptics from '@/utils/haptics';
import { markNewFeatureSeen, NEW_FEATURE_IDS } from '@/utils/newFeatureBadges';
import {
  DEFAULT_TAB_BAR_ITEMS,
  getTabBarItemMeta,
  isSearchTabPositionLocked,
  MAX_TAB_BAR_ITEMS,
  normalizeTabBarItems,
  reorderTabBarItems,
  TAB_BAR_ITEM_OPTIONS,
  toggleTabBarItem,
  type TabBarItemId,
  type TabBarItemMeta,
} from '@/utils/tabBarConfig';

const ROW_HEIGHT = 48;
const SPRING_CONFIG = { damping: 24, stiffness: 280, mass: 0.8 };
const PIN_SEARCH_LAST = isSearchTabPositionLocked(Platform.OS);

function buildPositionsMap(list: readonly TabBarItemId[]): Record<string, number> {
  const map: Record<string, number> = {};
  for (let i = 0; i < list.length; i += 1) {
    map[list[i]] = i;
  }
  return map;
}

interface DraggableTabRowProps {
  item: TabBarItemMeta;
  totalCount: number;
  positions: SharedValue<Record<string, number>>;
  activeKey: SharedValue<string | null>;
  activeStartSlot: SharedValue<number>;
  activeTranslationY: SharedValue<number>;
  onDragStart: () => void;
  onDragEnd: (finalPositions: Record<string, number>) => void;
  onSwapSlot: (nextPositions: Record<string, number>) => void;
  onRemove: (id: TabBarItemId) => void;
}

function DraggableTabRow({
  item,
  totalCount,
  positions,
  activeKey,
  activeStartSlot,
  activeTranslationY,
  onDragStart,
  onDragEnd,
  onSwapSlot,
  onRemove,
}: DraggableTabRowProps) {
  const { colors } = useAppTheme();
  const canDrag = totalCount > 1;

  const panGesture = useMemo(
    () =>
      Gesture.Pan()
        .enabled(canDrag)
        .minDistance(2)
        .onStart(() => {
          'worklet';
          const currentSlot = positions.value[item.id] ?? 0;
          activeKey.set(item.id);
          activeStartSlot.set(currentSlot);
          activeTranslationY.set(0);
          runOnJS(onDragStart)();
        })
        .onUpdate((event) => {
          'worklet';
          if (activeKey.value !== item.id) return;
          activeTranslationY.set(event.translationY);

          const startY = activeStartSlot.value * ROW_HEIGHT;
          const currentY = startY + event.translationY;
          const maxSlot = Math.max(0, totalCount - 1);
          const clampedSlot = Math.max(0, Math.min(maxSlot, Math.round(currentY / ROW_HEIGHT)));
          const oldSlot = positions.value[item.id];

          if (oldSlot !== undefined && clampedSlot !== oldSlot) {
            const nextMap: Record<string, number> = { ...positions.value };
            for (const key in nextMap) {
              const slot = nextMap[key];
              if (key === item.id) {
                nextMap[key] = clampedSlot;
              } else if (oldSlot < clampedSlot && slot > oldSlot && slot <= clampedSlot) {
                nextMap[key] = slot - 1;
              } else if (oldSlot > clampedSlot && slot >= clampedSlot && slot < oldSlot) {
                nextMap[key] = slot + 1;
              }
            }
            positions.set(nextMap);
            runOnJS(onSwapSlot)(nextMap);
          }
        })
        .onFinalize(() => {
          'worklet';
          if (activeKey.value !== item.id) return;
          const finalMap = { ...positions.value };
          activeKey.set(null);
          activeTranslationY.set(0);
          runOnJS(onDragEnd)(finalMap);
        }),
    [
      item.id,
      canDrag,
      totalCount,
      positions,
      activeKey,
      activeStartSlot,
      activeTranslationY,
      onDragStart,
      onDragEnd,
      onSwapSlot,
    ],
  );

  const animatedStyle = useAnimatedStyle(() => {
    const isActive = activeKey.value === item.id;
    const slot = positions.value[item.id] ?? 0;
    const maxY = Math.max(0, (totalCount - 1) * ROW_HEIGHT);
    const translateY = isActive
      ? Math.max(0, Math.min(maxY, activeStartSlot.value * ROW_HEIGHT + activeTranslationY.value))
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
        styles.row,
        {
          backgroundColor: colors.card,
          borderBottomColor: colors.divider,
        },
        animatedStyle,
      ]}
    >
      {item.locked ? (
        <View style={styles.lockedSlot} accessibilityLabel={`${item.label}不可隐藏`}>
          <Ionicons name="lock-closed" size={15} color={colors.textTertiary} />
        </View>
      ) : (
        <Pressable
          onPress={() => onRemove(item.id)}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={`隐藏 ${item.label}`}
          style={({ pressed }) => [styles.removeBtn, pressed && { opacity: 0.6 }]}
        >
          <Ionicons name="remove-circle" size={20} color={colors.alert} />
        </Pressable>
      )}

      <View style={[styles.iconBadge, { backgroundColor: colors.surface2 }]}>
        <Ionicons name={item.androidIcon} size={17} color={colors.textPrimary} />
      </View>

      <Text
        style={[typography.body, styles.rowTitleText, { color: colors.textPrimary }]}
        numberOfLines={1}
      >
        {item.label}
      </Text>

      <GestureDetector gesture={panGesture}>
        <View
          style={[styles.dragHandle, !canDrag && { opacity: 0.28 }]}
          accessibilityLabel={canDrag ? `拖动排序 ${item.label}` : undefined}
        >
          <Ionicons name="reorder-three-outline" size={24} color={colors.textTertiary} />
        </View>
      </GestureDetector>
    </Animated.View>
  );
}

export default function EditTabBarScreen() {
  const { colors, tabBarItems, setTabBarItems } = useAppTheme();
  const { isDuo } = useDuo();
  const insets = useSafeAreaInsets();

  const [draftItems, setDraftItems] = useState<TabBarItemId[]>(() =>
    normalizeTabBarItems(tabBarItems, { pinSearchLast: PIN_SEARCH_LAST }),
  );
  const [livePositions, setLivePositions] = useState<Record<string, number> | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const hasPinnedSearch = PIN_SEARCH_LAST && draftItems.includes('search');
  const sortableItems = useMemo(
    () => (hasPinnedSearch ? draftItems.filter((id) => id !== 'search') : draftItems),
    [draftItems, hasPinnedSearch],
  );
  const previewSortableItems = useMemo(
    () =>
      livePositions
        ? reorderTabBarItems(sortableItems, livePositions, { pinSearchLast: false })
        : sortableItems,
    [livePositions, sortableItems],
  );
  const previewItems = useMemo(
    () => (hasPinnedSearch ? [...previewSortableItems, 'search' as const] : previewSortableItems),
    [hasPinnedSearch, previewSortableItems],
  );
  const useIosCapsulePreview =
    Platform.OS === 'ios' && isLiquidGlassAvailable() && !isDuo && !Platform.isPad;
  const inactiveTabColor = colors.isDark ? '#6E7176' : '#A6AAB2';

  const positions = useSharedValue<Record<string, number>>(buildPositionsMap(sortableItems));
  const activeKey = useSharedValue<string | null>(null);
  const activeStartSlot = useSharedValue<number>(0);
  const activeTranslationY = useSharedValue<number>(0);

  useEffect(() => {
    markNewFeatureSeen(NEW_FEATURE_IDS.SETTINGS_TAB_BAR);
  }, []);

  useEffect(() => {
    positions.set(buildPositionsMap(sortableItems));
  }, [sortableItems, positions]);

  const selectedSet = useMemo(() => new Set(draftItems), [draftItems]);
  const isAtLimit = draftItems.length >= MAX_TAB_BAR_ITEMS;

  const availableToAdd = useMemo(
    () => TAB_BAR_ITEM_OPTIONS.filter((opt) => !selectedSet.has(opt.id)),
    [selectedSet],
  );

  const handleDragStart = useCallback(() => {
    setIsDragging(true);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  }, []);

  const handleSwapSlot = useCallback((nextPositions: Record<string, number>) => {
    setLivePositions(nextPositions);
    void Haptics.selectionAsync();
  }, []);

  const handleDragEnd = useCallback((finalPositions: Record<string, number>) => {
    setIsDragging(false);
    setLivePositions(null);
    setDraftItems((prev) => {
      const pinnedSearch = PIN_SEARCH_LAST && prev.includes('search');
      const currentSortable = pinnedSearch ? prev.filter((id) => id !== 'search') : prev;
      const reordered = reorderTabBarItems(currentSortable, finalPositions, {
        pinSearchLast: false,
      });
      return normalizeTabBarItems(pinnedSearch ? [...reordered, 'search'] : reordered, {
        pinSearchLast: PIN_SEARCH_LAST,
      });
    });
  }, []);

  const handleRemove = useCallback((id: TabBarItemId) => {
    void Haptics.selectionAsync();
    setLivePositions(null);
    setDraftItems((prev) => {
      const { next } = toggleTabBarItem(prev, id, { pinSearchLast: PIN_SEARCH_LAST });
      return next;
    });
  }, []);

  const handleAdd = useCallback(
    (id: TabBarItemId) => {
      if (selectedSet.has(id)) return;
      const { next, reachedLimit } = toggleTabBarItem(draftItems, id, {
        pinSearchLast: PIN_SEARCH_LAST,
      });
      if (reachedLimit) {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
        Alert.alert(
          '已达上限',
          `底部导航栏最多显示 ${MAX_TAB_BAR_ITEMS} 个按钮，请先隐藏一个其他按钮`,
        );
        return;
      }
      void Haptics.selectionAsync();
      setLivePositions(null);
      setDraftItems(next);
    },
    [draftItems, selectedSet],
  );

  const handleReset = () => {
    Alert.alert('恢复默认导航栏', '确定要将底部导航栏恢复为默认配置吗？', [
      { text: '取消', style: 'cancel' },
      {
        text: '恢复默认',
        style: 'destructive',
        onPress: () => {
          void Haptics.selectionAsync();
          setLivePositions(null);
          setDraftItems(
            normalizeTabBarItems(DEFAULT_TAB_BAR_ITEMS, { pinSearchLast: PIN_SEARCH_LAST }),
          );
        },
      },
    ]);
  };

  const handleSave = () => {
    setTabBarItems(draftItems);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    router.back();
  };

  const searchMeta = getTabBarItemMeta('search');

  const content = (
    <View style={[styles.root, { backgroundColor: colors.canvas }]}>
      <Stack.Screen options={{ title: '底部导航栏' }} />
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
            onPress: handleSave,
          },
        ]}
      />

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[
          styles.content,
          { paddingBottom: Math.max(insets.bottom, spacing.xl) + 48 },
        ]}
        scrollEnabled={!isDragging}
      >
        <View style={styles.sectionHeaderRow}>
          <Text style={[typography.sectionHeader, { color: colors.textSecondary }]}>预览</Text>
        </View>

        <View
          pointerEvents="none"
          accessibilityLabel="底部导航栏预览"
          style={[
            styles.previewFrame,
            {
              backgroundColor: useIosCapsulePreview ? colors.canvas : colors.tabBarBg,
              borderColor: colors.divider,
            },
          ]}
        >
          {useIosCapsulePreview ? (
            <View style={styles.previewCapsuleDock}>
              <View
                style={[
                  styles.previewMainCapsule,
                  { backgroundColor: colors.card, borderColor: colors.divider },
                ]}
              >
                {previewSortableItems.map((id) => {
                  const meta = getTabBarItemMeta(id);
                  const selected = id === 'home';
                  const tint = selected ? colors.brand : inactiveTabColor;
                  return (
                    <View key={id} style={styles.previewCapsuleItem}>
                      <View
                        style={[
                          styles.previewCapsuleItemInner,
                          selected && { backgroundColor: colors.surface2 },
                        ]}
                      >
                        <SymbolView
                          name={selected ? meta.sfIconSelected : meta.sfIconDefault}
                          size={19}
                          tintColor={tint}
                        />
                        <Text
                          style={[
                            styles.previewIosLabel,
                            { color: tint, fontWeight: selected ? '600' : '400' },
                          ]}
                          numberOfLines={1}
                          allowFontScaling={false}
                        >
                          {meta.label}
                        </Text>
                      </View>
                    </View>
                  );
                })}
              </View>

              {hasPinnedSearch ? (
                <View
                  style={[
                    styles.previewSearchBubble,
                    { backgroundColor: colors.card, borderColor: colors.divider },
                  ]}
                >
                  <SymbolView
                    name={searchMeta.sfIconDefault}
                    size={20}
                    tintColor={colors.textPrimary}
                  />
                </View>
              ) : null}
            </View>
          ) : Platform.OS === 'ios' ? (
            <View style={styles.previewClassicIosBar}>
              {previewItems.map((id) => {
                const meta = getTabBarItemMeta(id);
                const selected = id === 'home';
                const tint = selected ? colors.brand : inactiveTabColor;
                return (
                  <View key={id} style={styles.previewClassicIosItem}>
                    <SymbolView
                      name={selected ? meta.sfIconSelected : meta.sfIconDefault}
                      size={19}
                      tintColor={tint}
                    />
                    <Text
                      style={[
                        styles.previewIosLabel,
                        { color: tint, fontWeight: selected ? '500' : '400' },
                      ]}
                      numberOfLines={1}
                      allowFontScaling={false}
                    >
                      {meta.label}
                    </Text>
                  </View>
                );
              })}
            </View>
          ) : (
            <View style={styles.previewAndroidBar}>
              {previewItems.map((id) => {
                const meta = getTabBarItemMeta(id);
                const selected = id === 'home';
                const tint = selected ? colors.brand : inactiveTabColor;
                return (
                  <View key={id} style={styles.previewAndroidItem}>
                    <View
                      style={[
                        styles.previewAndroidPill,
                        selected && { backgroundColor: colors.surface2 },
                      ]}
                    >
                      <Ionicons name={meta.androidIcon} size={19} color={tint} />
                    </View>
                    <Text
                      style={[
                        styles.previewAndroidLabel,
                        { color: tint, fontWeight: selected ? '600' : '400' },
                      ]}
                      numberOfLines={1}
                      allowFontScaling={false}
                    >
                      {meta.label}
                    </Text>
                  </View>
                );
              })}
            </View>
          )}
        </View>

        <View style={styles.sectionHeaderRow}>
          <Text style={[typography.sectionHeader, { color: colors.textSecondary }]}>
            当前显示（{draftItems.length}/{MAX_TAB_BAR_ITEMS}）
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
              height: sortableItems.length * ROW_HEIGHT,
            },
          ]}
        >
          {sortableItems.map((id) => (
            <DraggableTabRow
              key={id}
              item={getTabBarItemMeta(id)}
              totalCount={sortableItems.length}
              positions={positions}
              activeKey={activeKey}
              activeStartSlot={activeStartSlot}
              activeTranslationY={activeTranslationY}
              onDragStart={handleDragStart}
              onDragEnd={handleDragEnd}
              onSwapSlot={handleSwapSlot}
              onRemove={handleRemove}
            />
          ))}
        </View>

        {hasPinnedSearch ? (
          <View
            style={[
              styles.pinnedRow,
              {
                backgroundColor: colors.card,
                borderColor: colors.divider,
              },
            ]}
          >
            <Pressable
              onPress={() => handleRemove('search')}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={`隐藏 ${searchMeta.label}`}
              style={({ pressed }) => [styles.removeBtn, pressed && { opacity: 0.6 }]}
            >
              <Ionicons name="remove-circle" size={20} color={colors.alert} />
            </Pressable>

            <View style={[styles.iconBadge, { backgroundColor: colors.surface2 }]}>
              <Ionicons name={searchMeta.androidIcon} size={17} color={colors.textPrimary} />
            </View>

            <Text
              style={[typography.body, styles.rowTitleText, { color: colors.textPrimary }]}
              numberOfLines={1}
            >
              {searchMeta.label}
            </Text>
          </View>
        ) : null}

        {availableToAdd.length > 0 ? (
          <>
            <View style={styles.sectionHeaderRow}>
              <Text style={[typography.sectionHeader, { color: colors.textSecondary }]}>
                添加按钮
              </Text>
            </View>

            <View
              style={[
                styles.addCard,
                { backgroundColor: colors.card, borderColor: colors.divider },
              ]}
            >
              {availableToAdd.map((opt, index) => (
                <React.Fragment key={opt.id}>
                  <Pressable
                    onPress={() => handleAdd(opt.id)}
                    accessibilityRole="button"
                    accessibilityLabel={`添加 ${opt.label}`}
                    style={({ pressed }) => [
                      styles.addRow,
                      pressed && !isAtLimit && { backgroundColor: colors.surface2 },
                      isAtLimit && { opacity: 0.45 },
                    ]}
                  >
                    <View style={styles.addBtnSlot}>
                      <Ionicons
                        name="add-circle"
                        size={20}
                        color={isAtLimit ? colors.textTertiary : colors.success}
                      />
                    </View>
                    <View style={[styles.iconBadge, { backgroundColor: colors.surface2 }]}>
                      <Ionicons name={opt.androidIcon} size={17} color={colors.textPrimary} />
                    </View>
                    <Text
                      style={[
                        typography.body,
                        styles.rowTitleText,
                        { color: colors.textPrimary },
                      ]}
                      numberOfLines={1}
                    >
                      {opt.label}
                    </Text>
                  </Pressable>
                  {index < availableToAdd.length - 1 ? (
                    <View style={[styles.addRowDivider, { backgroundColor: colors.divider }]} />
                  ) : null}
                </React.Fragment>
              ))}
            </View>
          </>
        ) : null}
      </ScrollView>
    </View>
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
    marginTop: spacing.xs,
  },
  previewFrame: {
    borderRadius: radius.card,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  previewCapsuleDock: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 10,
  },
  previewMainCapsule: {
    flex: 1,
    height: 54,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 5,
  },
  previewCapsuleItem: {
    flex: 1,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  previewCapsuleItemInner: {
    width: '92%',
    height: 44,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  previewSearchBubble: {
    width: 54,
    height: 54,
    borderRadius: 27,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  previewClassicIosBar: {
    height: 54,
    flexDirection: 'row',
    alignItems: 'center',
  },
  previewClassicIosItem: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  previewIosLabel: {
    fontSize: 10,
  },
  previewAndroidBar: {
    height: 60,
    flexDirection: 'row',
    alignItems: 'center',
  },
  previewAndroidItem: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  previewAndroidPill: {
    width: 44,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  previewAndroidLabel: {
    fontSize: 11,
  },
  card: {
    borderRadius: radius.card,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    position: 'relative',
    overflow: 'hidden',
  },
  row: {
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
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowRadius: 10,
  },
  pinnedRow: {
    height: ROW_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    gap: 10,
    borderRadius: radius.card,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
  },
  removeBtn: {
    width: 30,
    height: 30,
    alignItems: 'center',
    justifyContent: 'center',
  },
  lockedSlot: {
    width: 30,
    height: 30,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconBadge: {
    width: 30,
    height: 30,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowTitleText: {
    flex: 1,
    fontWeight: '500',
  },
  dragHandle: {
    width: 44,
    height: ROW_HEIGHT,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addCard: {
    borderRadius: radius.card,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  addRow: {
    height: ROW_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: spacing.md,
    paddingRight: spacing.md,
    gap: 10,
  },
  addBtnSlot: {
    width: 30,
    height: 30,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addRowDivider: {
    height: StyleSheet.hairlineWidth,
    marginLeft: spacing.md + 30 + 10,
  },
});
