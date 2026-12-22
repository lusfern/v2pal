import React from 'react';
import { StyleSheet, View } from 'react-native';

import {
  AppStorePreviewCard,
  GitHubPreviewCard,
  TwitterPreviewCard,
  V2exNodePreviewCard,
  V2exTopicPreviewCard,
} from '@/components/rich-content/link-preview/PlatformCards';
import {
  BilibiliPreviewCard,
  YouTubePreviewCard,
} from '@/components/rich-content/link-preview/VideoPreviewCard';
import type { ParsedLinkPreview } from '@/components/rich-content/link-preview/parser';
import type { OpenImageViewerParams } from '@/components/rich-content/types';
import { spacing } from '@/theme/tokens';

interface LinkPreviewListProps {
  items: readonly ParsedLinkPreview[];
  onOpenImageGallery?: (params: OpenImageViewerParams) => void;
}

export const LinkPreviewList = React.memo(function LinkPreviewList({
  items,
  onOpenImageGallery,
}: LinkPreviewListProps) {
  if (items.length === 0) {
    return null;
  }

  return (
    <View style={styles.list}>
      {items.map((item) => {
        switch (item.kind) {
          case 'v2ex_topic':
            return <V2exTopicPreviewCard key={item.key} target={item} />;
          case 'v2ex_node':
            return <V2exNodePreviewCard key={item.key} target={item} />;
          case 'youtube':
            return <YouTubePreviewCard key={item.key} target={item} />;
          case 'twitter':
            return (
              <TwitterPreviewCard
                key={item.key}
                target={item}
                onOpenImageGallery={onOpenImageGallery}
              />
            );
          case 'github':
            return <GitHubPreviewCard key={item.key} target={item} />;
          case 'bilibili':
            return <BilibiliPreviewCard key={item.key} target={item} />;
          case 'appstore':
            return <AppStorePreviewCard key={item.key} target={item} />;
        }
      })}
    </View>
  );
});

const styles = StyleSheet.create({
  list: {
    marginTop: spacing.xs,
    gap: spacing.sm,
  },
});
