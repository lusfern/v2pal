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
  width,
} from '@expo/ui/jetpack-compose/modifiers';
import { createWidget, type Widget, type WidgetEnvironment } from 'expo-widgets';
import type { ComponentProps, JSX } from 'react';

import {
  HOT_TOPIC_POSTER_WIDGET_NAME,
  INITIAL_HOT_TOPIC_POSTER_WIDGET_PROPS,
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
  const rawIndex =
    typeof props?.activeIndex === 'number' && Number.isFinite(props.activeIndex)
      ? Math.trunc(props.activeIndex)
      : 0;
  const safeIndex =
    topics.length > 0 ? ((rawIndex % topics.length) + topics.length) % topics.length : 0;
  const nextIndex = topics.length > 0 ? (safeIndex + 1) % topics.length : 0;
  const canSwitch = topics.length > 1;
  const topic = topics[safeIndex];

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

  return (
    <Box
      contentAlignment="bottomStart"
      modifiers={[fillMaxSize(), background('#171923'), cornerRadius(16)]}
    >
      <Button target={`v2pal://topic/${topic.id}`} modifiers={[fillMaxSize()]}>
        <Box
          contentAlignment="bottomStart"
          modifiers={[fillMaxSize(), background('#171923'), cornerRadius(16)]}
        >
          {imageUri ? (
            <Image source={{ uri: imageUri }} contentScale="crop" modifiers={[fillMaxSize()]} />
          ) : null}

          <Column modifiers={[fillMaxWidth()]}>
            <Box modifiers={[fillMaxWidth(), height(10), background('rgba(0, 0, 0, 0.16)')]} />
            <Box modifiers={[fillMaxWidth(), height(12), background('rgba(0, 0, 0, 0.42)')]} />
            <Column
              modifiers={[
                fillMaxWidth(),
                background('rgba(0, 0, 0, 0.72)'),
                padding(12, 8, 12, 12),
              ]}
            >
              <Text color="#FFFFFF" style={{ fontSize: 14, fontWeight: 'bold' }} maxLines={2}>
                {topic.title}
              </Text>
            </Column>
          </Column>
        </Box>
      </Button>

      {canSwitch ? (
        <Box contentAlignment="topEnd" modifiers={[fillMaxSize(), paddingAll(7)]}>
          <Button
            target="poster_next"
            onClick={(() => ({ activeIndex: nextIndex })) as unknown as () => void}
          >
            <Box contentAlignment="center" modifiers={[width(30), height(30)]}>
              <Box
                contentAlignment="center"
                modifiers={[
                  width(24),
                  height(24),
                  background('rgba(18, 18, 22, 0.28)'),
                  cornerRadius(999),
                ]}
              >
                <Text
                  color="rgba(255, 255, 255, 0.72)"
                  style={{ fontSize: 12, fontWeight: 'bold' }}
                  maxLines={1}
                >
                  ↻
                </Text>
              </Box>
            </Box>
          </Button>
        </Box>
      ) : null}
    </Box>
  );
}

let widgetInstance: Widget<HotTopicPosterWidgetProps> | null = null;

function getWidgetInstance(): Widget<HotTopicPosterWidgetProps> | null {
  if (widgetInstance) {
    return widgetInstance;
  }
  try {
    widgetInstance = createWidget(
      HOT_TOPIC_POSTER_WIDGET_NAME,
      HotTopicPosterWidgetLayout,
      INITIAL_HOT_TOPIC_POSTER_WIDGET_PROPS,
    );
    return widgetInstance;
  } catch (error) {
    if (__DEV__) {
      const err = error as { code?: string; message?: string };
      console.warn('[HotTopicPosterWidget.android] createWidget failed:', err?.code, err?.message);
    }
    return null;
  }
}

// 启动时预先向 Android SharedPreferences 注册布局与默认 props（不触发 reload 或网络请求），
// 避免用户在桌面新添加小组件时因尚未同步过快照而显示 "No layout found for HotTopicPosterWidget"。
getWidgetInstance();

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
  getTimeline() {
    return Promise.resolve([]);
  },
  reload() {
    getWidgetInstance()?.reload();
  },
};
