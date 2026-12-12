import { Stack } from 'expo-router';
import React, { useCallback, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import type { TopicSummary } from '@/api';
import { HomeFeedContent } from '@/components/HomeFeedContent';
import { SafeScreen } from '@/components/SafeScreen';
import { SplitDetailPlaceholder } from '@/components/SplitDetailPlaceholder';
import { TopicDetailContent } from '@/components/TopicDetailContent';
import { useDuoSplitLayout } from '@/hooks/useDuo';
import { useAppTheme } from '@/theme/ThemeProvider';

export default function HomeScreen() {
  const { colors } = useAppTheme();
  const { isSplitMode, width } = useDuoSplitLayout();
  const [selectedTopicId, setSelectedTopicId] = useState<number | null>(null);

  const handleSelectTopic = useCallback((topic: TopicSummary) => {
    setSelectedTopicId(topic.id);
  }, []);

  if (!isSplitMode) {
    return <HomeFeedContent mode="screen" />;
  }

  const leftPaneWidth = Math.min(420, Math.max(300, Math.round(width * 0.42)));

  return (
    <SafeScreen includeTop>
      <Stack.Screen options={{ title: '首页', headerShown: false }} />
      <View style={[styles.splitRow, { backgroundColor: colors.canvas }]}>
        <View
          style={[
            styles.leftPane,
            {
              width: leftPaneWidth,
              borderRightColor: colors.divider,
            },
          ]}
        >
          <HomeFeedContent
            mode="split-primary"
            selectedTopicId={selectedTopicId}
            onSelectTopic={handleSelectTopic}
          />
        </View>
        <View style={styles.rightPane}>
          {selectedTopicId ? (
            <TopicDetailContent topicId={selectedTopicId} embedded />
          ) : (
            <SplitDetailPlaceholder tab="home" />
          )}
        </View>
      </View>
    </SafeScreen>
  );
}

const styles = StyleSheet.create({
  splitRow: {
    flex: 1,
    flexDirection: 'row',
  },
  leftPane: {
    borderRightWidth: StyleSheet.hairlineWidth,
  },
  rightPane: {
    flex: 1,
  },
});
