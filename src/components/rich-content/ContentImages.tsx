import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from 'expo-haptics';
import { Image, type ImageLoadEventData } from 'expo-image';
import React, { useState } from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';

import {
  isSmallEmojiSize,
  MAX_IMAGE_HEIGHT,
  type ImageSize,
} from '@/components/rich-content/types';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing } from '@/theme/tokens';
import { openExternalUrl } from '@/utils/externalLink';

interface BlockImageProps {
  uri: string;
  alt?: string;
  maxWidth: number;
  cachedSize?: ImageSize;
  onMeasure: (uri: string, size: ImageSize) => void;
  onPress: (uri: string) => void;
}

export function BlockImage({
  uri,
  alt,
  maxWidth,
  cachedSize,
  onMeasure,
  onPress,
}: BlockImageProps) {
  const { colors, typography } = useAppTheme();
  const [failed, setFailed] = useState(false);

  const handleLoad = (event: ImageLoadEventData) => {
    const { width, height } = event.source;
    if (width > 0 && height > 0) {
      onMeasure(uri, { width, height });
    }
  };

  if (failed) {
    return (
      <Pressable
        onPress={() => {
          void Haptics.selectionAsync();
          void openExternalUrl(uri);
        }}
        style={({ pressed }) => [
          styles.imageFallback,
          {
            backgroundColor: colors.surface2,
            borderColor: colors.divider,
            opacity: pressed ? 0.7 : 1,
          },
        ]}
      >
        <Ionicons name="image-outline" size={16} color={colors.textSecondary} />
        <Text
          style={[typography.metadata, styles.imageFallbackText, { color: colors.link }]}
          numberOfLines={1}
        >
          {alt || uri}
        </Text>
      </Pressable>
    );
  }

  let frameWidth: number | '100%' = '100%';
  let frameHeight = 160;
  let innerWidth: number | '100%' = '100%';
  let innerHeight: number | '100%' = '100%';
  let isSmall = false;

  if (cachedSize) {
    const { width, height } = cachedSize;
    isSmall = isSmallEmojiSize(cachedSize);
    if (isSmall) {
      frameWidth = Math.max(16, width);
      frameHeight = Math.max(16, height);
    } else {
      const scale = Math.min(1, maxWidth / width, MAX_IMAGE_HEIGHT / height);
      const scaledW = Math.max(16, Math.round(width * scale));
      const scaledH = Math.max(16, Math.round(height * scale));
      frameWidth = '100%';
      frameHeight = scaledH;
      innerWidth = scaledW;
      innerHeight = scaledH;
    }
  }

  return (
    <Pressable
      onPress={() => {
        void Haptics.selectionAsync();
        onPress(uri);
      }}
      accessibilityRole="imagebutton"
      accessibilityLabel={alt || '查看图片'}
      style={({ pressed }) => [
        styles.blockImageWrap,
        isSmall
          ? styles.smallImageWrap
          : {
              backgroundColor: colors.surface2,
              borderColor: colors.divider,
            },
        {
          width: frameWidth,
          height: frameHeight,
          opacity: pressed ? 0.9 : 1,
        },
      ]}
    >
      <Image
        source={{ uri }}
        style={{ width: innerWidth, maxWidth: '100%', height: innerHeight }}
        contentFit="contain"
        transition={180}
        onLoad={handleLoad}
        onError={() => setFailed(true)}
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  blockImageWrap: {
    alignSelf: 'flex-start',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  smallImageWrap: {
    borderRadius: radius.soft,
    borderWidth: 0,
    backgroundColor: 'transparent',
    overflow: 'hidden',
  },
  imageFallback: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
  },
  imageFallbackText: {
    flex: 1,
  },
});
