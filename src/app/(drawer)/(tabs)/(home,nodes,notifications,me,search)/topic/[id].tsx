import { useLocalSearchParams } from 'expo-router';
import React from 'react';

import { TopicDetailContent } from '@/components/TopicDetailContent';

function parsePositiveParam(value?: string): number | undefined {
  if (!value) return undefined;
  const num = Number(value);
  return Number.isSafeInteger(num) && num > 0 ? num : undefined;
}

export default function TopicDetailScreen() {
  const { id, replyId, page } = useLocalSearchParams<{
    id: string;
    replyId?: string;
    page?: string;
  }>();
  return (
    <TopicDetailContent
      topicId={Number(id ?? 0)}
      initialReplyId={parsePositiveParam(replyId)}
      initialReplyPage={parsePositiveParam(page)}
    />
  );
}
