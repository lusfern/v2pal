import Ionicons from '@react-native-vector-icons/ionicons';
import { useQueryClient } from '@tanstack/react-query';
import * as Haptics from '@/utils/haptics';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import React, { useCallback, useEffect, useId, useMemo, useRef } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import type { ShouldStartLoadRequest } from 'react-native-webview/lib/WebViewTypes';

import { stripHtml } from '@/api/parsers';
import { prefetchTopic } from '@/api/readingQueries';
import { openImageViewer } from '@/components/rich-content/imageViewerSession';
import {
  formatVideoDuration,
  GITHUB_LANGUAGE_COLORS,
  type TwitterPhoto,
  type TwitterVideo,
} from '@/components/rich-content/link-preview/fetchers';
import type {
  AppStorePreviewTarget,
  GitHubPreviewTarget,
  TwitterPreviewTarget,
  V2exNodePreviewTarget,
  V2exTopicPreviewTarget,
} from '@/components/rich-content/link-preview/parser';
import { useLinkPreviewQuery } from '@/components/rich-content/link-preview/useLinkPreviewQuery';
import {
  setActiveVideoKey,
  useAutoStopVideoWhenOffscreen,
  useIsVideoActive,
  type VideoContainerRef,
} from '@/components/rich-content/link-preview/videoPlayerStore';
import type { ImageSize, OpenImageViewerParams } from '@/components/rich-content/types';
import { useAuth } from '@/store/AuthProvider';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing } from '@/theme/tokens';
import { normalizeSafeExternalUrl, openExternalUrl } from '@/utils/externalLink';
import { formatCount, normalizeAvatarUrl } from '@/utils/format';
import { getCachedTopicReplySort } from '@/utils/topicReplySortStore';

const IMAGE_TRANSITION = { duration: 140, skipOnCacheHit: 'all' } as const;
const APP_STORE_BLUE = '#007AFF';

function BrandTag({
  label,
  icon,
  tintColor,
  bgColor,
}: {
  label?: string;
  icon?: React.ComponentProps<typeof Ionicons>['name'];
  tintColor: string;
  bgColor: string;
}) {
  return (
    <View style={[styles.brandTag, !label && styles.brandTagIconOnly, { backgroundColor: bgColor }]}>
      {icon ? <Ionicons name={icon} size={label ? 11 : 14} color={tintColor} /> : null}
      {label ? (
        <Text style={[styles.brandTagText, { color: tintColor }]} allowFontScaling={false}>
          {label}
        </Text>
      ) : null}
    </View>
  );
}

function CardSkeleton({ height }: { height: number }) {
  const { colors } = useAppTheme();
  return (
    <View
      style={[
        styles.card,
        styles.skeletonCard,
        {
          height,
          backgroundColor: colors.surface2,
          borderColor: colors.divider,
        },
      ]}
    >
      <View style={styles.skeletonHeader}>
        <View style={[styles.skeletonAvatar, { backgroundColor: colors.divider }]} />
        <View style={[styles.skeletonLineShort, { backgroundColor: colors.divider }]} />
      </View>
      <View style={[styles.skeletonLineWide, { backgroundColor: colors.divider }]} />
      {height >= 88 ? (
        <View style={[styles.skeletonLineMed, { backgroundColor: colors.divider }]} />
      ) : null}
    </View>
  );
}

