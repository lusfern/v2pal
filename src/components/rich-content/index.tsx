import * as Haptics from '@/utils/haptics';
import React, { useCallback, useMemo, useState } from 'react';
import { type LayoutChangeEvent, StyleSheet, useWindowDimensions, View } from 'react-native';
import {
  EnrichedMarkdownText,
  type MarkdownImageBlock,
  type MarkdownRenderers,
  type MarkdownStyle,
  type TextContextMenuItem,
} from 'react-native-enriched-markdown';

import { openBase64Decode } from '@/components/Base64DecodeModal';
import { Base64DecodeBar } from '@/components/rich-content/Base64DecodeBar';
import { BlockImage } from '@/components/rich-content/ContentImages';
import { openImageViewer } from '@/components/rich-content/imageViewerSession';
import { LinkPreviewList } from '@/components/rich-content/link-preview/LinkPreviewList';
import {
  extractLinkPreviews,
  type ParsedLinkPreview,
} from '@/components/rich-content/link-preview/parser';
import { openRichContentLink } from '@/components/rich-content/linkHandler';
import {
  extractMarkdownImageUris,
  isLikelyInlineEmoji,
  prepareMarkdownSource,
} from '@/components/rich-content/parser';
import {
  imageSizeCache,
  MAX_IMAGE_HEIGHT,
  setCachedImageSize,
  type ImageSize,
  type RichContentProps,
} from '@/components/rich-content/types';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing } from '@/theme/tokens';
import { detectBase64Candidates, type DetectedBase64Item } from '@/utils/base64';
import { getImgurPreviewUri } from '@/utils/imgurPreview';

export type { RichContentProps };

const RICH_CONTENT_CONTEXT_MENU_ITEMS: TextContextMenuItem[] = [
  {
    text: 'Base64 解码',
    icon: 'lock.open',
    onPress: ({ text }) => {
      void Haptics.selectionAsync();
      openBase64Decode(text);
    },
  },
];

type ThemeValue = ReturnType<typeof useAppTheme>;
const markdownStyleCache = new WeakMap<object, WeakMap<object, MarkdownStyle>>();

function getCachedMarkdownStyle(
  colors: ThemeValue['colors'],
  typography: ThemeValue['typography'],
): MarkdownStyle {
  let byTypography = markdownStyleCache.get(colors);
  if (byTypography) {
    const cached = byTypography.get(typography);
    if (cached) return cached;
  } else {
    byTypography = new WeakMap<object, MarkdownStyle>();
    markdownStyleCache.set(colors, byTypography);
  }

  const bodySize = typography.body.fontSize ?? 16;
  const bodyLineHeight = typography.body.lineHeight ?? 25;
  const bodyFontFamily = typography.body.fontFamily;
  const headingFontWeight = bodyFontFamily
    ? (typography.postTitle.fontWeight as '700' | undefined)
    : '700';
  const codeSize = typography.code.fontSize ?? 14;
  const codeLineHeight = typography.code.lineHeight ?? 21;

  const built: MarkdownStyle = {
    paragraph: {
      fontSize: bodySize,
      lineHeight: bodyLineHeight,
      color: colors.textPrimary,
      marginBottom: spacing.sm,
      ...(bodyFontFamily ? { fontFamily: bodyFontFamily } : null),
    },
    h1: {
      fontSize: Math.round(bodySize * 1.35),
      lineHeight: Math.round(bodySize * 1.35 * 1.38),
      ...(headingFontWeight ? { fontWeight: headingFontWeight } : null),
      ...(bodyFontFamily ? { fontFamily: bodyFontFamily } : null),
      color: colors.textPrimary,
      marginTop: spacing.sm,
      marginBottom: spacing.xs,
    },
    h2: {
      fontSize: Math.round(bodySize * 1.22),
      lineHeight: Math.round(bodySize * 1.22 * 1.38),
      ...(headingFontWeight ? { fontWeight: headingFontWeight } : null),
      ...(bodyFontFamily ? { fontFamily: bodyFontFamily } : null),
      color: colors.textPrimary,
      marginTop: spacing.sm,
      marginBottom: spacing.xs,
    },
    h3: {
      fontSize: Math.round(bodySize * 1.12),
      lineHeight: Math.round(bodySize * 1.12 * 1.38),
      ...(headingFontWeight ? { fontWeight: headingFontWeight } : null),
      ...(bodyFontFamily ? { fontFamily: bodyFontFamily } : null),
      color: colors.textPrimary,
      marginTop: spacing.xs,
      marginBottom: spacing.xs,
    },
    h4: {
      fontSize: Math.round(bodySize * 1.04),
      lineHeight: Math.round(bodySize * 1.04 * 1.38),
      ...(headingFontWeight ? { fontWeight: headingFontWeight } : null),
      ...(bodyFontFamily ? { fontFamily: bodyFontFamily } : null),
      color: colors.textPrimary,
      marginTop: spacing.xs,
      marginBottom: spacing.xs,
    },
    blockquote: {
      fontSize: bodySize,
      lineHeight: bodyLineHeight,
      ...(bodyFontFamily ? { fontFamily: bodyFontFamily } : null),
      color: colors.textSecondary,
      borderColor: colors.brand,
      borderWidth: 3,
      backgroundColor: colors.surface2,
      borderRadius: radius.soft,
      padding: spacing.sm,
      gapWidth: spacing.sm,
      marginTop: spacing.xs,
      marginBottom: spacing.sm,
    },
    list: {
      fontSize: bodySize,
      lineHeight: bodyLineHeight,
      ...(bodyFontFamily ? { fontFamily: bodyFontFamily } : null),
      color: colors.textPrimary,
      bulletColor: colors.textSecondary,
      markerColor: colors.textSecondary,
      marginBottom: spacing.sm,
      itemSpacing: 4,
    },
    code: {
      fontSize: codeSize,
      color: colors.textPrimary,
      backgroundColor: colors.surface2,
    },
    codeBlock: {
      fontSize: codeSize,
      lineHeight: codeLineHeight,
      color: colors.textPrimary,
      backgroundColor: colors.surface2,
      borderColor: colors.divider,
      borderWidth: StyleSheet.hairlineWidth,
      borderRadius: radius.md,
      padding: spacing.md,
      marginTop: spacing.xs,
      marginBottom: spacing.sm,
    },
    link: {
      color: colors.link,
      underline: true,
    },
    thematicBreak: {
      color: colors.divider,
      height: StyleSheet.hairlineWidth,
      marginTop: spacing.sm,
      marginBottom: spacing.sm,
    },
    inlineImage: {
      size: 24,
    },
    image: {
      maxHeight: MAX_IMAGE_HEIGHT,
      resizeMode: 'contain',
      borderRadius: radius.md,
    },
    table: {
      fontSize: Math.max(13, bodySize - 1),
      color: colors.textPrimary,
      borderColor: colors.divider,
      headerBackgroundColor: colors.surface2,
      headerTextColor: colors.textPrimary,
      marginTop: spacing.xs,
      marginBottom: spacing.sm,
    },
  };

  byTypography.set(typography, built);
  return built;
}

