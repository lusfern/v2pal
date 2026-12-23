import {
  Box,
  Button as JetpackButton,
  Column,
  LazyColumn,
  Row,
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
  INITIAL_NODE_TOPICS_WIDGET_PROPS,
  NODE_TOPICS_WIDGET_NAME,
  type NodeTopicsWidgetConfiguration,
  type NodeTopicsWidgetHandle,
  type NodeTopicsWidgetProps,
} from './types';

const Button = JetpackButton as unknown as (
  props: ComponentProps<typeof JetpackButton> & { target?: string },
) => JSX.Element;

function NodeTopicsWidgetLayout(
  props: NodeTopicsWidgetProps,
  environment: WidgetEnvironment<NodeTopicsWidgetConfiguration>,
) {
  'widget';

  const isDark = environment?.colorScheme === 'dark';
  const nodeName =
    typeof props?.defaultNodeName === 'string' && props.defaultNodeName.trim()
      ? props.defaultNodeName.trim()
      : 'programmer';
  const bucket = props?.nodesByName?.[nodeName];
  const nodeTitle =
    (typeof bucket?.nodeTitle === 'string' && bucket.nodeTitle.trim()) ||
    (typeof props?.nodeTitles?.[nodeName] === 'string' && props.nodeTitles[nodeName].trim()) ||
    nodeName;
  const topics = Array.isArray(bucket?.topics) ? bucket.topics.slice(0, 10) : [];
  const nodeUrl = `v2pal://node/${encodeURIComponent(nodeName)}?widgetSync=1`;

  const bgColor = isDark ? '#1A1A1B' : '#FFFFFF';
  const surfaceColor = isDark ? '#272729' : '#F2F3F5';
  const dividerColor = isDark ? '#343536' : '#EDEFF1';
  const textPrimary = isDark ? '#D7DADC' : '#1A1A1B';
  const textSecondary = isDark ? '#818384' : '#7C7C7C';
  const accentColor = isDark ? '#4BA3FF' : '#0079D3';

  return (
    <Column modifiers={[fillMaxSize(), background(bgColor), cornerRadius(16), paddingAll(12)]}>
      <Button target={nodeUrl} modifiers={[fillMaxWidth()]}>
        <Row modifiers={[fillMaxWidth()]} verticalAlignment="center">
          <Box
            contentAlignment="center"
            modifiers={[background(accentColor), cornerRadius(4), padding(5, 2, 5, 2)]}
          >
            <Text color="#FFFFFF" style={{ fontSize: 9, fontWeight: 'bold' }} maxLines={1}>
              NODE
            </Text>
          </Box>
          <Spacer modifiers={[width(6)]} />
          <Text color={textPrimary} style={{ fontSize: 13, fontWeight: 'bold' }} maxLines={1}>
            {nodeTitle}
          </Text>
        </Row>
      </Button>

      <Spacer modifiers={[height(8)]} />

      {topics.length === 0 ? (
        <Button target={nodeUrl} modifiers={[fillMaxSize()]}>
          <Box contentAlignment="center" modifiers={[fillMaxSize()]}>
            <Text color={textSecondary} style={{ fontSize: 12, textAlign: 'center' }}>
              {`打开 App 同步「${nodeTitle}」节点主题`}
            </Text>
          </Box>
        </Button>
      ) : (
        <LazyColumn modifiers={[fillMaxSize()]}>
          {topics.map((topic, index) => (
            <Button
              key={String(topic.id)}
              target={`v2pal://topic/${topic.id}`}
              modifiers={[fillMaxWidth()]}
            >
              <Column modifiers={[fillMaxWidth(), padding(0, 4, 0, 4)]}>
                <Row modifiers={[fillMaxWidth()]} verticalAlignment="top">
                  <Box
                    contentAlignment="center"
                    modifiers={[
                      width(20),
                      height(20),
                      background(index === 0 ? accentColor : surfaceColor),
                      cornerRadius(5),
                    ]}
                  >
                    <Text
                      color={index === 0 ? '#FFFFFF' : textSecondary}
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
                    {topic.username ? (
                      <>
                        <Spacer modifiers={[height(2)]} />
                        <Text color={textSecondary} style={{ fontSize: 11 }} maxLines={1}>
                          {`@${topic.username}`}
                        </Text>
                      </>
                    ) : null}
                  </Column>
                </Row>
                {index < topics.length - 1 ? (
                  <>
                    <Spacer modifiers={[height(6)]} />
                    <Box modifiers={[fillMaxWidth(), height(1), background(dividerColor)]} />
                  </>
                ) : null}
              </Column>
            </Button>
          ))}
        </LazyColumn>
      )}
    </Column>
  );
}

let widgetInstance: Widget<NodeTopicsWidgetProps, NodeTopicsWidgetConfiguration> | null = null;

function getWidgetInstance(): Widget<NodeTopicsWidgetProps, NodeTopicsWidgetConfiguration> | null {
  if (widgetInstance) {
    return widgetInstance;
  }
  try {
    widgetInstance = createWidget<NodeTopicsWidgetProps, NodeTopicsWidgetConfiguration>(
      NODE_TOPICS_WIDGET_NAME,
      NodeTopicsWidgetLayout,
      INITIAL_NODE_TOPICS_WIDGET_PROPS,
    );
    return widgetInstance;
  } catch (error) {
    if (__DEV__) {
      const err = error as { code?: string; message?: string };
      console.warn('[NodeTopicsWidget.android] createWidget failed:', err?.code, err?.message);
    }
    return null;
  }
}

// 启动时预先向 Android SharedPreferences 注册布局与默认 props（不触发 reload 或网络请求），
// 避免用户在桌面新添加小组件时因尚未同步过快照而显示 "No layout found for NodeTopicsWidget"。
getWidgetInstance();

export const NodeTopicsWidget: NodeTopicsWidgetHandle = {
  updateSnapshot(props) {
    getWidgetInstance()?.updateSnapshot(props);
  },
  reload() {
    getWidgetInstance()?.reload();
  },
  setConfigurationParameterEnum() {
    // Dynamic configuration parameters are currently iOS-only in expo-widgets.
  },
};
