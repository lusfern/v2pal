import { Box, Column, LazyColumn, Row, Spacer, Text } from '@expo/ui/jetpack-compose';
import {
  background,
  cornerRadius,
  fillMaxSize,
  fillMaxWidth,
  height,
  padding,
  paddingAll,
  width,
} from '@expo/ui/jetpack-compose/modifiers';
import { createWidget, type Widget, type WidgetEnvironment } from 'expo-widgets';

import {
  HOT_TOPICS_WIDGET_NAME,
  type HotTopicsWidgetHandle,
  type HotTopicsWidgetProps,
} from './types';

function HotTopicsWidgetLayout(
  props: HotTopicsWidgetProps,
  environment: WidgetEnvironment,
) {
  'widget';

  const isDark = environment?.colorScheme === 'dark';
  const topics = Array.isArray(props?.topics) ? props.topics.slice(0, 10) : [];
  const updatedAt = typeof props?.updatedAt === 'string' ? props.updatedAt : '';

  const bgColor = isDark ? '#1A1A1B' : '#FFFFFF';
  const surfaceColor = isDark ? '#272729' : '#F2F3F5';
  const dividerColor = isDark ? '#343536' : '#EDEFF1';
  const textPrimary = isDark ? '#D7DADC' : '#1A1A1B';
  const textSecondary = isDark ? '#818384' : '#7C7C7C';
  const brandColor = isDark ? '#FF5A1F' : '#FF4500';
  const rankSecondColor = isDark ? '#FFAA66' : '#FF8717';
  const rankThirdColor = '#FFB000';

  const getRankBgColor = (index: number) => {
    if (index === 0) return brandColor;
    if (index === 1) return rankSecondColor;
    if (index === 2) return rankThirdColor;
    return surfaceColor;
  };

  return (
    <Column
      modifiers={[
        fillMaxSize(),
        background(bgColor),
        cornerRadius(16),
        paddingAll(12),
      ]}
    >
      <Row modifiers={[fillMaxWidth()]} verticalAlignment="center">
        <Box
          contentAlignment="center"
          modifiers={[
            background(brandColor),
            cornerRadius(4),
            padding(5, 2, 5, 2),
          ]}
        >
          <Text
            color="#FFFFFF"
            style={{ fontSize: 9, fontWeight: 'bold' }}
            maxLines={1}
          >
            HOT
          </Text>
        </Box>
        <Spacer modifiers={[width(6)]} />
        <Text
          color={textPrimary}
          style={{ fontSize: 13, fontWeight: 'bold' }}
          maxLines={1}
        >
          今日热帖
        </Text>
        {updatedAt ? (
          <>
            <Spacer modifiers={[width(6)]} />
            <Text
              color={textSecondary}
              style={{ fontSize: 10 }}
              maxLines={1}
            >
              {updatedAt}
            </Text>
          </>
        ) : null}
      </Row>

      <Spacer modifiers={[height(8)]} />

      {topics.length === 0 ? (
        <Box
          contentAlignment="center"
          modifiers={[fillMaxSize()]}
        >
          <Text
            color={textSecondary}
            style={{ fontSize: 12, textAlign: 'center' }}
          >
            打开 App 同步今日热帖
          </Text>
        </Box>
      ) : (
        <LazyColumn modifiers={[fillMaxSize()]}>
          {topics.map((topic, index) => (
            <Column
              key={String(topic.id)}
              modifiers={[fillMaxWidth(), padding(0, 4, 0, 4)]}
            >
              <Row modifiers={[fillMaxWidth()]} verticalAlignment="top">
                <Box
                  contentAlignment="center"
                  modifiers={[
                    width(20),
                    height(20),
                    background(getRankBgColor(index)),
                    cornerRadius(5),
                  ]}
                >
                  <Text
                    color={index < 3 ? '#FFFFFF' : textSecondary}
                    style={{ fontSize: 11, fontWeight: 'bold' }}
                    maxLines={1}
                  >
                    {String(index + 1)}
                  </Text>
                </Box>
                <Spacer modifiers={[width(8)]} />
                <Column modifiers={[fillMaxWidth()]}>
                  <Text
                    color={textPrimary}
                    style={{ fontSize: 13, fontWeight: 'bold' }}
                    maxLines={2}
                  >
                    {topic.title}
                  </Text>
                  <Spacer modifiers={[height(2)]} />
                  <Text
                    color={textSecondary}
                    style={{ fontSize: 11 }}
                    maxLines={1}
                  >
                    {`${topic.nodeTitle} · ${topic.replies} 回复`}
                  </Text>
                </Column>
              </Row>
              {index < topics.length - 1 ? (
                <>
                  <Spacer modifiers={[height(6)]} />
                  <Box
                    modifiers={[
                      fillMaxWidth(),
                      height(1),
                      background(dividerColor),
                    ]}
                  />
                </>
              ) : null}
            </Column>
          ))}
        </LazyColumn>
      )}
    </Column>
  );
}

let widgetInstance: Widget<HotTopicsWidgetProps> | null = null;

function getWidgetInstance(): Widget<HotTopicsWidgetProps> | null {
  if (widgetInstance) {
    return widgetInstance;
  }
  try {
    widgetInstance = createWidget(HOT_TOPICS_WIDGET_NAME, HotTopicsWidgetLayout);
    return widgetInstance;
  } catch (error) {
    if (__DEV__) {
      const err = error as { code?: string; message?: string };
      console.warn(
        '[HotTopicsWidget.android] createWidget failed:',
        err?.code,
        err?.message,
        'layoutType=',
        typeof HotTopicsWidgetLayout,
      );
    }
    return null;
  }
}

export const HotTopicsWidget: HotTopicsWidgetHandle = {
  updateSnapshot(props) {
    getWidgetInstance()?.updateSnapshot(props);
  },
  reload() {
    getWidgetInstance()?.reload();
  },
};
