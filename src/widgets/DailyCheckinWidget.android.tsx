import { Box, Column, Image, Row, Spacer, Text } from '@expo/ui/jetpack-compose';
import {
  background,
  cornerRadius,
  fillMaxSize,
  fillMaxWidth,
  height,
  padding,
  paddingAll,
  size,
  weight,
  width,
} from '@expo/ui/jetpack-compose/modifiers';
import { createWidget, type Widget, type WidgetEnvironment } from 'expo-widgets';

import {
  DAILY_CHECKIN_WIDGET_NAME,
  type DailyCheckinWidgetHandle,
  type DailyCheckinWidgetProps,
} from './types';

function DailyCheckinWidgetLayout(
  props: DailyCheckinWidgetProps,
  environment: WidgetEnvironment,
) {
  'widget';

  const isDark = environment?.colorScheme === 'dark';
  const status = props?.status ?? 'logged_out';
  const streakDays =
    typeof props?.streakDays === 'number' && props.streakDays > 0
      ? props.streakDays
      : 0;
  const amount =
    typeof props?.amount === 'number' && props.amount > 0 ? props.amount : 0;
  const avatarUri =
    typeof props?.avatarUri === 'string' && props.avatarUri.startsWith('file://')
      ? props.avatarUri
      : '';
  const balance =
    props?.balance && typeof props.balance.bronze === 'number'
      ? props.balance
      : null;

  const bgColor = isDark ? '#1A1A1B' : '#FFFFFF';
  const surfaceColor = isDark ? '#272729' : '#F2F3F5';
  const textPrimary = isDark ? '#D7DADC' : '#1A1A1B';
  const textSecondary = isDark ? '#818384' : '#7C7C7C';
  const brandColor = isDark ? '#FF5A1F' : '#FF4500';
  const successColor = isDark ? '#32D74B' : '#34C759';

  const isCheckedIn = status === 'checked_in';
  const isNotCheckedIn = status === 'not_checked_in';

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
      <Column
        modifiers={[
          fillMaxSize(),
          background(bgColor),
          cornerRadius(16),
          paddingAll(12),
        ]}
      >
        <Row modifiers={[fillMaxWidth()]} verticalAlignment="top">
          {avatarUri ? (
            <Image
              source={{ uri: avatarUri }}
              contentScale="crop"
              modifiers={[size(38, 38), cornerRadius(19)]}
            />
          ) : (
            <Box
              contentAlignment="center"
              modifiers={[size(38, 38), background(surfaceColor), cornerRadius(19)]}
            >
              <Text color={textSecondary} style={{ fontSize: 12, fontWeight: 'bold' }}>
                V2
              </Text>
            </Box>
          )}
          <Spacer modifiers={[weight(1)]} />
          <Box
            contentAlignment="center"
            modifiers={[
              background(successColor),
              cornerRadius(10),
              padding(6, 2, 6, 2),
            ]}
          >
            <Text color="#FFFFFF" style={{ fontSize: 10, fontWeight: 'bold' }} maxLines={1}>
              ✓
            </Text>
          </Box>
        </Row>

        <Spacer modifiers={[weight(1)]} />

        <Text color={textPrimary} style={{ fontSize: 20, fontWeight: 'bold' }} maxLines={1}>
          已签到
        </Text>
        <Spacer modifiers={[height(2)]} />
        <Text color={successColor} style={{ fontSize: 11, fontWeight: 'bold' }} maxLines={1}>
          {checkedDetail}
        </Text>

        {coins.length > 0 ? (
          <>
            <Spacer modifiers={[height(8)]} />
            <Row
              verticalAlignment="center"
              modifiers={[
                background(surfaceColor),
                cornerRadius(999),
                padding(8, 3, 8, 3),
              ]}
            >
              {coins.map((coin, index) => (
                <Row key={coin.key} verticalAlignment="center">
                  {index > 0 ? <Spacer modifiers={[width(7)]} /> : null}
                  <Text
                    color={textPrimary}
                    style={{ fontSize: 11, fontWeight: 'bold' }}
                    maxLines={1}
                  >
                    {String(coin.value)}
                  </Text>
                  <Spacer modifiers={[width(3)]} />
                  <Box
                    modifiers={[
                      size(7, 7),
                      background(coin.color),
                      cornerRadius(4),
                    ]}
                  />
                </Row>
              ))}
            </Row>
          </>
        ) : null}
      </Column>
    );
  }

  const pendingSubtitle = isNotCheckedIn
    ? streakDays > 0
      ? `已连续登录 ${streakDays} 天`
      : '今日铜币待领取'
    : '完成网页登录后同步';

  return (
    <Column
      modifiers={[
        fillMaxSize(),
        background(bgColor),
        cornerRadius(16),
        paddingAll(12),
      ]}
    >
      <Row modifiers={[fillMaxWidth()]} verticalAlignment="top">
        {isNotCheckedIn && avatarUri ? (
          <Image
            source={{ uri: avatarUri }}
            contentScale="crop"
            modifiers={[size(34, 34), cornerRadius(17)]}
          />
        ) : (
          <Box
            contentAlignment="center"
            modifiers={[size(34, 34), background(surfaceColor), cornerRadius(17)]}
          >
            <Text color={textSecondary} style={{ fontSize: 12, fontWeight: 'bold' }}>
              V2
            </Text>
          </Box>
        )}
        <Spacer modifiers={[weight(1)]} />
        <Text
          color={isNotCheckedIn ? brandColor : textSecondary}
          style={{ fontSize: 10, fontWeight: 'bold' }}
          maxLines={1}
        >
          {isNotCheckedIn ? '待签到' : 'V2Pal'}
        </Text>
      </Row>

      <Spacer modifiers={[weight(1)]} />

      <Text color={textPrimary} style={{ fontSize: 18, fontWeight: 'bold' }} maxLines={1}>
        {isNotCheckedIn ? '未签到' : '每日签到'}
      </Text>
      <Spacer modifiers={[height(3)]} />

      {isNotCheckedIn && coins.length > 0 ? (
        <Row
          verticalAlignment="center"
          modifiers={[
            background(surfaceColor),
            cornerRadius(999),
            padding(8, 2, 8, 2),
          ]}
        >
          {coins.map((coin, index) => (
            <Row key={coin.key} verticalAlignment="center">
              {index > 0 ? <Spacer modifiers={[width(6)]} /> : null}
              <Text
                color={textPrimary}
                style={{ fontSize: 11, fontWeight: 'bold' }}
                maxLines={1}
              >
                {String(coin.value)}
              </Text>
              <Spacer modifiers={[width(3)]} />
              <Box
                modifiers={[
                  size(7, 7),
                  background(coin.color),
                  cornerRadius(4),
                ]}
              />
            </Row>
          ))}
        </Row>
      ) : (
        <Text color={textSecondary} style={{ fontSize: 11 }} maxLines={1}>
          {pendingSubtitle}
        </Text>
      )}

      <Spacer modifiers={[height(10)]} />

      <Box
        contentAlignment="center"
        modifiers={[
          fillMaxWidth(),
          height(28),
          background(isNotCheckedIn ? brandColor : surfaceColor),
          cornerRadius(9),
        ]}
      >
        <Text
          color={isNotCheckedIn ? '#FFFFFF' : textSecondary}
          style={{ fontSize: 12, fontWeight: 'bold' }}
          maxLines={1}
        >
          {isNotCheckedIn ? '立即签到' : '前往登录'}
        </Text>
      </Box>
    </Column>
  );
}

let widgetInstance: Widget<DailyCheckinWidgetProps> | null = null;

function getWidgetInstance(): Widget<DailyCheckinWidgetProps> | null {
  if (widgetInstance) {
    return widgetInstance;
  }
  try {
    widgetInstance = createWidget(DAILY_CHECKIN_WIDGET_NAME, DailyCheckinWidgetLayout);
    return widgetInstance;
  } catch (error) {
    if (__DEV__) {
      const err = error as { code?: string; message?: string };
      console.warn(
        '[DailyCheckinWidget.android] createWidget failed:',
        err?.code,
        err?.message,
      );
    }
    return null;
  }
}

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
