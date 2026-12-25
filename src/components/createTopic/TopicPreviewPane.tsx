import * as Haptics from '@/utils/haptics';
import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { NodeOption } from '@/components/createTopic/draftUtils';
import { RichContent } from '@/components/RichContent';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing, typography } from '@/theme/tokens';

interface TopicPreviewPaneProps {
  selectedNode: NodeOption | null;
  title: string;
  previewContent: string;
  onOpenNodePicker: () => void;
}

export function TopicPreviewPane({
  selectedNode,
  title,
  previewContent,
  onOpenNodePicker,
}: TopicPreviewPaneProps) {
  const { colors } = useAppTheme();
  const insets = useSafeAreaInsets();

  return (
    <ScrollView
      style={styles.flex}
      contentContainerStyle={[
        styles.previewScrollContent,
        { paddingBottom: Math.max(insets.bottom, spacing.xl) + spacing.lg },
      ]}
    >
      <View style={styles.previewMetaRow}>
        {selectedNode ? (
          <>
            <View style={[styles.previewNodeBadge, { backgroundColor: colors.surface2 }]}>
              <Text
                style={[typography.nodePill, { color: colors.textSecondary }]}
                allowFontScaling={false}
              >
                {selectedNode.title}
              </Text>
            </View>
            <Text style={[typography.metadata, { color: colors.textTertiary }]}>
              /{selectedNode.name}
            </Text>
          </>
        ) : (
          <Pressable
            onPress={() => {
              void Haptics.selectionAsync();
              onOpenNodePicker();
            }}
            style={[styles.previewNodeBadge, { backgroundColor: `${colors.brand}12` }]}
          >
            <Text style={[typography.nodePill, { color: colors.brand }]} allowFontScaling={false}>
              未选择节点 · 点击选择
            </Text>
          </Pressable>
        )}
      </View>

      <Text
        style={[
          typography.largeTitle,
          { color: title.trim() ? colors.textPrimary : colors.textTertiary },
        ]}
      >
        {title.trim() || '未填写标题'}
      </Text>

      <View style={[styles.hairlineDivider, { backgroundColor: colors.divider }]} />

      {previewContent.trim().length > 0 ? (
        <RichContent content={previewContent} linkPreviewContext="none" />
      ) : (
        <Text style={[typography.body, { color: colors.textTertiary }]}>
          暂无正文内容，切换回「编辑」继续编写。
        </Text>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  previewScrollContent: {
    flexGrow: 1,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
    gap: spacing.md,
  },
  previewMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  previewNodeBadge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radius.pill,
  },
  hairlineDivider: {
    height: StyleSheet.hairlineWidth,
  },
});
