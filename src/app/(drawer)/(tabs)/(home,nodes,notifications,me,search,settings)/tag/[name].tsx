import { useObserve } from 'expo-observe';
import { useLocalSearchParams } from 'expo-router';
import React, { useEffect } from 'react';

import { TagDetailContent } from '@/components/TagDetailContent';

export default function TagDetailScreen() {
  const { name } = useLocalSearchParams<{ name: string | string[] }>();
  const { markInteractive } = useObserve();

  useEffect(() => {
    markInteractive();
  }, [markInteractive]);

  const rawName = Array.isArray(name) ? name[0] : name;
  return <TagDetailContent tagName={rawName ?? ''} />;
}
