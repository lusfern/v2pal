import Ionicons from '@react-native-vector-icons/ionicons';
import { LegendList, type LegendListRef } from '@legendapp/list/react-native';
import { GlassContainer, GlassView, isLiquidGlassAvailable } from 'expo-glass-effect';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { router, Stack } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Keyboard,
  Platform,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Animated, { useAnimatedKeyboard, useAnimatedStyle } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  ENABLE_IMAGE_UPLOAD,
  useCreateReply,
  useThankReply,
  useThankTopic,
  useToggleFavoriteTopic,
  useTopicActionState,
  useTopicDetail,
  useTopicReplies,
  type Reply,
} from '@/api';
import { Base64EncodeModal } from '@/components/Base64EncodeModal';
import { EmptyState } from '@/components/EmptyState';
import { HeaderToolbar, ToolbarActionButton } from '@/components/HeaderToolbar';
import { ListFooter } from '@/components/ListFooter';
import { ProBadge } from '@/components/ProBadge';
import { ReplyItem } from '@/components/ReplyItem';
import { RichContent } from '@/components/RichContent';
import { SafeScreen } from '@/components/SafeScreen';
import { UploadedImageStrip } from '@/components/UploadedImageStrip';
import { useDuo } from '@/hooks/useDuo';
import {
  formatUploadedImageSnippet,
  insertImageAtSelection,
  removeUploadedImageFromContent,
  type TextSelection,
  type UploadedImageItem,
  useImgurImageUpload,
} from '@/hooks/useImgurImageUpload';
import { useAuth } from '@/store/AuthProvider';
import { useBrowsingHistory } from '@/store/BrowsingHistoryProvider';
import { useModeration } from '@/store/ModerationProvider';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing } from '@/theme/tokens';
import { openExternalUrl } from '@/utils/externalLink';
import { formatRelativeTime } from '@/utils/format';
import {
  promptEulaConsent,
  promptSubmitModerationReport,
  showActionMenu,
  showReportReasonSheet,
} from '@/utils/moderationActions';
import { toastError, toastSuccess } from '@/utils/toast';
import { buildReplyQuotesMap, type QuotedReply } from '@/utils/replyQuotes';

export interface TopicDetailContentProps {
  topicId: number;
  /** Render inside the right pane of iPhone Duo split view (no Stack.Screen / outer SafeScreen). */
  embedded?: boolean;
  /** Optional back handler when drilled down inside an embedded split pane (e.g. Nodes -> Node -> Topic). */
  onEmbeddedBack?: () => void;
  embeddedBackLabel?: string;
}

