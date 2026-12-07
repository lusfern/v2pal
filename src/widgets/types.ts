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
