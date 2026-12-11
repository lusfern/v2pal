import {
  Box,
  Button as JetpackButton,
  Column,
  Image,
  Spacer,
  Text,
} from '@expo/ui/jetpack-compose';
import {
  background,
  cornerRadius,
  fillMaxSize,
  fillMaxWidth,
  height,
  padding,
  paddingAll,
} from '@expo/ui/jetpack-compose/modifiers';
import { createWidget, type Widget, type WidgetEnvironment } from 'expo-widgets';
import type { ComponentProps, JSX } from 'react';

import {
  HOT_TOPIC_POSTER_WIDGET_NAME,
  type HotTopicPosterWidgetHandle,
  type HotTopicPosterWidgetProps,
} from './types';

const Button = JetpackButton as unknown as (
  props: ComponentProps<typeof JetpackButton> & { target?: string },
) => JSX.Element;

function HotTopicPosterWidgetLayout(
  props: HotTopicPosterWidgetProps,
  _environment: WidgetEnvironment,
) {
  'widget';

  const topics = Array.isArray(props?.topics) ? props.topics : [];
  const topic = topics[0];

  if (!topic) {
    return (
      <Button target="v2pal://" modifiers={[fillMaxSize()]}>
        <Box
          contentAlignment="center"
          modifiers={[fillMaxSize(), background('#171923'), cornerRadius(16), paddingAll(14)]}
        >
          <Column horizontalAlignment="center">
            <Text color="#FFFFFF" style={{ fontSize: 14, fontWeight: 'bold' }} maxLines={1}>
              热议画报
            </Text>
            <Spacer modifiers={[height(4)]} />
            <Text
              color="rgba(255, 255, 255, 0.72)"
              style={{ fontSize: 11, textAlign: 'center' }}
              maxLines={2}
            >
              打开 App 同步今日热议图文
            </Text>
          </Column>
        </Box>
      </Button>
    );
  }

  const imageUri =
    typeof topic.imageUri === 'string' && topic.imageUri.startsWith('file://')
      ? topic.imageUri
      : '';
  const rank = typeof topic.rank === 'number' && topic.rank > 0 ? topic.rank : 1;
  const nodeLabel = topic.nodeTitle || 'V2EX';
  const replies = typeof topic.replies === 'number' && topic.replies > 0 ? topic.replies : 0;

  return (
    <Button target={`v2pal://topic/${topic.id}`} modifiers={[fillMaxSize()]}>
      <Box
        contentAlignment="bottomStart"
        modifiers={[fillMaxSize(), background('#171923'), cornerRadius(16)]}
      >
        {imageUri ? (
          <Image source={{ uri: imageUri }} contentScale="crop" modifiers={[fillMaxSize()]} />
        ) : null}

        <Box contentAlignment="topStart" modifiers={[fillMaxSize(), paddingAll(12)]}>
          <Box
            contentAlignment="center"
            modifiers={[
              background('rgba(18, 18, 22, 0.62)'),
              cornerRadius(999),
              padding(7, 3, 7, 3),
            ]}
          >
            <Text
              color={rank <= 3 ? '#FFAA66' : '#FFFFFF'}
              style={{ fontSize: 10, fontWeight: 'bold' }}
              maxLines={1}
            >
              {`#${rank} · ${nodeLabel}`}
            </Text>
          </Box>
        </Box>

        <Box contentAlignment="topEnd" modifiers={[fillMaxSize(), paddingAll(12)]}>
          <Box
            contentAlignment="center"
            modifiers={[
              background('rgba(18, 18, 22, 0.62)'),
              cornerRadius(999),
              padding(7, 3, 7, 3),
            ]}
          >
            <Text color="#FFFFFF" style={{ fontSize: 10, fontWeight: 'bold' }} maxLines={1}>
              {`${replies} 回复`}
            </Text>
          </Box>
        </Box>

        <Column modifiers={[fillMaxWidth(), padding(12, 10, 12, 12)]}>
          <Text color="#FFFFFF" style={{ fontSize: 14, fontWeight: 'bold' }} maxLines={2}>
            {topic.title}
          </Text>
          {topic.username ? (
            <>
              <Spacer modifiers={[height(3)]} />
              <Text color="rgba(255, 255, 255, 0.78)" style={{ fontSize: 11 }} maxLines={1}>
                {`@${topic.username}`}
              </Text>
            </>
          ) : null}
        </Column>
      </Box>
    </Button>
  );
}

let widgetInstance: Widget<HotTopicPosterWidgetProps> | null = null;

function getWidgetInstance(): Widget<HotTopicPosterWidgetProps> | null {
  if (widgetInstance) {
    return widgetInstance;
  }
  try {
    widgetInstance = createWidget(HOT_TOPIC_POSTER_WIDGET_NAME, HotTopicPosterWidgetLayout);
    return widgetInstance;
  } catch (error) {
    if (__DEV__) {
      const err = error as { code?: string; message?: string };
      console.warn('[HotTopicPosterWidget.android] createWidget failed:', err?.code, err?.message);
    }
    return null;
  }
}

export const HotTopicPosterWidget: HotTopicPosterWidgetHandle = {
  updateSnapshot(props) {
    getWidgetInstance()?.updateSnapshot(props);
  },
  updateTimeline(entries) {
    const latest = entries[0]?.props;
    if (latest) {
      getWidgetInstance()?.updateSnapshot(latest);
    }
  },
  reload() {
    getWidgetInstance()?.reload();
  },
};
