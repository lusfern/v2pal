import {
  Button,
  Capsule,
  Divider,
  HStack,
  Image,
  Link,
  Spacer,
  Text,
  VStack,
} from '@expo/ui/swift-ui';
import {
  background,
  buttonStyle,
  containerBackground,
  contentShape,
  cornerRadius,
  fixedSize,
  font,
  foregroundStyle,
  frame,
  lineLimit,
  monospacedDigit,
  multilineTextAlignment,
  padding,
  shapes,
  widgetURL,
} from '@expo/ui/swift-ui/modifiers';
import { createWidget, type WidgetEnvironment } from 'expo-widgets';

import {
  HOT_TOPICS_WIDGET_NAME,
  INITIAL_HOT_TOPICS_WIDGET_PROPS,
  type HotTopicsWidgetHandle,
  type HotTopicsWidgetProps,
  type HotTopicsWidgetTab,
} from './types';

function HotTopicsWidgetLayout(props: HotTopicsWidgetProps, environment: WidgetEnvironment) {
  'widget';

  const isDark = environment?.colorScheme === 'dark';
  const family = environment?.widgetFamily ?? 'systemMedium';
  const activeTab: HotTopicsWidgetTab =
    props?.activeTab === 'history' || props?.activeTab === 'latest' ? props.activeTab : 'hot';

  const hotTopics = Array.isArray(props?.topics) ? props.topics : [];
  const historyTopics = Array.isArray(props?.historyTopics) ? props.historyTopics : [];
  const latestTopics = Array.isArray(props?.latestTopics) ? props.latestTopics : [];
  const activeTopics =
    activeTab === 'history' ? historyTopics : activeTab === 'latest' ? latestTopics : hotTopics;

  const bgColor = isDark ? '#1C1C1E' : '#FFFFFF';
  const surfaceColor = isDark ? '#2C2C2E' : '#F2F3F5';
  const textPrimary = isDark ? '#F2F2F7' : '#1A1A1B';
  const textSecondary = isDark ? '#8E8E93' : '#7C7C7C';
  const brandColor = isDark ? '#FF5A1F' : '#FF4500';
  const historyColor = isDark ? '#64D2FF' : '#007AFF';
  const latestColor = isDark ? '#30D158' : '#34C759';
  const rankSecondColor = isDark ? '#FFAA66' : '#FF8717';
  const rankThirdColor = '#FFB000';

  const tabs: {
    key: HotTopicsWidgetTab;
    shortLabel: string;
    title: string;
    icon: 'flame.fill' | 'clock.fill' | 'sparkles';
    accentColor: string;
    emptyText: string;
  }[] = [
    {
      key: 'hot',
      shortLabel: '热帖',
      title: '今日热帖',
      icon: 'flame.fill',
      accentColor: brandColor,
      emptyText: '打开 App 同步今日热门主题',
    },
    {
      key: 'latest',
      shortLabel: '最新',
      title: '最新主题',
      icon: 'sparkles',
      accentColor: latestColor,
      emptyText: '打开 App 同步最新主题',
    },
    {
      key: 'history',
      shortLabel: '历史',
      title: '浏览历史',
      icon: 'clock.fill',
      accentColor: historyColor,
      emptyText: '暂无浏览历史，打开 App 浏览后同步',
    },
  ];

  const activeIndex = Math.max(
    0,
    tabs.findIndex((item) => item.key === activeTab),
  );
  const currentMeta = tabs[activeIndex] ?? tabs[0];

  const getRankColor = (index: number) => {
    if (activeTab !== 'hot') return textSecondary;
    if (index === 0) return brandColor;
    if (index === 1) return rankSecondColor;
    if (index === 2) return rankThirdColor;
    return textSecondary;
  };

  const renderTabButton = (
    tab: (typeof tabs)[number],
    index: number,
    options: { tabHeight: number; tabWidth?: number; fontSize: number },
  ) => {
    const isSelected = index === activeIndex;
    const frameModifier = frame({
      width: options.tabWidth ?? 52,
      height: options.tabHeight,
      alignment: 'center',
    });

    return (
      <Button
        key={tab.key}
        target={`tab_${tab.key}`}
        onPress={(() => ({ activeTab: tab.key })) as unknown as () => void}
        modifiers={[buttonStyle('plain')]}
      >
        <VStack
          alignment="center"
          spacing={3}
          modifiers={[frameModifier, contentShape(shapes.rectangle())]}
        >
          <Text
            modifiers={[
              font({ size: options.fontSize, weight: isSelected ? 'bold' : 'medium' }),
              foregroundStyle(isSelected ? textPrimary : textSecondary),
              lineLimit(1),
              fixedSize({ horizontal: true, vertical: false }),
            ]}
          >
            {tab.shortLabel}
          </Text>
          <Capsule
            modifiers={[
              frame({ width: 16, height: 2.5 }),
              foregroundStyle(isSelected ? tab.accentColor : 'clear'),
            ]}
          />
        </VStack>
      </Button>
    );
  };

  const renderBrandHeader = (stripHeight: number, iconSize: number, titleSize: number) => (
    <HStack
      alignment="center"
      spacing={5}
      modifiers={[
        frame({
          maxWidth: Infinity,
          minHeight: stripHeight,
          maxHeight: stripHeight,
          alignment: 'leading',
        }),
      ]}
    >
      <Image systemName={currentMeta.icon} size={iconSize} color={currentMeta.accentColor} />
      <Text
        modifiers={[
          font({ size: titleSize, weight: 'bold' }),
          foregroundStyle(textPrimary),
          lineLimit(1),
        ]}
      >
        {currentMeta.title}
      </Text>
      <Spacer minLength={0} />
    </HStack>
  );

  const renderEmptyState = () => (
    <VStack
      alignment="center"
      spacing={6}
      modifiers={[frame({ maxWidth: Infinity, maxHeight: Infinity, alignment: 'center' })]}
    >
      <Image systemName={currentMeta.icon} size={22} color={currentMeta.accentColor} />
      <Text
        modifiers={[
          font({ size: 12, weight: 'regular' }),
          foregroundStyle(textSecondary),
          multilineTextAlignment('center'),
          lineLimit(2),
        ]}
      >
        {currentMeta.emptyText}
      </Text>
    </VStack>
  );

  const fallbackWidgetURL = activeTab === 'history' ? 'v2pal://history' : 'v2pal://';

  if (family === 'systemMedium') {
    const mediumTopics = activeTopics.slice(0, 5);
    const fillHeight = mediumTopics.length >= 4;
    const stripHeight = 32;

    return (
      <VStack
        alignment="leading"
        spacing={0}
        modifiers={[
          frame({ maxWidth: Infinity, maxHeight: Infinity, alignment: 'topLeading' }),
          containerBackground(bgColor, 'widget'),
          widgetURL(fallbackWidgetURL),
        ]}
      >
        <HStack
          alignment="center"
          spacing={0}
          modifiers={[padding({ leading: 16, trailing: 10, top: 6 })]}
        >
          {renderBrandHeader(stripHeight, 13, 13.5)}
          {tabs.map((tab, index) =>
            renderTabButton(tab, index, {
              tabWidth: 52,
              tabHeight: stripHeight,
              fontSize: 12.5,
            }),
          )}
        </HStack>

        <VStack
          alignment="leading"
          spacing={0}
          modifiers={[
            frame({ maxWidth: Infinity, maxHeight: Infinity, alignment: 'topLeading' }),
            padding({ horizontal: 16, top: 4, bottom: 12 }),
          ]}
        >
          {mediumTopics.length === 0 ? (
            renderEmptyState()
          ) : (
            <>
              <VStack
                alignment="leading"
                spacing={fillHeight ? 0 : 7}
                modifiers={
                  fillHeight
                    ? [frame({ maxWidth: Infinity, maxHeight: Infinity, alignment: 'topLeading' })]
                    : undefined
                }
              >
                {mediumTopics.map((topic, index) => {
                  const nodeSlug = typeof topic.nodeName === 'string' ? topic.nodeName.trim() : '';
                  const nodeBadge = (
                    <Text
                      modifiers={[
                        font({ size: 10, weight: 'medium' }),
                        foregroundStyle(textSecondary),
                        padding({ horizontal: 5, vertical: 2 }),
                        background(surfaceColor),
                        cornerRadius(5),
                        lineLimit(1),
                        fixedSize({ horizontal: true, vertical: false }),
                      ]}
                    >
                      {topic.nodeTitle}
                    </Text>
                  );

                  return (
                    <VStack
                      key={`${activeTab}-${topic.id}`}
                      alignment="leading"
                      spacing={0}
                      modifiers={
                        fillHeight
                          ? [
                              frame({
                                maxWidth: Infinity,
                                maxHeight: Infinity,
                                alignment: 'leading',
                              }),
                            ]
                          : undefined
                      }
                    >
                      <HStack alignment="center" spacing={6}>
                        <Link destination={`v2pal://topic/${topic.id}`}>
                          <HStack alignment="center" spacing={6}>
                            {activeTab === 'hot' ? (
                              <Text
                                modifiers={[
                                  font({ size: 12, weight: 'bold' }),
                                  foregroundStyle(getRankColor(index)),
                                  frame({ width: 15, alignment: 'center' }),
                                  monospacedDigit(),
                                ]}
                              >
                                {String(index + 1)}
                              </Text>
                            ) : null}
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
                        {nodeSlug ? (
                          <Link destination={`v2pal://node/${encodeURIComponent(nodeSlug)}`}>
                            {nodeBadge}
                          </Link>
                        ) : (
                          nodeBadge
                        )}
                        {activeTab === 'hot' ? (
                          <Link destination={`v2pal://topic/${topic.id}`}>
                            <Text
                              modifiers={[
                                font({ size: 11, weight: 'semibold' }),
                                foregroundStyle(textSecondary),
                                monospacedDigit(),
                                frame({ minWidth: 22, alignment: 'trailing' }),
                                fixedSize({ horizontal: true, vertical: false }),
                              ]}
                            >
                              {String(topic.replies)}
                            </Text>
                          </Link>
                        ) : null}
                      </HStack>
                    </VStack>
                  );
                })}
              </VStack>

              {!fillHeight ? <Spacer /> : null}
            </>
          )}
        </VStack>
      </VStack>
    );
  }

  // systemLarge (and systemExtraLarge fallback)
  const largeTopics = activeTopics.slice(0, 7);
  const largeStripHeight = 34;

  return (
    <VStack
      alignment="leading"
      spacing={0}
      modifiers={[
        frame({ maxWidth: Infinity, maxHeight: Infinity, alignment: 'topLeading' }),
        containerBackground(bgColor, 'widget'),
        widgetURL(fallbackWidgetURL),
      ]}
    >
      <HStack
        alignment="center"
        spacing={0}
        modifiers={[padding({ leading: 16, trailing: 10, top: 8 })]}
      >
        {renderBrandHeader(largeStripHeight, 14, 14.5)}
        {tabs.map((tab, index) =>
          renderTabButton(tab, index, {
            tabWidth: 54,
            tabHeight: largeStripHeight,
            fontSize: 13,
          }),
        )}
      </HStack>

      <VStack
        alignment="leading"
        spacing={6}
        modifiers={[
          frame({ maxWidth: Infinity, maxHeight: Infinity, alignment: 'topLeading' }),
          padding({ horizontal: 16, top: 6, bottom: 14 }),
        ]}
      >
        {largeTopics.length === 0 ? (
          renderEmptyState()
        ) : (
          <>
            <VStack alignment="leading" spacing={6}>
              {largeTopics.map((topic, index) => {
                const nodeSlug = typeof topic.nodeName === 'string' ? topic.nodeName.trim() : '';
                const highlightBadge = activeTab === 'hot' && index < 3;
                return (
                  <VStack key={`${activeTab}-${topic.id}`} alignment="leading" spacing={6}>
                    <HStack alignment="center" spacing={8}>
                      {activeTab === 'hot' ? (
                        <Link destination={`v2pal://topic/${topic.id}`}>
                          <Text
                            modifiers={[
                              font({ size: 12, weight: 'bold' }),
                              foregroundStyle(highlightBadge ? '#FFFFFF' : textSecondary),
                              frame({ width: 18, height: 18, alignment: 'center' }),
                              background(highlightBadge ? getRankColor(index) : surfaceColor),
                              cornerRadius(5),
                              monospacedDigit(),
                            ]}
                          >
                            {String(index + 1)}
                          </Text>
                        </Link>
                      ) : null}
                      <VStack alignment="leading" spacing={2}>
                        <Link destination={`v2pal://topic/${topic.id}`}>
                          <Text
                            modifiers={[
                              font({ size: 13, weight: 'semibold' }),
                              foregroundStyle(textPrimary),
                              lineLimit(1),
                            ]}
                          >
                            {topic.title}
                          </Text>
                        </Link>
                        <HStack alignment="center" spacing={4}>
                          {nodeSlug ? (
                            <Link destination={`v2pal://node/${encodeURIComponent(nodeSlug)}`}>
                              <Text
                                modifiers={[
                                  font({ size: 10.5, weight: 'medium' }),
                                  foregroundStyle(textSecondary),
                                  padding({ horizontal: 4, vertical: 1 }),
                                  background(surfaceColor),
                                  cornerRadius(4),
                                  lineLimit(1),
                                ]}
                              >
                                {topic.nodeTitle}
                              </Text>
                            </Link>
                          ) : (
                            <Text
                              modifiers={[
                                font({ size: 11, weight: 'regular' }),
                                foregroundStyle(textSecondary),
                                lineLimit(1),
                              ]}
                            >
                              {topic.nodeTitle}
                            </Text>
                          )}
                          {topic.username ? (
                            <Text
                              modifiers={[
                                font({ size: 11, weight: 'regular' }),
                                foregroundStyle(textSecondary),
                                lineLimit(1),
                              ]}
                            >
                              {`· ${topic.username}`}
                            </Text>
                          ) : null}
                        </HStack>
                      </VStack>
                      <Spacer />
                      {activeTab === 'hot' ? (
                        <Link destination={`v2pal://topic/${topic.id}`}>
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
                        </Link>
                      ) : null}
                    </HStack>
                    {index < largeTopics.length - 1 ? <Divider /> : null}
                  </VStack>
                );
              })}
            </VStack>

            <Spacer />
          </>
        )}
      </VStack>
    </VStack>
  );
}

export const HotTopicsWidget: HotTopicsWidgetHandle = createWidget(
  HOT_TOPICS_WIDGET_NAME,
  HotTopicsWidgetLayout,
  INITIAL_HOT_TOPICS_WIDGET_PROPS,
);
