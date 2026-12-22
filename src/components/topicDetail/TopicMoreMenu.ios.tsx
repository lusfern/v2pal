import { Button, Divider, Host, Image, Menu } from '@expo/ui/swift-ui';
import {
  accessibilityLabel,
  contentShape,
  frame,
  menuOrder,
  shapes,
} from '@expo/ui/swift-ui/modifiers';
import { Stack } from 'expo-router';

import { useAppTheme } from '@/theme/ThemeProvider';
import type { TopicMoreMenuProps } from './TopicMoreMenu';

export function TopicMoreMenu({ menu, embedded }: TopicMoreMenuProps) {
  const { colors } = useAppTheme();

  if (!embedded) {
    return (
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Menu icon="ellipsis" accessibilityLabel="更多操作" title={menu.title}>
          <Stack.Toolbar.Label>更多</Stack.Toolbar.Label>
          {menu.options.map(({ label, icon, destructive, onPress }) => (
            <Stack.Toolbar.MenuAction
              key={label}
              icon={icon}
              destructive={destructive}
              onPress={onPress}
            >
              {label}
            </Stack.Toolbar.MenuAction>
          ))}
          {menu.secondaryOptions && menu.secondaryOptions.length > 0 ? (
            <Stack.Toolbar.Menu inline>
              {menu.secondaryOptions.map(({ label, icon, destructive, onPress }) => (
                <Stack.Toolbar.MenuAction
                  key={label}
                  icon={icon}
                  destructive={destructive}
                  onPress={onPress}
                >
                  {label}
                </Stack.Toolbar.MenuAction>
              ))}
            </Stack.Toolbar.Menu>
          ) : null}
        </Stack.Toolbar.Menu>
      </Stack.Toolbar>
    );
  }

  return (
    <Host matchContents ignoreSafeArea="all" colorScheme={colors.isDark ? 'dark' : 'light'}>
      <Menu
        modifiers={[menuOrder('fixed'), accessibilityLabel('更多操作')]}
        label={
          <Image
            systemName="ellipsis"
            size={18}
            color={colors.textPrimary}
            modifiers={[frame({ width: 38, height: 38 }), contentShape(shapes.rectangle())]}
          />
        }
      >
        {menu.options.map(({ label, icon, destructive, onPress }) => (
          <Button
            key={label}
            label={label}
            systemImage={icon}
            role={destructive ? 'destructive' : undefined}
            onPress={onPress}
          />
        ))}
        {menu.secondaryOptions && menu.secondaryOptions.length > 0 ? (
          <>
            <Divider />
            {menu.secondaryOptions.map(({ label, icon, destructive, onPress }) => (
              <Button
                key={label}
                label={label}
                systemImage={icon}
                role={destructive ? 'destructive' : undefined}
                onPress={onPress}
              />
            ))}
          </>
        ) : null}
      </Menu>
    </Host>
  );
}
