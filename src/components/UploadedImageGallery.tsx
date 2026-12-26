import Ionicons from '@react-native-vector-icons/ionicons';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from '@/utils/haptics';
import { Image } from 'expo-image';
import React, { memo, useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ENABLE_IMAGE_UPLOAD } from '@/api';
import { EmptyState } from '@/components/EmptyState';
import { HeaderToolbar, type ToolbarActionItem } from '@/components/HeaderToolbar';
import { openImageViewer } from '@/components/rich-content/imageViewerSession';
import type { ImageSize } from '@/components/rich-content/types';
import { usePreviewImageLoadState } from '@/components/rich-content/useImageLoadState';
import { useImgurImageUpload } from '@/hooks/useImgurImageUpload';
import {
  MAX_UPLOADED_IMAGES,
  useUploadedImages,
  type UploadedImageRecord,
} from '@/store/UploadedImagesProvider';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing, typography } from '@/theme/tokens';
import { formatUploadedTime } from '@/utils/format';
import { getImgurPreviewUri } from '@/utils/imgurPreview';
import { showActionMenu } from '@/utils/moderationActions';
import { saveImageToGallery } from '@/utils/saveImageToGallery';
import { toastError, toastSuccess } from '@/utils/toast';

const GRID_GAP = 6;
const TILE_TRANSITION = { duration: 120, skipOnCacheHit: 'all' } as const;

export type UploadedImageGalleryProps =
  | {
      mode: 'manage';
    }
  | {
      mode: 'pick';
      excludedUrls?: readonly string[];
      onConfirm: (records: UploadedImageRecord[]) => void;
      onCancel: () => void;
    };

interface GalleryTileProps {
  item: UploadedImageRecord;
  index: number;
  localPreviewUri?: string;
  previewUri: string;
  tileSize: number;
  mode: 'manage' | 'pick';
  isSelecting: boolean;
  selectionOrder: number;
  isExcluded: boolean;
  onPressTile: (item: UploadedImageRecord, index: number) => void;
  onLongPressTile: (item: UploadedImageRecord, index: number) => void;
}

const GalleryTile = memo(function GalleryTile({
  item,
  index,
  localPreviewUri,
  previewUri,
  tileSize,
  mode,
  isSelecting,
  selectionOrder,
  isExcluded,
  onPressTile,
  onLongPressTile,
}: GalleryTileProps) {
  const { colors } = useAppTheme();
  const {
    status,
    showIndicator,
    source,
    recyclingKey,
    imageKey,
    onLoadStart,
    onLoad,
    onDisplay,
    onError,
  } = usePreviewImageLoadState([localPreviewUri, previewUri, item.url]);

  const isSelected = selectionOrder > 0;
  const showSelectionBadge = !isExcluded && (mode === 'pick' || isSelecting);

  return (
    <Pressable
      onPress={() => {
        if (isExcluded) return;
        onPressTile(item, index);
      }}
      onLongPress={() => onLongPressTile(item, index)}
      accessibilityRole="button"
      accessibilityLabel={
        isExcluded
          ? '图片已在当前内容中'
          : isSelected
            ? `已选择第 ${index + 1} 张图片`
            : `查看第 ${index + 1} 张已上传图片`
      }
      style={({ pressed }) => [
        styles.tile,
        {
          width: tileSize,
          height: tileSize,
          backgroundColor: colors.surface2,
          borderColor: isSelected ? colors.brand : colors.divider,
          borderWidth: isSelected ? 2 : StyleSheet.hairlineWidth,
          opacity: isExcluded ? 0.55 : pressed ? 0.8 : 1,
        },
      ]}
    >
      <Image
        key={imageKey}
        source={source}
        recyclingKey={recyclingKey}
        cachePolicy="disk"
        contentFit="cover"
        transition={TILE_TRANSITION}
        style={styles.tileImage}
        onLoadStart={onLoadStart}
        onLoad={onLoad}
        onDisplay={onDisplay}
        onError={onError}
      />

      {showIndicator ? (
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.centerOverlay]}>
          <ActivityIndicator size="small" color={colors.textSecondary} />
        </View>
      ) : null}

      {status === 'error' ? (
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.centerOverlay]}>
          <Ionicons name="image-outline" size={22} color={colors.textTertiary} />
        </View>
      ) : null}

      {isExcluded ? (
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.excludedOverlay]}>
          <View style={styles.excludedPill}>
            <Text style={styles.excludedPillText} allowFontScaling={false}>
              已添加
            </Text>
          </View>
        </View>
      ) : null}

      {showSelectionBadge ? (
        isSelected ? (
          <View
            pointerEvents="none"
            style={[styles.selectionBadge, { backgroundColor: colors.brand }]}
          >
            {mode === 'pick' ? (
              <Text style={styles.selectionBadgeText} allowFontScaling={false}>
                {selectionOrder}
              </Text>
            ) : (
              <Ionicons name="checkmark" size={14} color="#FFFFFF" />
            )}
          </View>
        ) : (
          <View pointerEvents="none" style={styles.unselectedBadge} />
        )
      ) : null}
    </Pressable>
  );
});