export const V2exTopicPreviewCard = React.memo(function V2exTopicPreviewCard({
  target,
}: {
  target: V2exTopicPreviewTarget;
}) {
  const { colors } = useAppTheme();
  const queryClient = useQueryClient();
  const { isHydrated, hasToken, accountKey, webSession } = useAuth();
  const { data, isPending, isFetched } = useLinkPreviewQuery(target);

  const summary = useMemo(() => {
    if (!data) return '';
    const raw = data.content || stripHtml(data.contentRendered);
    return raw.slice(0, 220).replace(/\s+/g, ' ').trim();
  }, [data]);

  const handlePress = useCallback(() => {
    void Haptics.selectionAsync();
    if (data && isHydrated) {
      prefetchTopic(
        queryClient,
        data,
        {
          hasToken,
          accountKey,
          webUsername: webSession?.username,
        },
        getCachedTopicReplySort(target.topicId),
      );
    }
    const params: { id: string; replyId?: string; page?: string } = {
      id: String(target.topicId),
    };
    if (target.replyId !== undefined) params.replyId = String(target.replyId);
    if (target.page !== undefined) params.page = String(target.page);
    router.push({ pathname: '/topic/[id]', params });
  }, [
    accountKey,
    data,
    hasToken,
    isHydrated,
    queryClient,
    target.page,
    target.replyId,
    target.topicId,
    webSession?.username,
  ]);

  if (isFetched && !data) return null;
  if (isPending || !data) return <CardSkeleton height={92} />;

  const avatarUri = normalizeAvatarUrl(data.member?.avatar);

  return (
    <Pressable
      onPress={handlePress}
      accessibilityRole="button"
      accessibilityLabel={`打开 V2EX 主题：${data.title}`}
      style={({ pressed }) => [
        styles.card,
        {
          backgroundColor: colors.surface2,
          borderColor: colors.divider,
          opacity: pressed ? 0.72 : 1,
        },
      ]}
    >
      <View style={styles.topRow}>
        {avatarUri ? (
          <Image
            source={{ uri: avatarUri }}
            style={styles.avatarSm}
            contentFit="cover"
            cachePolicy="memory-disk"
            transition={IMAGE_TRANSITION}
          />
        ) : (
          <View style={[styles.avatarFallback, { backgroundColor: `${colors.brand}18` }]}>
            <Text style={[styles.avatarFallbackText, { color: colors.brand }]} allowFontScaling={false}>
              V
            </Text>
          </View>
        )}
        <Text
          numberOfLines={1}
          style={[styles.metaAuthor, { color: colors.textSecondary }]}
        >
          {data.member?.username || 'V2EX'}
        </Text>
        {data.node?.title ? (
          <View style={[styles.pill, { backgroundColor: colors.card }]}>
            <Text
              numberOfLines={1}
              style={[styles.pillText, { color: colors.textSecondary }]}
              allowFontScaling={false}
            >
              {data.node.title}
            </Text>
          </View>
        ) : null}
        <View style={styles.flexSpacer} />
        <View style={styles.metricItem}>
          <Ionicons name="chatbubble-outline" size={11} color={colors.textTertiary} />
          <Text style={[styles.metricText, { color: colors.textTertiary }]} allowFontScaling={false}>
            {formatCount(data.replies ?? 0)}
          </Text>
        </View>
        <BrandTag label="V2EX" tintColor={colors.brand} bgColor={`${colors.brand}16`} />
      </View>

      <Text
        numberOfLines={2}
        ellipsizeMode="tail"
        style={[styles.cardTitle, { color: colors.textPrimary }]}
      >
        {data.title}
      </Text>

      {summary ? (
        <Text
          numberOfLines={2}
          ellipsizeMode="tail"
          style={[styles.cardExcerpt, { color: colors.textSecondary }]}
        >
          {summary}
        </Text>
      ) : null}
    </Pressable>
  );
});

