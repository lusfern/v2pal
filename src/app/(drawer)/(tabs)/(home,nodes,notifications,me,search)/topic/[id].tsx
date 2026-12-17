import { Redirect, useLocalSearchParams } from 'expo-router';
import React from 'react';

import { TopicDetailContent } from '@/components/TopicDetailContent';

function parsePositiveParam(value?: string): number | undefined {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return undefined;
  const num = Number(value);
  return Number.isSafeInteger(num) && num > 0 ? num : undefined;
}

export default function TopicDetailScreen() {
  const { id, replyId, page } = useLocalSearchParams<{
    id: string;
    replyId?: string;
    page?: string;
  }>();
  const topicId = parsePositiveParam(id);
  if (topicId === undefined) return <Redirect href="/" />;

  return (
    <TopicDetailContent
      topicId={topicId}
      initialReplyId={parsePositiveParam(replyId)}
      initialReplyPage={parsePositiveParam(page)}
    />
  );
}