export function UploadedImageGallery(props: UploadedImageGalleryProps) {
  const { mode } = props;
  const { colors } = useAppTheme();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const {
    items,
    isLoaded,
    removeUploadedImage,
    removeUploadedImages,
    clearUploadedImages,
    getPreviewUri,
  } = useUploadedImages();

  const [isSelecting, setIsSelecting] = useState(false);
  const [selectedUrls, setSelectedUrls] = useState<string[]>([]);
  const [knownSizes, setKnownSizes] = useState<Record<string, ImageSize>>({});

  const noopUploaded = useCallback(() => {}, []);
  const { isUploading, pickAndUpload } = useImgurImageUpload({
    onUploaded: noopUploaded,
    allowPickFromGallery: false,
  });

  const excludedSet = useMemo(
    () => new Set(mode === 'pick' ? (props.excludedUrls ?? []) : []),
    [mode, props],
  );

  const itemByUrl = useMemo(() => {
    const map = new Map<string, UploadedImageRecord>();
    for (const item of items) {
      map.set(item.url, item);
    }
    return map;
  }, [items]);

  const activeSelectedUrls = useMemo(
    () => selectedUrls.filter((url) => itemByUrl.has(url) && !excludedSet.has(url)),
    [selectedUrls, itemByUrl, excludedSet],
  );

  const selectionOrderMap = useMemo(() => {
    const map = new Map<string, number>();
    activeSelectedUrls.forEach((url, index) => {
      map.set(url, index + 1);
    });
    return map;
  }, [activeSelectedUrls]);

  const columns = width >= 900 ? 5 : width >= 600 ? 4 : 3;
  const horizontalPadding = spacing.lg;
  const tileSize = Math.floor(
    (Math.max(width, 280) - horizontalPadding * 2 - GRID_GAP * (columns - 1)) / columns,
  );

  const viewerUris = useMemo(() => items.map((item) => item.url), [items]);

  const handleMeasureImage = useCallback((uri: string, size: ImageSize) => {
    setKnownSizes((prev) => {
      const existing = prev[uri];
      if (existing && existing.width === size.width && existing.height === size.height) {
        return prev;
      }
      return { ...prev, [uri]: size };
    });
  }, []);

  const handleOpenPreview = useCallback(
    (index: number) => {
      void Haptics.selectionAsync();
      openImageViewer({
        uris: viewerUris,
        initialIndex: index,
        knownSizes,
        onMeasureImage: handleMeasureImage,
      });
    },
    [handleMeasureImage, knownSizes, viewerUris],
  );

  const toggleSelectUrl = useCallback((url: string) => {
    void Haptics.selectionAsync();
    setSelectedUrls((prev) =>
      prev.includes(url) ? prev.filter((item) => item !== url) : [...prev, url],
    );
  }, []);

  const handleCopyText = useCallback(
    async (text: string, successTitle: string) => {
      try {
        await Clipboard.setStringAsync(text);
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        toastSuccess(successTitle, {
          iosIcon: 'doc.on.doc.fill',
          iosIconColor: colors.brand,
        });
      } catch {
        toastError('复制失败', '当前原生包尚未包含剪贴板模块');
      }
    },
    [colors.brand],
  );

  const handlePressTile = useCallback(
    (item: UploadedImageRecord, index: number) => {
      if (mode === 'pick' || isSelecting) {
        toggleSelectUrl(item.url);
        return;
      }
      handleOpenPreview(index);
    },
    [handleOpenPreview, isSelecting, mode, toggleSelectUrl],
  );

  const handleLongPressTile = useCallback(
    (item: UploadedImageRecord, index: number) => {
      if (mode === 'pick') {
        handleOpenPreview(index);
        return;
      }
      if (isSelecting) {
        handleOpenPreview(index);
        return;
      }
      void Haptics.selectionAsync();
      showActionMenu(formatUploadedTime(item.uploadedAt) || '已上传图片', undefined, [
        {
          label: '查看原图',
          onPress: () => handleOpenPreview(index),
        },
        {
          label: '复制图片链接',
          onPress: () => {
            void handleCopyText(item.url, '已复制图片链接');
          },
        },
        {
          label: '复制 Markdown',
          onPress: () => {
            void handleCopyText(`![](${item.url})`, '已复制 Markdown 链接');
          },
        },
        {
          label: '保存到系统相册',
          onPress: () => {
            void saveImageToGallery(item.url);
          },
        },
        {
          label: '从图库移除',
          destructive: true,
          onPress: () => {
            removeUploadedImage(item.url);
            toastSuccess('已从图库移除');
          },
        },
      ]);
    },
    [handleCopyText, handleOpenPreview, isSelecting, mode, removeUploadedImage],
  );

  const handleConfirmClearAll = useCallback(() => {
    if (items.length === 0) return;
    void Haptics.selectionAsync();
    Alert.alert(
      '清空已上传图库',
      `确定要清空全部 ${items.length} 张已上传图片记录吗？仅移除图库记录，不影响已发布内容中的图片。`,
      [
        { text: '取消', style: 'cancel' },
        {
          text: '确认清空',
          style: 'destructive',
          onPress: () => {
            setIsSelecting(false);
            setSelectedUrls([]);
            void clearUploadedImages().then(() => {
              toastSuccess('已清空已上传图库');
            });
          },
        },
      ],
    );
  }, [clearUploadedImages, items.length]);

  const handleDeleteSelected = useCallback(() => {
    if (activeSelectedUrls.length === 0) return;
    void Haptics.selectionAsync();
    Alert.alert(
      '移除选中图片',
      `确定从图库移除选中的 ${activeSelectedUrls.length} 张图片记录吗？仅移除图库记录，不影响已发布内容中的图片。`,
      [
        { text: '取消', style: 'cancel' },
        {
          text: '移除',
          style: 'destructive',
          onPress: () => {
            const count = activeSelectedUrls.length;
            removeUploadedImages(activeSelectedUrls);
            setSelectedUrls([]);
            setIsSelecting(false);
            toastSuccess(`已移除 ${count} 张图片`);
          },
        },
      ],
    );
  }, [activeSelectedUrls, removeUploadedImages]);

  const handleToggleSelectAll = useCallback(() => {
    void Haptics.selectionAsync();
    if (activeSelectedUrls.length === items.length) {
      setSelectedUrls([]);
      return;
    }
    setSelectedUrls(items.map((item) => item.url));
  }, [activeSelectedUrls.length, items]);

  const handleConfirmPick = useCallback(() => {
    if (mode !== 'pick' || activeSelectedUrls.length === 0) return;
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    const records = activeSelectedUrls
      .map((url) => itemByUrl.get(url))
      .filter((record): record is UploadedImageRecord => Boolean(record));
    props.onConfirm(records);
  }, [activeSelectedUrls, itemByUrl, mode, props]);

  const manageToolbarItems = useMemo<ToolbarActionItem[]>(() => {
    if (mode !== 'manage') return [];
    if (isSelecting) {
      return [
        {
          key: 'done',
          label: '完成',
          sfIcon: 'checkmark',
          androidIcon: 'checkmark',
          tintColor: colors.brand,
          accessibilityLabel: '完成多选',
          onPress: () => {
            setIsSelecting(false);
            setSelectedUrls([]);
          },
        },
      ];
    }
    const actions: ToolbarActionItem[] = [];
    if (ENABLE_IMAGE_UPLOAD) {
      actions.push({
        key: 'upload',
        label: '上传',
        sfIcon: 'plus',
        androidIcon: 'add',
        loading: isUploading,
        disabled: isUploading,
        accessibilityLabel: '上传新图片',
        onPress: () => {
          void pickAndUpload();
        },
      });
    }
    if (items.length > 0) {
      actions.push({
        key: 'select',
        label: '选择',
        sfIcon: 'checkmark.circle',
        androidIcon: 'checkbox-outline',
        accessibilityLabel: '多选管理',
        onPress: () => {
          void Haptics.selectionAsync();
          setSelectedUrls([]);
          setIsSelecting(true);
        },
      });
    }
    return actions;
  }, [colors.brand, isSelecting, isUploading, items.length, mode, pickAndUpload]);

  const showBottomBar = (mode === 'manage' && isSelecting) || (mode === 'pick' && items.length > 0);
  const bottomBarHeight = showBottomBar ? 64 + Math.max(insets.bottom, spacing.sm) : 0;

  return (
    <View style={[styles.container, { backgroundColor: colors.canvas }]}>
      {mode === 'pick' && Platform.OS === 'ios' ? (
        <HeaderToolbar
          placement="left"
          items={[
            {
              key: 'cancel',
              label: '取消',
              sfIcon: 'xmark',
              accessibilityLabel: '取消选择',
              onPress: props.onCancel,
            },
          ]}
        />
      ) : null}

      {mode === 'pick' ? (
        <HeaderToolbar
          placement="right"
          items={[
            {
              key: 'confirm',
              label: activeSelectedUrls.length > 0 ? `添加 (${activeSelectedUrls.length})` : '添加',
              variant: 'done',
              disabled: activeSelectedUrls.length === 0,
              accessibilityLabel: '添加选中图片',
              onPress: handleConfirmPick,
            },
          ]}
        />
      ) : manageToolbarItems.length > 0 ? (
        <HeaderToolbar placement="right" items={manageToolbarItems} />
      ) : null}

      <FlatList
        key={`gallery-cols-${columns}`}
        data={items}
        keyExtractor={(item) => item.url}
        numColumns={columns}
        contentInsetAdjustmentBehavior="automatic"
        columnWrapperStyle={columns > 1 ? styles.columnWrapper : undefined}
        contentContainerStyle={[
          styles.listContent,
          {
            paddingHorizontal: horizontalPadding,
            paddingBottom: (showBottomBar ? bottomBarHeight : insets.bottom) + spacing.xl,
          },
          items.length === 0 ? styles.emptyListContent : null,
        ]}
        ListHeaderComponent={
          items.length > 0 ? (
            <View style={styles.summaryBar}>
              <Text
                style={[typography.metadata, { color: colors.textTertiary, flex: 1 }]}
                allowFontScaling={false}
              >
                {mode === 'pick'
                  ? `共 ${items.length} 张 · 点击多选，长按预览`
                  : isSelecting
                    ? `已选 ${activeSelectedUrls.length} / ${items.length} 张`
                    : `共 ${items.length} 张 · 长按单张可操作`}
              </Text>
              {mode === 'manage' && !isSelecting ? (
                <Pressable
                  hitSlop={8}
                  onPress={handleConfirmClearAll}
                  accessibilityRole="button"
                  accessibilityLabel="清空已上传图库"
                  style={({ pressed }) => [styles.clearBtn, { opacity: pressed ? 0.6 : 1 }]}
                >
                  <Ionicons name="trash-outline" size={13} color={colors.textSecondary} />
                  <Text
                    style={[typography.metadata, { color: colors.textSecondary }]}
                    allowFontScaling={false}
                  >
                    清空
                  </Text>
                </Pressable>
              ) : undefined}
            </View>
          ) : undefined
        }
        renderItem={({ item, index }) => {
          const sessionPreviewUri = getPreviewUri(item.url);
          const localPreviewUri = sessionPreviewUri !== item.url ? sessionPreviewUri : undefined;
          const thumbnailPreviewUri = getImgurPreviewUri(item.url, 'l');
          return (
            <GalleryTile
              item={item}
              index={index}
              localPreviewUri={localPreviewUri}
              previewUri={thumbnailPreviewUri}
              tileSize={tileSize}
              mode={mode}
              isSelecting={isSelecting}
              selectionOrder={selectionOrderMap.get(item.url) ?? 0}
              isExcluded={excludedSet.has(item.url)}
              onPressTile={handlePressTile}
              onLongPressTile={handleLongPressTile}
            />
          );
        }}
        ListEmptyComponent={
          !isLoaded ? (
            <View style={styles.loadingWrap}>
              <ActivityIndicator size="small" color={colors.brand} />
            </View>
          ) : (
            <EmptyState
              icon="images-outline"
              title="暂无已上传图片"
              description={
                mode === 'manage'
                  ? Platform.OS === 'ios'
                    ? '发帖或回复时上传的图片链接会自动保存在本地，方便下次直接选用；开启 iCloud 同步后可在设备间同步'
                    : '发帖或回复时上传的图片链接会自动保存在本地，方便下次直接选用'
                  : '发帖或回复时上传的图片链接会自动保存在本地，方便下次直接选用'
              }
              actionLabel={mode === 'manage' && ENABLE_IMAGE_UPLOAD ? '上传图片' : undefined}
              onAction={
                mode === 'manage' && ENABLE_IMAGE_UPLOAD
                  ? () => {
                      void pickAndUpload();
                    }
                  : undefined
              }
            />
          )
        }
        ListFooterComponent={
          items.length > 0 ? (
            <View style={styles.footerWrap}>
              <Text
                style={[typography.metadata, { color: colors.textTertiary, textAlign: 'center' }]}
                allowFontScaling={false}
              >
                {mode === 'manage'
                  ? `记录保存在本地 · 最多保留最近 ${MAX_UPLOADED_IMAGES} 张已上传图片`
                  : `最多保留最近 ${MAX_UPLOADED_IMAGES} 张已上传图片记录`}
              </Text>
              {mode === 'manage' ? (
                <View style={[styles.noticeBox, { backgroundColor: colors.surface2 }]}>
                  <Ionicons
                    name="information-circle-outline"
                    size={16}
                    color={colors.textSecondary}
                    style={styles.noticeIcon}
                  />
                  <Text
                    style={[
                      typography.metadata,
                      { color: colors.textSecondary, flex: 1, lineHeight: 18 },
                    ]}
                  >
                    {Platform.OS === 'ios'
                      ? '图片链接与记录默认保存在本地，不会上传到第三方服务器；开启 iCloud 同步后可在你的 Apple 设备间同步。移除记录不影响已发布内容中的图片。'
                      : '图片链接与记录仅保存在本地，不会上传到第三方服务器。移除记录不影响已发布内容中的图片。'}
                  </Text>
                </View>
              ) : null}
            </View>
          ) : undefined
        }
      />

      {showBottomBar ? (
        <View
          style={[
            styles.bottomBar,
            {
              backgroundColor: colors.card,
              borderTopColor: colors.divider,
              paddingBottom: Math.max(insets.bottom, spacing.sm),
            },
          ]}
        >
          {mode === 'manage' ? (
            <>
              <Pressable
                onPress={handleToggleSelectAll}
                style={({ pressed }) => [
                  styles.bottomGhostBtn,
                  { backgroundColor: colors.surface2, opacity: pressed ? 0.7 : 1 },
                ]}
              >
                <Text style={[typography.button, { color: colors.textPrimary }]}>
                  {activeSelectedUrls.length === items.length ? '取消全选' : '全选'}
                </Text>
              </Pressable>
              <Text style={[typography.metadata, { color: colors.textSecondary, flex: 1 }]}>
                已选 {activeSelectedUrls.length} 张
              </Text>
              <Pressable
                disabled={activeSelectedUrls.length === 0}
                onPress={handleDeleteSelected}
                style={({ pressed }) => [
                  styles.bottomPrimaryBtn,
                  {
                    backgroundColor:
                      activeSelectedUrls.length === 0 ? colors.surface2 : colors.alert,
                    opacity: pressed ? 0.8 : 1,
                  },
                ]}
              >
                <Text
                  style={[
                    typography.button,
                    {
                      color: activeSelectedUrls.length === 0 ? colors.textTertiary : '#FFFFFF',
                    },
                  ]}
                >
                  删除{activeSelectedUrls.length > 0 ? ` (${activeSelectedUrls.length})` : ''}
                </Text>
              </Pressable>
            </>
          ) : (
            <>
              <Text style={[typography.metadata, { color: colors.textSecondary, flex: 1 }]}>
                {activeSelectedUrls.length > 0
                  ? `已选择 ${activeSelectedUrls.length} 张图片`
                  : '点击选择图片 · 长按查看大图'}
              </Text>
              {activeSelectedUrls.length > 0 ? (
                <Pressable
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setSelectedUrls([]);
                  }}
                  style={({ pressed }) => [
                    styles.bottomGhostBtn,
                    { backgroundColor: colors.surface2, opacity: pressed ? 0.7 : 1 },
                  ]}
                >
                  <Text style={[typography.button, { color: colors.textSecondary }]}>清空</Text>
                </Pressable>
              ) : null}
              <Pressable
                disabled={activeSelectedUrls.length === 0}
                onPress={handleConfirmPick}
                style={({ pressed }) => [
                  styles.bottomPrimaryBtn,
                  {
                    backgroundColor:
                      activeSelectedUrls.length === 0
                        ? colors.surface2
                        : pressed
                          ? colors.brandPressed
                          : colors.brand,
                  },
                ]}
              >
                <Text
                  style={[
                    typography.button,
                    {
                      color: activeSelectedUrls.length === 0 ? colors.textTertiary : '#FFFFFF',
                    },
                  ]}
                >
                  添加{activeSelectedUrls.length > 0 ? ` (${activeSelectedUrls.length})` : ''}
                </Text>
              </Pressable>
            </>
          )}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  listContent: {
    paddingTop: spacing.xs,
  },
  emptyListContent: {
    flexGrow: 1,
  },
  columnWrapper: {
    gap: GRID_GAP,
    marginBottom: GRID_GAP,
  },
  noticeBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.md,
  },
  noticeIcon: {
    marginTop: 1,
  },
  summaryBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingVertical: spacing.sm,
  },
  clearBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 4,
    paddingHorizontal: 6,
  },
  tile: {
    borderRadius: radius.md,
    borderCurve: 'continuous',
    overflow: 'hidden',
    position: 'relative',
  },
  tileImage: {
    width: '100%',
    height: '100%',
  },
  centerOverlay: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  excludedOverlay: {
    backgroundColor: 'rgba(0, 0, 0, 0.36)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  excludedPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(0, 0, 0, 0.72)',
  },
  excludedPillText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '600',
  },
  selectionBadge: {
    position: 'absolute',
    top: 6,
    right: 6,
    minWidth: 22,
    height: 22,
    borderRadius: 11,
    paddingHorizontal: 5,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
  },
  selectionBadgeText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
  },
  unselectedBadge: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: 'rgba(0, 0, 0, 0.28)',
    borderWidth: 1.5,
    borderColor: 'rgba(255, 255, 255, 0.85)',
  },
  loadingWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 64,
  },
  footerWrap: {
    paddingTop: spacing.lg,
    paddingBottom: spacing.md,
    gap: spacing.md,
  },
  bottomBar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  bottomGhostBtn: {
    height: 38,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bottomPrimaryBtn: {
    height: 38,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
