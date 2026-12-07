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
  INITIAL_NODE_TOPICS_WIDGET_PROPS,
  NODE_TOPICS_WIDGET_NAME,
  type NodeTopicsWidgetConfiguration,
  type NodeTopicsWidgetHandle,
  type NodeTopicsWidgetProps,
} from './types';

function NodeTopicsWidgetLayout(
  props: NodeTopicsWidgetProps,
  environment: WidgetEnvironment<NodeTopicsWidgetConfiguration>,
) {
  'widget';

  const isDark = environment?.colorScheme === 'dark';
  const family = environment?.widgetFamily ?? 'systemMedium';
  const rawConfigNode = environment?.configuration?.node;
  const fallbackNode =
    typeof props?.defaultNodeName === 'string' && props.defaultNodeName.trim()
      ? props.defaultNodeName.trim()
      : 'programmer';
  const nodeName =
    typeof rawConfigNode === 'string' && rawConfigNode.trim() ? rawConfigNode.trim() : fallbackNode;

  const bucket = props?.nodesByName?.[nodeName];
  const nodeTitle =
    (typeof bucket?.nodeTitle === 'string' && bucket.nodeTitle.trim()) ||
    (typeof props?.nodeTitles?.[nodeName] === 'string' && props.nodeTitles[nodeName].trim()) ||
    nodeName;
  const topics = Array.isArray(bucket?.topics) ? bucket.topics : [];
  const nodeUrl = `v2pal://node/${encodeURIComponent(nodeName)}?widgetSync=1`;

  const bgColor = isDark ? '#1C1C1E' : '#FFFFFF';
  const surfaceColor = isDark ? '#2C2C2E' : '#F2F3F5';
  const textPrimary = isDark ? '#F2F2F7' : '#1A1A1B';
  const textSecondary = isDark ? '#8E8E93' : '#7C7C7C';
  const accentColor = isDark ? '#4BA3FF' : '#0079D3';
  const accentSoftBg = isDark ? '#1B2D42' : '#EBF4FD';

  if (topics.length === 0) {
    return (
      <VStack
        alignment="center"
        spacing={6}
        modifiers={[
          frame({ maxWidth: Infinity, maxHeight: Infinity, alignment: 'center' }),
          containerBackground(bgColor, 'widget'),
          widgetURL(nodeUrl),
        ]}
      >
        <Image systemName="number.circle.fill" size={24} color={accentColor} />
        <Text
          modifiers={[
            font({ size: 14, weight: 'semibold' }),
            foregroundStyle(textPrimary),
            lineLimit(1),
          ]}
        >
          {nodeTitle}
        </Text>
        <Text
          modifiers={[
            font({ size: 10, weight: 'medium' }),
            foregroundStyle(accentColor),
            padding({ horizontal: 6, vertical: 2 }),
            background(accentSoftBg),
            cornerRadius(5),
            lineLimit(1),
          ]}
        >
          {`/${nodeName}`}
        </Text>
        <Text
          modifiers={[
            font({ size: 11, weight: 'regular' }),
            foregroundStyle(textSecondary),
            multilineTextAlignment('center'),
            lineLimit(2),
          ]}
        >
          暂无缓存主题，点击打开查看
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
          widgetURL(nodeUrl),
        ]}
      >
        <HStack alignment="center" spacing={4}>
          <Image systemName="number.circle.fill" size={12} color={accentColor} />
          <Text
            modifiers={[
              font({ size: 11, weight: 'bold' }),
              foregroundStyle(textPrimary),
              lineLimit(1),
            ]}
          >
            {nodeTitle}
          </Text>
          <Spacer />
        </HStack>

        <VStack alignment="leading" spacing={6}>
          {smallTopics.map((topic, index) => (
            <HStack key={String(topic.id)} alignment="top" spacing={5}>
              <Text
                modifiers={[
                  font({ size: 11, weight: 'bold' }),
                  foregroundStyle(index === 0 ? accentColor : textSecondary),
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
    const fillHeight = mediumTopics.length >= 4;
    return (
      <VStack
        alignment="leading"
        spacing={7}
        modifiers={[
          frame({ maxWidth: Infinity, maxHeight: Infinity, alignment: 'topLeading' }),
          containerBackground(bgColor, 'widget'),
          widgetURL(nodeUrl),
        ]}
      >
        <HStack alignment="center" spacing={5}>
          <Link destination={nodeUrl}>
            <HStack alignment="center" spacing={5}>
              <Image systemName="number.circle.fill" size={13} color={accentColor} />
              <Text
                modifiers={[
                  font({ size: 13, weight: 'bold' }),
                  foregroundStyle(textPrimary),
                  lineLimit(1),
                ]}
              >
                {nodeTitle}
              </Text>
              <Text
                modifiers={[
                  font({ size: 10, weight: 'medium' }),
                  foregroundStyle(accentColor),
                  padding({ horizontal: 5, vertical: 1.5 }),
                  background(accentSoftBg),
                  cornerRadius(5),
                  lineLimit(1),
                ]}
              >
                {`/${nodeName}`}
              </Text>
            </HStack>
          </Link>
          <Spacer />
        </HStack>

        <VStack
          alignment="leading"
          spacing={fillHeight ? 0 : 7}
          modifiers={
            fillHeight
              ? [frame({ maxWidth: Infinity, maxHeight: Infinity, alignment: 'topLeading' })]
              : undefined
          }
        >
          {mediumTopics.map((topic, index) => (
            <VStack
              key={String(topic.id)}
              alignment="leading"
              spacing={0}
              modifiers={
                fillHeight
                  ? [frame({ maxWidth: Infinity, maxHeight: Infinity, alignment: 'leading' })]
                  : undefined
              }
            >
              <Link destination={`v2pal://topic/${topic.id}`}>
                <HStack alignment="center" spacing={7}>
                  <Text
                    modifiers={[
                      font({ size: 12, weight: 'bold' }),
                      foregroundStyle(index === 0 ? accentColor : textSecondary),
                      frame({ width: 15, alignment: 'center' }),
                      monospacedDigit(),
                    ]}
                  >
                    {String(index + 1)}
                  </Text>
                  <Text
                    modifiers={[
                      font({ size: 13, weight: 'medium' }),
                      foregroundStyle(textPrimary),
                      lineLimit(1),
                    ]}
                  >
                    {topic.title}
                  </Text>
                  <Spacer minLength={0} />
                </HStack>
              </Link>
            </VStack>
          ))}
        </VStack>

        {!fillHeight ? <Spacer /> : null}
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
        widgetURL(nodeUrl),
      ]}
    >
      <HStack alignment="center" spacing={6}>
        <Link destination={nodeUrl}>
          <HStack alignment="center" spacing={6}>
            <Image systemName="number.circle.fill" size={15} color={accentColor} />
            <Text
              modifiers={[
                font({ size: 15, weight: 'bold' }),
                foregroundStyle(textPrimary),
                lineLimit(1),
              ]}
            >
              {nodeTitle}
            </Text>
            <Text
              modifiers={[
                font({ size: 10, weight: 'medium' }),
                foregroundStyle(accentColor),
                padding({ horizontal: 5, vertical: 1 }),
                background(accentSoftBg),
                cornerRadius(5),
                lineLimit(1),
              ]}
            >
              {`/${nodeName}`}
            </Text>
          </HStack>
        </Link>
        <Spacer />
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
                    foregroundStyle(index === 0 ? '#FFFFFF' : textSecondary),
                    frame({ width: 18, height: 18, alignment: 'center' }),
                    background(index === 0 ? accentColor : surfaceColor),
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
                    {topic.username ? `@${topic.username}` : nodeTitle}
                  </Text>
                </VStack>
                <Spacer />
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

export const NodeTopicsWidget: NodeTopicsWidgetHandle = createWidget<
  NodeTopicsWidgetProps,
  NodeTopicsWidgetConfiguration
>(NODE_TOPICS_WIDGET_NAME, NodeTopicsWidgetLayout, INITIAL_NODE_TOPICS_WIDGET_PROPS);
