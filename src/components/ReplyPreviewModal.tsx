import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from '@/utils/haptics';
import { Image } from 'expo-image';
import React, { useEffect, useRef } from 'react';
import { Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { Reply, ReplyPreviewData } from '@/api';
import { ProBadge } from '@/components/ProBadge';
import { RichContent } from '@/components/RichContent';
import { openImageViewer } from '@/components/rich-content/imageViewerSession';
import type { OpenImageViewerParams } from '@/components/rich-content/types';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing } from '@/theme/tokens';
import { formatRelativeTime } from '@/utils/format';

export interface ReplyPreviewModalProps {
  visible: boolean;
  reply?: Reply;
  preview?: ReplyPreviewData;
  isOp?: boolean;
  targetPage?: number;
  fallbackFloor?: number;
  onClose: () => void;
  onJumpToReply?: (replyId: number, page?: number, floor?: number) => void;
}

/**
 * Style `b`（角标 + 悬浮预览）移动端预览弹层卡片（对应 V2EX `.reply-card`）：
 * 点击角标后弹出原回复详情，并支持一键跳转到原楼层。
 */
export function ReplyPreviewModal({
  visible,
  reply,
  preview,
  isOp = false,
  targetPage,
  fallbackFloor,
  onClose,
  onJumpToReply,
}: ReplyPreviewModalProps) {
  const { colors, typography } = useAppTheme();
  const insets = useSafeAreaInsets();
  const pendingImageViewerRef = useRef<OpenImageViewerParams | null>(null);

  useEffect(() => {
    if (visible) {
      pendingImageViewerRef.current = null;
    }
  }, [visible]);

  useEffect(() => {
    return () => {
      pendingImageViewerRef.current = null;
    };
  }, []);

  const handleOpenImageGallery = (params: OpenImageViewerParams) => {
    if (Platform.OS === 'ios') {
      if (pendingImageViewerRef.current) return;
      pendingImageViewerRef.current = params;
      onClose();
      return;
    }
    onClose();
    openImageViewer(params);
  };

  const handleModalDismiss = () => {
    const target = pendingImageViewerRef.current;
    if (!target) return;
    pendingImageViewerRef.current = null;
    openImageViewer(target);
  };

  const targetId = reply?.id ?? preview?.id;
  const username = reply?.member.username ?? preview?.username ?? '未知用户';
  const avatar = reply?.member.avatar ?? preview?.avatar;
  const floor = reply?.floor ?? preview?.floor ?? fallbackFloor;
  const timeText = reply
    ? formatRelativeTime(reply.created) || reply.createdText || ''
    : preview?.createdText || '';
  const content = reply?.content ?? preview?.content ?? '';
  const contentRendered = reply?.contentRendered ?? preview?.contentRendered;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
      onDismiss={handleModalDismiss}
      statusBarTranslucent
    >
      <Pressable
        style={[
          styles.backdrop,
          {
            paddingTop: insets.top + spacing.lg,
            paddingBottom: insets.bottom + spacing.lg,
          },
        ]}
        onPress={onClose}
      >
        <Pressable
          onPress={(e) => e.stopPropagation()}
          style={[
            styles.card,
            {
              backgroundColor: colors.card,
              borderColor: colors.divider,
            },
          ]}
        >
          <View style={[styles.header, { borderBottomColor: colors.divider }]}>
            {avatar ? (
              <Image
                source={{ uri: avatar }}
                style={[styles.avatar, { backgroundColor: colors.surface2 }]}
                contentFit="cover"
                transition={100}
              />
            ) : (
              <View
                style={[
                  styles.avatar,
                  styles.avatarPlaceholder,
                  { backgroundColor: colors.surface2 },
                ]}
              >
                <Ionicons name="person" size={12} color={colors.textSecondary} />
              </View>
            )}

            <Text
              style={[typography.username, { color: colors.textPrimary, flexShrink: 1 }]}
              numberOfLines={1}
              allowFontScaling={false}
            >
              {username}
            </Text>

            {isOp ? (
              <View style={[styles.opBadge, { backgroundColor: colors.brand }]}>
                <Text style={styles.opText} allowFontScaling={false}>
                  OP
                </Text>
              </View>
            ) : null}

            {reply?.member.isPro ? <ProBadge tier={reply.member.proTier} /> : null}

            {timeText ? (
              <Text
                style={[typography.metadata, { color: colors.textSecondary }]}
                numberOfLines={1}
                allowFontScaling={false}
              >
                {timeText}
              </Text>
            ) : null}

            <View style={styles.spacer} />

            {floor ? (
              <Text
                style={[typography.metadata, { color: colors.textTertiary }]}
                allowFontScaling={false}
              >
                #{floor}
              </Text>
            ) : null}

            <Pressable
              hitSlop={10}
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="关闭预览"
              style={({ pressed }) => [styles.closeBtn, pressed && { opacity: 0.65 }]}
            >
              <Ionicons name="close" size={18} color={colors.textSecondary} />
            </Pressable>
          </View>

          <ScrollView
            style={styles.bodyScroll}
            contentContainerStyle={styles.bodyContent}
            showsVerticalScrollIndicator
          >
            {content || contentRendered ? (
              <RichContent
                preferImgurPreviews
                linkPreviewContext="reply"
                content={content}
                contentRendered={contentRendered}
                onOpenImageGallery={handleOpenImageGallery}
              />
            ) : (
              <Text style={[typography.body, { color: colors.textSecondary }]}>
                {targetPage ? `该回复位于第 ${targetPage} 页，点击下方按钮可查看` : '暂无预览内容'}
              </Text>
            )}
          </ScrollView>

          {targetId && onJumpToReply ? (
            <View style={[styles.footer, { borderTopColor: colors.divider }]}>
              <Pressable
                onPress={() => {
                  void Haptics.selectionAsync();
                  onClose();
                  onJumpToReply(targetId, targetPage, floor);
                }}
                accessibilityRole="button"
                accessibilityLabel={floor ? `跳转到第 ${floor} 楼` : '跳转到原回复'}
                style={({ pressed }) => [
                  styles.jumpBtn,
                  {
                    backgroundColor: `${colors.brand}14`,
                    opacity: pressed ? 0.72 : 1,
                  },
                ]}
              >
                <Ionicons name="return-up-back-outline" size={15} color={colors.brand} />
                <Text style={[styles.jumpText, { color: colors.brand }]} allowFontScaling={false}>
                  {floor
                    ? targetPage
                      ? `跳转到第 ${targetPage} 页 #${floor}`
                      : `跳转到 #${floor}`
                    : '跳转到原回复'}
                </Text>
              </Pressable>
            </View>
          ) : null}
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.42)',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
  },
  card: {
    width: '100%',
    maxWidth: 400,
    borderRadius: radius.card,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.18,
    shadowRadius: 20,
    elevation: 10,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  avatar: {
    width: 24,
    height: 24,
    borderRadius: 12,
  },
  avatarPlaceholder: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  opBadge: {
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: radius.soft,
  },
  opText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '700',
  },
  spacer: {
    flex: 1,
  },
  closeBtn: {
    padding: 2,
    marginLeft: 4,
  },
  bodyScroll: {
    maxHeight: 260,
  },
  bodyContent: {
    padding: spacing.md,
  },
  footer: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    alignItems: 'flex-end',
  },
  jumpBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radius.pill,
  },
  jumpText: {
    fontSize: 13,
    fontWeight: '600',
  },
});
