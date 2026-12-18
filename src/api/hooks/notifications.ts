import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type InfiniteData,
} from '@tanstack/react-query';

import { notifications, settings } from '@/api/api';
import { v2exKeys } from '@/api/queryKeys';
import { notificationsOptions } from '@/api/readingQueries';
import type { NotificationItem, PaginatedResult, ReplyThreadStyle } from '@/api/types';
import { useAuth } from '@/store/AuthProvider';

export function useNotifications(enabled = true) {
  const { isHydrated, isAuthenticated } = useAuth();
  return useInfiniteQuery({
    ...notificationsOptions(),
    enabled: isHydrated && isAuthenticated && enabled,
  });
}

export function useDeleteNotification() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (params: { id: number; once?: string } | number) => {
      if (typeof params === 'number') {
        return notifications.remove(params);
      }
      return notifications.remove(params.id, params.once);
    },
    onMutate: async (params) => {
      const notificationId = typeof params === 'number' ? params : params.id;
      await queryClient.cancelQueries({ queryKey: v2exKeys.notifications() });
      const previous = queryClient.getQueryData<InfiniteData<PaginatedResult<NotificationItem>>>(
        v2exKeys.notifications(),
      );

      if (previous) {
        queryClient.setQueryData<InfiniteData<PaginatedResult<NotificationItem>>>(
          v2exKeys.notifications(),
          {
            ...previous,
            pages: previous.pages.map((page) => ({
              ...page,
              items: page.items.filter((item) => item.id !== notificationId),
            })),
          },
        );
      }

      return { previous };
    },
    onError: (_err, _id, context) => {
      if (context?.previous) {
        queryClient.setQueryData(v2exKeys.notifications(), context.previous);
      }
      void queryClient.invalidateQueries({ queryKey: v2exKeys.notifications() });
    },
  });
}

export function useWebReplyThreadStyle(enabled = true) {
  const { isHydrated, hasWebSession, webSession } = useAuth();
  return useQuery<ReplyThreadStyle>({
    queryKey: v2exKeys.replyThreadStyle(webSession?.username),
    queryFn: async () => {
      const info = await settings.getReplyThreadStyle();
      return info.currentStyle;
    },
    enabled: isHydrated && hasWebSession && enabled,
    staleTime: 10 * 60 * 1000,
  });
}

export function useUpdateWebReplyThreadStyle() {
  const queryClient = useQueryClient();
  const { webSession } = useAuth();
  const key = v2exKeys.replyThreadStyle(webSession?.username);

  return useMutation({
    mutationFn: (nextStyle: ReplyThreadStyle) => settings.setReplyThreadStyle(nextStyle),
    onMutate: async (nextStyle) => {
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<ReplyThreadStyle>(key);
      queryClient.setQueryData<ReplyThreadStyle>(key, nextStyle);
      return { previous };
    },
    onSuccess: (verifiedStyle) => {
      queryClient.setQueryData<ReplyThreadStyle>(key, verifiedStyle);
      void queryClient.invalidateQueries({ queryKey: v2exKeys.topics() });
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.previous !== undefined) {
        queryClient.setQueryData(key, ctx.previous);
      }
    },
  });
}
