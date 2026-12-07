import { Divider, HStack, Image, Link, Spacer, Text, VStack } from '@expo/ui/swift-ui';
import {
  background,
  containerBackground,
  cornerRadius,
  font,
  foregroundStyle,
  frame,
  lineLimit,
  monospacedDigit,
  multilineTextAlignment,
  padding,
  widgetURL,
} from '@expo/ui/swift-ui/modifiers';
import { createWidget, type WidgetEnvironment } from 'expo-widgets';

import {
  HOT_TOPICS_WIDGET_NAME,
  INITIAL_HOT_TOPICS_WIDGET_PROPS,
  type HotTopicsWidgetHandle,
  type HotTopicsWidgetProps,
} from './types';

function HotTopicsWidgetLayout(
  props: HotTopicsWidgetProps,
  environment: WidgetEnvironment,
) {
  'widget';

  const isDark = environment?.colorScheme === 'dark';
  const family = environment?.widgetFamily ?? 'systemMedium';
  const topics = Array.isArray(props?.topics) ? props.topics : [];
  const updatedAt = typeof props?.updatedAt === 'string' ? props.updatedAt : '';

  const bgColor = isDark ? '#1C1C1E' : '#FFFFFF';
  const surfaceColor = isDark ? '#2C2C2E' : '#F2F3F5';
  const textPrimary = isDark ? '#F2F2F7' : '#1A1A1B';
  const textSecondary = isDark ? '#8E8E93' : '#7C7C7C';
  const brandColor = isDark ? '#FF5A1F' : '#FF4500';
  const rankSecondColor = isDark ? '#FFAA66' : '#FF8717';
  const rankThirdColor = '#FFB000';

  const getRankColor = (index: number) => {
    if (index === 0) return brandColor;
    if (index === 1) return rankSecondColor;
    if (index === 2) return rankThirdColor;
    return textSecondary;
  };

  if (topics.length === 0) {
    return (
      <VStack
        alignment="center"
        spacing={6}
        modifiers={[
          frame({ maxWidth: Infinity, maxHeight: Infinity, alignment: 'center' }),
          containerBackground(bgColor, 'widget'),
          widgetURL('v2pal://'),
        ]}
      >
        <Image systemName="flame.fill" size={22} color={brandColor} />
        <Text
          modifiers={[
            font({ size: 13, weight: 'semibold' }),
            foregroundStyle(textPrimary),
          ]}
        >
          今日热帖
        </Text>
        <Text
          modifiers={[
            font({ size: 11, weight: 'regular' }),
            foregroundStyle(textSecondary),
            multilineTextAlignment('center'),
          ]}
        >
          打开 App 同步今日热门主题
        </Text>
      </VStack>
    );
  }

  if (family === 'systemSmall') {
    const smallTopics = topics.slice(0, 3);
    return (
      <VStack
        alignment="leading"
        spacing={6}
        modifiers={[
          frame({ maxWidth: Infinity, maxHeight: Infinity, alignment: 'topLeading' }),
          containerBackground(bgColor, 'widget'),
          widgetURL(`v2pal://topic/${smallTopics[0].id}`),
        ]}
      >
        <HStack alignment="center" spacing={4}>
          <Image systemName="flame.fill" size={11} color={brandColor} />
          <Text
            modifiers={[
              font({ size: 11, weight: 'bold' }),
              foregroundStyle(textPrimary),
            ]}
          >
            今日热帖
          </Text>
          <Spacer />
          <Text
            modifiers={[
              font({ size: 10, weight: 'semibold' }),
              foregroundStyle(textSecondary),
            ]}
          >
            V2Pal
          </Text>
        </HStack>

        <VStack alignment="leading" spacing={6}>
          {smallTopics.map((topic, index) => (
            <HStack key={String(topic.id)} alignment="top" spacing={5}>
              <Text
                modifiers={[
                  font({ size: 11, weight: 'bold' }),
                  foregroundStyle(getRankColor(index)),
                  frame({ width: 12, alignment: 'center' }),
                  monospacedDigit(),
                ]}
              >
                {String(index + 1)}
              </Text>
              <Text
                modifiers={[
                  font({ size: 11, weight: 'medium' }),
                  foregroundStyle(textPrimary),
                  lineLimit(2),
                ]}
              >
                {topic.title}
              </Text>
            </HStack>
          ))}
        </VStack>

        <Spacer />
      </VStack>
    );
  }

  if (family === 'systemMedium') {
    const mediumTopics = topics.slice(0, 5);
    return (
      <VStack
        alignment="leading"
        spacing={5}
        modifiers={[
          frame({ maxWidth: Infinity, maxHeight: Infinity, alignment: 'topLeading' }),
          containerBackground(bgColor, 'widget'),
          widgetURL('v2pal://'),
        ]}
      >
        <HStack alignment="center" spacing={5}>
          <Image systemName="flame.fill" size={12} color={brandColor} />
          <Text
            modifiers={[
              font({ size: 12, weight: 'bold' }),
              foregroundStyle(textPrimary),
            ]}
          >
            今日热帖
          </Text>
          <Spacer />
          {updatedAt ? (
            <Text
              modifiers={[
                font({ size: 10, weight: 'regular' }),
                foregroundStyle(textSecondary),
                monospacedDigit(),
              ]}
            >
              {updatedAt}
            </Text>
          ) : null}
        </HStack>

        <VStack alignment="leading" spacing={4}>
          {mediumTopics.map((topic, index) => (
            <Link key={String(topic.id)} destination={`v2pal://topic/${topic.id}`}>
              <HStack alignment="center" spacing={6}>
                <Text
                  modifiers={[
                    font({ size: 11, weight: 'bold' }),
                    foregroundStyle(getRankColor(index)),
                    frame({ width: 14, alignment: 'center' }),
                    monospacedDigit(),
                  ]}
                >
                  {String(index + 1)}
                </Text>
                <Text
                  modifiers={[
                    font({ size: 12, weight: 'medium' }),
                    foregroundStyle(textPrimary),
                    lineLimit(1),
                  ]}
                >
                  {topic.title}
                </Text>
                <Spacer />
                <Text
                  modifiers={[
                    font({ size: 9, weight: 'medium' }),
                    foregroundStyle(textSecondary),
                    padding({ horizontal: 4, vertical: 1 }),
                    background(surfaceColor),
                    cornerRadius(4),
                    lineLimit(1),
                  ]}
                >
                  {topic.nodeTitle}
                </Text>
                <Text
                  modifiers={[
                    font({ size: 10, weight: 'semibold' }),
                    foregroundStyle(textSecondary),
                    monospacedDigit(),
                    frame({ minWidth: 20, alignment: 'trailing' }),
                  ]}
                >
                  {String(topic.replies)}
                </Text>
              </HStack>
            </Link>
          ))}
        </VStack>

        <Spacer />
      </VStack>
    );
  }

  // systemLarge (and systemExtraLarge fallback)
  const largeTopics = topics.slice(0, 7);
  return (
    <VStack
      alignment="leading"
      spacing={6}
      modifiers={[
        frame({ maxWidth: Infinity, maxHeight: Infinity, alignment: 'topLeading' }),
        containerBackground(bgColor, 'widget'),
        widgetURL('v2pal://'),
      ]}
    >
      <HStack alignment="center" spacing={6}>
        <Image systemName="flame.fill" size={14} color={brandColor} />
        <Text
          modifiers={[
            font({ size: 15, weight: 'bold' }),
            foregroundStyle(textPrimary),
          ]}
        >
          V2EX 今日热帖
        </Text>
        <Spacer />
        {updatedAt ? (
          <Text
            modifiers={[
              font({ size: 11, weight: 'regular' }),
              foregroundStyle(textSecondary),
              monospacedDigit(),
            ]}
          >
            {`更新于 ${updatedAt}`}
          </Text>
        ) : null}
      </HStack>

      <Divider />

      <VStack alignment="leading" spacing={6}>
        {largeTopics.map((topic, index) => (
          <VStack key={String(topic.id)} alignment="leading" spacing={6}>
            <Link destination={`v2pal://topic/${topic.id}`}>
              <HStack alignment="center" spacing={8}>
                <Text
                  modifiers={[
                    font({ size: 12, weight: 'bold' }),
                    foregroundStyle(index < 3 ? '#FFFFFF' : textSecondary),
                    frame({ width: 18, height: 18, alignment: 'center' }),
                    background(index < 3 ? getRankColor(index) : surfaceColor),
                    cornerRadius(5),
                    monospacedDigit(),
                  ]}
                >
                  {String(index + 1)}
                </Text>
                <VStack alignment="leading" spacing={2}>
                  <Text
                    modifiers={[
                      font({ size: 13, weight: 'semibold' }),
                      foregroundStyle(textPrimary),
                      lineLimit(1),
                    ]}
                  >
                    {topic.title}
                  </Text>
                  <Text
                    modifiers={[
                      font({ size: 11, weight: 'regular' }),
                      foregroundStyle(textSecondary),
                      lineLimit(1),
                    ]}
                  >
                    {topic.username
                      ? `${topic.nodeTitle} · ${topic.username}`
                      : topic.nodeTitle}
                  </Text>
                </VStack>
                <Spacer />
                <Text
                  modifiers={[
                    font({ size: 11, weight: 'semibold' }),
                    foregroundStyle(textSecondary),
                    padding({ horizontal: 6, vertical: 2 }),
                    background(surfaceColor),
                    cornerRadius(6),
                    monospacedDigit(),
                  ]}
                >
                  {String(topic.replies)}
                </Text>
              </HStack>
            </Link>
            {index < largeTopics.length - 1 ? <Divider /> : null}
          </VStack>
        ))}
      </VStack>

      <Spacer />
    </VStack>
  );
}

export const HotTopicsWidget: HotTopicsWidgetHandle = createWidget(
  HOT_TOPICS_WIDGET_NAME,
  HotTopicsWidgetLayout,
  INITIAL_HOT_TOPICS_WIDGET_PROPS,
);
