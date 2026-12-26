import Ionicons from '@react-native-vector-icons/ionicons';
import { Image } from 'expo-image';
import * as Haptics from '@/utils/haptics';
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

import { echAvailable } from '@/api/ech';
import { proxyAvailable } from '@/api/proxy';
import { HeaderToolbar } from '@/components/HeaderToolbar';
import { SafeScreen } from '@/components/SafeScreen';
import { useDuo } from '@/hooks/useDuo';
import { useAuth } from '@/store/AuthProvider';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing, typography } from '@/theme/tokens';
import {
  DEFAULT_HOME_HEADER_ACTIONS,
  getAvailableHomeHeaderActionOptions,
  getHomeHeaderActionMeta,
  MAX_HOME_HEADER_ACTIONS,
  reorderHomeHeaderActions,
  type HomeHeaderActionId,
  type HomeHeaderActionMeta,
} from '@/utils/homeHeaderActions';
import { markNewFeatureSeen, NEW_FEATURE_IDS } from '@/utils/newFeatureBadges';

const ROW_HEIGHT = 48;
const SPRING_CONFIG = { damping: 24, stiffness: 280, mass: 0.8 };
const WORLD_ICON = require('@/assets/images/world.webp');

function buildPositionsMap(list: readonly HomeHeaderActionId[]): Record<string, number> {
  const map: Record<string, number> = {};
  for (let i = 0; i < list.length; i += 1) {
    map[list[i]] = i;
  }
  return map;
}

interface DraggableActionRowProps {
  action: HomeHeaderActionMeta;
  totalCount: number;
  positions: SharedValue<Record<string, number>>;
  activeKey: SharedValue<string | null>;
  activeStartSlot: SharedValue<number>;
  activeTranslationY: SharedValue<number>;
  onDragStart: () => void;
  onDragEnd: (finalPositions: Record<string, number>) => void;
  onSwapSlot: (nextPositions: Record<string, number>) => void;
  onRemove: (id: HomeHeaderActionId) => void;
}

