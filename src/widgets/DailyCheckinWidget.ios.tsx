import { HStack, Image, Spacer, Text, VStack } from '@expo/ui/swift-ui';
import {
  aspectRatio,
  background,
  clipShape,
  containerBackground,
  cornerRadius,
  font,
  foregroundStyle,
  frame,
  lineLimit,
  monospacedDigit,
  padding,
  resizable,
  widgetURL,
} from '@expo/ui/swift-ui/modifiers';
import { createWidget, type WidgetEnvironment } from 'expo-widgets';

import {
  DAILY_CHECKIN_WIDGET_NAME,
  INITIAL_DAILY_CHECKIN_WIDGET_PROPS,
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

  const bgColor = isDark ? '#1C1C1E' : '#FFFFFF';
  const surfaceColor = isDark ? '#2C2C2E' : '#F2F3F5';
  const textPrimary = isDark ? '#F2F2F7' : '#1A1A1B';
  const textSecondary = isDark ? '#8E8E93' : '#7C7C7C';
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
      <VStack
        alignment="leading"
        spacing={0}
        modifiers={[
          frame({ maxWidth: Infinity, maxHeight: Infinity, alignment: 'topLeading' }),
          containerBackground(bgColor, 'widget'),
          widgetURL(targetUrl),
        ]}
      >
        <HStack alignment="top" spacing={0}>
          {avatarUri ? (
            <Image
              uiImage={avatarUri}
              modifiers={[
                resizable(),
                aspectRatio({ contentMode: 'fill' }),
                frame({ width: 40, height: 40, alignment: 'center' }),
                clipShape('circle'),
              ]}
            />
          ) : (
            <Image
              systemName="person.fill"
              size={18}
              color={textSecondary}
              modifiers={[
                frame({ width: 40, height: 40, alignment: 'center' }),
                background(surfaceColor),
                clipShape('circle'),
              ]}
            />
          )}
          <Spacer />
          <Image systemName="checkmark.circle.fill" size={22} color={successColor} />
        </HStack>

        <Spacer />

        <VStack alignment="leading" spacing={3}>
          <Text
            modifiers={[
              font({ size: 21, weight: 'bold' }),
              foregroundStyle(textPrimary),
              lineLimit(1),
            ]}
          >
            已签到
          </Text>
          <Text
            modifiers={[
              font({ size: 11, weight: 'semibold' }),
              foregroundStyle(successColor),
              lineLimit(1),
              monospacedDigit(),
            ]}
          >
            {checkedDetail}
          </Text>
        </VStack>

        {coins.length > 0 ? (
          <>
            <Spacer />
            <HStack
              alignment="center"
              spacing={7}
              modifiers={[
                padding({ horizontal: 8, vertical: 3 }),
                background(surfaceColor),
                cornerRadius(999),
              ]}
            >
              {coins.map((coin) => (
                <HStack key={coin.key} alignment="center" spacing={3}>
                  <Text
                    modifiers={[
                      font({ size: 11, weight: 'semibold' }),
                      foregroundStyle(textPrimary),
                      monospacedDigit(),
                      lineLimit(1),
                    ]}
                  >
                    {String(coin.value)}
                  </Text>
                  <Image systemName="circle.fill" size={7} color={coin.color} />
                </HStack>
              ))}
            </HStack>
          </>
        ) : null}
      </VStack>
    );
  }

  if (isNotCheckedIn) {
    const pendingSubtitle =
      streakDays > 0 ? `已连续登录 ${streakDays} 天` : '今日铜币待领取';

    return (
      <VStack
        alignment="leading"
        spacing={0}
        modifiers={[
          frame({ maxWidth: Infinity, maxHeight: Infinity, alignment: 'topLeading' }),
          containerBackground(bgColor, 'widget'),
          widgetURL(targetUrl),
        ]}
      >
        <HStack alignment="top" spacing={0}>
          {avatarUri ? (
            <Image
              uiImage={avatarUri}
              modifiers={[
                resizable(),
                aspectRatio({ contentMode: 'fill' }),
                frame({ width: 34, height: 34, alignment: 'center' }),
                clipShape('circle'),
              ]}
            />
          ) : (
            <Image
              systemName="person.fill"
              size={15}
              color={textSecondary}
              modifiers={[
                frame({ width: 34, height: 34, alignment: 'center' }),
                background(surfaceColor),
                clipShape('circle'),
              ]}
            />
          )}
          <Spacer />
          <Image systemName="gift.fill" size={18} color={brandColor} />
        </HStack>

        <Spacer />

        <VStack alignment="leading" spacing={4}>
          <Text
            modifiers={[
              font({ size: 19, weight: 'bold' }),
              foregroundStyle(textPrimary),
              lineLimit(1),
            ]}
          >
            未签到
          </Text>
          {coins.length > 0 ? (
            <HStack
              alignment="center"
              spacing={6}
              modifiers={[
                padding({ horizontal: 8, vertical: 2 }),
                background(surfaceColor),
                cornerRadius(999),
              ]}
            >
              {coins.map((coin) => (
                <HStack key={coin.key} alignment="center" spacing={3}>
                  <Text
                    modifiers={[
                      font({ size: 11, weight: 'semibold' }),
                      foregroundStyle(textPrimary),
                      monospacedDigit(),
                      lineLimit(1),
                    ]}
                  >
                    {String(coin.value)}
                  </Text>
                  <Image systemName="circle.fill" size={7} color={coin.color} />
                </HStack>
              ))}
            </HStack>
          ) : (
            <Text
              modifiers={[
                font({ size: 11, weight: 'regular' }),
                foregroundStyle(textSecondary),
                lineLimit(1),
                monospacedDigit(),
              ]}
            >
              {pendingSubtitle}
            </Text>
          )}
        </VStack>

        <Spacer />

        <Text
          modifiers={[
            font({ size: 12, weight: 'semibold' }),
            foregroundStyle('#FFFFFF'),
            frame({ maxWidth: Infinity, minHeight: 28, maxHeight: 28, alignment: 'center' }),
            background(brandColor),
            cornerRadius(9),
            lineLimit(1),
          ]}
        >
          立即签到
        </Text>
      </VStack>
    );
  }

  return (
    <VStack
      alignment="leading"
      spacing={0}
      modifiers={[
        frame({ maxWidth: Infinity, maxHeight: Infinity, alignment: 'topLeading' }),
        containerBackground(bgColor, 'widget'),
        widgetURL(targetUrl),
      ]}
    >
      <HStack alignment="center" spacing={0}>
        <Image
          systemName="person.fill"
          size={16}
          color={textSecondary}
          modifiers={[
            frame({ width: 36, height: 36, alignment: 'center' }),
            background(surfaceColor),
            clipShape('circle'),
          ]}
        />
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

      <Spacer />

      <VStack alignment="leading" spacing={2}>
        <Text
          modifiers={[
            font({ size: 17, weight: 'bold' }),
            foregroundStyle(textPrimary),
            lineLimit(1),
          ]}
        >
          每日签到
        </Text>
        <Text
          modifiers={[
            font({ size: 11, weight: 'regular' }),
            foregroundStyle(textSecondary),
            lineLimit(1),
          ]}
        >
          完成网页登录后同步
        </Text>
      </VStack>

      <Spacer />

      <Text
        modifiers={[
          font({ size: 12, weight: 'semibold' }),
          foregroundStyle(textSecondary),
          frame({ maxWidth: Infinity, minHeight: 28, maxHeight: 28, alignment: 'center' }),
          background(surfaceColor),
          cornerRadius(9),
          lineLimit(1),
        ]}
      >
        前往登录
      </Text>
    </VStack>
  );
}

export const DailyCheckinWidget: DailyCheckinWidgetHandle = createWidget(
  DAILY_CHECKIN_WIDGET_NAME,
  DailyCheckinWidgetLayout,
  INITIAL_DAILY_CHECKIN_WIDGET_PROPS,
);
