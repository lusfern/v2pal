import { useLocalSearchParams } from 'expo-router';
import React from 'react';

import { TopicDetailContent } from '@/components/TopicDetailContent';

export default function TopicDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <TopicDetailContent topicId={Number(id ?? 0)} />;
}
