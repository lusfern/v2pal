import { showActionMenu, type ActionOption } from '@/utils/moderationActions';

export interface TopicMenu {
  title: string;
  options: ActionOption[];
}

function showTopicMenu({ title, options }: TopicMenu) {
  showActionMenu(title, undefined, options);
}

export function useTopicMenu() {
  return { showTopicMenu, topicMenu: null };
}