export const V2exNodePreviewCard = React.memo(function V2exNodePreviewCard({
  target,
}: {
  target: V2exNodePreviewTarget;
}) {
  const { colors } = useAppTheme();
  const { data, isPending, isFetched } = useLinkPreviewQuery(target);

  const handlePress = useCallback(() => {
    void Haptics.selectionAsync();
    router.push({ pathname: '/node/[name]', params: { name: data?.name || target.nodeName } });
  }, [data?.name, target.nodeName]);

  if (isFetched && !data) return null;
  if (isPending || !data) return <CardSkeleton height={74} />;

  const avatarUri = normalizeAvatarUrl(data.avatar);
  const headerText = data.header ? stripHtml(data.header).replace(/\s+/g, ' ').trim() : '';

  return (
    <Pressable
      onPress={handlePress}
      accessibilityRole="button"
      accessibilityLabel={`打开 V2EX 节点：${data.title}`}
      style={({ pressed }) => [
        styles.card,
        styles.rowCard,
        {
          backgroundColor: colors.surface2,
          borderColor: colors.divider,
          opacity: pressed ? 0.72 : 1,
        },
      ]}
    >
      {avatarUri ? (
        <Image
          source={{ uri: avatarUri }}
          style={styles.nodeIcon}
          contentFit="cover"
          cachePolicy="memory-disk"
          transition={IMAGE_TRANSITION}
        />
      ) : (
        <View style={[styles.nodeIcon, styles.nodeIconFallback, { backgroundColor: `${colors.brand}16` }]}>
          <Ionicons name="pricetag-outline" size={18} color={colors.brand} />
        </View>
      )}

      <View style={styles.rowCardMain}>
        <View style={styles.inlineTitleRow}>
          <Text
            numberOfLines={1}
            style={[styles.cardTitle, { color: colors.textPrimary, flexShrink: 1 }]}
          >
            {data.title}
          </Text>
          <Text
            numberOfLines={1}
            style={[styles.handleText, { color: colors.textTertiary }]}
            allowFontScaling={false}
          >
            /go/{data.name}
          </Text>
          <View style={styles.flexSpacer} />
          <BrandTag label="V2EX 节点" tintColor={colors.brand} bgColor={`${colors.brand}16`} />
        </View>
        {headerText ? (
          <Text
            numberOfLines={2}
            ellipsizeMode="tail"
            style={[styles.cardExcerpt, { color: colors.textSecondary }]}
          >
            {headerText}
          </Text>
        ) : null}
        {typeof data.topics === 'number' ? (
          <Text style={[styles.metricText, { color: colors.textTertiary }]} allowFontScaling={false}>
            {formatCount(data.topics)} 主题
          </Text>
        ) : null}
      </View>

      <Ionicons name="chevron-forward" size={16} color={colors.textTertiary} />
    </Pressable>
  );
});

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function buildTwitterVideoHtml(video: TwitterVideo): string {
  const safeVideoUrl = normalizeSafeExternalUrl(video.url);
  if (!safeVideoUrl) {
    return '<!DOCTYPE html><html><body style="margin:0;background:#000;"></body></html>';
  }
  const safePosterUrl = video.thumbnailUrl ? normalizeSafeExternalUrl(video.thumbnailUrl) : null;
  const safeSrc = escapeHtmlAttr(safeVideoUrl);
  const safePoster = safePosterUrl ? escapeHtmlAttr(safePosterUrl) : '';
  return `<!DOCTYPE html>
<html>
<head>
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<style>
html,body{margin:0;padding:0;width:100%;height:100%;background:#000;overflow:hidden;display:flex;align-items:center;justify-content:center;}
video{width:100%;height:100%;object-fit:contain;background:#000;}
</style>
</head>
<body>
<video id="v" src="${safeSrc}"${safePoster ? ` poster="${safePoster}"` : ''} autoplay playsinline webkit-playsinline controls${video.isGif ? ' loop muted' : ''}></video>
<script>
(function(){
  function post(active){
    try{
      window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify({type:'fullscreen',active:Boolean(active)}));
    }catch(e){}
  }
  var v = document.getElementById('v');
  if (v) {
    v.addEventListener('webkitbeginfullscreen', function(){ post(true); });
    v.addEventListener('webkitendfullscreen', function(){ post(false); });
  }
  document.addEventListener('fullscreenchange', function(){
    post(Boolean(document.fullscreenElement || document.webkitFullscreenElement));
  });
  document.addEventListener('webkitfullscreenchange', function(){
    post(Boolean(document.fullscreenElement || document.webkitFullscreenElement));
  });
})();
</script>
</body>
</html>`;
}

const TwitterVideoPlayer = React.memo(function TwitterVideoPlayer({
  video,
  instanceKey,
}: {
  video: TwitterVideo;
  instanceKey: string;
}) {
  const isVideoPlaying = useIsVideoActive(instanceKey);
  const containerRef = useRef<VideoContainerRef | null>(null);
  const isFullscreenRef = useRef(false);

  useEffect(() => {
    if (!isVideoPlaying) {
      isFullscreenRef.current = false;
    }
  }, [isVideoPlaying]);

  useAutoStopVideoWhenOffscreen(containerRef, instanceKey, isVideoPlaying, isFullscreenRef);

  const handleWebViewMessage = useCallback((event: WebViewMessageEvent) => {
    try {
      const payload = JSON.parse(event.nativeEvent.data) as {
        type?: string;
        active?: boolean;
      } | null;
      if (payload?.type === 'fullscreen') {
        isFullscreenRef.current = Boolean(payload.active);
      }
    } catch {
      // Ignore unrelated messages
    }
  }, []);

  const handleShouldStartLoad = useCallback((request: ShouldStartLoadRequest): boolean => {
    const url = request.url || '';
    return url === 'about:blank' || url === 'https://x.com' || url === 'https://x.com/';
  }, []);

  const durationLabel = video.isGif
    ? 'GIF'
    : video.durationSec
      ? formatVideoDuration(video.durationSec)
      : '';

  return (
    <View ref={containerRef} collapsable={false} style={styles.tweetVideoBox}>
      {isVideoPlaying ? (
        <WebView
          source={{ html: buildTwitterVideoHtml(video), baseUrl: 'https://x.com' }}
          originWhitelist={['https://*', 'about:*']}
          style={styles.tweetVideoWebView}
          allowsInlineMediaPlayback
          allowsFullscreenVideo
          mediaPlaybackRequiresUserAction={false}
          sharedCookiesEnabled={false}
          thirdPartyCookiesEnabled={false}
          setSupportMultipleWindows={false}
          javaScriptEnabled
          onMessage={handleWebViewMessage}
          onShouldStartLoadWithRequest={handleShouldStartLoad}
        />
      ) : (
        <Pressable
          onPress={() => {
            void Haptics.selectionAsync();
            setActiveVideoKey(instanceKey);
          }}
          accessibilityRole="button"
          accessibilityLabel="播放推文视频"
          style={styles.tweetVideoPosterBtn}
        >
          {video.thumbnailUrl ? (
            <Image
              source={{ uri: video.thumbnailUrl }}
              style={styles.photoImage}
              contentFit="cover"
              cachePolicy="memory-disk"
              transition={IMAGE_TRANSITION}
            />
          ) : null}
          <View style={styles.tweetVideoOverlay}>
            <View style={styles.tweetPlayCircle}>
              <Ionicons name="play" size={20} color="#FFFFFF" style={styles.playIconOffset} />
            </View>
          </View>
          {durationLabel ? (
            <View style={styles.tweetDurationBadge}>
              <Text style={styles.tweetDurationText} allowFontScaling={false}>
                {durationLabel}
              </Text>
            </View>
          ) : null}
        </Pressable>
      )}
    </View>
  );
});

