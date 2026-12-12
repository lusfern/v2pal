import React, { useCallback, useState } from 'react';
import { View } from 'react-native';

import type { NodeSummary, TopicSummary } from '@/api';
import { NodeDetailContent } from '@/components/NodeDetailContent';
import { NodesListContent } from '@/components/NodesListContent';
import { SplitBrowser } from '@/components/SplitBrowser';
import { TopicDetailContent } from '@/components/TopicDetailContent';
import { useBrowserLayout } from '@/hooks/useBrowserLayout';

interface EmbeddedNodeTopic {
  id: number;
  nodeTitle: string;
}

export default function NodesScreen() {
  const { isPad, split, showBrowser, primaryWidth } = useBrowserLayout('nodes');
  const [selectedNodeName, setSelectedNodeName] = useState<string | null>(null);
  const [selectedTopic, setSelectedTopic] = useState<EmbeddedNodeTopic | null>(null);

  const handleSelectNode = useCallback((node: NodeSummary) => {
    setSelectedNodeName(node.name);
    setSelectedTopic(null);
  }, []);

  const handleOpenNodeTopic = useCallback((topic: TopicSummary, nodeTitle: string) => {
    setSelectedTopic({ id: topic.id, nodeTitle });
  }, []);

  if (!showBrowser) return <NodesListContent mode="screen" />;

  const nodeDetail = selectedNodeName ? (
    <NodeDetailContent
      nodeName={selectedNodeName}
      embedded
      onEmbeddedBack={split ? undefined : () => setSelectedNodeName(null)}
      onOpenTopic={handleOpenNodeTopic}
    />
  ) : null;

  return (
    <SplitBrowser
      tab="nodes"
      split={split}
      primaryWidth={primaryWidth}
      primary={
        <NodesListContent
          mode="split-primary"
          selectedNodeName={selectedNodeName}
          onSelectNode={split ? handleSelectNode : undefined}
        />
      }
    >
      {selectedNodeName ? (
        <>
          {isPad ? (
            <View style={selectedTopic ? { display: 'none' } : { flex: 1 }}>{nodeDetail}</View>
          ) : !selectedTopic ? (
            nodeDetail
          ) : null}
          {selectedTopic ? (
            <TopicDetailContent
              topicId={selectedTopic.id}
              embedded
              embeddedSinglePane={!split}
              onEmbeddedBack={() => setSelectedTopic(null)}
              embeddedBackLabel={selectedTopic.nodeTitle}
            />
          ) : null}
        </>
      ) : null}
    </SplitBrowser>
  );
}
