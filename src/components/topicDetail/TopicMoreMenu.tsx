import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from '@/utils/haptics';
import { Pressable } from 'react-native';

import { HeaderToolbar } from '@/components/HeaderToolbar';
import { useTopicMenu, type TopicMenu } from '@/hooks/useTopicMenu';
import { useAppTheme } from '@/theme/ThemeProvider';

export interface TopicMoreMenuProps {
  menu: TopicMenu;
  embedded: boolean;
}

export function TopicMoreMenu({ menu, embedded }: TopicMoreMenuProps) {
  const { colors } = useAppTheme();
  const { showTopicMenu, topicMenu } = useTopicMenu();
  const open = () => {
    void Haptics.selectionAsync();
    showTopicMenu(menu);
  };

  return (
    <>
      {embedded ? (
        <Pressable
          hitSlop={8}
          onPress={open}
          accessibilityRole="button"
          accessibilityLabel="更多操作"
          style={({ pressed }) => ({
            width: 38,
            height: 38,
            alignItems: 'center',
            justifyContent: 'center',
            opacity: pressed ? 0.65 : 1,
          })}
        >
          <Ionicons name="ellipsis-horizontal-circle" size={20} color={colors.textPrimary} />
        </Pressable>
      ) : (
        <HeaderToolbar
          placement="right"
          items={[
            {
              key: 'more',
              label: '更多',
              androidIcon: 'ellipsis-horizontal-circle-outline',
              accessibilityLabel: '更多操作',
              onPress: open,
            },
          ]}
        />
      )}
      {topicMenu}
    </>
  );
}