export const TwitterPreviewCard = React.memo(function TwitterPreviewCard({
  target,
  onOpenImageGallery,
}: {
  target: TwitterPreviewTarget;
  onOpenImageGallery?: (params: OpenImageViewerParams) => void;
}) {
  const { colors } = useAppTheme();
  const uniqueId = useId();
  const { data, isPending, isFetched } = useLinkPreviewQuery(target);

  const handleOpenExternal = useCallback(() => {
    void Haptics.selectionAsync();
    void openExternalUrl(target.url);
  }, [target.url]);

  const handleOpenPhoto = useCallback(
    (photos: readonly TwitterPhoto[], index: number) => {
      void Haptics.selectionAsync();
      const uris = photos.map((p) => p.url);
      const knownSizes: Record<string, ImageSize> = {};
      for (const p of photos) {
        if (p.width && p.height) {
          knownSizes[p.url] = { width: p.width, height: p.height };
        }
      }
      const params: OpenImageViewerParams = {
        uris,
        initialIndex: index,
        knownSizes,
      };
      if (onOpenImageGallery) {
        onOpenImageGallery(params);
      } else {
        openImageViewer(params);
      }
    },
    [onOpenImageGallery],
  );

  if (isFetched && !data) return null;
  if (isPending || !data) return <CardSkeleton height={96} />;

  const hasMetrics =
    typeof data.replies === 'number' ||
    typeof data.retweets === 'number' ||
    typeof data.likes === 'number';

  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: colors.surface2,
          borderColor: colors.divider,
        },
      ]}
    >
      <Pressable
        onPress={handleOpenExternal}
        accessibilityRole="link"
        accessibilityLabel={`打开 ${data.authorName} 的推文`}
        style={({ pressed }) => [styles.twitterPressableSection, { opacity: pressed ? 0.72 : 1 }]}
      >
        <View style={styles.topRow}>
          {data.avatarUrl ? (
            <Image
              source={{ uri: data.avatarUrl }}
              style={styles.avatarMd}
              contentFit="cover"
              cachePolicy="memory-disk"
              transition={IMAGE_TRANSITION}
            />
          ) : (
            <View style={[styles.avatarMd, styles.avatarFallback, { backgroundColor: colors.card }]}>
              <Ionicons name="logo-twitter" size={14} color={colors.textSecondary} />
            </View>
          )}
          <View style={styles.twitterAuthorCol}>
            <Text numberOfLines={1} style={[styles.cardTitle, { color: colors.textPrimary }]}>
              {data.authorName}
            </Text>
            <Text numberOfLines={1} style={[styles.handleText, { color: colors.textTertiary }]}>
              @{data.screenName}
            </Text>
          </View>
          <Text style={[styles.xBadge, { color: colors.textTertiary }]} allowFontScaling={false}>
            𝕏
          </Text>
        </View>

        {data.text ? (
          <Text
            numberOfLines={10}
            ellipsizeMode="tail"
            style={[styles.tweetText, { color: colors.textPrimary }]}
          >
            {data.text}
          </Text>
        ) : null}
      </Pressable>

      {data.videos.length > 0 ? (
        <View style={styles.tweetVideosWrap}>
          {data.videos.map((video, idx) => (
            <TwitterVideoPlayer
              key={video.url}
              video={video}
              instanceKey={`${target.key}::${uniqueId}::v${idx}`}
            />
          ))}
        </View>
      ) : null}

      {data.photos.length > 0 ? (
        <View style={[styles.photoGrid, data.photos.length === 1 && styles.photoGridSingle]}>
          {data.photos.map((photo, idx) => (
            <Pressable
              key={photo.url}
              onPress={() => handleOpenPhoto(data.photos, idx)}
              accessibilityRole="imagebutton"
              accessibilityLabel={`查看推文图片 ${idx + 1}`}
              style={[
                styles.photoCell,
                data.photos.length === 1
                  ? styles.photoSingle
                  : data.photos.length === 2
                    ? styles.photoHalf
                    : styles.photoQuarter,
                { backgroundColor: colors.card },
              ]}
            >
              <Image
                source={{ uri: photo.url }}
                style={styles.photoImage}
                contentFit="cover"
                cachePolicy="memory-disk"
                transition={IMAGE_TRANSITION}
              />
            </Pressable>
          ))}
        </View>
      ) : null}

      {data.quote ? (
        <Pressable
          onPress={handleOpenExternal}
          accessibilityRole="link"
          accessibilityLabel="打开引用的推文"
          style={({ pressed }) => [
            styles.quoteBox,
            {
              backgroundColor: colors.card,
              borderColor: colors.divider,
              opacity: pressed ? 0.72 : 1,
            },
          ]}
        >
          <View style={styles.quoteMain}>
            <Text
              numberOfLines={1}
              style={[styles.metaAuthor, { color: colors.textSecondary }]}
            >
              {data.quote.authorName}
              {data.quote.screenName ? ` @${data.quote.screenName}` : ''}
            </Text>
            {data.quote.text ? (
              <Text
                numberOfLines={3}
                ellipsizeMode="tail"
                style={[styles.cardExcerpt, { color: colors.textPrimary }]}
              >
                {data.quote.text}
              </Text>
            ) : null}
          </View>
          {data.quote.thumbnailUrl ? (
            <Image
              source={{ uri: data.quote.thumbnailUrl }}
              style={styles.quoteThumb}
              contentFit="cover"
              cachePolicy="memory-disk"
              transition={IMAGE_TRANSITION}
            />
          ) : null}
        </Pressable>
      ) : null}

      {hasMetrics ? (
        <Pressable
          onPress={handleOpenExternal}
          accessibilityRole="link"
          accessibilityLabel={`打开 ${data.authorName} 的推文`}
          style={({ pressed }) => [styles.metricsRow, { opacity: pressed ? 0.72 : 1 }]}
        >
          {typeof data.replies === 'number' ? (
            <View style={styles.metricItem}>
              <Ionicons name="chatbubble-outline" size={12} color={colors.textTertiary} />
              <Text style={[styles.metricText, { color: colors.textTertiary }]} allowFontScaling={false}>
                {formatCount(data.replies)}
              </Text>
            </View>
          ) : null}
          {typeof data.retweets === 'number' ? (
            <View style={styles.metricItem}>
              <Ionicons name="repeat-outline" size={13} color={colors.textTertiary} />
              <Text style={[styles.metricText, { color: colors.textTertiary }]} allowFontScaling={false}>
                {formatCount(data.retweets)}
              </Text>
            </View>
          ) : null}
          {typeof data.likes === 'number' ? (
            <View style={styles.metricItem}>
              <Ionicons name="heart-outline" size={12} color={colors.textTertiary} />
              <Text style={[styles.metricText, { color: colors.textTertiary }]} allowFontScaling={false}>
                {formatCount(data.likes)}
              </Text>
            </View>
          ) : null}
        </Pressable>
      ) : null}
    </View>
  );
});

