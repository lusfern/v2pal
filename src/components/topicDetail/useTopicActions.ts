import * as Clipboard from 'expo-clipboard';
import * as Haptics from '@/utils/haptics';
import { router } from 'expo-router';
import { useCallback, useMemo } from 'react';
import { Alert, Platform, Share } from 'react-native';

import {
  useBoostTopic,
  useFadeTopic,
  useStickyTopic,
  useThankReply,
  useThankTopic,
  useToggleFavoriteTopic,
  type Reply,
  type TopicActionState,
  type TopicDetail,
} from '@/api';
import type { TopicMenu } from '@/hooks/useTopicMenu';
import { useAuth } from '@/store/AuthProvider';
import { useModeration } from '@/store/ModerationProvider';
import { useAppTheme } from '@/theme/ThemeProvider';
import { getErrorMessage } from '@/utils/errors';
import { openExternalUrl } from '@/utils/externalLink';
import {
  promptSubmitModerationReport,
  showReportReasonSheet,
} from '@/utils/moderationActions';
import { toastError, toastSuccess } from '@/utils/toast';
import type { ReplyMoreActionId } from './replyMoreMenuUtils';

async function shareTopicLink(title: string | undefined, topicUrl: string): Promise<void> {
  try {
    await Share.share(
      Platform.OS === 'ios'
        ? { message: title, url: topicUrl }
        : { title, message: title ? `${title}\n${topicUrl}` : topicUrl },
    );
  } catch {
    toastError('分享失败', '请稍后重试');
  }
}

async function copyTopicLink(topicUrl: string, brandColor: string): Promise<void> {
  try {
    await Clipboard.setStringAsync(topicUrl);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    toastSuccess('已复制链接', {
      iosIcon: 'doc.on.doc.fill',
      iosIconColor: brandColor,
    });
  } catch {
    toastError('复制失败', '请稍后重试');
  }
}

interface UseTopicActionsOptions {
  topicId: number;
  topic?: TopicDetail;
  actionState?: TopicActionState;
  supplementsCount: number;
  isSelfAuthor: boolean;
  canBoostTopic: boolean;
  canStickyTopic: boolean;
  isCollected: boolean;
  isTopicThanked: boolean;
  thankedReplySet: ReadonlySet<number>;
  onLeaveTopic: () => void;
  onOpenLottery?: () => void;
}

