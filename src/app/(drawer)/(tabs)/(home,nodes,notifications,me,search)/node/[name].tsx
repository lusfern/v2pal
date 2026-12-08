import { useLocalSearchParams } from 'expo-router';
import React from 'react';

import { NodeDetailContent } from '@/components/NodeDetailContent';

export default function NodeDetailScreen() {
  const { name, widgetSync } = useLocalSearchParams<{ name: string; widgetSync?: string }>();
  return <NodeDetailContent nodeName={name ?? ''} widgetSync={widgetSync} />;
}