export function TopicDetailContent({
  topicId,
  embedded = false,
  onEmbeddedBack,
  embeddedBackLabel,
}: TopicDetailContentProps) {
  const { colors, typography, replyQuoteMode, setReplyQuoteMode } = useAppTheme();
  const { hasWebSession, webSession } = useAuth();
  const { recordTopicView } = useBrowsingHistory();
  const {
    eulaAccepted,
    acceptEula,
    isTopicHidden,
    isUserBlocked,
    isReplyHidden,
    blockUser,
    hideTopic,
    hideReply,
  } = useModeration();
  const { isDuo } = useDuo();
  const insets = useSafeAreaInsets();

  const handleLeaveTopic = useCallback(() => {
    if (embedded) {
      onEmbeddedBack?.();
      return;
    }
    if (router.canGoBack()) {
      router.back();
    }
  }, [embedded, onEmbeddedBack]);
  const useLiquidGlass = Platform.OS === 'ios' && isLiquidGlassAvailable();
  const glassColorScheme = colors.isDark ? 'dark' : 'light';

  const [prevTopicId, setPrevTopicId] = useState(topicId);
  const [replyText, setReplyText] = useState('');
  const [replyImages, setReplyImages] = useState<UploadedImageItem[]>([]);
  const [composerOpen, setComposerOpen] = useState(false);
  const [encodeModalOpen, setEncodeModalOpen] = useState(false);
  const [highlightedReplyId, setHighlightedReplyId] = useState<number | null>(null);
  const [justPostedReplies, setJustPostedReplies] = useState<Reply[]>([]);
  const [justPostedBanner, setJustPostedBanner] = useState<{
    replyId: number;
    floor?: number;
  } | null>(null);

  if (prevTopicId !== topicId) {
    setPrevTopicId(topicId);
    setReplyText('');
    setReplyImages([]);
    setComposerOpen(false);
    setHighlightedReplyId(null);
    setJustPostedReplies([]);
    setJustPostedBanner(null);
  }
  const inputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const listRef = useRef<LegendListRef>(null);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bannerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingScrollReplyIdRef = useRef<number | null>(null);
  const submittingReplyRef = useRef(false);
  const recordedTopicIdRef = useRef<number | null>(null);
  const replySelectionRef = useRef<TextSelection | null>(null);

  const handleReplyImageUploaded = useCallback((image: UploadedImageItem) => {
    const snippet = formatUploadedImageSnippet(image.url, 'default');
    setReplyText((prev) => {
      const { nextText, nextCursor } = insertImageAtSelection(
        prev,
        replySelectionRef.current,
        snippet,
      );
      replySelectionRef.current = { start: nextCursor, end: nextCursor };
      return nextText;
    });
    setReplyImages((prev) => [...prev, image]);
    setTimeout(() => inputRef.current?.focus(), 60);
  }, []);

  const handleRemoveReplyImage = useCallback(
    (id: string) => {
      const target = replyImages.find((item) => item.id === id);
      if (target) {
        setReplyText((text) => removeUploadedImageFromContent(text, target.url));
      }
      setReplyImages((prev) => prev.filter((item) => item.id !== id));
    },
    [replyImages],
  );

  const visibleReplyImages = useMemo(
    () => replyImages.filter((item) => replyText.includes(item.url)),
    [replyImages, replyText],
  );

  const hasReplyPayload = Boolean(replyText.trim());

  const { isUploading: isUploadingImage, pickAndUpload: pickAndUploadImage } = useImgurImageUpload({
    onUploaded: handleReplyImageUploaded,
  });

  useEffect(() => {
    pendingScrollReplyIdRef.current = null;
    if (highlightTimerRef.current) {
      clearTimeout(highlightTimerRef.current);
      highlightTimerRef.current = null;
    }
    if (bannerTimerRef.current) {
      clearTimeout(bannerTimerRef.current);
      bannerTimerRef.current = null;
    }
    listRef.current?.scrollToOffset({ offset: 0, animated: false });
  }, [topicId]);

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current) {
        clearTimeout(highlightTimerRef.current);
      }
      if (bannerTimerRef.current) {
        clearTimeout(bannerTimerRef.current);
      }
    };
  }, []);

  const keyboard = useAnimatedKeyboard();
  const bottomSafeInset = Math.max(insets.bottom, spacing.sm);
  const composerAnimatedStyle = useAnimatedStyle(() => {
    const kbHeight = keyboard.height.value;
    const extraGap = Math.min(1, kbHeight / 24) * spacing.md;
    return {
      paddingBottom: Math.max(bottomSafeInset, kbHeight + extraGap),
    };
  }, [bottomSafeInset]);

  const {
    data: topic,
    isLoading: isLoadingTopic,
    error: topicError,
    refetch: refetchTopic,
  } = useTopicDetail(topicId);

  const {
    data: repliesData,
    isLoading: isLoadingReplies,
    isRefetching: isRefetchingReplies,
    isFetchingNextPage,
    hasNextPage,
    error: repliesError,
    refetch: refetchReplies,
    fetchNextPage,
  } = useTopicReplies(topicId);

  const createReplyMutation = useCreateReply(topicId);
  const { data: actionState, refetch: refetchActionState } = useTopicActionState(topicId);
  const toggleFavoriteMutation = useToggleFavoriteTopic(topicId);
  const thankTopicMutation = useThankTopic(topicId);
  const thankReplyMutation = useThankReply(topicId);

  const isHiddenTopic = topicId > 0 && isTopicHidden(topicId);
  const isAuthorBlocked = Boolean(
    (topic?.member?.username || topic?.member?.id) &&
    isUserBlocked(topic?.member?.username, topic?.member?.id),
  );
  const isTopicModerated = isHiddenTopic || isAuthorBlocked;

  useEffect(() => {
    if (!topic || topic.id !== topicId || isTopicModerated) return;
    if (recordedTopicIdRef.current === topic.id) return;
    recordedTopicIdRef.current = topic.id;
    recordTopicView(topic);
  }, [topic, topicId, isTopicModerated, recordTopicView]);

  const isCollected = Boolean(actionState?.isCollected);
  const isTopicThanked = Boolean(actionState?.isThanked);
  const thankedReplySet = useMemo(
    () => new Set(actionState?.thankedReplyIds ?? []),
    [actionState?.thankedReplyIds],
  );

  const replies = useMemo<Reply[]>(() => {
    const raw = repliesData?.pages.flatMap((p) => p.items) ?? [];
    const seen = new Set<number>();
    const deduped: Reply[] = [];
    for (const item of raw) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      deduped.push(item.floor !== undefined ? item : { ...item, floor: deduped.length + 1 });
    }
    return deduped.filter(
      (item) => !isReplyHidden(item.id) && !isUserBlocked(item.member.username, item.member.id),
    );
  }, [repliesData, isReplyHidden, isUserBlocked]);

  const loadedReplyIdSet = useMemo(() => {
    const ids = new Set<number>();
    for (const page of repliesData?.pages ?? []) {
      for (const item of page.items) {
        ids.add(item.id);
      }
    }
    return ids;
  }, [repliesData]);

  const visibleJustPostedReplies = useMemo(
    () =>
      justPostedReplies.filter((item) => !loadedReplyIdSet.has(item.id) && !isReplyHidden(item.id)),
    [justPostedReplies, loadedReplyIdSet, isReplyHidden],
  );

  const quotedRepliesMap = useMemo(
    () => (replyQuoteMode ? buildReplyQuotesMap(replies, topic?.member?.username) : null),
    [replyQuoteMode, replies, topic?.member?.username],
  );

  const listExtraData = useMemo(
    () => ({
      actionState,
      replyQuoteMode,
      highlightedReplyId,
      quotedRepliesMap,
      visibleJustPostedReplies,
    }),
    [actionState, replyQuoteMode, highlightedReplyId, quotedRepliesMap, visibleJustPostedReplies],
  );

  const triggerReplyHighlight = useCallback((replyId: number, durationMs = 1800) => {
    setHighlightedReplyId(replyId);
    if (highlightTimerRef.current) {
      clearTimeout(highlightTimerRef.current);
    }
    highlightTimerRef.current = setTimeout(() => {
      setHighlightedReplyId((curr) => (curr === replyId ? null : curr));
    }, durationMs);
  }, []);

  const dismissJustPostedBanner = useCallback(() => {
    if (bannerTimerRef.current) {
      clearTimeout(bannerTimerRef.current);
      bannerTimerRef.current = null;
    }
    setJustPostedBanner(null);
  }, []);

  const handleViewJustPostedReply = useCallback(
    (replyId: number) => {
      void Haptics.selectionAsync();
      dismissJustPostedBanner();
      if (replies.length > 0) {
        try {
          listRef.current?.scrollToIndex({
            index: 0,
            animated: true,
            viewPosition: 0.45,
          });
        } catch {
          listRef.current?.scrollToOffset({ offset: 0, animated: true });
        }
      } else {
        listRef.current?.scrollToOffset({ offset: 0, animated: true });
      }
      triggerReplyHighlight(replyId, 1800);
    },
    [dismissJustPostedBanner, replies.length, triggerReplyHighlight],
  );

  useEffect(() => {
    const targetId = pendingScrollReplyIdRef.current;
    if (!targetId) return;
    const idx = replies.findIndex((item) => item.id === targetId);
    if (idx === -1) return;
    pendingScrollReplyIdRef.current = null;
    const rafId = requestAnimationFrame(() => {
      try {
        listRef.current?.scrollToIndex({
          index: idx,
          animated: true,
          viewPosition: 0.8,
        });
      } catch {
        listRef.current?.scrollToEnd({ animated: true });
      }
    });
    return () => cancelAnimationFrame(rafId);
  }, [replies]);

  const handleToggleQuoteMode = useCallback(() => {
    void Haptics.selectionAsync();
    setReplyQuoteMode(!replyQuoteMode);
  }, [replyQuoteMode, setReplyQuoteMode]);

  const handlePressQuotedReply = useCallback(
    (quoted: QuotedReply) => {
      listRef.current?.scrollToIndex({
        index: quoted.listIndex,
        animated: true,
        viewPosition: 0.2,
      });
      triggerReplyHighlight(quoted.reply.id, 1400);
    },
    [triggerReplyHighlight],
  );

  const hasBody = Boolean(topic?.content?.trim() || topic?.contentRendered?.trim());

  const promptWebLoginForAction = (actionLabel: string) => {
    Alert.alert('需要网页登录', `${actionLabel}需要使用 V2EX 网页登录，是否立即前往登录？`, [
      { text: '取消', style: 'cancel' },
      {
        text: '去登录',
        onPress: () => router.push({ pathname: '/web-signin', params: { mode: 'web' } }),
      },
    ]);
  };

  const handleOpenComposer = () => {
    if (!hasWebSession) {
      promptWebLoginForAction('发表回复');
      return;
    }
    setComposerOpen(true);
  };

  const handleReplyToUser = (username: string) => {
    if (!hasWebSession) {
      promptWebLoginForAction('发表回复');
      return;
    }
    const mention = `@${username} `;
    setReplyText((prev) => (prev.includes(mention) ? prev : `${prev}${mention}`));
    if (!composerOpen) {
      setComposerOpen(true);
    } else {
      inputRef.current?.focus();
    }
  };

  const submitReplyNow = async (trimmed: string) => {
    if (submittingReplyRef.current || createReplyMutation.isPending) return;
    submittingReplyRef.current = true;
    try {
      const { reply, insertedIntoList } = await createReplyMutation.mutateAsync(trimmed);
      setReplyText('');
      setReplyImages([]);
      replySelectionRef.current = null;
      setComposerOpen(false);
      Keyboard.dismiss();

      if (insertedIntoList) {
        dismissJustPostedBanner();
        pendingScrollReplyIdRef.current = reply.id;
        triggerReplyHighlight(reply.id, 1800);
        toastSuccess('回复已发布', {
          iosIcon: 'bubble.left.fill',
          iosIconColor: colors.brand,
        });
      } else {
        setJustPostedReplies((prev) =>
          prev.some((item) => item.id === reply.id) ? prev : [...prev, reply],
        );
        triggerReplyHighlight(reply.id, 1800);
        setJustPostedBanner({ replyId: reply.id, floor: reply.floor });
        if (bannerTimerRef.current) {
          clearTimeout(bannerTimerRef.current);
        }
        bannerTimerRef.current = setTimeout(() => {
          setJustPostedBanner((curr) => (curr?.replyId === reply.id ? null : curr));
        }, 5000);
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      }
    } catch (err) {
      toastError('回复失败', err instanceof Error ? err.message : '请稍后重试');
    } finally {
      submittingReplyRef.current = false;
    }
  };

  const handleSubmitReply = async () => {
    if (submittingReplyRef.current || createReplyMutation.isPending) return;
    const payload = replyText.trim();
    if (!payload) return;
    if (!hasWebSession) {
      promptWebLoginForAction('发表回复');
      return;
    }

    if (!eulaAccepted) {
      promptEulaConsent(
        () => {
          void acceptEula().then(() => submitReplyNow(payload));
        },
        () => {
          router.push({ pathname: '/legal', params: { tab: 'terms' } });
        },
      );
      return;
    }

    await submitReplyNow(payload);
  };

  const handleTopicMore = () => {
    const authorName = topic?.member?.username;
    const isSelfAuthor = Boolean(
      authorName &&
      webSession?.username &&
      authorName.toLowerCase() === webSession.username.toLowerCase(),
    );

    const options = [
      {
        label: '在浏览器中打开',
        onPress: () => {
          void openExternalUrl(`https://www.v2ex.com/t/${topicId}`);
        },
      },
      {
        label: '举报此主题',
        onPress: () => {
          showReportReasonSheet('主题', (reason) => {
            void hideTopic(topicId, topic?.title);
            handleLeaveTopic();
            promptSubmitModerationReport({
              targetType: 'topic',
              targetId: `#${topicId}`,
              targetTitle: topic?.title,
              authorUsername: authorName,
              v2exUrl: `https://www.v2ex.com/t/${topicId}`,
              reason,
            });
          });
        },
      },
      {
        label: '隐藏此主题',
        onPress: () => {
          void hideTopic(topicId, topic?.title);
          toastSuccess('已隐藏该主题', {
            iosIcon: 'eye.slash.fill',
            iosIconColor: colors.brand,
          });
          handleLeaveTopic();
        },
      },
    ];

    if (authorName && !isSelfAuthor) {
      options.push({
        label: `屏蔽作者 @${authorName}`,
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
                  handleLeaveTopic();
                },
              },
            ],
          );
        },
      } as (typeof options)[number]);
    }

    showActionMenu(topic?.title ? `主题 #${topicId}` : '更多操作', undefined, options);
  };

  const handleReplyMore = (reply: Reply) => {
    const authorName = reply.member.username;
    const isSelfAuthor = Boolean(
      webSession?.username && authorName.toLowerCase() === webSession.username.toLowerCase(),
    );

    const options = [
      {
        label: '举报此回复',
        onPress: () => {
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
        },
      },
    ];

    if (!isSelfAuthor) {
      options.push({
        label: `屏蔽用户 @${authorName}`,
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
      } as (typeof options)[number]);
    }

    showActionMenu(`@${authorName} 的回复`, undefined, options);
  };

  const handleToggleFavorite = async () => {
    if (!hasWebSession) {
      promptWebLoginForAction('收藏主题');
      return;
    }
    const nextCollected = !isCollected;
    void Haptics.selectionAsync();
    try {
      await toggleFavoriteMutation.mutateAsync({
        currentlyCollected: isCollected,
        once: actionState?.once,
      });
      toastSuccess(nextCollected ? '已收藏主题' : '已取消收藏', {
        iosIcon: nextCollected ? 'bookmark.fill' : 'bookmark.slash',
        iosIconColor: colors.brand,
      });
    } catch (err) {
      toastError(
        nextCollected ? '收藏失败' : '取消收藏失败',
        err instanceof Error ? err.message : '请稍后重试',
      );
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
          try {
            await thankTopicMutation.mutateAsync(actionState?.once);
            toastSuccess('已感谢主题作者', {
              iosIcon: 'heart.fill',
              iosIconColor: colors.brand,
            });
          } catch (err) {
            toastError('感谢失败', err instanceof Error ? err.message : '请稍后重试');
          }
        },
      },
    ]);
  };

  const handleThankReply = (reply: Reply) => {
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
          try {
            await thankReplyMutation.mutateAsync({
              replyId: reply.id,
              once: actionState?.once,
              currentThanks,
            });
            toastSuccess('感谢已发送', {
              iosIcon: 'heart.fill',
              iosIconColor: colors.brand,
            });
          } catch (err) {
            toastError('感谢失败', err instanceof Error ? err.message : '请稍后重试');
          }
        },
      },
    ]);
  };

  const handleOpenMember = (username?: string) => {
    if (!username) return;
    void Haptics.selectionAsync();
    router.push({ pathname: '/member/[username]', params: { username } });
  };

  const headerComponent = topic ? (
    <View>
      <View
        style={[
          styles.topicHeader,
          { backgroundColor: colors.card, borderBottomColor: colors.divider },
        ]}
      >
        <View style={styles.authorRow}>
          <Pressable
            disabled={!topic.member?.username}
            onPress={() => handleOpenMember(topic.member?.username)}
            style={({ pressed }) => [styles.authorPressable, pressed && { opacity: 0.65 }]}
          >
            {topic.member?.avatar ? (
              <Image
                source={{ uri: topic.member.avatar }}
                style={[styles.avatar, { backgroundColor: colors.surface2 }]}
                contentFit="cover"
              />
            ) : (
              <View
                style={[
                  styles.avatar,
                  styles.avatarPlaceholder,
                  { backgroundColor: colors.surface2 },
                ]}
              >
                <Ionicons name="person" size={14} color={colors.textSecondary} />
              </View>
            )}

            <View style={styles.authorMeta}>
              <View style={styles.authorNameRow}>
                <Text style={[typography.username, { color: colors.textPrimary }]}>
                  {topic.member?.username ?? '匿名'}
                </Text>
                {topic.member?.isPro ? <ProBadge /> : null}
              </View>
              <Text style={[typography.metadata, { color: colors.textSecondary }]}>
                {formatRelativeTime(topic.created)} • {topic.replies} 条回复
              </Text>
            </View>
          </Pressable>

          {topic.node ? (
            <Pressable
              onPress={() =>
                router.push({
                  pathname: '/node/[name]',
                  params: { name: topic.node!.name },
                })
              }
              style={[styles.nodePill, { backgroundColor: colors.surface2 }]}
            >
              <Text style={[typography.nodePill, { color: colors.textPrimary }]}>
                {topic.node.title || topic.node.name}
              </Text>
            </Pressable>
          ) : null}
        </View>

        <Text
          style={[typography.largeTitle, styles.title, { color: colors.textPrimary }]}
          selectable
        >
          {topic.title}
        </Text>

        {hasBody ? (
          <RichContent content={topic.content} contentRendered={topic.contentRendered} />
        ) : null}

        {topic.supplements && topic.supplements.length > 0 ? (
          <View style={styles.supplementsWrap}>
            {topic.supplements.map((sup, idx) => (
              <View
                key={sup.id ?? idx}
                style={[
                  styles.supplementBox,
                  {
                    backgroundColor: colors.surface2,
                    borderLeftColor: colors.brand,
                  },
                ]}
              >
                <Text style={[typography.metadata, { color: colors.textSecondary }]}>
                  附言 {idx + 1} • {formatRelativeTime(sup.created)}
                </Text>
                <RichContent content={sup.content} contentRendered={sup.content_rendered} />
              </View>
            ))}
          </View>
        ) : null}

        <View style={[styles.repliesDivider, { borderTopColor: colors.divider }]}>
          <Text style={[typography.sectionHeader, { color: colors.textSecondary }]}>
            全部回复 ({topic.replies})
          </Text>
          <Pressable
            hitSlop={10}
            onPress={handleToggleQuoteMode}
            accessibilityRole="button"
            accessibilityLabel={
              replyQuoteMode ? '当前引用模式，点击切换为平铺' : '当前平铺模式，点击切换为引用'
            }
            style={({ pressed }) => [
              styles.replyModeBtn,
              {
                backgroundColor: replyQuoteMode ? `${colors.brand}14` : colors.surface2,
                opacity: pressed ? 0.65 : 1,
              },
            ]}
          >
            <Ionicons
              name={replyQuoteMode ? 'return-down-forward-outline' : 'list-outline'}
              size={14}
              color={replyQuoteMode ? colors.brand : colors.textSecondary}
            />
            <Text
              style={[
                styles.replyModeBtnText,
                { color: replyQuoteMode ? colors.brand : colors.textSecondary },
              ]}
              allowFontScaling={false}
            >
              {replyQuoteMode ? '引用' : '平铺'}
            </Text>
          </Pressable>
        </View>
      </View>

      {visibleJustPostedReplies.length > 0 ? (
        <View style={styles.justPostedSection}>
          <View
            style={[
              styles.justPostedBar,
              {
                backgroundColor: `${colors.brand}10`,
                borderBottomColor: colors.divider,
              },
            ]}
          >
            <Text style={[styles.justPostedBarText, { color: colors.brand }]}>
              刚刚发表 · 位于帖子末尾
            </Text>
            <Pressable
              hitSlop={8}
              onPress={() => {
                void Haptics.selectionAsync();
                setJustPostedReplies([]);
              }}
              accessibilityRole="button"
              accessibilityLabel="收起刚刚发表的回复"
              style={({ pressed }) => [styles.justPostedCollapseBtn, pressed && { opacity: 0.65 }]}
            >
              <Text style={[styles.justPostedCollapseText, { color: colors.textSecondary }]}>
                收起
              </Text>
            </Pressable>
          </View>

          {visibleJustPostedReplies.map((item) => (
            <ReplyItem
              key={`just-posted-${item.id}`}
              reply={item}
              floor={item.floor}
              badgeLabel="刚刚发表"
              isOp={Boolean(
                topic.member?.username && item.member.username === topic.member.username,
              )}
              isHighlighted={highlightedReplyId === item.id}
              onPressMember={handleOpenMember}
              onReplyToUser={handleReplyToUser}
            />
          ))}
        </View>
      ) : null}
    </View>
  ) : null;

  const showInlineBottomBar = !isTopicModerated && (!isDuo || embedded || composerOpen);
  const bannerBottomOffset = showInlineBottomBar ? bottomSafeInset + 58 : bottomSafeInset + 12;
  const justPostedBannerContent = justPostedBanner ? (
    <>
      <Ionicons name="checkmark-circle" size={16} color={colors.brand} />
      <Text style={[styles.justPostedBannerLabel, { color: colors.textPrimary }]} numberOfLines={1}>
        {justPostedBanner.floor ? `回复已发布 · #${justPostedBanner.floor}` : '回复已发布'}
      </Text>
      <Pressable
        hitSlop={8}
        onPress={() => handleViewJustPostedReply(justPostedBanner.replyId)}
        accessibilityRole="button"
        accessibilityLabel="查看刚刚发布的回复"
        style={({ pressed }) => [styles.justPostedBannerViewBtn, pressed && { opacity: 0.65 }]}
      >
        <Text style={[styles.justPostedBannerViewText, { color: colors.brand }]}>查看</Text>
      </Pressable>
      <Pressable
        hitSlop={8}
        onPress={dismissJustPostedBanner}
        accessibilityRole="button"
        accessibilityLabel="关闭提示"
        style={({ pressed }) => [styles.justPostedBannerCloseBtn, pressed && { opacity: 0.65 }]}
      >
        <Ionicons name="close" size={15} color={colors.textSecondary} />
      </Pressable>
    </>
  ) : null;

  const mainBody = (
    <>
      {isTopicModerated ? (
        <EmptyState
          icon="eye-off-outline"
          title={isAuthorBlocked ? '已屏蔽该作者' : '已隐藏该主题'}
          description={
            isAuthorBlocked
              ? '你已屏蔽该主题作者，相关内容已从界面中隐藏。可在「设置 → 屏蔽管理」中取消屏蔽。'
              : '你已隐藏或举报该主题，相关内容已从界面中隐藏。可在「设置 → 屏蔽管理」中恢复显示。'
          }
          actionLabel={embedded && !onEmbeddedBack ? undefined : '返回'}
          onAction={embedded && !onEmbeddedBack ? undefined : handleLeaveTopic}
        />
      ) : isLoadingTopic && !topic ? (
        <EmptyState loading title="正在加载主题..." />
      ) : topicError && !topic ? (
        <EmptyState
          icon="cloud-offline-outline"
          title="加载主题失败"
          description={topicError instanceof Error ? topicError.message : '请稍后重试'}
          actionLabel="重试"
          onAction={() => void refetchTopic()}
        />
      ) : (
        <LegendList
          ref={listRef}
          data={replies}
          extraData={listExtraData}
          keyExtractor={(item) => String(item.id)}
          estimatedItemSize={96}
          recycleItems
          contentInsetAdjustmentBehavior={embedded ? 'never' : 'automatic'}
          keyboardDismissMode="interactive"
          keyboardShouldPersistTaps="handled"
          ListHeaderComponent={headerComponent}
          contentContainerStyle={[
            styles.listContent,
            useLiquidGlass && showInlineBottomBar
              ? { paddingBottom: Math.max(insets.bottom, spacing.md) + 76 }
              : null,
          ]}
          refreshControl={
            <RefreshControl
              refreshing={isRefetchingReplies && !isFetchingNextPage}
              onRefresh={() => {
                void refetchTopic();
                void refetchReplies();
                if (hasWebSession) {
                  void refetchActionState();
                }
              }}
              tintColor={colors.brand}
            />
          }
          renderItem={({ item, index }) => (
            <ReplyItem
              reply={item}
              floor={item.floor ?? index + 1}
              isOp={Boolean(
                topic?.member?.username && item.member.username === topic.member.username,
              )}
              isThanked={Boolean(item.thanked) || thankedReplySet.has(item.id)}
              thanksCount={Math.max(item.thanks ?? 0, actionState?.replyThanksMap?.[item.id] ?? 0)}
              quotedReplies={quotedRepliesMap?.get(item.id)}
              isHighlighted={highlightedReplyId === item.id}
              onPressQuotedReply={handlePressQuotedReply}
              onReplyToUser={handleReplyToUser}
              onThankReply={handleThankReply}
              onPressMember={handleOpenMember}
              onMore={handleReplyMore}
            />
          )}
          onEndReached={() => {
            if (hasNextPage && !isFetchingNextPage) {
              void fetchNextPage();
            }
          }}
          onEndReachedThreshold={0.4}
          ListEmptyComponent={
            isLoadingReplies ? (
              <EmptyState loading title="正在加载回复..." />
            ) : repliesError ? (
              <EmptyState
                icon="cloud-offline-outline"
                title="加载回复失败"
                description={repliesError instanceof Error ? repliesError.message : '请稍后重试'}
                actionLabel="重试"
                onAction={() => void refetchReplies()}
              />
            ) : (
              <EmptyState icon="chatbubble-outline" title="暂无回复" description="来抢占沙发吧" />
            )
          }
          ListFooterComponent={
            <ListFooter
              isLoadingMore={isFetchingNextPage}
              hasMore={Boolean(hasNextPage)}
              hasItems={replies.length > 0}
              endLabel="已加载全部回复"
            />
          }
        />
      )}

      {/* Bottom action / reply bar: shows compact Reply + Favorite + Thank until user taps Reply */}
      {showInlineBottomBar ? (
        useLiquidGlass ? (
          <Animated.View
            pointerEvents="box-none"
            style={[styles.glassComposerOverlay, composerAnimatedStyle]}
          >
            {composerOpen ? (
              <View style={styles.glassComposerStack}>
                {visibleReplyImages.length > 0 ? (
                  <GlassView
                    glassEffectStyle="regular"
                    colorScheme={glassColorScheme}
                    style={styles.glassAttachmentTray}
                  >
                    <UploadedImageStrip
                      images={visibleReplyImages}
                      onRemove={handleRemoveReplyImage}
                      compact
                    />
                  </GlassView>
                ) : null}
                <GlassContainer spacing={8} style={styles.glassComposerRow}>
                  <GlassView
                    glassEffectStyle="regular"
                    isInteractive
                    colorScheme={glassColorScheme}
                    style={styles.glassCircleBtn}
                  >
                    <Pressable
                      hitSlop={8}
                      onPress={() => {
                        setReplyText('');
                        setReplyImages([]);
                        replySelectionRef.current = null;
                        setComposerOpen(false);
                        Keyboard.dismiss();
                      }}
                      accessibilityRole="button"
                      accessibilityLabel="关闭回复框"
                      style={styles.glassCirclePress}
                    >
                      <Ionicons name="close" size={20} color={colors.textSecondary} />
                    </Pressable>
                  </GlassView>

                  <GlassView
                    glassEffectStyle="regular"
                    isInteractive
                    colorScheme={glassColorScheme}
                    style={styles.glassInputPill}
                  >
                    <TextInput
                      ref={inputRef}
                      autoFocus
                      value={replyText}
                      onChangeText={setReplyText}
                      onSelectionChange={(e) => {
                        replySelectionRef.current = e.nativeEvent.selection;
                      }}
                      placeholder="添加回复..."
                      placeholderTextColor={colors.textTertiary}
                      multiline
                      maxLength={2000}
                      style={[styles.glassComposerInput, { color: colors.textPrimary }]}
                    />
                  </GlassView>

                  {ENABLE_IMAGE_UPLOAD ? (
                    <GlassView
                      glassEffectStyle="regular"
                      isInteractive
                      colorScheme={glassColorScheme}
                      style={styles.glassCircleBtn}
                    >
                      <Pressable
                        hitSlop={6}
                        disabled={isUploadingImage}
                        onPress={() => void pickAndUploadImage()}
                        accessibilityRole="button"
                        accessibilityLabel="上传图片"
                        style={styles.glassCirclePress}
                      >
                        {isUploadingImage ? (
                          <ActivityIndicator size="small" color={colors.brand} />
                        ) : (
                          <Ionicons name="image-outline" size={19} color={colors.brand} />
                        )}
                      </Pressable>
                    </GlassView>
                  ) : null}

                  <GlassView
                    glassEffectStyle="regular"
                    isInteractive
                    colorScheme={glassColorScheme}
                    style={styles.glassCircleBtn}
                  >
                    <Pressable
                      hitSlop={6}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        setEncodeModalOpen(true);
                      }}
                      accessibilityRole="button"
                      accessibilityLabel="Base64 编码插入"
                      style={styles.glassCirclePress}
                    >
                      <Ionicons name="lock-closed-outline" size={19} color={colors.brand} />
                    </Pressable>
                  </GlassView>

                  {hasReplyPayload && !createReplyMutation.isPending ? (
                    <Pressable
                      onPress={() => void handleSubmitReply()}
                      accessibilityRole="button"
                      accessibilityLabel="发送回复"
                      style={({ pressed }) => [
                        styles.glassSendActiveBtn,
                        {
                          backgroundColor: pressed ? colors.brandPressed : colors.brand,
                        },
                      ]}
                    >
                      <Ionicons name="arrow-up" size={20} color="#FFFFFF" />
                    </Pressable>
                  ) : (
                    <GlassView
                      glassEffectStyle="regular"
                      colorScheme={glassColorScheme}
                      style={styles.glassCircleBtn}
                    >
                      <View style={styles.glassCirclePress}>
                        {createReplyMutation.isPending ? (
                          <ActivityIndicator size="small" color={colors.brand} />
                        ) : (
                          <Ionicons name="arrow-up" size={20} color={colors.textTertiary} />
                        )}
                      </View>
                    </GlassView>
                  )}
                </GlassContainer>
              </View>
            ) : (
              <GlassContainer spacing={8} style={styles.glassIdleRow}>
                <GlassView
                  glassEffectStyle="regular"
                  isInteractive
                  colorScheme={glassColorScheme}
                  style={styles.glassCircleBtn}
                >
                  <Pressable
                    onPress={() => {
                      void Haptics.selectionAsync();
                      handleOpenComposer();
                    }}
                    accessibilityRole="button"
                    accessibilityLabel="回复"
                    style={({ pressed }) => [
                      styles.glassCirclePress,
                      { opacity: pressed ? 0.72 : 1 },
                    ]}
                  >
                    <Ionicons name="chatbubble-outline" size={20} color={colors.textPrimary} />
                  </Pressable>
                </GlassView>

                <GlassView
                  glassEffectStyle="regular"
                  isInteractive
                  colorScheme={glassColorScheme}
                  style={styles.glassActionsPill}
                >
                  <Pressable
                    hitSlop={6}
                    disabled={toggleFavoriteMutation.isPending}
                    onPress={() => void handleToggleFavorite()}
                    accessibilityRole="button"
                    accessibilityLabel={isCollected ? '取消收藏' : '收藏'}
                    style={({ pressed }) => [
                      styles.glassActionItem,
                      { opacity: pressed ? 0.65 : 1 },
                    ]}
                  >
                    <Ionicons
                      name={isCollected ? 'bookmark' : 'bookmark-outline'}
                      size={20}
                      color={isCollected ? colors.brand : colors.textPrimary}
                    />
                  </Pressable>
                  <Pressable
                    hitSlop={6}
                    disabled={isTopicThanked || thankTopicMutation.isPending}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      handleThankTopic();
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={isTopicThanked ? '已感谢' : '感谢'}
                    style={({ pressed }) => [
                      styles.glassActionItem,
                      { opacity: pressed && !isTopicThanked ? 0.65 : 1 },
                    ]}
                  >
                    <Ionicons
                      name={isTopicThanked ? 'heart' : 'heart-outline'}
                      size={21}
                      color={isTopicThanked ? colors.brand : colors.textPrimary}
                    />
                  </Pressable>
                </GlassView>
              </GlassContainer>
            )}
          </Animated.View>
        ) : (
          <Animated.View
            style={[
              styles.composer,
              {
                backgroundColor: colors.card,
                borderTopColor: colors.divider,
              },
              composerAnimatedStyle,
            ]}
          >
            {composerOpen ? (
              <>
                {visibleReplyImages.length > 0 ? (
                  <UploadedImageStrip
                    images={visibleReplyImages}
                    onRemove={handleRemoveReplyImage}
                    compact
                  />
                ) : null}
                <View style={styles.composerRow}>
                  <Pressable
                    hitSlop={8}
                    onPress={() => {
                      setReplyText('');
                      setReplyImages([]);
                      replySelectionRef.current = null;
                      setComposerOpen(false);
                      Keyboard.dismiss();
                    }}
                    accessibilityRole="button"
                    accessibilityLabel="关闭回复框"
                    style={styles.bottomActionBtn}
                  >
                    <Ionicons name="close-circle-outline" size={22} color={colors.iconInactive} />
                  </Pressable>
                  <TextInput
                    ref={inputRef}
                    autoFocus
                    value={replyText}
                    onChangeText={setReplyText}
                    onSelectionChange={(e) => {
                      replySelectionRef.current = e.nativeEvent.selection;
                    }}
                    placeholder="添加回复..."
                    placeholderTextColor={colors.textTertiary}
                    multiline
                    maxLength={2000}
                    style={[
                      styles.composerInput,
                      {
                        backgroundColor: colors.surface2,
                        color: colors.textPrimary,
                      },
                    ]}
                  />
                  {ENABLE_IMAGE_UPLOAD ? (
                    <Pressable
                      hitSlop={6}
                      disabled={isUploadingImage}
                      onPress={() => void pickAndUploadImage()}
                      accessibilityRole="button"
                      accessibilityLabel="上传图片"
                      style={({ pressed }) => [
                        styles.bottomActionBtn,
                        {
                          backgroundColor: `${colors.brand}16`,
                          opacity: isUploadingImage ? 0.6 : pressed ? 0.7 : 1,
                        },
                      ]}
                    >
                      {isUploadingImage ? (
                        <ActivityIndicator size="small" color={colors.brand} />
                      ) : (
                        <Ionicons name="image-outline" size={18} color={colors.brand} />
                      )}
                    </Pressable>
                  ) : null}
                  <Pressable
                    hitSlop={6}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setEncodeModalOpen(true);
                    }}
                    accessibilityRole="button"
                    accessibilityLabel="Base64 编码插入"
                    style={({ pressed }) => [
                      styles.bottomActionBtn,
                      {
                        backgroundColor: `${colors.brand}16`,
                        opacity: pressed ? 0.7 : 1,
                      },
                    ]}
                  >
                    <Ionicons name="lock-closed-outline" size={18} color={colors.brand} />
                  </Pressable>
                  <Pressable
                    onPress={() => void handleSubmitReply()}
                    disabled={!hasReplyPayload || createReplyMutation.isPending}
                    accessibilityRole="button"
                    accessibilityLabel="发送回复"
                    style={({ pressed }) => [
                      styles.sendBtn,
                      {
                        backgroundColor:
                          !hasReplyPayload || createReplyMutation.isPending
                            ? colors.surface2
                            : pressed
                              ? colors.brandPressed
                              : colors.brand,
                      },
                    ]}
                  >
                    {createReplyMutation.isPending ? (
                      <ActivityIndicator size="small" color="#FFFFFF" />
                    ) : (
                      <Ionicons
                        name="arrow-up"
                        size={18}
                        color={hasReplyPayload ? '#FFFFFF' : colors.textTertiary}
                      />
                    )}
                  </Pressable>
                </View>
              </>
            ) : (
              <View style={styles.composerRow}>
                <View style={styles.solidIdleRow}>
                  <Pressable
                    hitSlop={6}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      handleOpenComposer();
                    }}
                    accessibilityRole="button"
                    accessibilityLabel="回复"
                    style={({ pressed }) => [
                      styles.bottomActionBtn,
                      {
                        backgroundColor: colors.surface2,
                        opacity: pressed ? 0.72 : 1,
                      },
                    ]}
                  >
                    <Ionicons name="chatbubble-outline" size={20} color={colors.textPrimary} />
                  </Pressable>
                  <View style={styles.solidIdleRight}>
                    <Pressable
                      hitSlop={6}
                      disabled={toggleFavoriteMutation.isPending}
                      onPress={() => void handleToggleFavorite()}
                      accessibilityRole="button"
                      accessibilityLabel={isCollected ? '取消收藏' : '收藏'}
                      style={({ pressed }) => [
                        styles.bottomActionBtn,
                        { opacity: pressed ? 0.65 : 1 },
                      ]}
                    >
                      <Ionicons
                        name={isCollected ? 'bookmark' : 'bookmark-outline'}
                        size={21}
                        color={isCollected ? colors.brand : colors.textSecondary}
                      />
                    </Pressable>
                    <Pressable
                      hitSlop={6}
                      disabled={isTopicThanked || thankTopicMutation.isPending}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        handleThankTopic();
                      }}
                      accessibilityRole="button"
                      accessibilityLabel={isTopicThanked ? '已感谢' : '感谢'}
                      style={({ pressed }) => [
                        styles.bottomActionBtn,
                        { opacity: pressed && !isTopicThanked ? 0.65 : 1 },
                      ]}
                    >
                      <Ionicons
                        name={isTopicThanked ? 'heart' : 'heart-outline'}
                        size={22}
                        color={isTopicThanked ? colors.brand : colors.textSecondary}
                      />
                    </Pressable>
                  </View>
                </View>
              </View>
            )}
          </Animated.View>
        )
      ) : null}
      {justPostedBanner && !composerOpen ? (
        <View
          pointerEvents="box-none"
          style={[styles.justPostedBannerWrap, { bottom: bannerBottomOffset }]}
        >
          {useLiquidGlass ? (
            <GlassView
              glassEffectStyle="regular"
              isInteractive
              colorScheme={glassColorScheme}
              style={styles.justPostedBannerGlass}
            >
              {justPostedBannerContent}
            </GlassView>
          ) : (
            <View
              style={[
                styles.justPostedBannerSolid,
                {
                  backgroundColor: colors.card,
                  borderColor: colors.divider,
                },
              ]}
            >
              {justPostedBannerContent}
            </View>
          )}
        </View>
      ) : null}
      <Base64EncodeModal
        visible={encodeModalOpen}
        onClose={() => setEncodeModalOpen(false)}
        onConfirm={(encoded) => {
          setReplyText((prev) =>
            prev && !/\s$/.test(prev) ? `${prev} ${encoded}` : `${prev}${encoded}`,
          );
          setTimeout(() => inputRef.current?.focus(), 60);
        }}
      />
    </>
  );

  if (embedded) {
    return (
      <View style={[styles.embeddedRoot, { backgroundColor: colors.canvas }]}>
        <View
          style={[
            styles.embeddedHeader,
            { backgroundColor: colors.card, borderBottomColor: colors.divider },
          ]}
        >
          {onEmbeddedBack ? (
            <Pressable
              hitSlop={8}
              onPress={() => {
                void Haptics.selectionAsync();
                onEmbeddedBack();
              }}
              accessibilityRole="button"
              accessibilityLabel="返回节点列表"
              style={({ pressed }) => [styles.embeddedBackBtn, pressed && { opacity: 0.65 }]}
            >
              <Ionicons name="chevron-back" size={20} color={colors.brand} />
              <Text
                style={[typography.body, styles.embeddedBackText, { color: colors.brand }]}
                numberOfLines={1}
              >
                {embeddedBackLabel || '返回'}
              </Text>
            </Pressable>
          ) : null}
          <Text
            style={[typography.navTitle, styles.embeddedTitle, { color: colors.textPrimary }]}
            numberOfLines={1}
          >
            {topic?.node?.title || '主题详情'}
          </Text>
          <View style={styles.embeddedActions}>
            <Pressable
              hitSlop={8}
              onPress={() => {
                void Haptics.selectionAsync();
                router.push({ pathname: '/topic/[id]', params: { id: String(topicId) } });
              }}
              accessibilityRole="button"
              accessibilityLabel="全屏阅读"
              style={({ pressed }) => [styles.embeddedActionBtn, pressed && { opacity: 0.65 }]}
            >
              <Ionicons name="expand-outline" size={18} color={colors.textSecondary} />
            </Pressable>
            {!isTopicModerated ? (
              <Pressable
                hitSlop={8}
                onPress={() => {
                  void Haptics.selectionAsync();
                  handleTopicMore();
                }}
                accessibilityRole="button"
                accessibilityLabel="更多操作"
                style={({ pressed }) => [styles.embeddedActionBtn, pressed && { opacity: 0.65 }]}
              >
                <Ionicons name="ellipsis-horizontal-circle" size={20} color={colors.textPrimary} />
              </Pressable>
            ) : null}
          </View>
        </View>
        <View style={styles.embeddedBody}>{mainBody}</View>
      </View>
    );
  }

  return (
    <SafeScreen>
      <Stack.Screen
        options={{
          title: topic?.node?.title || '主题详情',
        }}
      />
      {!isTopicModerated ? (
        <HeaderToolbar
          placement="right"
          items={[
            {
              key: 'more',
              label: '更多',
              sfIcon: 'ellipsis.circle',
              androidIcon: 'ellipsis-horizontal-circle-outline',
              accessibilityLabel: '更多操作',
              onPress: () => {
                void Haptics.selectionAsync();
                handleTopicMore();
              },
            },
          ]}
        />
      ) : null}
      {!isTopicModerated && isDuo && !composerOpen ? (
        <Stack.Toolbar
          placement="bottom"
          tintColor={colors.textPrimary}
          backgroundColor={colors.card}
        >
          <ToolbarActionButton
            label="回复"
            sfIcon="bubble.left"
            androidIcon="chatbubble-outline"
            accessibilityLabel="回复"
            onPress={() => {
              void Haptics.selectionAsync();
              handleOpenComposer();
            }}
          />
          <Stack.Toolbar.Spacer />
          <ToolbarActionButton
            label={isCollected ? '已收藏' : '收藏'}
            sfIcon={isCollected ? 'bookmark.fill' : 'bookmark'}
            androidIcon={isCollected ? 'bookmark' : 'bookmark-outline'}
            tintColor={isCollected ? colors.brand : undefined}
            disabled={toggleFavoriteMutation.isPending}
            accessibilityLabel={isCollected ? '取消收藏' : '收藏'}
            onPress={() => {
              void Haptics.selectionAsync();
              void handleToggleFavorite();
            }}
          />
          <ToolbarActionButton
            label={isTopicThanked ? '已感谢' : '感谢'}
            sfIcon={isTopicThanked ? 'heart.fill' : 'heart'}
            androidIcon={isTopicThanked ? 'heart' : 'heart-outline'}
            tintColor={isTopicThanked ? colors.brand : undefined}
            disabled={isTopicThanked || thankTopicMutation.isPending}
            accessibilityLabel={isTopicThanked ? '已感谢' : '感谢'}
            onPress={() => {
              void Haptics.selectionAsync();
              handleThankTopic();
            }}
          />
        </Stack.Toolbar>
      ) : null}
      {mainBody}
    </SafeScreen>
  );
}

