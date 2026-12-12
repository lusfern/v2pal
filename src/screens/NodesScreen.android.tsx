import React, { useCallback, useState } from 'react';
import { View } from 'react-native';

import type { NodeSummary, TopicSummary } from '@/api';
import { FoldableBrowser } from '@/components/FoldableBrowser.android';
import { NodeDetailContent } from '@/components/NodeDetailContent';
import { NodesListContent } from '@/components/NodesListContent';
import { TopicDetailContent } from '@/components/TopicDetailContent';
import { useAndroidSplitLayout } from '@/hooks/useAndroidSplitLayout.android';

export default function NodesScreen() {
  const [node, setNode] = useState<string | null>(null);
  const [topic, setTopic] = useState<{ id: number; nodeTitle: string } | null>(null);
  const select = useCallback((item: NodeSummary) => {
    setNode(item.name);
    setTopic(null);
  }, []);
  const openTopic = useCallback((item: TopicSummary, nodeTitle: string) => {
    setTopic({ id: item.id, nodeTitle });
  }, []);
  const back = useCallback(() => {
    if (topic) setTopic(null);
    else setNode(null);
  }, [topic]);
  const layout = useAndroidSplitLayout('nodes', node ? back : null);

  if (!layout.split && !node) return <NodesListContent mode="screen" />;

  return (
    <FoldableBrowser
      tab="nodes"
      {...layout}
      primary={
        <NodesListContent mode="split-primary" selectedNodeName={node} onSelectNode={select} />
      }
    >
      {node ? (
        <>
          <View style={topic ? { display: 'none' } : { flex: 1 }}>
            <NodeDetailContent
              key={node}
              nodeName={node}
              embedded
              onEmbeddedBack={layout.split ? undefined : back}
              onOpenTopic={openTopic}
            />
          </View>
          {topic ? (
            <TopicDetailContent
              topicId={topic.id}
              embedded
              embeddedSinglePane={!layout.split}
              onEmbeddedBack={back}
              embeddedBackLabel={topic.nodeTitle}
            />
          ) : null}
        </>
      ) : null}
    </FoldableBrowser>
  );
}
