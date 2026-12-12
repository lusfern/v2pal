import { Stack } from 'expo-router';
import React, { useCallback, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import type { NodeSummary, TopicSummary } from '@/api';
import { NodeDetailContent } from '@/components/NodeDetailContent';
import { NodesListContent } from '@/components/NodesListContent';
import { SafeScreen } from '@/components/SafeScreen';
import { SplitDetailPlaceholder } from '@/components/SplitDetailPlaceholder';
import { TopicDetailContent } from '@/components/TopicDetailContent';
import { useDuoSplitLayout } from '@/hooks/useDuo';
import { useAppTheme } from '@/theme/ThemeProvider';

interface EmbeddedNodeTopic {
  id: number;
  nodeTitle: string;
}

export default function NodesScreen() {
  const { colors } = useAppTheme();
  const { isSplitMode, width } = useDuoSplitLayout();
  const [selectedNodeName, setSelectedNodeName] = useState<string | null>(null);
  const [selectedTopic, setSelectedTopic] = useState<EmbeddedNodeTopic | null>(null);

  const handleSelectNode = useCallback((node: NodeSummary) => {
    setSelectedNodeName(node.name);
    setSelectedTopic(null);
  }, []);

  const handleOpenNodeTopic = useCallback((topic: TopicSummary, nodeTitle: string) => {
    setSelectedTopic({ id: topic.id, nodeTitle });
  }, []);

  if (!isSplitMode) {
    return <NodesListContent mode="screen" />;
  }

  const leftPaneWidth = Math.min(360, Math.max(270, Math.round(width * 0.36)));

  return (
    <SafeScreen includeTop>
      <Stack.Screen options={{ title: '节点', headerShown: false }} />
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
          <NodesListContent
            mode="split-primary"
            selectedNodeName={selectedNodeName}
            onSelectNode={handleSelectNode}
          />
        </View>
        <View style={styles.rightPane}>
          {selectedTopic ? (
            <TopicDetailContent
              topicId={selectedTopic.id}
              embedded
              onEmbeddedBack={() => setSelectedTopic(null)}
              embeddedBackLabel={selectedTopic.nodeTitle}
            />
          ) : selectedNodeName ? (
            <NodeDetailContent
              nodeName={selectedNodeName}
              embedded
              onOpenTopic={handleOpenNodeTopic}
            />
          ) : (
            <SplitDetailPlaceholder tab="nodes" />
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
