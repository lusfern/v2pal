import type { HotTopicsWidgetHandle } from './types';

export const HotTopicsWidget: HotTopicsWidgetHandle = {
  updateSnapshot: () => {},
  getTimeline: () => Promise.resolve([]),
  reload: () => {},
};
