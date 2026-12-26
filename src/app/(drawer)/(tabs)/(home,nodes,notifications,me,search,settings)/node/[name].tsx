import { useObserve } from 'expo-observe';
import { useLocalSearchParams } from 'expo-router';
import React, { useEffect } from 'react';

import { NodeDetailContent } from '@/components/NodeDetailContent';

export default function NodeDetailScreen() {
  const { name, widgetSync } = useLocalSearchParams<{ name: string; widgetSync?: string }>();
  const { markInteractive } = useObserve();

  useEffect(() => {
    markInteractive();
  }, [markInteractive]);

  return <NodeDetailContent nodeName={name ?? ''} widgetSync={widgetSync} />;
}