const GITHUB_STATE_META: Record<
  'open' | 'closed' | 'merged' | 'draft',
  { label: string; color: string }
> = {
  open: { label: 'Open', color: '#2DA44E' },
  closed: { label: 'Closed', color: '#CF222E' },
  merged: { label: 'Merged', color: '#8250DF' },
  draft: { label: 'Draft', color: '#6E7781' },
};

export const GitHubPreviewCard = React.memo(function GitHubPreviewCard({
  target,
}: {
  target: GitHubPreviewTarget;
}) {
  const { colors } = useAppTheme();
  const { data, isPending, isFetched } = useLinkPreviewQuery(target);

  const handleOpenExternal = useCallback(() => {
    void Haptics.selectionAsync();
    void openExternalUrl(target.url);
  }, [target.url]);

  if (isFetched && !data) return null;
  if (isPending || !data) return <CardSkeleton height={92} />;

  if (data.subType === 'repo') {
    const langColor = data.language ? GITHUB_LANGUAGE_COLORS[data.language] || colors.brand : null;
    return (
      <Pressable
        onPress={handleOpenExternal}
        accessibilityRole="link"
        accessibilityLabel={`打开 GitHub 仓库 ${data.fullName}`}
        style={({ pressed }) => [
          styles.card,
          {
            backgroundColor: colors.surface2,
            borderColor: colors.divider,
            opacity: pressed ? 0.72 : 1,
          },
        ]}
      >
        <View style={styles.topRow}>
          {data.ownerAvatar ? (
            <Image
              source={{ uri: data.ownerAvatar }}
              style={styles.avatarSm}
              contentFit="cover"
              cachePolicy="memory-disk"
              transition={IMAGE_TRANSITION}
            />
          ) : (
            <Ionicons name="logo-github" size={16} color={colors.textPrimary} />
          )}
          <Text
            numberOfLines={1}
            ellipsizeMode="middle"
            style={[styles.cardTitle, { color: colors.textPrimary, flex: 1 }]}
          >
            {data.fullName}
          </Text>
          <BrandTag
            icon="logo-github"
            tintColor={colors.textPrimary}
            bgColor={colors.card}
          />
        </View>

        {data.description ? (
          <Text
            numberOfLines={2}
            ellipsizeMode="tail"
            style={[styles.cardExcerpt, { color: colors.textSecondary }]}
          >
            {data.description}
          </Text>
        ) : null}

        <View style={styles.metricsRow}>
          {data.language ? (
            <View style={styles.metricItem}>
              <View style={[styles.langDot, { backgroundColor: langColor ?? colors.brand }]} />
              <Text style={[styles.metricText, { color: colors.textSecondary }]} allowFontScaling={false}>
                {data.language}
              </Text>
            </View>
          ) : null}
          <View style={styles.metricItem}>
            <Ionicons name="star-outline" size={12} color={colors.textSecondary} />
            <Text style={[styles.metricText, { color: colors.textSecondary }]} allowFontScaling={false}>
              {formatCount(data.stars)}
            </Text>
          </View>
          <View style={styles.metricItem}>
            <Ionicons name="git-network-outline" size={12} color={colors.textSecondary} />
            <Text style={[styles.metricText, { color: colors.textSecondary }]} allowFontScaling={false}>
              {formatCount(data.forks)}
            </Text>
          </View>
          {data.license ? (
            <View style={styles.metricItem}>
              <Ionicons name="document-text-outline" size={11} color={colors.textTertiary} />
              <Text style={[styles.metricText, { color: colors.textTertiary }]} allowFontScaling={false}>
                {data.license}
              </Text>
            </View>
          ) : null}
        </View>
      </Pressable>
    );
  }

  if (data.subType === 'issue' || data.subType === 'pr') {
    const stateMeta = GITHUB_STATE_META[data.state];
    return (
      <Pressable
        onPress={handleOpenExternal}
        accessibilityRole="link"
        accessibilityLabel={`打开 GitHub ${data.subType === 'pr' ? 'PR' : 'Issue'} #${data.number}`}
        style={({ pressed }) => [
          styles.card,
          {
            backgroundColor: colors.surface2,
            borderColor: colors.divider,
            opacity: pressed ? 0.72 : 1,
          },
        ]}
      >
        <View style={styles.topRow}>
          {data.authorAvatar ? (
            <Image
              source={{ uri: data.authorAvatar }}
              style={styles.avatarSm}
              contentFit="cover"
              cachePolicy="memory-disk"
              transition={IMAGE_TRANSITION}
            />
          ) : (
            <Ionicons name="logo-github" size={15} color={colors.textSecondary} />
          )}
          <Text
            numberOfLines={1}
            style={[styles.metaAuthor, { color: colors.textSecondary, flex: 1 }]}
          >
            {data.fullName} #{data.number}
          </Text>
          <View style={[styles.stateBadge, { backgroundColor: `${stateMeta.color}1F` }]}>
            <View style={[styles.stateDot, { backgroundColor: stateMeta.color }]} />
            <Text
              style={[styles.stateBadgeText, { color: stateMeta.color }]}
              allowFontScaling={false}
            >
              {stateMeta.label}
            </Text>
          </View>
          <BrandTag icon="logo-github" tintColor={colors.textPrimary} bgColor={colors.card} />
        </View>

        <Text
          numberOfLines={2}
          ellipsizeMode="tail"
          style={[styles.cardTitle, { color: colors.textPrimary }]}
        >
          {data.title}
        </Text>

        <View style={styles.metricsRow}>
          <Text style={[styles.metricText, { color: colors.textTertiary }]} allowFontScaling={false}>
            {data.subType === 'pr' ? 'Pull Request' : 'Issue'}
          </Text>
          {data.authorLogin ? (
            <Text style={[styles.metricText, { color: colors.textTertiary }]} allowFontScaling={false}>
              @{data.authorLogin}
            </Text>
          ) : null}
          <View style={styles.metricItem}>
            <Ionicons name="chatbubble-outline" size={11} color={colors.textTertiary} />
            <Text style={[styles.metricText, { color: colors.textTertiary }]} allowFontScaling={false}>
              {formatCount(data.comments)}
            </Text>
          </View>
        </View>
      </Pressable>
    );
  }

  if (data.subType !== 'release') return null;

  // Release
  return (
    <Pressable
      onPress={handleOpenExternal}
      accessibilityRole="link"
      accessibilityLabel={`打开 GitHub Release ${data.tag}`}
      style={({ pressed }) => [
        styles.card,
        {
          backgroundColor: colors.surface2,
          borderColor: colors.divider,
          opacity: pressed ? 0.72 : 1,
        },
      ]}
    >
      <View style={styles.topRow}>
        {data.authorAvatar ? (
          <Image
            source={{ uri: data.authorAvatar }}
            style={styles.avatarSm}
            contentFit="cover"
            cachePolicy="memory-disk"
            transition={IMAGE_TRANSITION}
          />
        ) : (
          <Ionicons name="logo-github" size={15} color={colors.textSecondary} />
        )}
        <Text
          numberOfLines={1}
          style={[styles.metaAuthor, { color: colors.textSecondary, flex: 1 }]}
        >
          {data.fullName}
        </Text>
        <View style={[styles.pill, { backgroundColor: `${colors.brand}16` }]}>
          <Text
            style={[styles.pillText, { color: colors.brand, fontWeight: '600' }]}
            allowFontScaling={false}
          >
            {data.tag}
          </Text>
        </View>
        <BrandTag
          icon="logo-github"
          tintColor={colors.textPrimary}
          bgColor={colors.card}
        />
      </View>

      <Text
        numberOfLines={1}
        ellipsizeMode="tail"
        style={[styles.cardTitle, { color: colors.textPrimary }]}
      >
        {data.name}
      </Text>

      {data.body ? (
        <Text
          numberOfLines={2}
          ellipsizeMode="tail"
          style={[styles.cardExcerpt, { color: colors.textSecondary }]}
        >
          {data.body}
        </Text>
      ) : null}
    </Pressable>
  );
});

