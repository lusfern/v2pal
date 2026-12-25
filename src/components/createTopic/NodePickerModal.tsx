import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from '@/utils/haptics';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import type { NodeSummary } from '@/api';
import {
  MAX_RECENT_NODES,
  type NodeOption,
  parseRecentNodes,
  QUICK_NODES,
} from '@/components/createTopic/draftUtils';
import { useCloudRevision } from '@/store/cloudEvents';
import { getScopedPrefItem, setScopedPrefItem, STORAGE_KEYS } from '@/store/storage';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing, typography } from '@/theme/tokens';

export function useRecentPublishNodes(accountKey: string) {
  const [recentNodes, setRecentNodes] = useState<NodeOption[]>([]);
  const nodesCloudRevision = useCloudRevision('nodes');

  useEffect(() => {
    let active = true;

    (async () => {
      const raw = await getScopedPrefItem(STORAGE_KEYS.RECENT_PUBLISH_NODES, accountKey);
      if (!active) return;
      setRecentNodes(parseRecentNodes(raw));
    })();

    return () => {
      active = false;
    };
  }, [accountKey, nodesCloudRevision]);

  const recordRecentNode = useCallback(
    (node: NodeOption) => {
      const name = node.name.trim();
      if (!name) return;
      const normalized: NodeOption = {
        name,
        title: (node.title || name).trim(),
      };
      const lower = name.toLowerCase();
      setRecentNodes((prev) => {
        const next = [
          normalized,
          ...prev.filter((item) => item.name.toLowerCase() !== lower),
        ].slice(0, MAX_RECENT_NODES);
        void setScopedPrefItem(STORAGE_KEYS.RECENT_PUBLISH_NODES, accountKey, JSON.stringify(next));
        return next;
      });
    },
    [accountKey],
  );

  const clearRecentNodes = useCallback(() => {
    void Haptics.selectionAsync();
    setRecentNodes([]);
    void setScopedPrefItem(STORAGE_KEYS.RECENT_PUBLISH_NODES, accountKey, JSON.stringify([]));
  }, [accountKey]);

  return {
    recentNodes,
    recordRecentNode,
    clearRecentNodes,
  };
}

interface NodePickerModalProps {
  visible: boolean;
  allNodes: readonly NodeSummary[];
  recentNodes: readonly NodeOption[];
  selectedNode: NodeOption | null;
  onSelect: (node: NodeOption) => void;
  onClearRecentNodes: () => void;
  onClose: () => void;
}

export function NodePickerModal({
  visible,
  allNodes,
  recentNodes,
  selectedNode,
  onSelect,
  onClearRecentNodes,
  onClose,
}: NodePickerModalProps) {
  const { colors } = useAppTheme();
  const [nodeSearch, setNodeSearch] = useState('');

  const filteredNodes = useMemo<NodeSummary[]>(() => {
    const q = nodeSearch.trim().toLowerCase();
    if (!q) return allNodes.slice(0, 60);
    return allNodes
      .filter((n) => n.title.toLowerCase().includes(q) || n.name.toLowerCase().includes(q))
      .slice(0, 60);
  }, [allNodes, nodeSearch]);

  const handleClose = () => {
    setNodeSearch('');
    onClose();
  };

  const handlePickNode = (node: NodeOption) => {
    void Haptics.selectionAsync();
    onSelect(node);
    setNodeSearch('');
    onClose();
  };

  const pillSections = recentNodes.length > 0 ? recentNodes : QUICK_NODES;

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={handleClose}
    >
      <View style={[styles.modalRoot, { backgroundColor: colors.canvas }]}>
        <View
          style={[
            styles.modalHeader,
            { backgroundColor: colors.card, borderBottomColor: colors.divider },
          ]}
        >
          <Text style={[typography.navTitle, { color: colors.textPrimary }]}>选择发布节点</Text>
          <Pressable hitSlop={8} onPress={handleClose}>
            <Ionicons name="close" size={22} color={colors.textSecondary} />
          </Pressable>
        </View>

        <View
          style={[
            styles.modalSearchWrap,
            { backgroundColor: colors.card, borderBottomColor: colors.divider },
          ]}
        >
          <View style={[styles.modalSearchBox, { backgroundColor: colors.surface2 }]}>
            <Ionicons name="search" size={16} color={colors.textTertiary} />
            <TextInput
              value={nodeSearch}
              onChangeText={setNodeSearch}
              placeholder="搜索节点名称或英文标识..."
              placeholderTextColor={colors.textTertiary}
              autoCapitalize="none"
              autoCorrect={false}
              style={[styles.modalSearchInput, { color: colors.textPrimary }]}
            />
          </View>
        </View>

        <ScrollView keyboardShouldPersistTaps="handled">
          {!nodeSearch.trim() ? (
            <View style={[styles.modalRecentSection, { borderBottomColor: colors.divider }]}>
              {recentNodes.length > 0 ? (
                <View style={styles.rowBetween}>
                  <Text style={[typography.sectionHeader, { color: colors.textSecondary }]}>
                    最近使用
                  </Text>
                  <Pressable hitSlop={8} onPress={onClearRecentNodes}>
                    <Text style={[typography.metadata, { color: colors.textTertiary }]}>清空</Text>
                  </Pressable>
                </View>
              ) : (
                <Text style={[typography.sectionHeader, { color: colors.textSecondary }]}>
                  常用节点
                </Text>
              )}
              <View style={styles.modalRecentPills}>
                {pillSections.map((node) => {
                  const active = selectedNode?.name === node.name;
                  return (
                    <Pressable
                      key={node.name}
                      onPress={() => handlePickNode(node)}
                      style={[
                        styles.modalRecentPill,
                        {
                          backgroundColor: active ? colors.brand : colors.card,
                          borderColor: active ? colors.brand : colors.divider,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          typography.nodePill,
                          { color: active ? '#FFFFFF' : colors.textPrimary },
                        ]}
                        allowFontScaling={false}
                      >
                        {node.title}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          ) : null}

          {!nodeSearch.trim() ? (
            <Text
              style={[
                typography.sectionHeader,
                styles.modalAllNodesTitle,
                { color: colors.textSecondary },
              ]}
            >
              全部节点
            </Text>
          ) : null}

          {filteredNodes.map((node) => {
            const active = selectedNode?.name === node.name;
            return (
              <Pressable
                key={node.name}
                onPress={() => handlePickNode({ name: node.name, title: node.title || node.name })}
                style={({ pressed }) => [
                  styles.modalNodeRow,
                  {
                    backgroundColor: pressed ? colors.surface2 : colors.card,
                    borderBottomColor: colors.divider,
                  },
                ]}
              >
                <View style={styles.flex}>
                  <Text style={[typography.body, { color: colors.textPrimary, fontWeight: '600' }]}>
                    {node.title || node.name}
                  </Text>
                  <Text style={[typography.metadata, { color: colors.textTertiary }]}>
                    /{node.name}
                  </Text>
                </View>
                {active ? <Ionicons name="checkmark" size={18} color={colors.brand} /> : null}
              </Pressable>
            );
          })}
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  modalRoot: {
    flex: 1,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  modalSearchWrap: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  modalSearchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    height: 36,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.md,
  },
  modalSearchInput: {
    flex: 1,
    fontSize: 14,
    paddingVertical: 0,
  },
  modalNodeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  modalRecentSection: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    gap: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  modalRecentPills: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  modalRecentPill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
  },
  modalAllNodesTitle: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.xs,
  },
});
