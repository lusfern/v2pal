import type { WidgetConfigurationEnum, WidgetTimelineEntry } from 'expo-widgets';

export interface WidgetHotTopic {
  id: number;
  title: string;
  nodeName?: string;
  nodeTitle: string;
  replies: number;
  username: string;
}

export type HotTopicsWidgetTab = 'hot' | 'history' | 'latest';

export interface HotTopicsWidgetProps {
  topics: WidgetHotTopic[];
  historyTopics?: WidgetHotTopic[];
  latestTopics?: WidgetHotTopic[];
  activeTab?: HotTopicsWidgetTab;
  updatedAt: string;
}

export interface HotTopicsWidgetHandle {
  updateSnapshot: (props: HotTopicsWidgetProps) => void;
  getTimeline: () => Promise<WidgetTimelineEntry<HotTopicsWidgetProps>[]>;
  reload: () => void;
}

export const HOT_TOPICS_WIDGET_NAME = 'HotTopicsWidget';

export const INITIAL_HOT_TOPICS_WIDGET_PROPS: HotTopicsWidgetProps = {
  topics: [],
  historyTopics: [],
  latestTopics: [],
  activeTab: 'hot',
  updatedAt: '',
};

export interface WidgetNodeTopic {
  id: number;
  title: string;
  replies: number;
  username: string;
}

export interface WidgetNodeBucket {
  nodeName: string;
  nodeTitle: string;
  topics: WidgetNodeTopic[];
  updatedAt: string;
  syncedAt?: number;
}

export interface NodeTopicsWidgetConfiguration {
  node?: string;
}

export interface NodeTopicsWidgetProps {
  defaultNodeName: string;
  nodesByName: Record<string, WidgetNodeBucket>;
  nodeTitles: Record<string, string>;
}

export interface NodeTopicsWidgetHandle {
  updateSnapshot: (props: NodeTopicsWidgetProps) => void;
  reload: () => void;
  setConfigurationParameterEnum: (
    parameterName: keyof NodeTopicsWidgetConfiguration & string,
    options?: WidgetConfigurationEnum[],
  ) => void;
}

export const NODE_TOPICS_WIDGET_NAME = 'NodeTopicsWidget';
export const DEFAULT_WIDGET_NODE_NAME = 'programmer';

export const DEFAULT_WIDGET_NODES: readonly { name: string; value: string }[] = [
  { name: '程序员', value: 'programmer' },
  { name: '分享创造', value: 'create' },
  { name: '问与答', value: 'qna' },
  { name: 'Apple', value: 'apple' },
  { name: '酷工作', value: 'jobs' },
  { name: '分享发现', value: 'share' },
  { name: '二手交易', value: 'all4all' },
  { name: '人工智能', value: 'ai' },
  { name: 'Python', value: 'python' },
  { name: 'iOS', value: 'ios' },
  { name: 'macOS', value: 'macos' },
  { name: '好玩', value: 'play' },
];

export const INITIAL_NODE_TOPICS_WIDGET_PROPS: NodeTopicsWidgetProps = {
  defaultNodeName: DEFAULT_WIDGET_NODE_NAME,
  nodesByName: {},
  nodeTitles: Object.fromEntries(DEFAULT_WIDGET_NODES.map((item) => [item.value, item.name])),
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

export interface WidgetPosterTopic extends WidgetHotTopic {
  rank: number;
  imageUri?: string;
}

export interface HotTopicPosterWidgetProps {
  topics: WidgetPosterTopic[];
  activeIndex?: number;
  totalCount: number;
  updatedAt: string;
  imageServiceEnabled?: boolean;
  imageServiceTemplate?: string;
}

export interface HotTopicPosterWidgetHandle {
  updateSnapshot: (props: HotTopicPosterWidgetProps) => void;
  updateTimeline: (entries: WidgetTimelineEntry<HotTopicPosterWidgetProps>[]) => void;
  getTimeline: () => Promise<WidgetTimelineEntry<HotTopicPosterWidgetProps>[]>;
  reload: () => void;
}

export const HOT_TOPIC_POSTER_WIDGET_NAME = 'HotTopicPosterWidget';

export const INITIAL_HOT_TOPIC_POSTER_WIDGET_PROPS: HotTopicPosterWidgetProps = {
  topics: [],
  activeIndex: 0,
  totalCount: 0,
  updatedAt: '',
};
