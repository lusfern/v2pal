import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { ScrollViewMarker } from 'react-native-screens/experimental';

import { useTopicsFeed, type TopicSummary } from '@/api';
import { useImageService } from '@/store/ImageServiceProvider';
import { useModeration } from '@/store/ModerationProvider';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing, typography } from '@/theme/tokens';
import { isDrawerGestureBlockingTap } from '@/utils/drawerGestureGuard';
import { formatCount } from '@/utils/format';

export const HOT_HEADER_HEIGHT = 152;

const SKELETON_ITEMS = [0, 1, 2, 3];

interface RankedHotTopic {
  topic: TopicSummary;
  rank: number;
}

function shuffleWithSeed<T>(items: readonly T[], seed: number): T[] {
  const result = [...items];
  let state = seed >>> 0;
  for (let i = result.length - 1; i > 0; i -= 1) {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    const rand = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    const j = Math.floor(rand * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

interface HotTopicsHeaderProps {
  /** 可选：为每条热门主题提供背景图 URI，留空则使用生图服务配置或默认纯色卡片 */
  getBackgroundUri?: (topic: TopicSummary, index: number) => string | undefined;
}

interface HotTopicCardProps {
  topic: TopicSummary;
  rank: number;
  bgUri?: string;
  onPress: (topic: TopicSummary) => void;
}

function HotTopicCard({ topic, rank, bgUri, onPress }: HotTopicCardProps) {
  const { colors } = useAppTheme();
  const [imageStatus, setImageStatus] = useState<'idle' | 'loaded' | 'error'>('idle');

  useEffect(() => {
    setImageStatus('idle');
  }, [bgUri]);

  const isTopThree = rank <= 3;
  const shouldRenderImage = Boolean(bgUri) && imageStatus !== 'error';
  const showImageBg = Boolean(bgUri) && imageStatus === 'loaded';

  return (
    <Pressable
      onPress={() => onPress(topic)}
      style={({ pressed }) => [
        styles.card,
        {
          backgroundColor: pressed ? colors.surface2 : colors.canvas,
          borderColor: showImageBg ? 'transparent' : colors.divider,
        },
      ]}
    >
      {/* 背景图层：仅在图片成功加载后显示原图 + 底部渐变遮罩，上半部分保持完全清晰 */}
      {shouldRenderImage && bgUri ? (
        <Image
          source={{ uri: bgUri }}
          style={[StyleSheet.absoluteFill, !showImageBg && styles.hiddenImage]}
          contentFit="cover"
          transition={150}
          onLoad={() => setImageStatus('loaded')}
          onError={() => setImageStatus('error')}
        />
      ) : null}
      {showImageBg ? <View style={[StyleSheet.absoluteFill, styles.bgBottomGradient]} /> : null}

      {showImageBg ? (
        /* 有背景图时：隐藏排名、回复数和板块，仅保留底部渐变与标题，最大化露出图片 */
        <>
          <View style={styles.spacer} />
          <Text style={[styles.cardTitle, styles.cardTitleOnImage]} numberOfLines={2}>
            {topic.title}
          </Text>
        </>
      ) : (
        <>
          {/* Top row: Rank + Replies */}
          <View style={styles.cardTop}>
            <View
              style={[
                styles.rankBadge,
                {
                  backgroundColor: isTopThree ? `${colors.brand}1A` : colors.surface2,
                },
              ]}
            >
              <Text
                style={[
                  styles.rankText,
                  {
                    color: isTopThree ? colors.brand : colors.textSecondary,
                  },
                ]}
                allowFontScaling={false}
              >
                #{rank}
              </Text>
            </View>

            <View style={styles.spacer} />

            <View style={styles.repliesWrap}>
              <Ionicons name="chatbubble-outline" size={11} color={colors.iconInactive} />
              <Text
                style={[styles.metaText, { color: colors.textSecondary }]}
                allowFontScaling={false}
              >
                {formatCount(topic.replies)}
              </Text>
            </View>
          </View>

          {/* Title */}
          <Text style={[styles.cardTitle, { color: colors.textPrimary }]} numberOfLines={3}>
            {topic.title}
          </Text>

          {/* Footer: Node */}
          <View style={styles.cardFooter}>
            <Text
              style={[styles.metaText, { color: colors.textTertiary }]}
              numberOfLines={1}
              allowFontScaling={false}
            >
              {topic.node?.title || topic.node?.name || topic.member?.username || 'V2EX'}
            </Text>
          </View>
        </>
      )}
    </Pressable>
  );
}

export function HotTopicsHeader({ getBackgroundUri }: HotTopicsHeaderProps) {
  const { colors } = useAppTheme();
  const { data, isLoading, isRefetching, dataUpdatedAt } = useTopicsFeed('hot');
  const { getTopicImageUrl } = useImageService();
  const { isUserBlocked, isTopicHidden } = useModeration();
  const [mountSeed] = useState(() => Math.floor(Math.random() * 0x7fffffff));

  const hotTopics = useMemo<RankedHotTopic[]>(() => {
    const filtered = (data?.pages[0]?.items ?? [])
      .filter((item) => !isTopicHidden(item.id) && !isUserBlocked(item.member?.username))
      .slice(0, 10)
      .map((topic, index) => ({ topic, rank: index + 1 }));
    const seed =
      (mountSeed ^ (dataUpdatedAt >>> 0) ^ Math.floor(dataUpdatedAt / 0x100000000)) >>> 0;
    return shuffleWithSeed(filtered, seed);
  }, [data, dataUpdatedAt, isTopicHidden, isUserBlocked, mountSeed]);

  const handlePressTopic = (topic: TopicSummary) => {
    if (isDrawerGestureBlockingTap()) return;
    void Haptics.selectionAsync();
    router.push({ pathname: '/topic/[id]', params: { id: String(topic.id) } });
  };

  const scrollView = (
    <ScrollView
      horizontal
      nestedScrollEnabled
      contentInsetAdjustmentBehavior="never"
      automaticallyAdjustContentInsets={false}
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.scrollContent}
    >
      {(isLoading || isRefetching) && hotTopics.length === 0
        ? SKELETON_ITEMS.map((idx) => (
            <View
              key={idx}
              style={[
                styles.card,
                {
                  backgroundColor: colors.surface2,
                  borderColor: colors.divider,
                },
              ]}
            >
              <View style={[styles.skeletonLineShort, { backgroundColor: colors.divider }]} />
              <View style={[styles.skeletonLineLong, { backgroundColor: colors.divider }]} />
              <View style={[styles.skeletonLineMed, { backgroundColor: colors.divider }]} />
            </View>
          ))
        : hotTopics.map(({ topic, rank }, index) => {
            const bgUri =
              getBackgroundUri?.(topic, index) ?? getTopicImageUrl(topic.id) ?? undefined;
            return (
              <HotTopicCard
                key={topic.id}
                topic={topic}
                rank={rank}
                bgUri={bgUri}
                onPress={handlePressTopic}
              />
            );
          })}
    </ScrollView>
  );

  return (
    <View style={[styles.wrapper, { backgroundColor: colors.card }]}>
      <View style={styles.titleRow}>
        <Ionicons name="flame" size={14} color={colors.brand} />
        <Text
          style={[typography.sectionHeader, { color: colors.textPrimary }]}
          allowFontScaling={false}
        >
          今日热议
        </Text>
      </View>

      {Platform.OS === 'ios' ? (
        <ScrollViewMarker
          scrollEdgeEffects={{
            top: 'hidden',
            bottom: 'hidden',
            left: 'hidden',
            right: 'hidden',
          }}
        >
          {scrollView}
        </ScrollViewMarker>
      ) : (
        scrollView
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    height: HOT_HEADER_HEIGHT,
    paddingTop: spacing.sm,
    paddingBottom: spacing.xs,
    justifyContent: 'space-between',
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: spacing.lg,
    marginBottom: 6,
  },
  scrollContent: {
    paddingHorizontal: spacing.lg,
    gap: 8,
    alignItems: 'center',
  },
  card: {
    width: 156,
    height: 112,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 10,
    justifyContent: 'space-between',
    overflow: 'hidden',
  },
  bgBottomGradient: {
    backgroundImage:
      'linear-gradient(to bottom, rgba(0, 0, 0, 0) 0%, rgba(0, 0, 0, 0) 45%, rgba(0, 0, 0, 0.55) 75%, rgba(0, 0, 0, 0.85) 100%)',
  },
  hiddenImage: {
    opacity: 0,
  },
  cardTitleOnImage: {
    color: '#FFFFFF',
    fontSize: 12.5,
    lineHeight: 16,
    textShadowColor: 'rgba(0, 0, 0, 0.45)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  cardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  rankBadge: {
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: radius.soft,
  },
  rankText: {
    fontSize: 10,
    fontWeight: '700',
  },
  spacer: {
    flex: 1,
  },
  repliesWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  cardTitle: {
    fontSize: 13,
    fontWeight: '600',
    lineHeight: 17,
    letterSpacing: -0.1,
  },
  cardFooter: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  metaText: {
    fontSize: 11,
    lineHeight: 14,
  },
  skeletonLineShort: {
    width: 44,
    height: 11,
    borderRadius: 4,
  },
  skeletonLineLong: {
    width: '90%',
    height: 13,
    borderRadius: 4,
  },
  skeletonLineMed: {
    width: '60%',
    height: 11,
    borderRadius: 4,
  },
});
