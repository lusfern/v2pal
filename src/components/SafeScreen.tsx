import React from 'react';
import { Platform, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useDuo } from '@/hooks/useDuo';
import { useAppTheme } from '@/theme/ThemeProvider';

interface SafeScreenProps {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  includeTop?: boolean;
  includeBottom?: boolean;
  /** iPad 双栏或网页视图使用全部可用宽度，单栏内容居中。 */
  fullWidth?: boolean;
  /** 仅在 iPhone Duo 生效：忽略右侧安全区外边距，允许子视图向右延伸至屏幕边缘 */
  ignoreRightInset?: boolean;
}

/**
 * 统一屏幕安全区容器：
 * 默认处理左右安全区（`insets.left` / `insets.right`），适配 iPhone Duo 折叠/横屏态下
 * 系统垂直导航栏（Vertical Rail）位于屏幕左侧或右侧时的避让；
 * Duo 外层用导航栏背景色铺满侧边安全区，内层保留内容画布背景色。
 * 上下安全区默认交由原生 Stack Header、NativeTabs 与 Stack.Toolbar 自动管理。
 */
export function SafeScreen({
  children,
  style,
  includeTop = false,
  includeBottom = false,
  fullWidth = false,
  ignoreRightInset = false,
}: SafeScreenProps) {
  const { colors } = useAppTheme();
  const { isDuo } = useDuo();
  const insets = useSafeAreaInsets();

  return (
    <View
      style={[
        styles.container,
        Platform.OS === 'ios' && Platform.isPad && !fullWidth && styles.readingColumn,
        {
          backgroundColor: isDuo ? colors.card : colors.canvas,
          paddingLeft: isDuo ? 0 : insets.left,
          paddingRight: isDuo ? 0 : insets.right,
          paddingTop: includeTop ? insets.top : 0,
          paddingBottom: includeBottom ? insets.bottom : 0,
        },
        style,
      ]}
    >
      {isDuo ? (
        <View
          style={[
            styles.container,
            {
              backgroundColor: colors.canvas,
              marginLeft: insets.left,
              marginRight: ignoreRightInset ? 0 : insets.right,
            },
          ]}
        >
          {children}
        </View>
      ) : (
        children
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  readingColumn: {
    alignSelf: 'center',
    width: '100%',
    maxWidth: 820,
  },
  container: {
    flex: 1,
  },
});