function collectKnownSizesSnapshot(
  uris: readonly string[],
  preferImgurPreviews: boolean,
): Record<string, ImageSize> {
  const snapshot: Record<string, ImageSize> = {};
  for (const uri of uris) {
    const direct = imageSizeCache.get(uri);
    if (direct) {
      snapshot[uri] = direct;
    }
    if (preferImgurPreviews) {
      const previewUri = getImgurPreviewUri(uri);
      if (previewUri !== uri) {
        const previewSize = imageSizeCache.get(previewUri);
        if (previewSize) {
          snapshot[previewUri] = previewSize;
        }
      }
    }
  }
  return snapshot;
}

interface RichContentWithImagesProps {
  markdown: string;
  allImageUris: string[];
  detectedBase64: readonly DetectedBase64Item[];
  linkPreviews: readonly ParsedLinkPreview[];
  preferImgurPreviews: boolean;
  currentTopicId?: number;
  onJumpToReply?: (replyId?: number, page?: number, floor?: number) => void;
  style?: RichContentProps['style'];
  onOpenImageGallery?: RichContentProps['onOpenImageGallery'];
  markdownStyle: MarkdownStyle;
}

function RichContentWithImages({
  markdown,
  allImageUris,
  detectedBase64,
  linkPreviews,
  preferImgurPreviews,
  currentTopicId,
  onJumpToReply,
  style,
  onOpenImageGallery,
  markdownStyle,
}: RichContentWithImagesProps) {
  const { width: windowWidth } = useWindowDimensions();
  const [containerWidth, setContainerWidth] = useState<number>(Math.max(200, windowWidth - 48));

  const handleLayout = useCallback((e: LayoutChangeEvent) => {
    const w = Math.floor(e.nativeEvent.layout.width);
    setContainerWidth((prev) => (w > 0 && Math.abs(w - prev) > 2 ? w : prev));
  }, []);

  const handleOpenPreview = useCallback(
    (uri: string) => {
      const idx = allImageUris.indexOf(uri);
      const resolved = idx >= 0 ? idx : 0;
      const params = {
        uris: allImageUris,
        initialIndex: resolved,
        knownSizes: collectKnownSizesSnapshot(allImageUris, preferImgurPreviews),
        onMeasureImage: setCachedImageSize,
      };
      if (onOpenImageGallery) {
        onOpenImageGallery(params);
      } else {
        openImageViewer(params);
      }
    },
    [allImageUris, onOpenImageGallery, preferImgurPreviews],
  );

  const renderers = useMemo<MarkdownRenderers>(
    () => ({
      image: (block: MarkdownImageBlock) => {
        const alt = block.altText || undefined;
        const previewUri =
          preferImgurPreviews && !isLikelyInlineEmoji(block.url, alt)
            ? getImgurPreviewUri(block.url)
            : block.url;
        return (
          <View key={block.id} style={styles.imageSlot}>
            <BlockImage
              uri={block.url}
              previewUri={previewUri}
              alt={alt}
              maxWidth={containerWidth}
              onPress={handleOpenPreview}
            />
          </View>
        );
      },
    }),
    [containerWidth, handleOpenPreview, preferImgurPreviews],
  );

  return (
    <View style={[styles.container, style]} onLayout={handleLayout}>
      <EnrichedMarkdownText
        flavor="github"
        markdown={markdown}
        markdownStyle={markdownStyle}
        selectable
        contextMenuItems={RICH_CONTENT_CONTEXT_MENU_ITEMS}
        allowTrailingMargin={false}
        md4cFlags={{ hardSoftBreaks: true, latexMath: false }}
        onLinkPress={({ url }) =>
          openRichContentLink(url, {
            currentTopicId,
            onJumpToReply,
          })
        }
        onImagePress={({ url }) => handleOpenPreview(url)}
        renderers={renderers}
      />
      <LinkPreviewList items={linkPreviews} onOpenImageGallery={onOpenImageGallery} />
      <Base64DecodeBar items={detectedBase64} />
    </View>
  );
}