function DraggableActionRow({
  action,
  totalCount,
  positions,
  activeKey,
  activeStartSlot,
  activeTranslationY,
  onDragStart,
  onDragEnd,
  onSwapSlot,
  onRemove,
}: DraggableActionRowProps) {
  const { colors } = useAppTheme();
  const canDrag = totalCount > 1;

  const panGesture = useMemo(
    () =>
      Gesture.Pan()
        .enabled(canDrag)
        .minDistance(2)
        .onStart(() => {
          'worklet';
          const currentSlot = positions.value[action.id] ?? 0;
          activeKey.set(action.id);
          activeStartSlot.set(currentSlot);
          activeTranslationY.set(0);
          runOnJS(onDragStart)();
        })
        .onUpdate((event) => {
          'worklet';
          if (activeKey.value !== action.id) return;
          activeTranslationY.set(event.translationY);

          const startY = activeStartSlot.value * ROW_HEIGHT;
          const currentY = startY + event.translationY;
          const maxSlot = Math.max(0, totalCount - 1);
          const clampedSlot = Math.max(0, Math.min(maxSlot, Math.round(currentY / ROW_HEIGHT)));
          const oldSlot = positions.value[action.id];

          if (oldSlot !== undefined && clampedSlot !== oldSlot) {
            const nextMap: Record<string, number> = { ...positions.value };
            for (const key in nextMap) {
              const slot = nextMap[key];
              if (key === action.id) {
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
          if (activeKey.value !== action.id) return;
          const finalMap = { ...positions.value };
          activeKey.set(null);
          activeTranslationY.set(0);
          runOnJS(onDragEnd)(finalMap);
        }),
    [
      action.id,
      activeKey,
      activeStartSlot,
      activeTranslationY,
      canDrag,
      onDragEnd,
      onDragStart,
      onSwapSlot,
      positions,
      totalCount,
    ],
  );

  const animatedStyle = useAnimatedStyle(() => {
    const isActive = activeKey.value === action.id;
    const slot = positions.value[action.id] ?? 0;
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
        styles.actionRow,
        {
          backgroundColor: colors.card,
          borderBottomColor: colors.divider,
        },
        animatedStyle,
      ]}
    >
      <Pressable
        onPress={() => onRemove(action.id)}
        hitSlop={6}
        accessibilityRole="button"
        accessibilityLabel={`移除 ${action.label}`}
        style={({ pressed }) => [styles.removeBtn, { opacity: pressed ? 0.6 : 1 }]}
      >
        <Ionicons name="remove-circle" size={20} color={colors.alert} />
      </Pressable>

      <View style={styles.rowContent}>
        <View style={[styles.iconWrap, { backgroundColor: colors.surface2 }]}>
          {action.id === 'world' ? (
            <Image source={WORLD_ICON} style={styles.worldIcon} contentFit="cover" />
          ) : (
            <Ionicons name={action.androidIcon} size={17} color={colors.textPrimary} />
          )}
        </View>
        <Text
          style={[typography.body, styles.actionTitle, { color: colors.textPrimary }]}
          numberOfLines={1}
        >
          {action.label}
        </Text>
      </View>

      <GestureDetector gesture={panGesture}>
        <View
          style={[styles.dragHandle, { opacity: canDrag ? 1 : 0.3 }]}
          accessibilityLabel={`拖动排序 ${action.label}`}
        >
          <Ionicons name="reorder-three-outline" size={24} color={colors.textTertiary} />
        </View>
      </GestureDetector>
    </Animated.View>
  );
}

export default function EditHomeActionsScreen() {
  const { colors, homeHeaderActions, setHomeHeaderActions } = useAppTheme();
  const { isAuthenticated } = useAuth();
  const { isDuo } = useDuo();
  const insets = useSafeAreaInsets();

  const [draftActions, setDraftActions] = useState<HomeHeaderActionId[]>(homeHeaderActions);
  const [livePositions, setLivePositions] = useState<Record<string, number> | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const positions = useSharedValue<Record<string, number>>(buildPositionsMap(homeHeaderActions));
  const activeKey = useSharedValue<string | null>(null);
  const activeStartSlot = useSharedValue<number>(0);
  const activeTranslationY = useSharedValue<number>(0);

  useEffect(() => {
    markNewFeatureSeen(NEW_FEATURE_IDS.SETTINGS_HOME_HEADER_ACTIONS);
  }, []);

  useEffect(() => {
    positions.set(buildPositionsMap(draftActions));
  }, [draftActions, positions]);

  const previewActions = useMemo(() => {
    const orderedIds = livePositions
      ? reorderHomeHeaderActions(draftActions, livePositions)
      : draftActions;
    return orderedIds
      .map((id) => getHomeHeaderActionMeta(id))
      .filter((meta) => (!meta.requiresEch || echAvailable) && (!meta.requiresProxy || proxyAvailable));
  }, [draftActions, livePositions]);

  const useCenteredHeaderTitle = !isDuo && Platform.OS === 'ios';

  const selectedSet = useMemo(() => new Set(draftActions), [draftActions]);
  const isAtLimit = draftActions.length >= MAX_HOME_HEADER_ACTIONS;

  const availableToAdd = useMemo(
    () =>
      getAvailableHomeHeaderActionOptions({ echAvailable, proxyAvailable }).filter(
        (opt) => !selectedSet.has(opt.id),
      ),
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
    setDraftActions((prev) => reorderHomeHeaderActions(prev, finalPositions));
  }, []);

  const handleRemove = useCallback((id: HomeHeaderActionId) => {
    void Haptics.selectionAsync();
    setLivePositions(null);
    setDraftActions((prev) => prev.filter((item) => item !== id));
  }, []);

  const handleAdd = useCallback(
    (id: HomeHeaderActionId) => {
      if (selectedSet.has(id)) return;
      if (draftActions.length >= MAX_HOME_HEADER_ACTIONS) {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
        Alert.alert('已达上限', `首页右上角最多可配置 ${MAX_HOME_HEADER_ACTIONS} 个按钮`);
        return;
      }
      void Haptics.selectionAsync();
      setLivePositions(null);
      setDraftActions((prev) => [...prev, id]);
    },
    [draftActions.length, selectedSet],
  );

  const handleReset = () => {
    Alert.alert('恢复默认按钮', '确定要将首页右上角按钮恢复为默认配置（仅发帖）吗？', [
      { text: '取消', style: 'cancel' },
      {
        text: '恢复默认',
        style: 'destructive',
        onPress: () => {
          void Haptics.selectionAsync();
          setLivePositions(null);
          setDraftActions([...DEFAULT_HOME_HEADER_ACTIONS]);
        },
      },
    ]);
  };

  const handleSave = () => {
    setHomeHeaderActions(draftActions);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    router.back();
  };

  const content = (
    <View style={[styles.root, { backgroundColor: colors.canvas }]}>
      <Stack.Screen options={{ title: '右上角按钮' }} />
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
          accessibilityLabel="首页右上角按钮预览"
          style={[
            styles.previewFrame,
            { backgroundColor: colors.card, borderColor: colors.divider },
          ]}
        >
          <View style={styles.previewHeader}>
            <View style={styles.previewHeaderBtn}>
              {Platform.OS === 'ios' ? (
                <SymbolView name="person.crop.circle" size={26} tintColor={colors.textPrimary} />
              ) : (
                <Ionicons name="person-circle-outline" size={28} color={colors.textPrimary} />
              )}
            </View>

            {useCenteredHeaderTitle ? (
              <>
                <Text
                  style={[
                    typography.navTitle,
                    styles.previewCenteredTitle,
                    { color: colors.textPrimary },
                  ]}
                >
                  首页
                </Text>
                <View style={styles.previewHeaderSpacer} />
              </>
            ) : (
              <Text
                style={[typography.navTitle, styles.previewLeadingTitle, { color: colors.textPrimary }]}
              >
                首页
              </Text>
            )}

            {previewActions.length > 0 ? (
              <View style={previewActions.length > 1 ? styles.previewActionsGroup : undefined}>
                {previewActions.map((action) => {
                  const dimmedForGuest = Boolean(action.requiresAuth && !isAuthenticated);
                  const slotStyle =
                    previewActions.length >= 3
                      ? styles.previewActionDense
                      : previewActions.length > 1
                        ? styles.previewActionCompact
                        : styles.previewHeaderBtn;
                  return (
                    <View
                      key={action.id}
                      style={[slotStyle, dimmedForGuest && { opacity: 0.35 }]}
                    >
                      {action.id === 'world' ? (
                        <Image
                          source={WORLD_ICON}
                          style={styles.previewWorldIcon}
                          contentFit="cover"
                        />
                      ) : Platform.OS === 'ios' ? (
                        <SymbolView
                          name={action.sfIcon}
                          size={22}
                          tintColor={colors.textPrimary}
                        />
                      ) : (
                        <Ionicons
                          name={action.androidIcon}
                          size={22}
                          color={colors.textPrimary}
                        />
                      )}
                    </View>
                  );
                })}
              </View>
            ) : null}
          </View>
        </View>

        <View style={styles.sectionHeaderRow}>
          <Text style={[typography.sectionHeader, { color: colors.textSecondary }]}>
            当前按钮（{draftActions.length}/{MAX_HOME_HEADER_ACTIONS}）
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

        {draftActions.length > 0 ? (
          <View
            style={[
              styles.card,
              {
                backgroundColor: colors.card,
                borderColor: colors.divider,
                height: draftActions.length * ROW_HEIGHT,
              },
            ]}
          >
            {draftActions.map((id) => (
              <DraggableActionRow
                key={id}
                action={getHomeHeaderActionMeta(id)}
                totalCount={draftActions.length}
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
        ) : (
          <View
            style={[
              styles.emptyCard,
              { backgroundColor: colors.card, borderColor: colors.divider },
            ]}
          >
            <Text style={[typography.metadata, { color: colors.textSecondary }]}>暂无按钮</Text>
          </View>
        )}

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
                    <View style={[styles.iconWrap, { backgroundColor: colors.surface2 }]}>
                      {opt.id === 'world' ? (
                        <Image source={WORLD_ICON} style={styles.worldIcon} contentFit="cover" />
                      ) : (
                        <Ionicons name={opt.androidIcon} size={17} color={colors.textPrimary} />
                      )}
                    </View>
                    <Text
                      style={[
                        typography.body,
                        styles.actionTitle,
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
    paddingHorizontal: 2,
    marginTop: spacing.xs,
  },
  previewFrame: {
    borderRadius: radius.card,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  previewHeader: {
    height: 44,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    gap: 6,
  },
  previewHeaderBtn: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  previewActionCompact: {
    width: 40,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  previewActionDense: {
    width: 36,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  previewActionsGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  previewWorldIcon: {
    width: 22,
    height: 22,
    borderRadius: 6,
  },
  previewLeadingTitle: {
    flex: 1,
  },
  previewCenteredTitle: {
    position: 'absolute',
    left: 56,
    right: 56,
    textAlign: 'center',
  },
  previewHeaderSpacer: {
    flex: 1,
  },
  card: {
    borderRadius: radius.card,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    position: 'relative',
  },
  emptyCard: {
    borderRadius: radius.card,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.lg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionRow: {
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
    gap: 10,
  },
  iconWrap: {
    width: 30,
    height: 30,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  worldIcon: {
    width: 18,
    height: 18,
    borderRadius: 4,
  },
  actionTitle: {
    flex: 1,
    fontWeight: '500',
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
