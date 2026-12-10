import { Background, HStack, Image, Rectangle, Spacer, Text, VStack } from '@expo/ui/swift-ui';
import {
  aspectRatio,
  background,
  clipped,
  containerBackground,
  cornerRadius,
  fixedSize,
  font,
  foregroundStyle,
  frame,
  lineLimit,
  monospacedDigit,
  multilineTextAlignment,
  padding,
  resizable,
  shadow,
  widgetURL,
  type ShapeStyle,
} from '@expo/ui/swift-ui/modifiers';
import { createWidget, type WidgetEnvironment } from 'expo-widgets';

import {
  HOT_TOPIC_POSTER_WIDGET_NAME,
  INITIAL_HOT_TOPIC_POSTER_WIDGET_PROPS,
  type HotTopicPosterWidgetHandle,
  type HotTopicPosterWidgetProps,
  type WidgetPosterTopic,
} from './types';

function HotTopicPosterWidgetLayout(
  props: HotTopicPosterWidgetProps,
  environment: WidgetEnvironment,
) {
  'widget';

  const family = environment?.widgetFamily ?? 'systemMedium';
  const topics = Array.isArray(props?.topics) ? props.topics : [];
  const totalCount =
    typeof props?.totalCount === 'number' && props.totalCount > 0
      ? props.totalCount
      : topics.length;

  const getFallbackGradient = (rank: number): ShapeStyle => {
    const palettes: [string, string][] = [
      ['#2B2326', '#171923'],
      ['#1D273B', '#12151E'],
      ['#1B2A2E', '#12161A'],
    ];
    const index =
      (((rank > 0 ? rank - 1 : 0) % palettes.length) + palettes.length) % palettes.length;
    return {
      type: 'linearGradient',
      colors: palettes[index],
      startPoint: { x: 0.5, y: 0 },
      endPoint: { x: 0.5, y: 1 },
    };
  };

  const formatReplies = (replies: number): string => {
    const count = typeof replies === 'number' && replies > 0 ? replies : 0;
    if (count >= 1000) {
      return `${(count / 1000).toFixed(1)}k`;
    }
    return String(count);
  };

  const renderPosterCard = (topic: WidgetPosterTopic, variant: 'small' | 'medium') => {
    const imageUri =
      typeof topic.imageUri === 'string' && topic.imageUri.startsWith('file://')
        ? topic.imageUri
        : '';
    const hasImage = Boolean(imageUri);
    const rank = typeof topic.rank === 'number' && topic.rank > 0 ? topic.rank : 1;
    const isTopThree = rank <= 3;
    const nodeLabel = topic.nodeTitle || 'V2EX';
    const isSmall = variant === 'small';

    const cardPadding = isSmall
      ? { horizontal: 12, vertical: 11 }
      : { horizontal: 15, vertical: 13 };
    const titleSize = isSmall ? 13.5 : 15.5;
    const titleWeight = isSmall ? 'semibold' : 'bold';
    const titleLines = isSmall ? 3 : 2;

    return (
      <Background
        alignment="center"
        modifiers={[
          frame({ maxWidth: Infinity, maxHeight: Infinity }),
          clipped(),
          containerBackground('#121216', 'widget'),
          widgetURL(`v2pal://topic/${topic.id}`),
        ]}
      >
        <Background.Content>
          {hasImage ? (
            <Image
              uiImage={imageUri}
              modifiers={[resizable(), aspectRatio({ contentMode: 'fill' })]}
            />
          ) : (
            <Rectangle modifiers={[foregroundStyle(getFallbackGradient(rank))]} />
          )}
        </Background.Content>

        <VStack
          alignment="leading"
          spacing={0}
          modifiers={[
            frame({ maxWidth: Infinity, maxHeight: Infinity, alignment: 'topLeading' }),
            padding(cardPadding),
          ]}
        >
          <HStack alignment="center" spacing={6}>
            <HStack
              alignment="center"
              spacing={3}
              modifiers={[
                padding({ horizontal: 7, vertical: 3 }),
                background('rgba(18, 18, 22, 0.58)'),
                cornerRadius(999),
              ]}
            >
              <Text
                modifiers={[
                  font({ size: 10.5, weight: 'bold' }),
                  foregroundStyle(isTopThree ? '#FFAA66' : 'rgba(255, 255, 255, 0.9)'),
                  monospacedDigit(),
                  fixedSize({ horizontal: true, vertical: false }),
                ]}
              >
                {`#${rank}`}
              </Text>
              <Text
                modifiers={[
                  font({ size: 10.5, weight: 'regular' }),
                  foregroundStyle('rgba(255, 255, 255, 0.65)'),
                  fixedSize({ horizontal: true, vertical: false }),
                ]}
              >
                ·
              </Text>
              <Text
                modifiers={[
                  font({ size: 10.5, weight: 'semibold' }),
                  foregroundStyle('#FFFFFF'),
                  lineLimit(1),
                ]}
              >
                {nodeLabel}
              </Text>
            </HStack>

            <Spacer />

            <HStack
              alignment="center"
              spacing={3}
              modifiers={[
                padding({ horizontal: 7, vertical: 3 }),
                background('rgba(18, 18, 22, 0.58)'),
                cornerRadius(999),
              ]}
            >
              <Image systemName="bubble.left.fill" size={9} color="rgba(255, 255, 255, 0.88)" />
              <Text
                modifiers={[
                  font({ size: 10.5, weight: 'semibold' }),
                  foregroundStyle('#FFFFFF'),
                  monospacedDigit(),
                  fixedSize({ horizontal: true, vertical: false }),
                ]}
              >
                {formatReplies(topic.replies)}
              </Text>
            </HStack>
          </HStack>

          <Spacer />

          <VStack alignment="leading" spacing={isSmall ? 2 : 4}>
            <Text
              modifiers={[
                font({ size: titleSize, weight: titleWeight }),
                foregroundStyle('#FFFFFF'),
                lineLimit(titleLines),
                shadow({ color: 'rgba(0, 0, 0, 0.72)', radius: 5, x: 0, y: 1 }),
              ]}
            >
              {topic.title}
            </Text>

            {!isSmall ? (
              <HStack alignment="center" spacing={6}>
                <Text
                  modifiers={[
                    font({ size: 11, weight: 'medium' }),
                    foregroundStyle('rgba(255, 255, 255, 0.85)'),
                    lineLimit(1),
                    shadow({ color: 'rgba(0, 0, 0, 0.72)', radius: 4, x: 0, y: 1 }),
                  ]}
                >
                  {topic.username ? `@${topic.username}` : nodeLabel}
                </Text>
                <Spacer />
                <Text
                  modifiers={[
                    font({ size: 10, weight: 'medium' }),
                    foregroundStyle('rgba(255, 255, 255, 0.75)'),
                    monospacedDigit(),
                    fixedSize({ horizontal: true, vertical: false }),
                    shadow({ color: 'rgba(0, 0, 0, 0.72)', radius: 4, x: 0, y: 1 }),
                  ]}
                >
                  {totalCount > 1 ? `今日热议 · ${rank}/${totalCount}` : '今日热议'}
                </Text>
              </HStack>
            ) : null}
          </VStack>
        </VStack>
      </Background>
    );
  };

  if (topics.length === 0) {
    return (
      <VStack
        alignment="center"
        spacing={6}
        modifiers={[
          frame({ maxWidth: Infinity, maxHeight: Infinity, alignment: 'center' }),
          padding({ all: 16 }),
          background(getFallbackGradient(1)),
          containerBackground('#121216', 'widget'),
          widgetURL('v2pal://'),
        ]}
      >
        <Image systemName="flame.fill" size={22} color="#FF5A1F" />
        <Text modifiers={[font({ size: 14, weight: 'semibold' }), foregroundStyle('#FFFFFF')]}>
          热议画报
        </Text>
        <Text
          modifiers={[
            font({ size: 11, weight: 'regular' }),
            foregroundStyle('rgba(255, 255, 255, 0.72)'),
            multilineTextAlignment('center'),
          ]}
        >
          打开 App 同步今日热议图文
        </Text>
      </VStack>
    );
  }

  return renderPosterCard(topics[0], family === 'systemSmall' ? 'small' : 'medium');
}

export const HotTopicPosterWidget: HotTopicPosterWidgetHandle = createWidget(
  HOT_TOPIC_POSTER_WIDGET_NAME,
  HotTopicPosterWidgetLayout,
  INITIAL_HOT_TOPIC_POSTER_WIDGET_PROPS,
);
