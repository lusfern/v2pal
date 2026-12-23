import { useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useCallback } from 'react';

import { v2exKeys } from '@/api/queryKeys';
import { prefetchTopic } from '@/api/readingQueries';
import type { ReplySource } from '@/api/replySortUtils';
import type { TopicDetail, TopicSummary } from '@/api/types';
import { useAuth } from '@/store/AuthProvider';
import {
  chooseInitialReplyTargetSort,
  hasInitialReplyTarget,
  isTargetBeyondFirstPage,
  serializeReplyTargetParams,
  type InitialReplyTarget,
} from '@/utils/notificationReplyTarget';
import { getCachedTopicReplySort } from '@/utils/topicReplySortStore';

export interface OpenTopicOptions {
  replyTarget?: InitialReplyTarget;
}

export function useOpenTopic(onSelectTopic?: (topic: TopicSummary) => void) {
  const client = useQueryClient();
  const { isHydrated, hasToken, accountKey, webSession } = useAuth();

  return useCallback(
    (topic: TopicSummary | number, options?: OpenTopicOptions) => {
      const id = typeof topic === 'number' ? topic : topic.id;
      const replyTarget = hasInitialReplyTarget(options?.replyTarget)
        ? options.replyTarget
        : undefined;
      if (isHydrated) {
        const expectedSource: ReplySource = webSession?.username
          ? 'web'
          : hasToken
            ? 'v2'
            : 'v1';
        let sortOrder = getCachedTopicReplySort(id, Boolean(replyTarget));
        let skipReplies = false;

        if (replyTarget) {
          const cachedDetail = client.getQueryData<TopicDetail>(
            v2exKeys.topic(id, hasToken, accountKey),
          );
          const knownReplies =
            cachedDetail?.replies ?? (typeof topic !== 'number' ? topic.replies : undefined);
          const preferredSort = chooseInitialReplyTargetSort({
            target: replyTarget,
            totalReplies: knownReplies,
            source: expectedSource,
          });
          if (preferredSort) {
            sortOrder = preferredSort;
          } else if (isTargetBeyondFirstPage(replyTarget, expectedSource)) {
            // Avoid wasting a page-1 request when a far floor may jump directly via `latest`.
            skipReplies = true;
          }
        }

        prefetchTopic(
          client,
          topic,
          {
            hasToken,
            accountKey,
            webUsername: webSession?.username,
          },
          sortOrder,
          skipReplies ? { skipReplies: true } : undefined,
        );
      }
      if (typeof topic !== 'number' && onSelectTopic) {
        onSelectTopic(topic);
        return;
      }
      router.push({
        pathname: '/topic/[id]',
        params: {
          id: String(id),
          ...serializeReplyTargetParams(replyTarget),
        },
      });
    },
    [client, isHydrated, hasToken, accountKey, webSession?.username, onSelectTopic],
  );
}