export const AppStorePreviewCard = React.memo(function AppStorePreviewCard({
  target,
}: {
  target: AppStorePreviewTarget;
}) {
  const { colors } = useAppTheme();
  const { data, isPending, isFetched } = useLinkPreviewQuery(target);

  const handleOpenExternal = useCallback(() => {
    void Haptics.selectionAsync();
    void openExternalUrl(target.url);
  }, [target.url]);

  if (isFetched && !data) return null;
  if (isPending || !data) return <CardSkeleton height={76} />;

  return (
    <Pressable
      onPress={handleOpenExternal}
      accessibilityRole="link"
      accessibilityLabel={`在 App Store 查看 ${data.name}`}
      style={({ pressed }) => [
        styles.card,
        styles.rowCard,
        {
          backgroundColor: colors.surface2,
          borderColor: colors.divider,
          opacity: pressed ? 0.72 : 1,
        },
      ]}
    >
      {data.iconUrl ? (
        <Image
          source={{ uri: data.iconUrl }}
          style={[styles.appIcon, { borderColor: colors.divider }]}
          contentFit="cover"
          cachePolicy="memory-disk"
          transition={IMAGE_TRANSITION}
        />
      ) : (
        <View style={[styles.appIcon, styles.nodeIconFallback, { backgroundColor: colors.card }]}>
          <Ionicons name="logo-apple-appstore" size={24} color={APP_STORE_BLUE} />
        </View>
      )}

      <View style={styles.rowCardMain}>
        <Text
          numberOfLines={1}
          ellipsizeMode="tail"
          style={[styles.cardTitle, { color: colors.textPrimary }]}
        >
          {data.name}
        </Text>
        <Text
          numberOfLines={1}
          ellipsizeMode="tail"
          style={[styles.cardExcerpt, { color: colors.textSecondary }]}
        >
          {[data.developer, data.genre].filter(Boolean).join(' · ')}
        </Text>
        {data.rating !== undefined ? (
          <View style={styles.metricsRow}>
            <View style={styles.metricItem}>
              <Ionicons name="star" size={11} color="#F5A623" />
              <Text style={[styles.metricText, { color: colors.textSecondary }]} allowFontScaling={false}>
                {data.rating.toFixed(1)}
                {data.ratingCount ? ` (${formatCount(data.ratingCount)})` : ''}
              </Text>
            </View>
          </View>
        ) : null}
      </View>

      <View style={styles.appStoreTrailing}>
        <BrandTag
          icon="logo-apple-appstore"
          tintColor={APP_STORE_BLUE}
          bgColor={`${APP_STORE_BLUE}16`}
        />
        <View style={[styles.pricePill, { backgroundColor: `${colors.brand}16` }]}>
          <Text style={[styles.priceText, { color: colors.brand }]} allowFontScaling={false}>
            {data.priceText}
          </Text>
        </View>
      </View>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  card: {
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    padding: spacing.md,
    gap: 6,
  },
  rowCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  rowCardMain: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  inlineTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  avatarSm: {
    width: 18,
    height: 18,
    borderRadius: 9,
    flexShrink: 0,
  },
  avatarMd: {
    width: 28,
    height: 28,
    borderRadius: 14,
    flexShrink: 0,
  },
  avatarFallback: {
    width: 18,
    height: 18,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  avatarFallbackText: {
    fontSize: 10,
    fontWeight: '700',
  },
  nodeIcon: {
    width: 40,
    height: 40,
    borderRadius: 10,
    flexShrink: 0,
  },
  nodeIconFallback: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  appIcon: {
    width: 50,
    height: 50,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    flexShrink: 0,
  },
  metaAuthor: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '500',
  },
  handleText: {
    fontSize: 12,
    lineHeight: 16,
  },
  twitterAuthorCol: {
    flex: 1,
    minWidth: 0,
  },
  twitterPressableSection: {
    gap: 6,
  },
  xBadge: {
    fontSize: 15,
    fontWeight: '700',
  },
  pill: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: radius.soft,
    maxWidth: 120,
  },
  pillText: {
    fontSize: 11,
    lineHeight: 14,
  },
  brandTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: radius.soft,
    flexShrink: 0,
  },
  brandTagIconOnly: {
    paddingHorizontal: 4,
    paddingVertical: 3,
    borderRadius: 6,
  },
  brandTagText: {
    fontSize: 10,
    fontWeight: '700',
    lineHeight: 13,
  },
  flexSpacer: {
    flex: 1,
  },
  cardTitle: {
    fontSize: 14,
    fontWeight: '600',
    lineHeight: 20,
  },
  cardExcerpt: {
    fontSize: 12,
    lineHeight: 17,
  },
  tweetText: {
    fontSize: 13,
    lineHeight: 19,
  },
  photoGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 4,
    marginTop: 2,
    borderRadius: radius.md,
    overflow: 'hidden',
  },
  photoGridSingle: {
    flexWrap: 'nowrap',
  },
  photoCell: {
    overflow: 'hidden',
    borderRadius: 6,
  },
  photoSingle: {
    width: '100%',
    aspectRatio: 16 / 9,
  },
  photoHalf: {
    width: '49%',
    aspectRatio: 4 / 3,
  },
  photoQuarter: {
    width: '49%',
    aspectRatio: 16 / 10,
  },
  photoImage: {
    width: '100%',
    height: '100%',
  },
  tweetVideosWrap: {
    gap: 6,
    marginTop: 2,
  },
  tweetVideoBox: {
    width: '100%',
    aspectRatio: 16 / 9,
    borderRadius: radius.md,
    overflow: 'hidden',
    backgroundColor: '#000000',
  },
  tweetVideoWebView: {
    flex: 1,
    backgroundColor: '#000000',
  },
  tweetVideoPosterBtn: {
    flex: 1,
  },
  tweetVideoOverlay: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.2)',
  },
  tweetPlayCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(0, 0, 0, 0.72)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  playIconOffset: {
    marginLeft: 2,
  },
  tweetDurationBadge: {
    position: 'absolute',
    right: 8,
    bottom: 8,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
    backgroundColor: 'rgba(0, 0, 0, 0.72)',
  },
  tweetDurationText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  quoteBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    padding: spacing.sm,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    marginTop: 2,
  },
  quoteMain: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  quoteThumb: {
    width: 44,
    height: 44,
    borderRadius: 6,
    flexShrink: 0,
  },
  metricsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 12,
    marginTop: 2,
  },
  metricItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  metricText: {
    fontSize: 11,
    lineHeight: 15,
    fontVariant: ['tabular-nums'],
  },
  langDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  stateBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: radius.pill,
  },
  stateDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  stateBadgeText: {
    fontSize: 11,
    fontWeight: '600',
    lineHeight: 14,
  },
  appStoreTrailing: {
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    alignSelf: 'stretch',
    gap: 6,
    flexShrink: 0,
  },
  pricePill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radius.pill,
    flexShrink: 0,
  },
  priceText: {
    fontSize: 12,
    fontWeight: '700',
    lineHeight: 16,
  },
  skeletonCard: {
    justifyContent: 'center',
    gap: 8,
  },
  skeletonHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  skeletonAvatar: {
    width: 18,
    height: 18,
    borderRadius: 9,
  },
  skeletonLineShort: {
    width: '36%',
    height: 10,
    borderRadius: 4,
  },
  skeletonLineWide: {
    width: '84%',
    height: 13,
    borderRadius: 4,
  },
  skeletonLineMed: {
    width: '60%',
    height: 11,
    borderRadius: 4,
  },
});
