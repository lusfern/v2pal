import Ionicons from '@react-native-vector-icons/ionicons';
import { StyleSheet, Text, View } from 'react-native';

import type { TopicSummary } from '@/api';
import { MAX_IMAGE_HEIGHT } from '@/components/rich-content/types';
import { useReadingPreviewLayout } from '@/components/SplitLayoutSettings';
import { TopicCard } from '@/components/TopicCard';
import { useAppTheme, type FontSizeMode, type ViewMode } from '@/theme/ThemeProvider';
import {
  FONT_SIZE_SCALE,
  getScaledTypography,
  radius,
  spacing,
  type CustomFontConfig,
} from '@/theme/tokens';

const LONG_IMAGE_RATIO = 1 / 2;

const sampleTopic: TopicSummary = {
  id: 0,
  title: '用一张长图记录 V2Pal 的设计过程',
  content: '从第一版草图到现在的界面，整理了几次改版前后的对比。',
  created: 0,
  replies: 24,
  member: { username: 'alex' },
  node: { name: 'design', title: '设计' },
};

interface ReadingPreviewProps {
  viewMode?: ViewMode;
  showTopicPreview?: boolean;
  fullWidthImages?: boolean;
  fontSizeMode?: FontSizeMode;
  customFontOverride?: CustomFontConfig | null;
}

export function ReadingPreview({
  viewMode: viewModeProp,
  showTopicPreview: showTopicPreviewProp,
  fullWidthImages: fullWidthImagesProp,
  fontSizeMode: fontSizeModeProp,
  customFontOverride,
}: ReadingPreviewProps = {}) {
  const theme = useAppTheme();
  const colors = theme.colors;
  const viewMode = viewModeProp ?? theme.viewMode;
  const showTopicPreview = showTopicPreviewProp ?? theme.showTopicPreview;
  const fullWidthImages = fullWidthImagesProp ?? theme.fullWidthImages;
  const resolvedScale = fontSizeModeProp ? FONT_SIZE_SCALE[fontSizeModeProp] : theme.fontScale;
  const resolvedFont =
    customFontOverride !== undefined
      ? customFontOverride
      : theme.activeCustomFont
        ? {
            familyName: theme.activeCustomFont.familyName,
            isVariable: theme.activeCustomFont.isVariable,
          }
        : null;
  const typography =
    fontSizeModeProp !== undefined || customFontOverride !== undefined
      ? getScaledTypography(resolvedScale, resolvedFont)
      : theme.typography;
  const { split, label } = useReadingPreviewLayout();
  const card = viewMode === 'card';

  return (
    <>
      <View style={styles.heading}>
        <Text style={[typography.sectionHeader, { color: colors.textSecondary }]}>实时预览</Text>
        {label ? (
          <Text style={[typography.metadata, { color: colors.textSecondary }]}>{label}</Text>
        ) : null}
      </View>
      <View
        pointerEvents="none"
        style={[
          styles.frame,
          split && styles.split,
          { backgroundColor: colors.card, borderColor: colors.divider },
        ]}
      >
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={[
            split && styles.pane,
            card && [styles.cardList, { backgroundColor: colors.canvas }],
          ]}
        >
          <TopicCard
            topic={sampleTopic}
            timestampLabel="5 分钟前"
            onPress={() => {}}
            dimWhenViewed={false}
            typographyOverride={typography}
            viewModeOverride={viewMode}
            showTopicPreviewOverride={showTopicPreview}
          />
        </View>
        <View style={[styles.article, split && styles.pane]}>
          <View
            style={[
              styles.picture,
              {
                width: fullWidthImages ? '100%' : MAX_IMAGE_HEIGHT * LONG_IMAGE_RATIO,
                backgroundColor: colors.surface2,
              },
            ]}
          >
            <Ionicons name="image-outline" size={24} color={colors.iconInactive} />
            <Text style={[typography.metadata, { color: colors.textSecondary }]}>长图示例</Text>
          </View>
        </View>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  heading: {
    marginTop: spacing.lg,
    marginBottom: spacing.sm,
    paddingHorizontal: spacing.xs,
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: spacing.xs,
  },
  frame: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.card,
    overflow: 'hidden',
  },
  split: { flexDirection: 'row' },
  pane: { flex: 1 },
  cardList: { paddingVertical: spacing.sm },
  article: { padding: spacing.lg },
  picture: {
    alignSelf: 'center',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    maxWidth: '100%',
    aspectRatio: LONG_IMAGE_RATIO,
    borderRadius: radius.md,
  },
});