const EMPTY_LINK_PREVIEWS: readonly ParsedLinkPreview[] = Object.freeze([]);

export function RichContent({
  content,
  contentRendered,
  preferImgurPreviews = false,
  linkPreviewContext = 'topic',
  currentTopicId,
  onJumpToReply,
  style,
  onOpenImageGallery,
}: RichContentProps) {
  const { colors, typography, linkPreviewMode } = useAppTheme();

  const markdown = useMemo(
    () => prepareMarkdownSource(content, contentRendered),
    [content, contentRendered],
  );

  const shouldShowLinkPreviews =
    linkPreviewContext !== 'none' &&
    (linkPreviewMode === 'all' ||
      (linkPreviewMode === 'topic_only' && linkPreviewContext === 'topic'));

  const allImageUris = useMemo(() => extractMarkdownImageUris(markdown), [markdown]);
  const detectedBase64 = useMemo(() => detectBase64Candidates(markdown), [markdown]);
  const linkPreviews = useMemo(
    () =>
      shouldShowLinkPreviews
        ? extractLinkPreviews(markdown, { currentTopicId })
        : EMPTY_LINK_PREVIEWS,
    [currentTopicId, markdown, shouldShowLinkPreviews],
  );
  const markdownStyle = useMemo<MarkdownStyle>(
    () => getCachedMarkdownStyle(colors, typography),
    [colors, typography],
  );

  if (!markdown) {
    return null;
  }

  if (allImageUris.length === 0) {
    return (
      <View style={[styles.container, style]}>
        <EnrichedMarkdownText
          flavor="github"
          markdown={markdown}
          markdownStyle={markdownStyle}
          selectable
          contextMenuItems={RICH_CONTENT_CONTEXT_MENU_ITEMS}
          allowTrailingMargin={false}
          md4cFlags={{ hardSoftBreaks: true, latexMath: false }}
          onLinkPress={({ url }) =>
            openRichContentLink(url, {
              currentTopicId,
              onJumpToReply,
            })
          }
        />
        <LinkPreviewList items={linkPreviews} onOpenImageGallery={onOpenImageGallery} />
        <Base64DecodeBar items={detectedBase64} />
      </View>
    );
  }

  return (
    <RichContentWithImages
      markdown={markdown}
      allImageUris={allImageUris}
      detectedBase64={detectedBase64}
      linkPreviews={linkPreviews}
      preferImgurPreviews={preferImgurPreviews}
      currentTopicId={currentTopicId}
      onJumpToReply={onJumpToReply}
      style={style}
      onOpenImageGallery={onOpenImageGallery}
      markdownStyle={markdownStyle}
    />
  );
}

const styles = StyleSheet.create({
  container: {
    width: '100%',
  },
  imageSlot: {
    marginVertical: spacing.xs,
  },
});
