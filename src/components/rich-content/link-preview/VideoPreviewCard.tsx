import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from '@/utils/haptics';
import { Image } from 'expo-image';
import React, { useCallback, useEffect, useId, useRef } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import type { ShouldStartLoadRequest } from 'react-native-webview/lib/WebViewTypes';

import {
  formatVideoDuration,
  getYouTubeThumbnailUrl,
} from '@/components/rich-content/link-preview/fetchers';
import type {
  BilibiliPreviewTarget,
  YouTubePreviewTarget,
} from '@/components/rich-content/link-preview/parser';
import { useLinkPreviewQuery } from '@/components/rich-content/link-preview/useLinkPreviewQuery';
import {
  BILIBILI_EMBED_ORIGIN,
  YOUTUBE_EMBED_ORIGIN,
  buildBilibiliEmbedHtml,
  buildBilibiliEmbedUrl,
  buildYouTubeEmbedHtml,
  parseBilibiliPlaybackParams,
  shouldAllowBilibiliWebViewRequest,
} from '@/components/rich-content/link-preview/videoEmbed';
import {
  clearActiveVideoKeyIf,
  setActiveVideoKey,
  useAutoStopVideoWhenOffscreen,
  useIsVideoActive,
  type VideoContainerRef,
} from '@/components/rich-content/link-preview/videoPlayerStore';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing } from '@/theme/tokens';
import { openExternalUrl } from '@/utils/externalLink';
import { formatCount } from '@/utils/format';

const IMAGE_TRANSITION = { duration: 150, skipOnCacheHit: 'all' } as const;
const BILIBILI_HEADERS = { Referer: 'https://www.bilibili.com/' } as const;

export const YouTubePreviewCard = React.memo(function YouTubePreviewCard({
  target,
}: {
  target: YouTubePreviewTarget;
}) {
  const { colors } = useAppTheme();
  const uniqueId = useId();
  const instanceKey = `${target.key}::${uniqueId}`;
  const isPlaying = useIsVideoActive(instanceKey);
  const containerRef = useRef<VideoContainerRef | null>(null);
  const isFullscreenRef = useRef(false);

  useEffect(() => {
    if (!isPlaying) {
      isFullscreenRef.current = false;
    }
  }, [isPlaying]);

  useAutoStopVideoWhenOffscreen(containerRef, instanceKey, isPlaying, isFullscreenRef);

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
    if (
      url === 'about:blank' ||
      url.startsWith('https://www.youtube-nocookie.com/') ||
      url.startsWith('https://www.youtube.com/embed/') ||
      request.isTopFrame === false
    ) {
      return true;
    }
    if (/^https?:\/\//i.test(url)) {
      void openExternalUrl(url);
    }
    return false;
  }, []);

  const { data } = useLinkPreviewQuery(target);
  const thumbnailUrl = data?.thumbnailUrl ?? getYouTubeThumbnailUrl(target.videoId);
  const embedHtml = buildYouTubeEmbedHtml(target.videoId);

  const handlePlay = useCallback(() => {
    void Haptics.selectionAsync();
    setActiveVideoKey(instanceKey);
  }, [instanceKey]);

  const handleStop = useCallback(() => {
    void Haptics.selectionAsync();
    clearActiveVideoKeyIf(instanceKey);
  }, [instanceKey]);

  const handleOpenExternal = useCallback(() => {
    void Haptics.selectionAsync();
    void openExternalUrl(target.url);
  }, [target.url]);

  return (
    <View
      ref={containerRef}
      collapsable={false}
      style={[
        styles.card,
        {
          backgroundColor: colors.surface2,
          borderColor: colors.divider,
        },
      ]}
    >
      <View style={styles.mediaBox}>
        {isPlaying ? (
          <WebView
            source={{ html: embedHtml, baseUrl: YOUTUBE_EMBED_ORIGIN }}
            originWhitelist={['https://*', 'about:*']}
            style={styles.webview}
            allowsInlineMediaPlayback
            allowsFullscreenVideo
            mediaPlaybackRequiresUserAction={false}
            sharedCookiesEnabled={false}
            thirdPartyCookiesEnabled={false}
            setSupportMultipleWindows={false}
            javaScriptEnabled
            domStorageEnabled
            startInLoadingState
            onMessage={handleWebViewMessage}
            onShouldStartLoadWithRequest={handleShouldStartLoad}
          />
        ) : (
          <Pressable
            onPress={handlePlay}
            accessibilityRole="button"
            accessibilityLabel={data?.title ? `播放 YouTube 视频：${data.title}` : '播放 YouTube 视频'}
            style={styles.posterPressable}
          >
            <Image
              source={{ uri: thumbnailUrl }}
              style={styles.posterImage}
              contentFit="cover"
              cachePolicy="memory-disk"
              transition={IMAGE_TRANSITION}
            />
            <View style={styles.playOverlay}>
              <View style={[styles.playCircle, { backgroundColor: '#FF0000' }]}>
                <Ionicons name="play" size={22} color="#FFFFFF" style={styles.playIconOffset} />
              </View>
            </View>
            <View style={styles.brandBadge}>
              <Ionicons name="logo-youtube" size={12} color="#FF0000" />
              <Text style={styles.brandBadgeText} allowFontScaling={false}>
                YouTube
              </Text>
            </View>
          </Pressable>
        )}
      </View>

      <View style={styles.footer}>
        <Pressable
          onPress={handleOpenExternal}
          style={({ pressed }) => [styles.footerMain, { opacity: pressed ? 0.7 : 1 }]}
          accessibilityRole="link"
          accessibilityLabel={data?.title || '在外部打开 YouTube 视频'}
        >
          <Text
            numberOfLines={1}
            ellipsizeMode="tail"
            style={[styles.title, { color: colors.textPrimary }]}
          >
            {data?.title || `YouTube · ${target.videoId}`}
          </Text>
          <Text
            numberOfLines={1}
            ellipsizeMode="tail"
            style={[styles.subtitle, { color: colors.textSecondary }]}
          >
            {data?.authorName ? `${data.authorName} · YouTube` : 'YouTube 视频'}
          </Text>
        </Pressable>

        {isPlaying ? (
          <Pressable
            hitSlop={6}
            onPress={handleStop}
            accessibilityRole="button"
            accessibilityLabel="收起播放器"
            style={({ pressed }) => [
              styles.actionBtn,
              { backgroundColor: colors.card, opacity: pressed ? 0.65 : 1 },
            ]}
          >
            <Ionicons name="close" size={15} color={colors.textSecondary} />
          </Pressable>
        ) : (
          <Pressable
            hitSlop={6}
            onPress={handleOpenExternal}
            accessibilityRole="button"
            accessibilityLabel="在外部打开"
            style={({ pressed }) => [
              styles.actionBtn,
              { backgroundColor: colors.card, opacity: pressed ? 0.65 : 1 },
            ]}
          >
            <Ionicons name="open-outline" size={14} color={colors.textSecondary} />
          </Pressable>
        )}
      </View>
    </View>
  );
});

