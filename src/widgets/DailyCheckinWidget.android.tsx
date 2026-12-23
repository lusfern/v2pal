import {
  Box,
  Button as JetpackButton,
  Column,
  Image,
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
  size,
  width,
} from '@expo/ui/jetpack-compose/modifiers';
import { createWidget, type Widget, type WidgetEnvironment } from 'expo-widgets';
import type { ComponentProps, JSX } from 'react';

import {
  DAILY_CHECKIN_WIDGET_NAME,
  INITIAL_DAILY_CHECKIN_WIDGET_PROPS,
  type DailyCheckinWidgetHandle,
  type DailyCheckinWidgetProps,
} from './types';

const Button = JetpackButton as unknown as (
  props: ComponentProps<typeof JetpackButton> & { target?: string },
) => JSX.Element;

function DailyCheckinWidgetLayout(props: DailyCheckinWidgetProps, environment: WidgetEnvironment) {
  'widget';

  const isDark = environment?.colorScheme === 'dark';
  const status = props?.status ?? 'logged_out';
  const streakDays =
    typeof props?.streakDays === 'number' && props.streakDays > 0 ? props.streakDays : 0;
  const amount = typeof props?.amount === 'number' && props.amount > 0 ? props.amount : 0;
  const avatarUri =
    typeof props?.avatarUri === 'string' && props.avatarUri.startsWith('file://')
      ? props.avatarUri
      : '';
  const balance = props?.balance && typeof props.balance.bronze === 'number' ? props.balance : null;

  const bgColor = isDark ? '#1A1A1B' : '#FFFFFF';
  const surfaceColor = isDark ? '#272729' : '#F2F3F5';
  const textPrimary = isDark ? '#D7DADC' : '#1A1A1B';
  const textSecondary = isDark ? '#818384' : '#7C7C7C';
  const brandColor = isDark ? '#FF5A1F' : '#FF4500';
  const successColor = isDark ? '#32D74B' : '#34C759';

  const isCheckedIn = status === 'checked_in';
  const isNotCheckedIn = status === 'not_checked_in';
  const targetUrl = isNotCheckedIn ? 'v2pal://?checkin=1' : 'v2pal://';

  const coins: { key: string; value: number; color: string }[] = [];
  if (balance) {
    if (balance.gold > 0) {
      coins.push({ key: 'gold', value: balance.gold, color: '#F5A623' });
    }
    if (balance.silver > 0) {
      coins.push({ key: 'silver', value: balance.silver, color: '#A7B0BA' });
    }
    coins.push({ key: 'bronze', value: balance.bronze, color: '#C87D4B' });
  }

  if (isCheckedIn) {
    const checkedDetail =
      streakDays > 0 && amount > 0
        ? `连续 ${streakDays} 天 · +${amount} 铜币`
        : streakDays > 0
          ? `已连续登录 ${streakDays} 天`
          : amount > 0
            ? `今日已领 +${amount} 铜币`
            : '今日奖励已领取';

    return (
      <Button target={targetUrl} modifiers={[fillMaxSize()]}>
        <Box
          contentAlignment="centerStart"
          modifiers={[fillMaxSize(), background(bgColor), cornerRadius(16), padding(10, 7, 10, 7)]}
        >
          <Column modifiers={[fillMaxWidth()]}>
            <Row verticalAlignment="center" modifiers={[fillMaxWidth()]}>
              {avatarUri ? (
                <Image
                  source={{ uri: avatarUri }}
                  contentScale="crop"
                  modifiers={[size(32, 32), cornerRadius(16)]}
                />
              ) : (
                <Box
                  contentAlignment="center"
                  modifiers={[size(32, 32), background(surfaceColor), cornerRadius(16)]}
                >
                  <Text color={textSecondary} style={{ fontSize: 11, fontWeight: 'bold' }}>
                    V2
                  </Text>
                </Box>
              )}

              <Spacer modifiers={[width(8)]} />

              <Column>
                <Row verticalAlignment="center">
                  <Text
                    color={textPrimary}
                    style={{ fontSize: 15, fontWeight: 'bold' }}
                    maxLines={1}
                  >
                    已签到
                  </Text>
                  <Spacer modifiers={[width(5)]} />
                  <Box
                    contentAlignment="center"
                    modifiers={[background(successColor), cornerRadius(8), padding(5, 1, 5, 1)]}
                  >
                    <Text color="#FFFFFF" style={{ fontSize: 9, fontWeight: 'bold' }} maxLines={1}>
                      ✓
                    </Text>
                  </Box>
                </Row>
                <Spacer modifiers={[height(1)]} />
                <Text
                  color={successColor}
                  style={{ fontSize: 11, fontWeight: 'bold' }}
                  maxLines={1}
                >
                  {checkedDetail}
                </Text>
              </Column>
            </Row>

            {coins.length > 0 ? (
              <>
                <Spacer modifiers={[height(5)]} />
                <Row
                  verticalAlignment="center"
                  modifiers={[background(surfaceColor), cornerRadius(999), padding(7, 2, 7, 2)]}
                >
                  {coins.map((coin, index) => (
                    <Row key={coin.key} verticalAlignment="center">
                      {index > 0 ? <Spacer modifiers={[width(6)]} /> : null}
                      <Text
                        color={textPrimary}
                        style={{ fontSize: 10, fontWeight: 'bold' }}
                        maxLines={1}
                      >
                        {String(coin.value)}
                      </Text>
                      <Spacer modifiers={[width(3)]} />
                      <Box modifiers={[size(6, 6), background(coin.color), cornerRadius(3)]} />
                    </Row>
                  ))}
                </Row>
              </>
            ) : null}
          </Column>
        </Box>
      </Button>
    );
  }

  const pendingSubtitle = isNotCheckedIn
    ? streakDays > 0
      ? `已连续登录 ${streakDays} 天`
      : '今日铜币待领取'
    : '完成网页登录后同步';

  return (
    <Button target={targetUrl} modifiers={[fillMaxSize()]}>
      <Box
        contentAlignment="centerStart"
        modifiers={[fillMaxSize(), background(bgColor), cornerRadius(16), padding(10, 7, 10, 7)]}
      >
        <Column modifiers={[fillMaxWidth()]}>
          <Row verticalAlignment="center" modifiers={[fillMaxWidth()]}>
            {isNotCheckedIn && avatarUri ? (
              <Image
                source={{ uri: avatarUri }}
                contentScale="crop"
                modifiers={[size(32, 32), cornerRadius(16)]}
              />
            ) : (
              <Box
                contentAlignment="center"
                modifiers={[size(32, 32), background(surfaceColor), cornerRadius(16)]}
              >
                <Text color={textSecondary} style={{ fontSize: 11, fontWeight: 'bold' }}>
                  V2
                </Text>
              </Box>
            )}

            <Spacer modifiers={[width(8)]} />

            <Column>
              <Row verticalAlignment="center">
                <Text
                  color={textPrimary}
                  style={{ fontSize: isNotCheckedIn ? 15 : 14, fontWeight: 'bold' }}
                  maxLines={1}
                >
                  {isNotCheckedIn ? '未签到' : '每日签到'}
                </Text>
                <Spacer modifiers={[width(6)]} />
                <Box
                  contentAlignment="center"
                  modifiers={[
                    background(isNotCheckedIn ? brandColor : surfaceColor),
                    cornerRadius(8),
                    padding(7, 2, 7, 2),
                  ]}
                >
                  <Text
                    color={isNotCheckedIn ? '#FFFFFF' : textSecondary}
                    style={{ fontSize: 10, fontWeight: 'bold' }}
                    maxLines={1}
                  >
                    {isNotCheckedIn ? '签到' : '登录'}
                  </Text>
                </Box>
              </Row>
              <Spacer modifiers={[height(1)]} />
              <Text color={textSecondary} style={{ fontSize: 11 }} maxLines={1}>
                {pendingSubtitle}
              </Text>
            </Column>
          </Row>

          {isNotCheckedIn && coins.length > 0 ? (
            <>
              <Spacer modifiers={[height(5)]} />
              <Row
                verticalAlignment="center"
                modifiers={[background(surfaceColor), cornerRadius(999), padding(7, 2, 7, 2)]}
              >
                {coins.map((coin, index) => (
                  <Row key={coin.key} verticalAlignment="center">
                    {index > 0 ? <Spacer modifiers={[width(6)]} /> : null}
                    <Text
                      color={textPrimary}
                      style={{ fontSize: 10, fontWeight: 'bold' }}
                      maxLines={1}
                    >
                      {String(coin.value)}
                    </Text>
                    <Spacer modifiers={[width(3)]} />
                    <Box modifiers={[size(6, 6), background(coin.color), cornerRadius(3)]} />
                  </Row>
                ))}
              </Row>
            </>
          ) : null}
        </Column>
      </Box>
    </Button>
  );
}

let widgetInstance: Widget<DailyCheckinWidgetProps> | null = null;

function getWidgetInstance(): Widget<DailyCheckinWidgetProps> | null {
  if (widgetInstance) {
    return widgetInstance;
  }
  try {
    widgetInstance = createWidget(
      DAILY_CHECKIN_WIDGET_NAME,
      DailyCheckinWidgetLayout,
      INITIAL_DAILY_CHECKIN_WIDGET_PROPS,
    );
    return widgetInstance;
  } catch (error) {
    if (__DEV__) {
      const err = error as { code?: string; message?: string };
      console.warn('[DailyCheckinWidget.android] createWidget failed:', err?.code, err?.message);
    }
    return null;
  }
}

// 启动时预先向 Android SharedPreferences 注册布局与默认 props（不触发 reload 或网络请求），
// 避免用户在桌面新添加小组件时因尚未同步过快照而显示 "No layout found for DailyCheckinWidget"。
getWidgetInstance();

export const DailyCheckinWidget: DailyCheckinWidgetHandle = {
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
