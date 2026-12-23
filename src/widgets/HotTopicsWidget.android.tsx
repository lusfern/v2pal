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
  width,
} from '@expo/ui/jetpack-compose/modifiers';
import { createWidget, type Widget, type WidgetEnvironment } from 'expo-widgets';
import type { ComponentProps, JSX } from 'react';

import {
  HOT_TOPICS_WIDGET_NAME,
  INITIAL_HOT_TOPICS_WIDGET_PROPS,
  type HotTopicsWidgetHandle,
  type HotTopicsWidgetProps,
  type HotTopicsWidgetTab,
} from './types';

const Button = JetpackButton as unknown as (
  props: ComponentProps<typeof JetpackButton> & { target?: string },
) => JSX.Element;

function HotTopicsWidgetLayout(props: HotTopicsWidgetProps, environment: WidgetEnvironment) {
  'widget';

  const isDark = environment?.colorScheme === 'dark';
  const activeTab: HotTopicsWidgetTab =
    props?.activeTab === 'history' || props?.activeTab === 'latest' ? props.activeTab : 'hot';

  const hotTopics = Array.isArray(props?.topics) ? props.topics.slice(0, 10) : [];
  const historyTopics = Array.isArray(props?.historyTopics) ? props.historyTopics.slice(0, 10) : [];
  const latestTopics = Array.isArray(props?.latestTopics) ? props.latestTopics.slice(0, 10) : [];
  const activeTopics =
    activeTab === 'history' ? historyTopics : activeTab === 'latest' ? latestTopics : hotTopics;

  const bgColor = isDark ? '#1A1A1B' : '#FFFFFF';
  const surfaceColor = isDark ? '#272729' : '#F2F3F5';
  const dividerColor = isDark ? '#343536' : '#EDEFF1';
  const textPrimary = isDark ? '#D7DADC' : '#1A1A1B';
  const textSecondary = isDark ? '#818384' : '#7C7C7C';
  const brandColor = isDark ? '#FF5A1F' : '#FF4500';
  const historyColor = isDark ? '#64D2FF' : '#007AFF';
  const latestColor = isDark ? '#30D158' : '#34C759';
  const rankSecondColor = isDark ? '#FFAA66' : '#FF8717';
  const rankThirdColor = '#FFB000';

  const tabs: {
    key: HotTopicsWidgetTab;
    shortLabel: string;
    badgeLabel: string;
    title: string;
    accentColor: string;
    emptyText: string;
  }[] = [
    {
      key: 'hot',
      shortLabel: '热帖',
      badgeLabel: 'HOT',
      title: '今日热帖',
      accentColor: brandColor,
      emptyText: '打开 App 同步今日热帖',
    },
    {
      key: 'latest',
      shortLabel: '最新',
      badgeLabel: 'NEW',
      title: '最新主题',
      accentColor: latestColor,
      emptyText: '打开 App 同步最新主题',
    },
    {
      key: 'history',
      shortLabel: '历史',
      badgeLabel: 'HIS',
      title: '浏览历史',
      accentColor: historyColor,
      emptyText: '暂无浏览历史，打开 App 浏览后同步',
    },
  ];

  const currentMeta = tabs.find((item) => item.key === activeTab) ?? tabs[0];
  const fallbackWidgetURL = activeTab === 'history' ? 'v2pal://history' : 'v2pal://';

  const getRankBgColor = (index: number) => {
    if (activeTab !== 'hot') return surfaceColor;
    if (index === 0) return brandColor;
    if (index === 1) return rankSecondColor;
    if (index === 2) return rankThirdColor;
    return surfaceColor;
  };

  return (
    <Column modifiers={[fillMaxSize(), background(bgColor), cornerRadius(16)]}>
      <Box modifiers={[fillMaxWidth(), padding(14, 10, 10, 0)]}>
        <Box contentAlignment="centerStart" modifiers={[fillMaxWidth()]}>
          <Button target={fallbackWidgetURL}>
            <Row verticalAlignment="center">
              <Box
                contentAlignment="center"
                modifiers={[
                  background(currentMeta.accentColor),
                  cornerRadius(4),
                  padding(5, 2, 5, 2),
                ]}
              >
                <Text color="#FFFFFF" style={{ fontSize: 9, fontWeight: 'bold' }} maxLines={1}>
                  {currentMeta.badgeLabel}
                </Text>
              </Box>
              <Spacer modifiers={[width(6)]} />
              <Text color={textPrimary} style={{ fontSize: 13, fontWeight: 'bold' }} maxLines={1}>
                {currentMeta.title}
              </Text>
            </Row>
          </Button>
        </Box>

        <Box contentAlignment="centerEnd" modifiers={[fillMaxWidth()]}>
          <Row verticalAlignment="center">
            {tabs.map((tab) => {
              const isSelected = tab.key === activeTab;
              return (
                <Button
                  key={tab.key}
                  target={`tab_${tab.key}`}
                  onClick={(() => ({ activeTab: tab.key })) as unknown as () => void}
                >
                  <Column horizontalAlignment="center" modifiers={[padding(10, 6, 10, 4)]}>
                    <Text
                      color={isSelected ? textPrimary : textSecondary}
                      style={{ fontSize: 12, fontWeight: isSelected ? 'bold' : 'normal' }}
                      maxLines={1}
                    >
                      {tab.shortLabel}
                    </Text>
                    <Spacer modifiers={[height(3)]} />
                    <Box
                      modifiers={[
                        width(16),
                        height(3),
                        cornerRadius(2),
                        background(isSelected ? tab.accentColor : 'transparent'),
                      ]}
                    />
                  </Column>
                </Button>
              );
            })}
          </Row>
        </Box>
      </Box>

      <Column modifiers={[fillMaxSize(), padding(14, 8, 14, 12)]}>
        {activeTopics.length === 0 ? (
          <Button target={fallbackWidgetURL} modifiers={[fillMaxSize()]}>
            <Box contentAlignment="center" modifiers={[fillMaxSize()]}>
              <Text color={textSecondary} style={{ fontSize: 12, textAlign: 'center' }}>
                {currentMeta.emptyText}
              </Text>
            </Box>
          </Button>
        ) : (
          <LazyColumn modifiers={[fillMaxSize()]}>
            {activeTopics.map((topic, index) => {
              const highlightRank = activeTab === 'hot' && index < 3;
              return (
                <Button
                  key={`${activeTab}-${topic.id}`}
                  target={`v2pal://topic/${topic.id}`}
                  modifiers={[fillMaxWidth()]}
                >
                  <Column modifiers={[fillMaxWidth(), padding(0, 4, 0, 4)]}>
                    <Row modifiers={[fillMaxWidth()]} verticalAlignment="top">
                      {activeTab === 'hot' ? (
                        <>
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
                              color={highlightRank ? '#FFFFFF' : textSecondary}
                              style={{ fontSize: 11, fontWeight: 'bold' }}
                              maxLines={1}
                            >
                              {String(index + 1)}
                            </Text>
                          </Box>
                          <Spacer modifiers={[width(8)]} />
                        </>
                      ) : null}
                      <Column modifiers={[fillMaxWidth()]}>
                        <Text
                          color={textPrimary}
                          style={{ fontSize: 13, fontWeight: 'bold' }}
                          maxLines={2}
                        >
                          {topic.title}
                        </Text>
                        <Spacer modifiers={[height(2)]} />
                        <Text color={textSecondary} style={{ fontSize: 11 }} maxLines={1}>
                          {activeTab === 'hot'
                            ? `${topic.nodeTitle} · ${topic.replies} 回复`
                            : topic.nodeTitle}
                        </Text>
                      </Column>
                    </Row>
                    {index < activeTopics.length - 1 ? (
                      <>
                        <Spacer modifiers={[height(6)]} />
                        <Box modifiers={[fillMaxWidth(), height(1), background(dividerColor)]} />
                      </>
                    ) : null}
                  </Column>
                </Button>
              );
            })}
          </LazyColumn>
        )}
      </Column>
    </Column>
  );
}

let widgetInstance: Widget<HotTopicsWidgetProps> | null = null;

function getWidgetInstance(): Widget<HotTopicsWidgetProps> | null {
  if (widgetInstance) {
    return widgetInstance;
  }
  try {
    widgetInstance = createWidget(
      HOT_TOPICS_WIDGET_NAME,
      HotTopicsWidgetLayout,
      INITIAL_HOT_TOPICS_WIDGET_PROPS,
    );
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

// 启动时预先向 Android SharedPreferences 注册布局与默认 props（不触发 reload 或网络请求），
// 避免用户在桌面新添加小组件时因尚未同步过快照而显示 "No layout found for HotTopicsWidget"。
getWidgetInstance();

export const HotTopicsWidget: HotTopicsWidgetHandle = {
  updateSnapshot(props) {
    getWidgetInstance()?.updateSnapshot(props);
  },
  getTimeline() {
    return Promise.resolve([]);
  },
  reload() {
    getWidgetInstance()?.reload();
  },
};
