import { useObserve } from 'expo-observe';
import { Redirect, useLocalSearchParams } from 'expo-router';
import React, { useEffect } from 'react';

import { TopicDetailContent } from '@/components/TopicDetailContent';

function parsePositiveParam(value?: string): number | undefined {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return undefined;
  const num = Number(value);
  return Number.isSafeInteger(num) && num > 0 ? num : undefined;
}

function parseNonEmptyParam(value?: string): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

export default function TopicDetailScreen() {
  const { id, replyId, replyFloor, page, replyAuthor, replySnippet } = useLocalSearchParams<{
    id: string;
    replyId?: string;
    replyFloor?: string;
    page?: string;
    replyAuthor?: string;
    replySnippet?: string;
  }>();
  const topicId = parsePositiveParam(id);
  const { markInteractive } = useObserve();

  useEffect(() => {
    if (topicId === undefined) return;
    markInteractive();
  }, [markInteractive, topicId]);

  if (topicId === undefined) return <Redirect href="/" />;

  return (
    <TopicDetailContent
      topicId={topicId}
      initialReplyId={parsePositiveParam(replyId)}
      initialReplyFloor={parsePositiveParam(replyFloor)}
      initialReplyPage={parsePositiveParam(page)}
      initialReplyAuthor={parseNonEmptyParam(replyAuthor)}
      initialReplySnippet={parseNonEmptyParam(replySnippet)}
    />
  );
}
