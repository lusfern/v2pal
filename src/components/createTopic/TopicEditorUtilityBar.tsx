import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from '@/utils/haptics';
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { NodeOption } from '@/components/createTopic/draftUtils';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing, typography } from '@/theme/tokens';

export type EditorMode = 'edit' | 'preview';

interface TopicEditorUtilityBarProps {
  selectedNode: NodeOption | null;
  mode: EditorMode;
  hasAnyInput: boolean;
  draftBannerMode: 'restored' | 'synced' | null;
  onOpenNodePicker: () => void;
  onOpenClearMenu: () => void;
  onSwitchMode: (nextMode: EditorMode) => void;
}

export function TopicEditorUtilityBar({
  selectedNode,
  mode,
  hasAnyInput,
  draftBannerMode,
  onOpenNodePicker,
  onOpenClearMenu,
  onSwitchMode,
}: TopicEditorUtilityBarProps) {
  const { colors } = useAppTheme();

  return (
    <>
      {/* Fixed Compact Top Utility Bar */}
      <View
        style={[
          styles.utilityBar,
          { backgroundColor: colors.card, borderBottomColor: colors.divider },
        ]}
      >
        <Pressable
          onPress={() => {
            void Haptics.selectionAsync();
            onOpenNodePicker();
          }}
          accessibilityRole="button"
          accessibilityLabel={
            selectedNode ? `选择节点，当前 ${selectedNode.title}` : '选择发布节点'
          }
          style={({ pressed }) => [
            styles.nodeSelectorPill,
            selectedNode
              ? {
                  backgroundColor: colors.surface2,
                  borderColor: colors.divider,
                  opacity: pressed ? 0.72 : 1,
                }
              : {
                  backgroundColor: `${colors.brand}12`,
                  borderColor: `${colors.brand}45`,
                  opacity: pressed ? 0.72 : 1,
                },
          ]}
        >
          <Ionicons name="pricetag-outline" size={14} color={colors.brand} />
          {selectedNode ? (
            <>
              <Text
                style={[
                  typography.metadata,
                  styles.nodeSelectorLabel,
                  { color: colors.textPrimary },
                ]}
                numberOfLines={1}
              >
                {selectedNode.title}
              </Text>
              <Text style={[typography.metadata, { color: colors.textTertiary }]} numberOfLines={1}>
                /{selectedNode.name}
              </Text>
            </>
          ) : (
            <Text
              style={[typography.metadata, styles.nodeSelectorLabel, { color: colors.brand }]}
              numberOfLines={1}
            >
              选择节点
            </Text>
          )}
          <Ionicons
            name="chevron-down"
            size={13}
            color={selectedNode ? colors.textTertiary : colors.brand}
          />
        </Pressable>

        <View style={styles.utilityRight}>
          {hasAnyInput ? (
            <Pressable
              onPress={onOpenClearMenu}
              accessibilityRole="button"
              accessibilityLabel="清空"
              style={({ pressed }) => [
                styles.clearBtn,
                {
                  backgroundColor: colors.surface2,
                  opacity: pressed ? 0.7 : 1,
                },
              ]}
            >
              <Ionicons name="trash-outline" size={13} color={colors.textSecondary} />
              <Text
                style={[styles.clearBtnLabel, { color: colors.textSecondary }]}
                allowFontScaling={false}
              >
                清空
              </Text>
            </Pressable>
          ) : null}

          <View style={[styles.segmentedTrack, { backgroundColor: colors.surface2 }]}>
            <Pressable
              onPress={() => onSwitchMode('edit')}
              accessibilityRole="button"
              accessibilityState={{ selected: mode === 'edit' }}
              style={[
                styles.segmentedBtn,
                mode === 'edit' && [styles.segmentedBtnActive, { backgroundColor: colors.card }],
              ]}
            >
              <Text
                style={[
                  styles.segmentedLabel,
                  { color: mode === 'edit' ? colors.textPrimary : colors.textSecondary },
                ]}
                allowFontScaling={false}
              >
                编辑
              </Text>
            </Pressable>
            <Pressable
              onPress={() => onSwitchMode('preview')}
              accessibilityRole="button"
              accessibilityState={{ selected: mode === 'preview' }}
              style={[
                styles.segmentedBtn,
                mode === 'preview' && [styles.segmentedBtnActive, { backgroundColor: colors.card }],
              ]}
            >
              <Text
                style={[
                  styles.segmentedLabel,
                  { color: mode === 'preview' ? colors.textPrimary : colors.textSecondary },
                ]}
                allowFontScaling={false}
              >
                预览
              </Text>
            </Pressable>
          </View>
        </View>
      </View>

      {/* Restored / Synced Draft Banner */}
      {draftBannerMode && mode === 'edit' ? (
        <View
          style={[
            styles.draftBanner,
            { backgroundColor: `${colors.brand}10`, borderBottomColor: colors.divider },
          ]}
        >
          <Ionicons name="document-text-outline" size={14} color={colors.brand} />
          <Text
            style={[typography.metadata, styles.draftBannerText, { color: colors.textSecondary }]}
          >
            {draftBannerMode === 'synced' ? '已从 iCloud 同步草稿' : '已恢复上次草稿'}
          </Text>
          <Pressable hitSlop={8} onPress={onOpenClearMenu}>
            <Text style={[typography.metadata, { color: colors.brand, fontWeight: '600' }]}>
              清空
            </Text>
          </Pressable>
        </View>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  utilityBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  nodeSelectorPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 1,
    paddingHorizontal: spacing.md,
    paddingVertical: 7,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
  },
  nodeSelectorLabel: {
    fontWeight: '600',
    flexShrink: 1,
  },
  utilityRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    flexShrink: 0,
  },
  clearBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 30,
    paddingHorizontal: 9,
    borderRadius: radius.pill,
  },
  clearBtnLabel: {
    fontSize: 12,
    fontWeight: '600',
  },
  segmentedTrack: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: radius.pill,
    padding: 3,
  },
  segmentedBtn: {
    paddingHorizontal: 13,
    paddingVertical: 5,
    borderRadius: radius.pill,
  },
  segmentedBtnActive: {
    shadowColor: '#000',
    shadowOpacity: 0.06,
    shadowRadius: 2,
    shadowOffset: { width: 0, height: 1 },
    elevation: 1,
  },
  segmentedLabel: {
    fontSize: 13,
    fontWeight: '600',
  },
  draftBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.lg,
    paddingVertical: 7,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  draftBannerText: {
    flex: 1,
  },
});
