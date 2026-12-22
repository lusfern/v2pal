import type { SFSymbol } from 'expo-symbols';

import { showActionMenu, type ActionOption } from '@/utils/moderationActions';

export type TopicMenuOption = ActionOption & { icon: SFSymbol };

export interface TopicMenu {
  title: string;
  options: TopicMenuOption[];
  secondaryOptions?: TopicMenuOption[];
}

function showTopicMenu({ title, options, secondaryOptions }: TopicMenu) {
  showActionMenu(title, undefined, secondaryOptions ? [...options, ...secondaryOptions] : options);
}

export function useTopicMenu() {
  return { showTopicMenu, topicMenu: null };
}
