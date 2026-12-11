import {
  Background,
  Button,
  HStack,
  Image,
  Rectangle,
  Spacer,
  Text,
  VStack,
} from '@expo/ui/swift-ui';
import {
  aspectRatio,
  background,
  buttonStyle,
  clipped,
  containerBackground,
  contentShape,
  font,
  foregroundStyle,
  frame,
  lineLimit,
  multilineTextAlignment,
  padding,
  resizable,
  shadow,
  shapes,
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
  const rawIndex =
    typeof props?.activeIndex === 'number' && Number.isFinite(props.activeIndex)
      ? Math.trunc(props.activeIndex)
      : 0;
  const safeIndex =
    topics.length > 0 ? ((rawIndex % topics.length) + topics.length) % topics.length : 0;
  const nextIndex = topics.length > 0 ? (safeIndex + 1) % topics.length : 0;
  const canSwitch = topics.length > 1;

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

  const bottomScrimGradient: ShapeStyle = {
    type: 'linearGradient',
    colors: ['rgba(0, 0, 0, 0)', 'rgba(0, 0, 0, 0.52)', 'rgba(0, 0, 0, 0.84)'],
    startPoint: { x: 0.5, y: 0 },
    endPoint: { x: 0.5, y: 1 },
  };

  const renderPosterCard = (topic: WidgetPosterTopic, variant: 'small' | 'medium') => {
    const imageUri =
      typeof topic.imageUri === 'string' && topic.imageUri.startsWith('file://')
        ? topic.imageUri
        : '';
    const hasImage = Boolean(imageUri);
    const rank = typeof topic.rank === 'number' && topic.rank > 0 ? topic.rank : 1;
    const isSmall = variant === 'small';
    const visualBtnSize = isSmall ? 22 : 24;
    const hitBtnSize = isSmall ? 28 : 30;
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
          modifiers={[frame({ maxWidth: Infinity, maxHeight: Infinity, alignment: 'topLeading' })]}
        >
          {canSwitch ? (
            <HStack
              alignment="center"
              modifiers={[
                frame({ maxWidth: Infinity, alignment: 'trailing' }),
                padding({ top: isSmall ? 7 : 9, trailing: isSmall ? 7 : 9 }),
              ]}
            >
              <Button
                target="poster_next"
                onPress={(() => ({ activeIndex: nextIndex })) as unknown as () => void}
                modifiers={[buttonStyle('plain')]}
              >
                <VStack
                  alignment="center"
                  modifiers={[
                    frame({ width: hitBtnSize, height: hitBtnSize, alignment: 'center' }),
                    contentShape(shapes.rectangle()),
                  ]}
                >
                  <VStack
                    alignment="center"
                    modifiers={[
                      frame({ width: visualBtnSize, height: visualBtnSize, alignment: 'center' }),
                      background('rgba(18, 18, 22, 0.28)', shapes.circle()),
                    ]}
                  >
                    <Image
                      systemName="arrow.triangle.2.circlepath"
                      size={isSmall ? 10 : 11}
                      color="rgba(255, 255, 255, 0.72)"
                    />
                  </VStack>
                </VStack>
              </Button>
            </HStack>
          ) : null}

          <Spacer />

          <VStack
            alignment="leading"
            spacing={0}
            modifiers={[
              frame({ maxWidth: Infinity, alignment: 'bottomLeading' }),
              padding({
                top: isSmall ? 26 : 30,
                horizontal: isSmall ? 12 : 15,
                bottom: isSmall ? 11 : 13,
              }),
              background(bottomScrimGradient),
            ]}
          >
            <Text
              modifiers={[
                font({ size: titleSize, weight: titleWeight }),
                foregroundStyle('#FFFFFF'),
                lineLimit(titleLines),
                shadow({ color: 'rgba(0, 0, 0, 0.55)', radius: 4, x: 0, y: 1 }),
              ]}
            >
              {topic.title}
            </Text>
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

  return renderPosterCard(topics[safeIndex], family === 'systemSmall' ? 'small' : 'medium');
}

export const HotTopicPosterWidget: HotTopicPosterWidgetHandle = createWidget(
  HOT_TOPIC_POSTER_WIDGET_NAME,
  HotTopicPosterWidgetLayout,
  INITIAL_HOT_TOPIC_POSTER_WIDGET_PROPS,
);