const styles = StyleSheet.create({
  headerBtn: {
    paddingHorizontal: 4,
  },
  listContent: {
    paddingBottom: spacing.xl,
  },
  topicHeader: {
    padding: spacing.lg,
    gap: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  authorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  authorPressable: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  avatar: {
    width: 32,
    height: 32,
    borderRadius: 16,
  },
  avatarPlaceholder: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  authorMeta: {
    flex: 1,
    gap: 2,
  },
  authorNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  nodePill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radius.soft,
  },
  title: {
    fontSize: 20,
    lineHeight: 27,
  },
  body: {
    lineHeight: 22,
  },
  supplementsWrap: {
    gap: spacing.sm,
  },
  supplementBox: {
    padding: spacing.md,
    borderRadius: radius.md,
    borderLeftWidth: 3,
    gap: 4,
  },
  repliesDivider: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: spacing.md,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  replyModeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 6,
  },
  replyModeBtnText: {
    fontSize: 12,
    fontWeight: '600',
    lineHeight: 16,
  },
  footerLoading: {
    paddingVertical: spacing.lg,
    alignItems: 'center',
  },
  composer: {
    flexDirection: 'column',
    gap: spacing.xs,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  composerRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: spacing.sm,
  },
  composerInput: {
    flex: 1,
    minHeight: 38,
    maxHeight: 116,
    borderRadius: 19,
    paddingHorizontal: 14,
    paddingTop: 9,
    paddingBottom: 9,
    fontSize: 15,
    lineHeight: 20,
  },
  composerPlaceholder: {
    flex: 1,
    height: 38,
    borderRadius: 19,
    paddingHorizontal: 14,
    justifyContent: 'center',
  },
  composerPlaceholderText: {
    fontSize: 15,
  },
  bottomActionBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
  glassComposerOverlay: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.xs,
  },
  glassComposerStack: {
    gap: spacing.xs,
  },
  glassAttachmentTray: {
    borderRadius: radius.card,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    overflow: 'hidden',
  },
  glassComposerRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
  },
  glassIdleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    width: '100%',
  },
  solidIdleRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  solidIdleRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  glassInputPill: {
    flex: 1,
    minHeight: 44,
    borderRadius: 22,
    justifyContent: 'center',
    overflow: 'hidden',
  },
  glassComposerInput: {
    minHeight: 44,
    maxHeight: 120,
    paddingHorizontal: 16,
    paddingTop: 11,
    paddingBottom: 11,
    fontSize: 15,
    lineHeight: 20,
  },
  glassPlaceholderPress: {
    height: 44,
    paddingHorizontal: 16,
    justifyContent: 'center',
  },
  glassActionsPill: {
    height: 44,
    borderRadius: 22,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 6,
    gap: 2,
    overflow: 'hidden',
  },
  glassActionItem: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
  glassCircleBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    overflow: 'hidden',
  },
  glassCirclePress: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  glassSendActiveBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  embeddedRoot: {
    flex: 1,
  },
  embeddedHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 44,
    paddingLeft: spacing.md,
    paddingRight: spacing.xs,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: spacing.xs,
  },
  embeddedBackBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 6,
    paddingRight: 4,
    maxWidth: 120,
  },
  embeddedBackText: {
    fontWeight: '500',
  },
  embeddedTitle: {
    flex: 1,
    paddingLeft: spacing.xs,
  },
  embeddedActions: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  embeddedActionBtn: {
    width: 38,
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
  },
  embeddedBody: {
    flex: 1,
  },
  justPostedSection: {
    marginTop: 0,
  },
  justPostedBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingVertical: 7,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  justPostedBarText: {
    fontSize: 12,
    fontWeight: '600',
  },
  justPostedCollapseBtn: {
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  justPostedCollapseText: {
    fontSize: 12,
    fontWeight: '500',
  },
  justPostedBannerWrap: {
    position: 'absolute',
    left: spacing.md,
    right: spacing.md,
    alignItems: 'center',
  },
  justPostedBannerGlass: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingLeft: 12,
    paddingRight: 10,
    paddingVertical: 8,
    borderRadius: 20,
    overflow: 'hidden',
  },
  justPostedBannerSolid: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingLeft: 12,
    paddingRight: 10,
    paddingVertical: 8,
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    shadowColor: '#000000',
    shadowOpacity: 0.12,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 4,
  },
  justPostedBannerLabel: {
    fontSize: 13,
    fontWeight: '500',
    flexShrink: 1,
  },
  justPostedBannerViewBtn: {
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  justPostedBannerViewText: {
    fontSize: 13,
    fontWeight: '600',
  },
  justPostedBannerCloseBtn: {
    padding: 2,
  },
});
