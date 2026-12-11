import type { HotTopicPosterWidgetHandle } from './types';

export const HotTopicPosterWidget: HotTopicPosterWidgetHandle = {
  updateSnapshot: () => {},
  updateTimeline: () => {},
  getTimeline: () => Promise.resolve([]),
  reload: () => {},
};
