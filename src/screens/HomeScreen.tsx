import React, { useCallback, useEffect, useState } from 'react';

import type { TopicSummary } from '@/api';
import { HomeFeedContent } from '@/components/HomeFeedContent';
import { SplitBrowser } from '@/components/SplitBrowser';
import { TopicDetailContent } from '@/components/TopicDetailContent';
import { useBrowserLayout } from '@/hooks/useBrowserLayout';
import { acquireOtaReloadBlocker } from '@/services/appUpdates';

export default function HomeScreen() {
  const { isPad, split, showBrowser, primaryWidth } = useBrowserLayout('home');
  const [selectedTopicId, setSelectedTopicId] = useState<number | null>(null);

  const handleSelectTopic = useCallback((topic: TopicSummary) => {
    setSelectedTopicId(topic.id);
  }, []);

  const closeTopic = useCallback(() => setSelectedTopicId(null), []);

  useEffect(() => {
    if (!showBrowser || selectedTopicId === null) {
      return;
    }
    return acquireOtaReloadBlocker();
  }, [selectedTopicId, showBrowser]);

  if (!showBrowser) return <HomeFeedContent mode="screen" />;

  return (
    <SplitBrowser
      tab="home"
      split={split}
      primaryWidth={primaryWidth}
      primary={
        <HomeFeedContent
          mode="split-primary"
          selectedTopicId={selectedTopicId}
          onSelectTopic={split ? handleSelectTopic : undefined}
          onReselectHome={!split && selectedTopicId !== null ? closeTopic : undefined}
        />
      }
    >
      {selectedTopicId !== null ? (
        <TopicDetailContent
          topicId={selectedTopicId}
          embedded
          embeddedSinglePane={!split}
          onEmbeddedBack={isPad ? closeTopic : undefined}
          showEmbeddedBack={!split}
          embeddedBackLabel="首页"
        />
      ) : null}
    </SplitBrowser>
  );
}
