import type { WidgetTimelineEntry } from 'expo-widgets';

export interface WidgetHotTopic {
  id: number;
  title: string;
  nodeTitle: string;
  replies: number;
  username: string;
}

export interface HotTopicsWidgetProps {
  topics: WidgetHotTopic[];
  updatedAt: string;
}

export interface HotTopicsWidgetHandle {
  updateSnapshot: (props: HotTopicsWidgetProps) => void;
  reload: () => void;
}

export const HOT_TOPICS_WIDGET_NAME = 'HotTopicsWidget';

export const INITIAL_HOT_TOPICS_WIDGET_PROPS: HotTopicsWidgetProps = {
  topics: [],
  updatedAt: '',
};

export type CheckinWidgetStatus = 'checked_in' | 'not_checked_in' | 'logged_out';

export interface WidgetBalance {
  gold: number;
  silver: number;
  bronze: number;
}

export interface DailyCheckinWidgetProps {
  status: CheckinWidgetStatus;
  streakDays?: number;
  amount?: number;
  balance?: WidgetBalance;
  avatarUri?: string;
  updatedAt: string;
}

export interface DailyCheckinWidgetHandle {
  updateSnapshot: (props: DailyCheckinWidgetProps) => void;
  updateTimeline: (entries: WidgetTimelineEntry<DailyCheckinWidgetProps>[]) => void;
  reload: () => void;
}

export const DAILY_CHECKIN_WIDGET_NAME = 'DailyCheckinWidget';
export const WIDGET_HOME_URL = 'v2pal://';
export const WIDGET_CHECKIN_URL = 'v2pal://?checkin=1';

export const INITIAL_DAILY_CHECKIN_WIDGET_PROPS: DailyCheckinWidgetProps = {
  status: 'logged_out',
  updatedAt: '',
};
