import {
  addNotificationResponseReceivedListener,
  clearLastNotificationResponse,
  getLastNotificationResponse,
  type NotificationResponse,
} from 'expo-notifications';
import { router, useNavigationContainerRef } from 'expo-router';
import { useEffect, useRef } from 'react';
import { Platform } from 'react-native';

import { dispatchNotificationNavigation } from '@/services/notificationNavigation';
import { emitHomeTabSelect } from '@/utils/homeRefreshEvent';
import { openTabTarget } from '@/utils/tabBarNavigation';

/**
 * 监听系统通知点击事件，跳转到对应主题、消息页或首页热议标签（含冷启动）
 */
export function useNotificationResponseHandler(rootReady = true): void {
  const handledIdsRef = useRef(new Set<string>());
  const pendingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const navigationRef = useNavigationContainerRef();

  useEffect(() => {
    if (Platform.OS === 'web') return;

    const clearPendingTimer = () => {
      if (pendingTimerRef.current !== null) {
        clearTimeout(pendingTimerRef.current);
        pendingTimerRef.current = null;
      }
    };

    const handleResponse = (response: NotificationResponse | null) => {
      if (!response) return;
      const identifier = response.notification.request.identifier;
      if (identifier) {
        if (handledIdsRef.current.has(identifier)) return;
        handledIdsRef.current.add(identifier);
      }

      const data = response.notification.request.content.data as
        { route?: string; homeTab?: string } | undefined;
      if (typeof data?.route === 'string' && data.route.startsWith('/')) {
        clearPendingTimer();
      }

      let rootState;
      try {
        rootState = navigationRef.isReady() ? navigationRef.getRootState() : undefined;
      } catch {
        rootState = undefined;
      }

      dispatchNotificationNavigation(data, {
        rootState,
        dismissDelayMs: Platform.OS === 'ios' ? 400 : 140,
        navigator: {
          dismissAll: () => router.dismissAll(),
          navigate: (route) => {
            if (route === '/notifications') {
              openTabTarget('notifications');
            } else {
              router.navigate(route);
            }
          },
          push: (route) => router.push(route as `/topic/${string}`),
          selectHomeTab: emitHomeTabSelect,
        },
        schedule: (fn, delayMs) => {
          clearPendingTimer();
          pendingTimerRef.current = setTimeout(() => {
            pendingTimerRef.current = null;
            fn();
          }, delayMs);
        },
      });
    };

    const subscription = addNotificationResponseReceivedListener(handleResponse);

    if (rootReady) {
      const lastResponse = getLastNotificationResponse();
      if (lastResponse) {
        handleResponse(lastResponse);
        clearLastNotificationResponse();
      }
    }

    return () => {
      clearPendingTimer();
      subscription.remove();
    };
  }, [navigationRef, rootReady]);
}