export function useTopicActions({
  topicId,
  topic,
  actionState,
  supplementsCount,
  isSelfAuthor,
  canBoostTopic,
  canStickyTopic,
  isCollected,
  isTopicThanked,
  thankedReplySet,
  onLeaveTopic,
  onOpenLottery,
}: UseTopicActionsOptions) {
  const { colors } = useAppTheme();
  const { hasWebSession } = useAuth();
  const { blockUser, hideTopic, hideReply } = useModeration();

  const toggleFavoriteMutation = useToggleFavoriteTopic(topicId);
  const thankTopicMutation = useThankTopic(topicId);
  const thankReplyMutation = useThankReply(topicId);
  const boostTopicMutation = useBoostTopic(topicId);
  const fadeTopicMutation = useFadeTopic(topicId);
  const stickyTopicMutation = useStickyTopic(topicId);

  const promptWebLoginForAction = useCallback((actionLabel: string) => {
    Alert.alert('需要网页登录', `${actionLabel}需要使用 V2EX 网页登录，是否立即前往登录？`, [
      { text: '取消', style: 'cancel' },
      {
        text: '去登录',
        onPress: () => router.push({ pathname: '/web-signin', params: { mode: 'web' } }),
      },
    ]);
  }, []);

  const appendTopicTitle = topic?.title ?? '';
  const appendSupplementCount = String(supplementsCount);
  const appendCanAppendParam =
    typeof actionState?.canAppend === 'boolean' ? (actionState.canAppend ? '1' : '0') : '';

  const handleOpenAppendTopic = useCallback(() => {
    if (!hasWebSession) {
      promptWebLoginForAction('添加附言');
      return;
    }
    router.push({
      pathname: '/append-topic',
      params: {
        topicId: String(topicId),
        title: appendTopicTitle,
        supplementCount: appendSupplementCount,
        canAppend: appendCanAppendParam,
      },
    });
  }, [
    appendCanAppendParam,
    appendSupplementCount,
    appendTopicTitle,
    hasWebSession,
    promptWebLoginForAction,
    topicId,
  ]);

  const handleBoostTopic = useCallback(() => {
    if (boostTopicMutation.isPending) return;
    if (!hasWebSession) {
      promptWebLoginForAction('放到首页');
      return;
    }
    Alert.alert('放到首页', '确定放到首页吗？消耗铜币 100。', [
      { text: '取消', style: 'cancel' },
      {
        text: '确定放到首页',
        onPress: async () => {
          const currentOnce = actionState?.once;
          try {
            const result = await boostTopicMutation.mutateAsync(currentOnce);
            void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
            toastSuccess('已放到首页', {
              message: result.message,
              iosIcon: 'arrow.up.circle.fill',
              iosIconColor: colors.brand,
            });
          } catch (err) {
            toastError('放到首页失败', getErrorMessage(err));
          }
        },
      },
    ]);
  }, [
    actionState?.once,
    boostTopicMutation,
    colors.brand,
    hasWebSession,
    promptWebLoginForAction,
  ]);

  const handleFadeTopic = useCallback(() => {
    if (fadeTopicMutation.isPending) return;
    if (!hasWebSession) {
      promptWebLoginForAction('下沉主题');
      return;
    }
    Alert.alert('下沉 10 天', '确定将此主题下沉 10 天吗？下沉后主题将不再出现在首页最新列表。', [
      { text: '取消', style: 'cancel' },
      {
        text: '确定下沉',
        onPress: async () => {
          const currentOnce = actionState?.once;
          try {
            const result = await fadeTopicMutation.mutateAsync(currentOnce);
            void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
            toastSuccess('已下沉 10 天', {
              message: result.message,
              iosIcon: 'arrow.down.circle.fill',
              iosIconColor: colors.brand,
            });
          } catch (err) {
            toastError('下沉失败', getErrorMessage(err));
          }
        },
      },
    ]);
  }, [
    actionState?.once,
    colors.brand,
    fadeTopicMutation,
    hasWebSession,
    promptWebLoginForAction,
  ]);

  const handleStickyTopic = useCallback(() => {
    if (stickyTopicMutation.isPending) return;
    if (!hasWebSession) {
      promptWebLoginForAction('置顶主题');
      return;
    }
    Alert.alert('置顶 1 小时', '是否要置顶 1 小时？消耗 1000 铜币。', [
      { text: '取消', style: 'cancel' },
      {
        text: '确定置顶',
        onPress: async () => {
          const currentOnce = actionState?.once;
          try {
            const result = await stickyTopicMutation.mutateAsync(currentOnce);
            void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
            toastSuccess('已置顶 1 小时', {
              message: result.message,
              iosIcon: 'pin.fill',
              iosIconColor: colors.brand,
            });
          } catch (err) {
            toastError('置顶失败', getErrorMessage(err));
          }
        },
      },
    ]);
  }, [
    actionState?.once,
    colors.brand,
    hasWebSession,
    promptWebLoginForAction,
    stickyTopicMutation,
  ]);

  const topicMenu = useMemo<TopicMenu>(() => {
    const topicUrl = `https://www.v2ex.com/t/${topicId}`;
    const authorName = topic?.member?.username;

    const options: TopicMenu['options'] = [
      {
        label: '分享',
        icon: 'square.and.arrow.up',
        onPress: async () => {
          const title = topic?.title?.trim() || undefined;
          await shareTopicLink(title, topicUrl);
        },
      },
      {
        label: '复制链接',
        icon: 'link',
        onPress: async () => {
          await copyTopicLink(topicUrl, colors.brand);
        },
      },
      {
        label: '在浏览器中打开',
        icon: 'safari',
        onPress: () => {
          void openExternalUrl(topicUrl);
        },
      },
      {
        label: '举报此主题',
        icon: 'exclamationmark.bubble',
        onPress: () => {
          showReportReasonSheet('主题', (reason) => {
            void hideTopic(topicId, topic?.title);
            onLeaveTopic();
            promptSubmitModerationReport({
              targetType: 'topic',
              targetId: `#${topicId}`,
              targetTitle: topic?.title,
              authorUsername: authorName,
              v2exUrl: topicUrl,
              reason,
            });
          });
        },
      },
      {
        label: '隐藏此主题',
        icon: 'eye.slash',
        onPress: () => {
          void hideTopic(topicId, topic?.title);
          toastSuccess('已隐藏该主题', {
            iosIcon: 'eye.slash.fill',
            iosIconColor: colors.brand,
          });
          onLeaveTopic();
        },
      },
    ];

    const secondaryOptions: TopicMenu['options'] = [];

    if (isSelfAuthor) {
      if (onOpenLottery) {
        secondaryOptions.push({
          label: '开奖',
          icon: 'gift',
          onPress: onOpenLottery,
        });
      }
      if (canStickyTopic) {
        secondaryOptions.push({
          label: '置顶 1 小时',
          icon: 'pin',
          onPress: handleStickyTopic,
        });
      }
      if (canBoostTopic) {
        secondaryOptions.push({
          label: '放到首页',
          icon: 'arrow.up.to.line',
          onPress: handleBoostTopic,
        });
      }
      secondaryOptions.push({
        label: '下沉 10 天',
        icon: 'arrow.down.to.line',
        onPress: handleFadeTopic,
      });
    } else if (authorName) {
      options.push({
        label: `屏蔽作者 @${authorName}`,
        icon: 'hand.raised',
        destructive: true,
        onPress: () => {
          Alert.alert(
            `屏蔽 @${authorName}`,
            '屏蔽后将立即隐藏该用户的全部主题与回复，你可随时在「设置 → 屏蔽管理」中取消屏蔽。',
            [
              { text: '取消', style: 'cancel' },
              {
                text: '确认屏蔽',
                style: 'destructive',
                onPress: () => {
                  void blockUser(authorName, { memberId: topic?.member?.id });
                  toastSuccess(`已屏蔽 @${authorName}`, {
                    iosIcon: 'hand.raised.fill',
                    iosIconColor: colors.brand,
                  });
                  onLeaveTopic();
                },
              },
            ],
          );
        },
      });
    }

    return {
      title: topic?.title ? `主题 #${topicId}` : '更多操作',
      options,
      secondaryOptions: secondaryOptions.length > 0 ? secondaryOptions : undefined,
    };
  }, [
    blockUser,
    canBoostTopic,
    canStickyTopic,
    colors.brand,
    handleBoostTopic,
    handleFadeTopic,
    handleStickyTopic,
    hideTopic,
    isSelfAuthor,
    onLeaveTopic,
    onOpenLottery,
    topic?.member?.id,
    topic?.member?.username,
    topic?.title,
    topicId,
  ]);

  const handleReplyMoreAction = useCallback(
    (reply: Reply, action: ReplyMoreActionId) => {
      const authorName = reply.member.username;

      if (action === 'report') {
        showReportReasonSheet('回复', (reason) => {
          void hideReply(reply.id);
          promptSubmitModerationReport({
            targetType: 'reply',
            targetId: `#${reply.id}（主题 #${topicId}）`,
            targetTitle: topic?.title,
            authorUsername: authorName,
            v2exUrl: `https://www.v2ex.com/t/${topicId}#r_${reply.id}`,
            reason,
          });
        });
        return;
      }

      Alert.alert(
        `屏蔽 @${authorName}`,
        '屏蔽后将立即隐藏该用户的全部主题与回复，你可随时在「设置 → 屏蔽管理」中取消屏蔽。',
        [
          { text: '取消', style: 'cancel' },
          {
            text: '确认屏蔽',
            style: 'destructive',
            onPress: () => {
              void blockUser(authorName, { memberId: reply.member.id });
              toastSuccess(`已屏蔽 @${authorName}`, {
                iosIcon: 'hand.raised.fill',
                iosIconColor: colors.brand,
              });
            },
          },
        ],
      );
    },
    [blockUser, colors.brand, hideReply, topic?.title, topicId],
  );

  const handleToggleFavorite = async () => {
    if (!hasWebSession) {
      promptWebLoginForAction('收藏主题');
      return;
    }
    const nextCollected = !isCollected;
    const currentCollected = isCollected;
    const currentOnce = actionState?.once;
    const successTitle = nextCollected ? '已收藏主题' : '已取消收藏';
    const successIcon = nextCollected ? 'bookmark.fill' : 'bookmark.slash';
    const failTitle = nextCollected ? '收藏失败' : '取消收藏失败';
    void Haptics.selectionAsync();
    try {
      await toggleFavoriteMutation.mutateAsync({
        currentlyCollected: currentCollected,
        once: currentOnce,
      });
      toastSuccess(successTitle, {
        iosIcon: successIcon,
        iosIconColor: colors.brand,
      });
    } catch (err) {
      toastError(failTitle, getErrorMessage(err));
    }
  };

  const handleThankTopic = () => {
    if (isTopicThanked) return;
    if (!hasWebSession) {
      promptWebLoginForAction('感谢主题');
      return;
    }
    Alert.alert('感谢主题作者', '确定使用 10 铜币感谢主题作者吗？', [
      { text: '取消', style: 'cancel' },
      {
        text: '确认感谢',
        onPress: async () => {
          const currentOnce = actionState?.once;
          try {
            await thankTopicMutation.mutateAsync(currentOnce);
            toastSuccess('已感谢主题作者', {
              iosIcon: 'heart.fill',
              iosIconColor: colors.brand,
            });
          } catch (err) {
            toastError('感谢失败', getErrorMessage(err));
          }
        },
      },
    ]);
  };

  const handleThankReply = useCallback(
    (reply: Reply) => {
      if (Boolean(reply.thanked) || thankedReplySet.has(reply.id)) return;
      if (!hasWebSession) {
        promptWebLoginForAction('感谢回复');
        return;
      }
      const currentThanks = Math.max(reply.thanks ?? 0, actionState?.replyThanksMap?.[reply.id] ?? 0);
      Alert.alert('感谢回复', `确定使用 10 铜币感谢 ${reply.member.username} 的这条回复吗？`, [
        { text: '取消', style: 'cancel' },
        {
          text: '确认感谢',
          onPress: async () => {
            const currentOnce = actionState?.once;
            try {
              await thankReplyMutation.mutateAsync({
                replyId: reply.id,
                once: currentOnce,
                currentThanks,
              });
              toastSuccess('感谢已发送', {
                iosIcon: 'heart.fill',
                iosIconColor: colors.brand,
              });
            } catch (err) {
              toastError('感谢失败', getErrorMessage(err));
            }
          },
        },
      ]);
    },
    [
      actionState?.once,
      actionState?.replyThanksMap,
      colors.brand,
      hasWebSession,
      promptWebLoginForAction,
      thankReplyMutation,
      thankedReplySet,
    ],
  );

  const handleOpenMember = useCallback((username?: string) => {
    if (!username) return;
    void Haptics.selectionAsync();
    router.push({ pathname: '/member/[username]', params: { username } });
  }, []);

  return {
    isTogglingFavorite: toggleFavoriteMutation.isPending,
    isThankingTopic: thankTopicMutation.isPending,
    isBoostingTopic: boostTopicMutation.isPending,
    isFadingTopic: fadeTopicMutation.isPending,
    isStickingTopic: stickyTopicMutation.isPending,
    promptWebLoginForAction,
    handleOpenAppendTopic,
    handleBoostTopic,
    handleFadeTopic,
    handleStickyTopic,
    handleReplyMoreAction,
    handleToggleFavorite,
    handleThankTopic,
    handleThankReply,
    handleOpenMember,
    topicMenu,
  };
}
