import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from '@/utils/haptics';
import { router } from 'expo-router';
import React, { useEffect, useSyncExternalStore } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useAuth } from '@/store/AuthProvider';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing } from '@/theme/tokens';
import {
  buildSessionExpiredDismissKey,
  clearDismissedSessionExpiredBanner,
  dismissSessionExpiredBanner,
  getDismissedSessionExpiredBannerSnapshot,
  isSessionExpiredBannerDismissed,
  resetSessionExpiredBannerForTests,
  subscribeDismissedSessionExpiredBanner,
} from '@/utils/sessionExpiredBannerState';

export {
  buildSessionExpiredDismissKey,
  clearDismissedSessionExpiredBanner,
  dismissSessionExpiredBanner,
  isSessionExpiredBannerDismissed,
  resetSessionExpiredBannerForTests,
};

interface SessionExpiredBannerProps {
  rightSafeInset?: number;
  compactBottom?: boolean;
}

export function SessionExpiredBanner({
  rightSafeInset = 0,
  compactBottom = false,
}: SessionExpiredBannerProps) {
  const { colors } = useAppTheme();
  const { hasWebSession, webSessionExpired, webSession } = useAuth();
  const dismissedKey = useSyncExternalStore(
    subscribeDismissedSessionExpiredBanner,
    getDismissedSessionExpiredBannerSnapshot,
    getDismissedSessionExpiredBannerSnapshot,
  );

  const sessionDismissKey = buildSessionExpiredDismissKey(webSession);
  const isDismissed = Boolean(sessionDismissKey && dismissedKey === sessionDismissKey);

  useEffect(() => {
    if (!webSessionExpired) {
      clearDismissedSessionExpiredBanner();
    }
  }, [webSessionExpired, sessionDismissKey]);

  if (!hasWebSession || !webSessionExpired || isDismissed) {
    return null;
  }

  return (
    <View
      style={[
        styles.wrapper,
        {
          paddingLeft: spacing.lg,
          paddingRight: spacing.lg + rightSafeInset,
          paddingTop: spacing.xs,
          paddingBottom: compactBottom ? spacing.xs : spacing.sm,
        },
      ]}
    >
      <View
        style={[
          styles.banner,
          {
            backgroundColor: `${colors.alert}10`,
            borderColor: `${colors.alert}26`,
          },
        ]}
      >
        <Ionicons name="alert-circle-outline" size={15} color={colors.alert} />
        <Text
          numberOfLines={1}
          style={[styles.message, { color: colors.textSecondary }]}
          allowFontScaling={false}
        >
          登录已过期，互动前需重新登录
        </Text>
        <Pressable
          onPress={() => {
            void Haptics.selectionAsync();
            router.push({ pathname: '/web-signin', params: { mode: 'web' } });
          }}
          hitSlop={6}
          accessibilityRole="button"
          accessibilityLabel="重新登录 V2EX"
          style={({ pressed }) => [
            styles.reloginPill,
            {
              backgroundColor: `${colors.alert}18`,
              opacity: pressed ? 0.72 : 1,
            },
          ]}
        >
          <Text style={[styles.reloginText, { color: colors.alert }]} allowFontScaling={false}>
            重新登录
          </Text>
        </Pressable>
        {sessionDismissKey ? (
          <Pressable
            onPress={() => {
              void Haptics.selectionAsync();
              dismissSessionExpiredBanner(sessionDismissKey);
            }}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="暂时收起登录过期提示"
            style={({ pressed }) => [styles.dismissBtn, { opacity: pressed ? 0.6 : 1 }]}
          >
            <Ionicons name="close" size={15} color={colors.textTertiary} />
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    width: '100%',
  },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 36,
    paddingLeft: spacing.md,
    paddingRight: spacing.xs,
    paddingVertical: 6,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
  },
  message: {
    flex: 1,
    fontSize: 13,
    lineHeight: 18,
  },
  reloginPill: {
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: 4,
    borderRadius: radius.pill,
  },
  reloginText: {
    fontSize: 12,
    fontWeight: '600',
    lineHeight: 16,
  },
  dismissBtn: {
    width: 26,
    height: 26,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
