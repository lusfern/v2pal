import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { useAuth } from '@/store/AuthProvider';
import { getPrefItem, setPrefItem, STORAGE_KEYS } from '@/store/storage';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing } from '@/theme/tokens';

interface ApiTokenBannerProps {
  /** 允许用户在本次会话中临时关闭横幅 */
  dismissible?: boolean;
  style?: StyleProp<ViewStyle>;
}

export function ApiTokenBanner({ dismissible = false, style }: ApiTokenBannerProps) {
  const { colors } = useAppTheme();
  const { hasToken, isHydrated, accountKey, webSession } = useAuth();
  const [dismissed, setDismissed] = useState(false);
  const [dismissChecked, setDismissChecked] = useState(!dismissible);

  useEffect(() => {
    if (!dismissible) {
      setDismissChecked(true);
      setDismissed(false);
      return;
    }
    if (!isHydrated) return;

    let active = true;
    (async () => {
      const saved = await getPrefItem(STORAGE_KEYS.TOKEN_BANNER_DISMISSED);
      if (!active) return;
      setDismissed(saved === '1');
      setDismissChecked(true);
    })();

    return () => {
      active = false;
    };
  }, [dismissible, isHydrated, accountKey, webSession?.loggedInAt]);

  if (!isHydrated || hasToken || (dismissible && (!dismissChecked || dismissed))) {
    return null;
  }

  const handleBind = () => {
    void Haptics.selectionAsync();
    router.push({ pathname: '/web-signin', params: { mode: 'token' } });
  };

  return (
    <Pressable
      onPress={handleBind}
      accessibilityRole="button"
      accessibilityLabel="绑定 API Token"
      style={({ pressed }) => [
        styles.container,
        {
          backgroundColor: `${colors.brand}12`,
          borderColor: `${colors.brand}38`,
          opacity: pressed ? 0.78 : 1,
        },
        style,
      ]}
    >
      <View style={[styles.iconBadge, { backgroundColor: `${colors.brand}1F` }]}>
        <Ionicons name="key-outline" size={16} color={colors.brand} />
      </View>

      <View style={styles.textWrap}>
        <Text
          style={[styles.title, { color: colors.textPrimary }]}
          numberOfLines={1}
          allowFontScaling={false}
        >
          未绑定 API Token
        </Text>
        <Text
          style={[styles.subtitle, { color: colors.textSecondary }]}
          numberOfLines={1}
          allowFontScaling={false}
        >
          绑定后启用官方 API v2，加载更快更稳
        </Text>
      </View>

      <View style={[styles.ctaPill, { backgroundColor: colors.brand }]}>
        <Text style={styles.ctaText} allowFontScaling={false}>
          去绑定
        </Text>
      </View>

      {dismissible ? (
        <Pressable
          hitSlop={8}
          onPress={(e) => {
            e.stopPropagation();
            void Haptics.selectionAsync();
            setDismissed(true);
            void setPrefItem(STORAGE_KEYS.TOKEN_BANNER_DISMISSED, '1');
          }}
          accessibilityRole="button"
          accessibilityLabel="关闭提示"
          style={({ pressed }) => [styles.closeBtn, pressed && { opacity: 0.5 }]}
        >
          <Ionicons name="close" size={16} color={colors.textTertiary} />
        </Pressable>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: 9,
    borderRadius: radius.md,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
  },
  iconBadge: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  textWrap: {
    flex: 1,
    gap: 1,
  },
  title: {
    fontSize: 13,
    fontWeight: '700',
    lineHeight: 17,
  },
  subtitle: {
    fontSize: 11.5,
    lineHeight: 15,
  },
  ctaPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radius.pill,
  },
  ctaText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '600',
  },
  closeBtn: {
    padding: 2,
    marginLeft: 2,
  },
});
