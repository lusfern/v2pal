import Ionicons from '@react-native-vector-icons/ionicons';
import { router } from 'expo-router';
import React, { useContext } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { TabBadgeContext } from '@/store/TabBadgeContext';
import { useAppTheme } from '@/theme/ThemeProvider';
import { emitHomeTabRefresh } from '@/utils/homeRefreshEvent';
import { emitSearchFocusRequest } from '@/utils/searchFocusEvent';

const tabs = [
  { key: 'home', label: '首页', icon: 'home-outline', href: '/' },
  { key: 'nodes', label: '节点', icon: 'grid-outline', href: '/nodes' },
  { key: 'notifications', label: '消息', icon: 'notifications-outline', href: '/notifications' },
  { key: 'me', label: '我的', icon: 'person-outline', href: '/me' },
  { key: 'search', label: '搜索', icon: 'search-outline', href: '/search' },
] as const;

export function SplitTabBar({ active }: { active: 'home' | 'nodes' }) {
  const { colors } = useAppTheme();
  const unread = useContext(TabBadgeContext);
  // NativeTabs already applies the Android system navigation inset when hidden.
  return (
    <View
      accessibilityRole="tablist"
      style={[styles.bar, { backgroundColor: colors.tabBarBg, borderTopColor: colors.divider }]}
    >
      {tabs.map(({ key, label, icon, href }) => {
        const selected = key === active;
        const color = selected ? colors.brand : colors.textSecondary;
        const badge = key === 'notifications' ? unread : undefined;
        return (
          <Pressable
            key={key}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            accessibilityLabel={badge ? `${label}，${badge} 条未读` : label}
            android_ripple={{ color: colors.divider }}
            style={styles.item}
            onPress={() => {
              if (key === 'search') {
                emitSearchFocusRequest();
              }
              if (!selected) router.navigate(href);
              else if (key === 'home') emitHomeTabRefresh();
            }}
          >
            <View style={[styles.icon, selected && { backgroundColor: colors.surface2 }]}>
              <Ionicons name={icon} size={20} color={color} />
              {badge && (
                <View style={[styles.badge, { backgroundColor: colors.alert }]}>
                  <Text style={styles.count} allowFontScaling={false}>
                    {badge}
                  </Text>
                </View>
              )}
            </View>
            <Text style={[styles.label, { color }]} numberOfLines={1} maxFontSizeMultiplier={1.3}>
              {label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', borderTopWidth: StyleSheet.hairlineWidth },
  item: { flex: 1, minHeight: 60, alignItems: 'center', justifyContent: 'center', gap: 2 },
  icon: { width: 42, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  label: { fontSize: 11, fontWeight: '500' },
  badge: {
    position: 'absolute',
    top: -3,
    left: 26,
    minWidth: 16,
    paddingHorizontal: 4,
    borderRadius: 9,
    alignItems: 'center',
  },
  count: { fontSize: 10, lineHeight: 16, fontWeight: '700', color: '#fff' },
});
