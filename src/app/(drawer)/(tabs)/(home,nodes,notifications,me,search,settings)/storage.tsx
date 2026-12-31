import Ionicons from '@react-native-vector-icons/ionicons';
import { useQueryClient } from '@tanstack/react-query';
import * as Haptics from '@/utils/haptics';
import { router, Stack, useFocusEffect } from 'expo-router';
import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { RefreshFeedbackPill } from '@/components/RefreshFeedbackPill';
import { SafeScreen } from '@/components/SafeScreen';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import {
  clearAllCustomFonts,
  inspectCustomFontsStorage,
  type CustomFontStorageInfo,
} from '@/services/customFonts';
import { useAuth } from '@/store/AuthProvider';
import { useBrowsingHistoryActions } from '@/store/BrowsingHistoryProvider';
import { useHomeTabs } from '@/store/HomeTabsProvider';
import { useNodeHistoryActions } from '@/store/NodeHistoryProvider';
import { useUploadedImagesActions } from '@/store/UploadedImagesProvider';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing } from '@/theme/tokens';
import {
  clearAllCaches,
  clearImageCache,
  clearOtherCache,
  clearQueryCache,
  EMPTY_STORAGE_BREAKDOWN,
  formatBytes,
  getLastStorageBreakdown,
  inspectAppStorageAsync,
  type StorageBreakdown,
} from '@/utils/storageCache';
import { toastSuccess } from '@/utils/toast';

type CleaningTarget = 'all' | 'image' | 'other' | 'query' | null;

const COLOR_OTHER = '#FF9F0A';
const COLOR_QUERY = '#30D158';

