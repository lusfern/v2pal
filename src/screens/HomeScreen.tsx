import { useObserve } from 'expo-observe';
import React, { Suspense, lazy, useCallback, useEffect, useState } from 'react';

import type { TopicSummary } from '@/api';
import { HomeFeedContent } from '@/components/HomeFeedContent';
import { SplitBrowser } from '@/components/SplitBrowser';
import { useBrowserLayout } from '@/hooks/useBrowserLayout';
import { acquireOtaReloadBlocker } from '@/services/appUpdates';
import { useAuth } from '@/store/AuthProvider';
import { useHomeTabs } from '@/store/HomeTabsProvider';
import { useAppTheme } from '@/theme/ThemeProvider';

const LazyTopicDetailContent = lazy(() =>
  import('@/components/TopicDetailContent').then((mod) => ({
    default: mod.TopicDetailContent,
  })),
);

export default function HomeScreen() {
  const { isPad, split, showBrowser, primaryWidth } = useBrowserLayout('home');
  const { isHydrated: isAuthHydrated } = useAuth();
  const { isHydrated: isThemeHydrated } = useAppTheme();
  const { isLoaded: isHomeTabsLoaded } = useHomeTabs();
  const { markInteractive } = useObserve();
  const [selectedTopicId, setSelectedTopicId] = useState<number | null>(null);

  useEffect(() => {
    if (!isAuthHydrated || !isThemeHydrated || !isHomeTabsLoaded) return;
    markInteractive();
  }, [isAuthHydrated, isHomeTabsLoaded, isThemeHydrated, markInteractive]);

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
        <Suspense fallback={null}>
          <LazyTopicDetailContent
            topicId={selectedTopicId}
            embedded
            embeddedSinglePane={!split}
            onEmbeddedBack={isPad ? closeTopic : undefined}
            showEmbeddedBack={!split}
            embeddedBackLabel="首页"
          />
        </Suspense>
      ) : null}
    </SplitBrowser>
  );
}