export const BilibiliPreviewCard = React.memo(function BilibiliPreviewCard({
  target,
}: {
  target: BilibiliPreviewTarget;
}) {
  const { colors } = useAppTheme();
  const uniqueId = useId();
  const instanceKey = `${target.key}::${uniqueId}`;
  const isPlaying = useIsVideoActive(instanceKey);
  const containerRef = useRef<VideoContainerRef | null>(null);
  const isFullscreenRef = useRef(false);

  useEffect(() => {
    if (!isPlaying) {
      isFullscreenRef.current = false;
    }
  }, [isPlaying]);

  useAutoStopVideoWhenOffscreen(containerRef, instanceKey, isPlaying, isFullscreenRef);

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
    return shouldAllowBilibiliWebViewRequest(request.url || '');
  }, []);

  const { data, isPending, isFetched } = useLinkPreviewQuery(target);

  const handlePlay = useCallback(() => {
    void Haptics.selectionAsync();
    setActiveVideoKey(instanceKey);
  }, [instanceKey]);

  const handleStop = useCallback(() => {
    void Haptics.selectionAsync();
    clearActiveVideoKeyIf(instanceKey);
  }, [instanceKey]);

  const handleOpenExternal = useCallback(() => {
    void Haptics.selectionAsync();
    void openExternalUrl(target.url);
  }, [target.url]);

  if (isFetched && !data) {
    return null;
  }

  if (isPending || !data) {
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
        <View style={[styles.mediaBox, { backgroundColor: colors.divider }]} />
        <View style={styles.footer}>
          <View style={styles.footerMain}>
            <View style={[styles.skeletonLine, { width: '78%', backgroundColor: colors.divider }]} />
            <View
              style={[
                styles.skeletonLineSmall,
                { width: '48%', backgroundColor: colors.divider },
              ]}
            />
          </View>
        </View>
      </View>
    );
  }

  const { page, startSec } = parseBilibiliPlaybackParams(target.url);
  const embedUrl = buildBilibiliEmbedUrl({
    bvid: data.bvid || target.bvid,
    aid: data.aid ?? target.aid,
    cid: data.cid,
    page,
    startSec,
  });
  const embedHtml = embedUrl ? buildBilibiliEmbedHtml(embedUrl) : null;

  const durationLabel = formatVideoDuration(data.durationSec);
  const metaParts: string[] = [data.authorName];
  if (typeof data.views === 'number') {
    metaParts.push(`${formatCount(data.views)} 播放`);
  }

  return (
    <View
      ref={containerRef}
      collapsable={false}
      style={[
        styles.card,
        {
          backgroundColor: colors.surface2,
          borderColor: colors.divider,
        },
      ]}
    >
      <View style={styles.mediaBox}>
        {isPlaying && embedHtml ? (
          <WebView
            source={{ html: embedHtml, baseUrl: BILIBILI_EMBED_ORIGIN }}
            originWhitelist={['https://*', 'about:*']}
            style={styles.webview}
            allowsInlineMediaPlayback
            allowsFullscreenVideo
            mediaPlaybackRequiresUserAction={false}
            sharedCookiesEnabled={false}
            thirdPartyCookiesEnabled={false}
            setSupportMultipleWindows={false}
            javaScriptEnabled
            domStorageEnabled
            startInLoadingState
            onMessage={handleWebViewMessage}
            onShouldStartLoadWithRequest={handleShouldStartLoad}
          />
        ) : (
          <Pressable
            onPress={embedHtml ? handlePlay : handleOpenExternal}
            accessibilityRole="button"
            accessibilityLabel={`播放哔哩哔哩视频：${data.title}`}
            style={styles.posterPressable}
          >
            <Image
              source={{ uri: data.coverUrl, headers: BILIBILI_HEADERS }}
              style={styles.posterImage}
              contentFit="cover"
              cachePolicy="memory-disk"
              transition={IMAGE_TRANSITION}
            />
            <View style={styles.playOverlay}>
              <View style={[styles.playCircle, { backgroundColor: '#FB7299' }]}>
                <Ionicons name="play" size={22} color="#FFFFFF" style={styles.playIconOffset} />
              </View>
            </View>
            <View style={styles.brandBadge}>
              <Ionicons name="tv-outline" size={12} color="#FB7299" />
              <Text style={styles.brandBadgeText} allowFontScaling={false}>
                bilibili
              </Text>
            </View>
            {durationLabel ? (
              <View style={styles.durationBadge}>
                <Text style={styles.durationText} allowFontScaling={false}>
                  {durationLabel}
                </Text>
              </View>
            ) : null}
          </Pressable>
        )}
      </View>

      <View style={styles.footer}>
        <Pressable
          onPress={handleOpenExternal}
          style={({ pressed }) => [styles.footerMain, { opacity: pressed ? 0.7 : 1 }]}
          accessibilityRole="link"
          accessibilityLabel={`在外部打开哔哩哔哩视频：${data.title}`}
        >
          <Text
            numberOfLines={1}
            ellipsizeMode="tail"
            style={[styles.title, { color: colors.textPrimary }]}
          >
            {data.title}
          </Text>
          <Text
            numberOfLines={1}
            ellipsizeMode="tail"
            style={[styles.subtitle, { color: colors.textSecondary }]}
          >
            {metaParts.join(' · ')}
          </Text>
        </Pressable>

        {isPlaying ? (
          <Pressable
            hitSlop={6}
            onPress={handleStop}
            accessibilityRole="button"
            accessibilityLabel="收起播放器"
            style={({ pressed }) => [
              styles.actionBtn,
              { backgroundColor: colors.card, opacity: pressed ? 0.65 : 1 },
            ]}
          >
            <Ionicons name="close" size={15} color={colors.textSecondary} />
          </Pressable>
        ) : (
          <Pressable
            hitSlop={6}
            onPress={handleOpenExternal}
            accessibilityRole="button"
            accessibilityLabel="在外部打开"
            style={({ pressed }) => [
              styles.actionBtn,
              { backgroundColor: colors.card, opacity: pressed ? 0.65 : 1 },
            ]}
          >
            <Ionicons name="open-outline" size={14} color={colors.textSecondary} />
          </Pressable>
        )}
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  card: {
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  mediaBox: {
    width: '100%',
    aspectRatio: 16 / 9,
    backgroundColor: '#000000',
    overflow: 'hidden',
  },
  webview: {
    flex: 1,
    backgroundColor: '#000000',
  },
  posterPressable: {
    flex: 1,
  },
  posterImage: {
    width: '100%',
    height: '100%',
  },
  playOverlay: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.18)',
  },
  playCircle: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.28,
    shadowRadius: 6,
    elevation: 4,
  },
  playIconOffset: {
    marginLeft: 2,
  },
  brandBadge: {
    position: 'absolute',
    top: 8,
    left: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(0, 0, 0, 0.64)',
  },
  brandBadgeText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '600',
  },
  durationBadge: {
    position: 'absolute',
    right: 8,
    bottom: 8,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
    backgroundColor: 'rgba(0, 0, 0, 0.72)',
  },
  durationText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  footer: {
    height: 54,
    paddingHorizontal: spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  footerMain: {
    flex: 1,
    minWidth: 0,
    justifyContent: 'center',
    gap: 2,
  },
  title: {
    fontSize: 13,
    fontWeight: '600',
    lineHeight: 18,
  },
  subtitle: {
    fontSize: 12,
    lineHeight: 16,
  },
  actionBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  skeletonLine: {
    height: 13,
    borderRadius: 4,
    marginBottom: 6,
  },
  skeletonLineSmall: {
    height: 10,
    borderRadius: 4,
  },
});