export default function StorageScreen() {
  const { colors, typography, resetTheme, refreshCustomFonts } = useAppTheme();
  const { resetAppAuth } = useAuth();
  const { clearHistory } = useBrowsingHistoryActions();
  const { clearNodeHistory } = useNodeHistoryActions();
  const { clearUploadedImages } = useUploadedImagesActions();
  const { resetTabs } = useHomeTabs();
  const queryClient = useQueryClient();

  const scanSeqRef = useRef(0);
  const [breakdown, setBreakdown] = useState<StorageBreakdown>(
    () => getLastStorageBreakdown() ?? EMPTY_STORAGE_BREAKDOWN,
  );
  const [fontStorage, setFontStorage] = useState<CustomFontStorageInfo>({
    count: 0,
    totalBytes: 0,
  });
  const [cleaning, setCleaning] = useState<CleaningTarget>(null);
  const [resettingApp, setResettingApp] = useState(false);

  const reloadStats = useCallback(async () => {
    const seq = ++scanSeqRef.current;
    const [stats, fontsInfo] = await Promise.all([
      inspectAppStorageAsync(queryClient),
      inspectCustomFontsStorage(),
    ]);
    if (seq === scanSeqRef.current) {
      setBreakdown(stats);
      setFontStorage(fontsInfo);
    }
  }, [queryClient]);

  const { refreshControl, feedback, clearFeedback } = usePullToRefresh({
    onRefresh: reloadStats,
  });

  useFocusEffect(
    useCallback(() => {
      const cached = getLastStorageBreakdown();
      if (cached) {
        setBreakdown(cached);
      }

      let timerId: ReturnType<typeof setTimeout> | null = null;
      const rafId = requestAnimationFrame(() => {
        timerId = setTimeout(() => {
          void reloadStats();
        }, 120);
      });

      return () => {
        cancelAnimationFrame(rafId);
        if (timerId !== null) {
          clearTimeout(timerId);
        }
        scanSeqRef.current += 1;
      };
    }, [reloadStats]),
  );

  const segments = useMemo(() => {
    const total = breakdown.imageCacheBytes + breakdown.otherCacheBytes + breakdown.queryCacheBytes;

    const items = [
      {
        key: 'image',
        label: '图片缓存',
        bytes: breakdown.imageCacheBytes,
        color: colors.brand,
      },
      {
        key: 'other',
        label: '本地缓存',
        bytes: breakdown.otherCacheBytes,
        color: COLOR_OTHER,
      },
      {
        key: 'query',
        label: '浏览内存',
        bytes: breakdown.queryCacheBytes,
        color: COLOR_QUERY,
      },
    ];

    return {
      total,
      items: items.map((item) => ({
        ...item,
        ratio: total > 0 ? item.bytes / total : 0,
      })),
    };
  }, [breakdown, colors.brand]);

  const handleClearAll = () => {
    if (breakdown.clearableBytes <= 0 && breakdown.queryCacheCount <= 0) return;
    Alert.alert(
      '一键清理缓存',
      `将清理图片缓存、本地缓存与浏览内存（约 ${formatBytes(breakdown.clearableBytes)}），不会影响你的登录状态与个性化设置。`,
      [
        { text: '取消', style: 'cancel' },
        {
          text: '确认清理',
          style: 'destructive',
          onPress: async () => {
            setCleaning('all');
            try {
              await clearAllCaches(queryClient);
              toastSuccess('缓存已清理');
            } finally {
              await reloadStats();
              setCleaning(null);
            }
          },
        },
      ],
    );
  };

  const handleClearSingle = async (target: Exclude<CleaningTarget, null | 'all'>) => {
    setCleaning(target);
    try {
      if (target === 'image') {
        await clearImageCache();
        toastSuccess('已清理图片缓存');
      } else if (target === 'other') {
        await clearOtherCache();
        toastSuccess('已清理本地缓存');
      } else if (target === 'query') {
        clearQueryCache(queryClient);
        toastSuccess('已清理浏览内存');
      }
    } finally {
      await reloadStats();
      setCleaning(null);
    }
  };

  const handleResetApp = () => {
    if (resettingApp || cleaning !== null) return;
    Alert.alert(
      '重置应用',
      '此操作将清空所有本地存储、Cookie、登录信息、已保存账号及全部缓存，并将主题和首页标签恢复为默认设置。确定要继续吗？',
      [
        { text: '取消', style: 'cancel' },
        {
          text: '确认重置',
          style: 'destructive',
          onPress: async () => {
            setResettingApp(true);
            try {
              await resetAppAuth();
              await clearHistory();
              await clearNodeHistory();
              await clearUploadedImages();
              await clearAllCaches(queryClient);
              await clearAllCustomFonts();
              await refreshCustomFonts();
              resetTheme();
              await resetTabs();
              await reloadStats();
              void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
              Alert.alert('已重置', '应用数据已全部清空并恢复默认设置', [
                {
                  text: '好的',
                  onPress: () => router.replace('/'),
                },
              ]);
            } catch (err) {
              void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
              Alert.alert('重置失败', err instanceof Error ? err.message : '请稍后重试');
            } finally {
              setResettingApp(false);
            }
          },
        },
      ],
    );
  };

  const canClearAll =
    (breakdown.clearableBytes > 0 || breakdown.queryCacheCount > 0) &&
    cleaning === null &&
    !resettingApp;

  return (
    <SafeScreen>
      <Stack.Screen options={{ title: '清理缓存' }} />
      <ScrollView
        style={[styles.container, { backgroundColor: colors.canvas }]}
        contentContainerStyle={styles.content}
        contentInsetAdjustmentBehavior="automatic"
        refreshControl={refreshControl}
      >
        {/* Overview Visualization Card */}
        <View
          style={[
            styles.overviewCard,
            { backgroundColor: colors.card, borderColor: colors.divider },
          ]}
        >
          <View style={styles.overviewHeader}>
            <View style={{ gap: 2 }}>
              <Text style={[typography.metadata, { color: colors.textSecondary }]}>可清理缓存</Text>
              <Text style={[styles.heroBytes, { color: colors.textPrimary }]}>
                {formatBytes(breakdown.clearableBytes)}
              </Text>
            </View>
          </View>

          {/* Segmented Storage Bar */}
          <View style={[styles.barTrack, { backgroundColor: colors.surface2 }]}>
            {segments.total > 0
              ? segments.items.map((seg) =>
                  seg.bytes > 0 ? (
                    <View
                      key={seg.key}
                      style={[
                        styles.barSegment,
                        {
                          flex: Math.max(seg.ratio, 0.03),
                          backgroundColor: seg.color,
                        },
                      ]}
                    />
                  ) : null,
                )
              : null}
          </View>

          {/* Legend */}
          <View style={styles.legendGrid}>
            {segments.items.map((seg) => (
              <View key={seg.key} style={styles.legendItem}>
                <View style={[styles.legendDot, { backgroundColor: seg.color }]} />
                <Text style={[typography.metadata, { color: colors.textSecondary }]}>
                  {seg.label}
                </Text>
                <Text
                  style={[typography.metadata, { color: colors.textPrimary, fontWeight: '600' }]}
                >
                  {formatBytes(seg.bytes)}
                </Text>
              </View>
            ))}
          </View>

          <Pressable
            disabled={!canClearAll}
            onPress={handleClearAll}
            style={({ pressed }) => [
              styles.clearAllBtn,
              {
                backgroundColor: canClearAll
                  ? pressed
                    ? colors.brandPressed
                    : colors.brand
                  : colors.surface2,
              },
            ]}
          >
            {cleaning === 'all' ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <>
                <Ionicons
                  name="sparkles-outline"
                  size={17}
                  color={canClearAll ? '#FFFFFF' : colors.textTertiary}
                />
                <Text
                  style={[
                    typography.button,
                    { color: canClearAll ? '#FFFFFF' : colors.textTertiary },
                  ]}
                >
                  {canClearAll ? '一键清理全部缓存' : '当前无需清理'}
                </Text>
              </>
            )}
          </Pressable>
        </View>

        {/* Detailed Breakdown List */}
        <Text
          style={[typography.sectionHeader, styles.sectionTitle, { color: colors.textSecondary }]}
        >
          缓存明细
        </Text>
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.divider }]}>
          {/* Image Cache */}
          <View style={styles.row}>
            <View style={[styles.iconBox, { backgroundColor: `${colors.brand}16` }]}>
              <Ionicons name="images-outline" size={18} color={colors.brand} />
            </View>
            <View style={styles.rowBody}>
              <View style={styles.rowTitleLine}>
                <Text style={[typography.body, { color: colors.textPrimary, fontWeight: '600' }]}>
                  图片缓存
                </Text>
                <Text
                  style={[typography.metadata, { color: colors.textPrimary, fontWeight: '600' }]}
                >
                  {formatBytes(breakdown.imageCacheBytes)}
                </Text>
              </View>
              <Text style={[typography.metadata, { color: colors.textSecondary }]}>
                {Platform.OS === 'ios'
                  ? '上限 200 MB，超出后自动清理旧图片'
                  : '上限约 250 MB，超出后自动清理旧图片'}
              </Text>
            </View>
            <Pressable
              disabled={cleaning !== null || breakdown.imageCacheBytes <= 0}
              onPress={() => void handleClearSingle('image')}
              style={({ pressed }) => [
                styles.rowActionBtn,
                {
                  borderColor: colors.divider,
                  backgroundColor: colors.surface2,
                  opacity:
                    cleaning !== null || breakdown.imageCacheBytes <= 0 ? 0.45 : pressed ? 0.7 : 1,
                },
              ]}
            >
              {cleaning === 'image' ? (
                <ActivityIndicator size="small" color={colors.brand} />
              ) : (
                <Text
                  style={[typography.metadata, { color: colors.textPrimary, fontWeight: '600' }]}
                >
                  清理
                </Text>
              )}
            </Pressable>
          </View>

          <View style={[styles.divider, { backgroundColor: colors.divider }]} />

          {/* Other Cache */}
          <View style={styles.row}>
            <View style={[styles.iconBox, { backgroundColor: `${COLOR_OTHER}1A` }]}>
              <Ionicons name="folder-open-outline" size={18} color={COLOR_OTHER} />
            </View>
            <View style={styles.rowBody}>
              <View style={styles.rowTitleLine}>
                <Text style={[typography.body, { color: colors.textPrimary, fontWeight: '600' }]}>
                  本地缓存
                </Text>
                <Text
                  style={[typography.metadata, { color: colors.textPrimary, fontWeight: '600' }]}
                >
                  {formatBytes(breakdown.otherCacheBytes)}
                </Text>
              </View>
              <Text style={[typography.metadata, { color: colors.textSecondary }]}>
                首页快照、节点列表与网页缓存
              </Text>
            </View>
            <Pressable
              disabled={cleaning !== null || breakdown.otherCacheBytes <= 0}
              onPress={() => void handleClearSingle('other')}
              style={({ pressed }) => [
                styles.rowActionBtn,
                {
                  borderColor: colors.divider,
                  backgroundColor: colors.surface2,
                  opacity:
                    cleaning !== null || breakdown.otherCacheBytes <= 0 ? 0.45 : pressed ? 0.7 : 1,
                },
              ]}
            >
              {cleaning === 'other' ? (
                <ActivityIndicator size="small" color={colors.brand} />
              ) : (
                <Text
                  style={[typography.metadata, { color: colors.textPrimary, fontWeight: '600' }]}
                >
                  清理
                </Text>
              )}
            </Pressable>
          </View>

          <View style={[styles.divider, { backgroundColor: colors.divider }]} />

          {/* Query Memory Cache */}
          <View style={styles.row}>
            <View style={[styles.iconBox, { backgroundColor: `${COLOR_QUERY}1A` }]}>
              <Ionicons name="server-outline" size={18} color={COLOR_QUERY} />
            </View>
            <View style={styles.rowBody}>
              <View style={styles.rowTitleLine}>
                <Text style={[typography.body, { color: colors.textPrimary, fontWeight: '600' }]}>
                  浏览内存
                </Text>
                <Text
                  style={[typography.metadata, { color: colors.textPrimary, fontWeight: '600' }]}
                >
                  {formatBytes(breakdown.queryCacheBytes)}
                </Text>
              </View>
              <Text style={[typography.metadata, { color: colors.textSecondary }]}>
                本次打开已加载的 {breakdown.queryCacheCount} 组内容（不占手机存储，退出自动释放）
              </Text>
            </View>
            <Pressable
              disabled={cleaning !== null || breakdown.queryCacheCount <= 0}
              onPress={() => void handleClearSingle('query')}
              style={({ pressed }) => [
                styles.rowActionBtn,
                {
                  borderColor: colors.divider,
                  backgroundColor: colors.surface2,
                  opacity:
                    cleaning !== null || breakdown.queryCacheCount <= 0 ? 0.45 : pressed ? 0.7 : 1,
                },
              ]}
            >
              {cleaning === 'query' ? (
                <ActivityIndicator size="small" color={colors.brand} />
              ) : (
                <Text
                  style={[typography.metadata, { color: colors.textPrimary, fontWeight: '600' }]}
                >
                  清理
                </Text>
              )}
            </Pressable>
          </View>
        </View>

        {/* Custom Fonts Storage */}
        {fontStorage.count > 0 ? (
          <>
            <Text
              style={[
                typography.sectionHeader,
                styles.sectionTitle,
                { color: colors.textSecondary },
              ]}
            >
              用户数据
            </Text>
            <View
              style={[styles.card, { backgroundColor: colors.card, borderColor: colors.divider }]}
            >
              <View style={styles.row}>
                <View style={[styles.iconBox, { backgroundColor: `${colors.brand}16` }]}>
                  <Ionicons name="text-outline" size={18} color={colors.brand} />
                </View>
                <View style={styles.rowBody}>
                  <View style={styles.rowTitleLine}>
                    <Text
                      style={[typography.body, { color: colors.textPrimary, fontWeight: '600' }]}
                    >
                      已导入字体
                    </Text>
                    <Text
                      style={[
                        typography.metadata,
                        { color: colors.textPrimary, fontWeight: '600' },
                      ]}
                    >
                      {formatBytes(fontStorage.totalBytes)}
                    </Text>
                  </View>
                  <Text style={[typography.metadata, { color: colors.textSecondary }]}>
                    共 {fontStorage.count} 个自定义字体（不受一键清理缓存影响）
                  </Text>
                </View>
                <Pressable
                  onPress={() => router.push('/fonts')}
                  style={({ pressed }) => [
                    styles.rowActionBtn,
                    {
                      borderColor: colors.divider,
                      backgroundColor: colors.surface2,
                      opacity: pressed ? 0.7 : 1,
                    },
                  ]}
                >
                  <Text
                    style={[typography.metadata, { color: colors.textPrimary, fontWeight: '600' }]}
                  >
                    管理
                  </Text>
                </Pressable>
              </View>
            </View>
          </>
        ) : null}

        {/* Danger Zone: Reset App */}
        <Text
          style={[typography.sectionHeader, styles.sectionTitle, { color: colors.textSecondary }]}
        >
          重置
        </Text>
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.divider }]}>
          <Pressable
            disabled={resettingApp || cleaning !== null}
            onPress={handleResetApp}
            style={({ pressed }) => [
              styles.row,
              { opacity: resettingApp || cleaning !== null || pressed ? 0.65 : 1 },
            ]}
          >
            <View style={[styles.iconBox, { backgroundColor: `${colors.alert}16` }]}>
              <Ionicons name="refresh-circle-outline" size={20} color={colors.alert} />
            </View>
            <View style={styles.rowBody}>
              <Text style={[typography.body, { color: colors.alert, fontWeight: '600' }]}>
                重置应用
              </Text>
              <Text style={[typography.metadata, { color: colors.textSecondary }]}>
                清空所有存储、Cookie、登录信息、已保存账号与缓存
              </Text>
            </View>
            {resettingApp ? (
              <ActivityIndicator size="small" color={colors.alert} />
            ) : (
              <Ionicons name="chevron-forward" size={16} color={colors.textTertiary} />
            )}
          </Pressable>
        </View>
      </ScrollView>
      <RefreshFeedbackPill feedback={feedback} onHidden={clearFeedback} />
    </SafeScreen>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  content: {
    padding: spacing.lg,
    gap: spacing.md,
    paddingBottom: spacing.xxl,
  },
  overviewCard: {
    borderRadius: radius.card,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    padding: spacing.lg,
    gap: spacing.md,
  },
  overviewHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  heroBytes: {
    fontSize: 30,
    fontWeight: '700',
    letterSpacing: -0.5,
  },
  clearableBadge: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radius.pill,
  },
  barTrack: {
    height: 12,
    borderRadius: 6,
    overflow: 'hidden',
    flexDirection: 'row',
    gap: 2,
  },
  barSegment: {
    height: '100%',
    borderRadius: 3,
  },
  legendGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
    rowGap: spacing.xs,
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginRight: spacing.sm,
  },
  legendDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  clearAllBtn: {
    height: 44,
    borderRadius: radius.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginTop: spacing.xs,
  },
  sectionTitle: {
    paddingHorizontal: 4,
    marginTop: spacing.xs,
  },
  card: {
    borderRadius: radius.card,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
  },
  iconBox: {
    width: 36,
    height: 36,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowBody: {
    flex: 1,
    gap: 2,
  },
  rowTitleLine: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  rowActionBtn: {
    minWidth: 52,
    height: 30,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  protectedTag: {
    height: 28,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    marginLeft: spacing.md + 36 + spacing.md,
  },
});
