import { useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useCallback } from 'react';

import { prefetchTopic } from '@/api/readingQueries';
import type { TopicSummary } from '@/api/types';
import { useAuth } from '@/store/AuthProvider';

export function useOpenTopic(onSelectTopic?: (topic: TopicSummary) => void) {
  const client = useQueryClient();
  const { isHydrated, hasToken, accountKey, webSession } = useAuth();

  return useCallback(
    (topic: TopicSummary | number) => {
      if (isHydrated) {
        prefetchTopic(client, topic, {
          hasToken,
          accountKey,
          webUsername: webSession?.username,
        });
      }
      if (typeof topic !== 'number' && onSelectTopic) {
        onSelectTopic(topic);
        return;
      }
      const id = typeof topic === 'number' ? topic : topic.id;
      router.push({ pathname: '/topic/[id]', params: { id: String(id) } });
    },
    [client, isHydrated, hasToken, accountKey, webSession?.username, onSelectTopic],
  );
}
