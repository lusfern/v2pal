import React, { Suspense, lazy, useCallback, useState } from 'react';

import type { TopicSummary } from '@/api';
import { FoldableBrowser } from '@/components/FoldableBrowser.android';
import { HomeFeedContent } from '@/components/HomeFeedContent';
import { useAndroidSplitLayout } from '@/hooks/useAndroidSplitLayout.android';

const LazyTopicDetailContent = lazy(() =>
  import('@/components/TopicDetailContent').then((mod) => ({
    default: mod.TopicDetailContent,
  })),
);

export default function HomeScreen() {
  const [topicId, setTopicId] = useState<number | null>(null);
  const select = useCallback((topic: TopicSummary) => setTopicId(topic.id), []);
  const back = useCallback(() => setTopicId(null), []);
  const layout = useAndroidSplitLayout('home', topicId === null ? null : back);

  if (!layout.split && topicId === null) return <HomeFeedContent mode="screen" />;

  return (
    <FoldableBrowser
      tab="home"
      {...layout}
      primary={
        <HomeFeedContent mode="split-primary" selectedTopicId={topicId} onSelectTopic={select} />
      }
    >
      {topicId !== null ? (
        <Suspense fallback={null}>
          <LazyTopicDetailContent
            key={topicId}
            topicId={topicId}
            embedded
            embeddedSinglePane={!layout.split}
            onEmbeddedBack={back}
            showEmbeddedBack={!layout.split}
            embeddedBackLabel="首页"
          />
        </Suspense>
      ) : null}
    </FoldableBrowser>
  );
}
