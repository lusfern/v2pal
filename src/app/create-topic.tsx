import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from 'expo-haptics';
import { router, Stack } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ENABLE_IMAGE_UPLOAD, useAllNodes, useCreateTopic, type NodeSummary } from '@/api';
import { Base64EncodeModal } from '@/components/Base64EncodeModal';
import { EmptyState } from '@/components/EmptyState';
import { HeaderToolbar } from '@/components/HeaderToolbar';
import { SafeScreen } from '@/components/SafeScreen';
import { UploadedImageStrip } from '@/components/UploadedImageStrip';
import {
  formatUploadedImageSnippet,
  insertImageAtSelection,
  removeUploadedImageFromContent,
  type TextSelection,
  type UploadedImageItem,
  useImgurImageUpload,
} from '@/hooks/useImgurImageUpload';
import { useAuth } from '@/store/AuthProvider';
import { useModeration } from '@/store/ModerationProvider';
import { useCloudRevision } from '@/store/cloudEvents';
import { getScopedPrefItem, setScopedPrefItem, STORAGE_KEYS } from '@/store/storage';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing, typography } from '@/theme/tokens';
import { promptEulaConsent } from '@/utils/moderationActions';
import { toastError, toastSuccess } from '@/utils/toast';

interface NodeOption {
  name: string;
  title: string;
}

const MAX_RECENT_NODES = 12;

const QUICK_NODES: NodeOption[] = [
  { name: 'qna', title: '问与答' },
  { name: 'share', title: '分享发现' },
  { name: 'programmer', title: '程序员' },
  { name: 'apple', title: 'Apple' },
  { name: 'create', title: '分享创造' },
  { name: 'jobs', title: '酷工作' },
  { name: 'life', title: '生活' },
];

function parseRecentNodes(raw: string | null): NodeOption[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const list: NodeOption[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const candidate = item as Partial<NodeOption>;
      const name = typeof candidate.name === 'string' ? candidate.name.trim() : '';
      if (!name) continue;
      const lower = name.toLowerCase();
      if (seen.has(lower)) continue;
      seen.add(lower);
      const title =
        typeof candidate.title === 'string' && candidate.title.trim()
          ? candidate.title.trim()
          : name;
      list.push({ name, title });
      if (list.length >= MAX_RECENT_NODES) break;
    }
    return list;
  } catch {
    return [];
  }
}

export default function CreateTopicScreen() {
  const { colors } = useAppTheme();
  const { hasWebSession, accountKey } = useAuth();
  const { eulaAccepted, acceptEula } = useModeration();
  const insets = useSafeAreaInsets();

  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [uploadedImages, setUploadedImages] = useState<UploadedImageItem[]>([]);
  const [recentNodes, setRecentNodes] = useState<NodeOption[]>([]);
  const [selectedNode, setSelectedNode] = useState<NodeOption>(QUICK_NODES[0]);
  const [nodePickerVisible, setNodePickerVisible] = useState(false);
  const [encodeModalOpen, setEncodeModalOpen] = useState(false);
  const [nodeSearch, setNodeSearch] = useState('');

  const { data: allNodes = [] } = useAllNodes();
  const createTopicMutation = useCreateTopic();
  const submittingRef = useRef(false);
  const bodySelectionRef = useRef<TextSelection | null>(null);
  const userPickedNodeRef = useRef(false);

  const cloudRevision = useCloudRevision('nodes');
  useEffect(() => {
    userPickedNodeRef.current = false;
  }, [accountKey]);

  useEffect(() => {
    let active = true;

    (async () => {
      const raw = await getScopedPrefItem(STORAGE_KEYS.RECENT_PUBLISH_NODES, accountKey);
      if (!active) return;
      const loaded = parseRecentNodes(raw);
      setRecentNodes(loaded);
      if (!userPickedNodeRef.current && loaded.length > 0) {
        setSelectedNode(loaded[0]);
      }
    })();

    return () => {
      active = false;
    };
  }, [accountKey, cloudRevision]);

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

  const handleSelectNode = useCallback(
    (node: NodeOption) => {
      userPickedNodeRef.current = true;
      setSelectedNode(node);
      recordRecentNode(node);
    },
    [recordRecentNode],
  );

  const handleClearRecentNodes = useCallback(() => {
    void Haptics.selectionAsync();
    setRecentNodes([]);
    void setScopedPrefItem(STORAGE_KEYS.RECENT_PUBLISH_NODES, accountKey, JSON.stringify([]));
  }, [accountKey]);

  const quickNodes = useMemo<(NodeOption & { isRecent: boolean })[]>(() => {
    const merged: (NodeOption & { isRecent: boolean })[] = [];
    const seen = new Set<string>();
    for (const node of recentNodes) {
      const lower = node.name.toLowerCase();
      if (seen.has(lower)) continue;
      seen.add(lower);
      merged.push({ ...node, isRecent: true });
    }
    for (const node of QUICK_NODES) {
      const lower = node.name.toLowerCase();
      if (seen.has(lower)) continue;
      seen.add(lower);
      merged.push({ ...node, isRecent: false });
    }
    return merged;
  }, [recentNodes]);

  const handleImageUploaded = useCallback((image: UploadedImageItem) => {
    const snippet = formatUploadedImageSnippet(image.url, 'markdown');
    setContent((prev) => {
      const { nextText, nextCursor } = insertImageAtSelection(
        prev,
        bodySelectionRef.current,
        snippet,
      );
      bodySelectionRef.current = { start: nextCursor, end: nextCursor };
      return nextText;
    });
    setUploadedImages((prev) => [...prev, image]);
  }, []);

  const handleRemoveUploadedImage = useCallback(
    (id: string) => {
      const target = uploadedImages.find((item) => item.id === id);
      if (target) {
        setContent((text) => removeUploadedImageFromContent(text, target.url));
      }
      setUploadedImages((prev) => prev.filter((item) => item.id !== id));
    },
    [uploadedImages],
  );

  const visibleUploadedImages = useMemo(
    () => uploadedImages.filter((item) => content.includes(item.url)),
    [uploadedImages, content],
  );

  const { isUploading: isUploadingImage, pickAndUpload: pickAndUploadImage } = useImgurImageUpload({
    onUploaded: handleImageUploaded,
  });

  const filteredNodes = useMemo<NodeSummary[]>(() => {
    const q = nodeSearch.trim().toLowerCase();
    if (!q) return allNodes.slice(0, 60);
    return allNodes
      .filter((n) => n.title.toLowerCase().includes(q) || n.name.toLowerCase().includes(q))
      .slice(0, 60);
  }, [allNodes, nodeSearch]);

  const hasUnsavedDraft =
    title.trim().length > 0 || content.trim().length > 0 || uploadedImages.length > 0;

  const canSubmit =
    hasWebSession &&
    title.trim().length > 0 &&
    Boolean(selectedNode?.name) &&
    !createTopicMutation.isPending;

  const handleClose = () => {
    if (submittingRef.current || createTopicMutation.isPending) return;
    if (hasUnsavedDraft) {
      Alert.alert('放弃草稿？', '当前编辑的主题内容尚未发布，确定要关闭吗？', [
        { text: '继续编辑', style: 'cancel' },
        {
          text: '放弃',
          style: 'destructive',
          onPress: () => router.back(),
        },
      ]);
      return;
    }
    router.back();
  };

  const submitTopicNow = async (trimmedTitle: string) => {
    if (submittingRef.current || createTopicMutation.isPending) return;
    submittingRef.current = true;
    try {
      const result = await createTopicMutation.mutateAsync({
        title: trimmedTitle,
        content,
        nodeName: selectedNode.name,
        syntax: 'markdown',
      });
      recordRecentNode(selectedNode);
      toastSuccess('主题已发布');
      if (result.topicId) {
        if (router.canDismiss()) {
          router.dismiss();
          requestAnimationFrame(() => {
            router.push({ pathname: '/topic/[id]', params: { id: String(result.topicId) } });
          });
        } else {
          router.replace({ pathname: '/topic/[id]', params: { id: String(result.topicId) } });
        }
      } else {
        router.back();
      }
    } catch (err) {
      submittingRef.current = false;
      toastError('发布失败', err instanceof Error ? err.message : '请稍后重试');
    }
  };

  const handleSubmit = async () => {
    if (submittingRef.current || createTopicMutation.isPending) return;
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      Alert.alert('提示', '请输入主题标题');
      return;
    }
    if (!selectedNode?.name) {
      Alert.alert('提示', '请选择发布节点');
      return;
    }
    if (!hasWebSession) {
      Alert.alert('需要网页登录', 'V2EX 发帖需要网页登录态，请先完成网页登录。', [
        { text: '取消', style: 'cancel' },
        { text: '去登录', onPress: () => router.push('/web-signin') },
      ]);
      return;
    }

    if (!eulaAccepted) {
      promptEulaConsent(
        () => {
          void acceptEula()
            .then(() => submitTopicNow(trimmedTitle))
            .catch(() => {
              submittingRef.current = false;
            });
        },
        () => {
          router.push({ pathname: '/legal', params: { tab: 'terms' } });
        },
      );
      return;
    }

    await submitTopicNow(trimmedTitle);
  };

  if (!hasWebSession) {
    return (
      <SafeScreen>
        <Stack.Screen options={{ title: '发布新主题' }} />
        {Platform.OS === 'ios' ? (
          <HeaderToolbar
            placement="left"
            items={[
              {
                key: 'close',
                label: '取消',
                sfIcon: 'xmark',
                accessibilityLabel: '关闭',
                onPress: () => router.back(),
              },
            ]}
          />
        ) : null}
        <EmptyState
          icon="create-outline"
          title="发帖需要 V2EX 网页登录"
          description="由于 V2EX 官方 API v2 暂不提供发帖接口，完成网页登录后即可直接在 App 内发布新主题。"
          actionLabel="V2EX 网页登录"
          onAction={() => router.push('/web-signin')}
        />
      </SafeScreen>
    );
  }

  return (
    <SafeScreen>
      <Stack.Screen options={{ title: '发布新主题', gestureEnabled: !hasUnsavedDraft }} />
      {Platform.OS === 'ios' ? (
        <HeaderToolbar
          placement="left"
          items={[
            {
              key: 'cancel',
              label: '取消',
              sfIcon: 'xmark',
              accessibilityLabel: '关闭',
              onPress: handleClose,
            },
          ]}
        />
      ) : null}
      <HeaderToolbar
        placement="right"
        items={[
          {
            key: 'submit',
            label: '发布',
            sfIcon: 'paperplane.fill',
            androidIcon: 'send',
            disabled: !canSubmit,
            onPress: () => void handleSubmit(),
          },
        ]}
      />

      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 92 : 0}
      >
        <ScrollView
          style={styles.flex}
          contentContainerStyle={[
            styles.scrollContent,
            { paddingBottom: Math.max(insets.bottom, spacing.xl) + spacing.lg },
          ]}
          keyboardShouldPersistTaps="handled"
        >
          {/* Node Picker Card */}
          <View style={[styles.card, { backgroundColor: colors.card }]}>
            <View style={styles.rowBetween}>
              <Text style={[typography.sectionHeader, { color: colors.textSecondary }]}>
                发布节点
              </Text>
              <Pressable
                hitSlop={8}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setNodeSearch('');
                  setNodePickerVisible(true);
                }}
                style={styles.moreNodeBtn}
              >
                <Text style={[typography.metadata, { color: colors.brand, fontWeight: '600' }]}>
                  全部节点
                </Text>
                <Ionicons name="chevron-forward" size={14} color={colors.brand} />
              </Pressable>
            </View>

            <Pressable
              onPress={() => {
                void Haptics.selectionAsync();
                setNodeSearch('');
                setNodePickerVisible(true);
              }}
              style={[
                styles.selectedNodeBar,
                { backgroundColor: colors.surface2, borderColor: colors.divider },
              ]}
            >
              <Ionicons name="pricetag-outline" size={16} color={colors.brand} />
              <Text
                style={[typography.body, styles.selectedNodeTitle, { color: colors.textPrimary }]}
              >
                {selectedNode.title}
              </Text>
              <Text style={[typography.metadata, { color: colors.textTertiary }]}>
                /{selectedNode.name}
              </Text>
              <View style={styles.flex} />
              <Ionicons name="chevron-down" size={16} color={colors.textTertiary} />
            </Pressable>

            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.quickNodeRow}
            >
              {quickNodes.map((node) => {
                const active = selectedNode.name === node.name;
                return (
                  <Pressable
                    key={node.name}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      handleSelectNode({ name: node.name, title: node.title });
                    }}
                    style={[
                      styles.quickNodePill,
                      {
                        backgroundColor: active ? colors.brand : colors.surface2,
                      },
                    ]}
                  >
                    {node.isRecent ? (
                      <Ionicons
                        name="time-outline"
                        size={12}
                        color={active ? '#FFFFFF' : colors.textTertiary}
                      />
                    ) : null}
                    <Text
                      style={[
                        typography.nodePill,
                        { color: active ? '#FFFFFF' : colors.textSecondary },
                      ]}
                      allowFontScaling={false}
                    >
                      {node.title}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>

          {/* Title & Body Card */}
          <View style={[styles.card, { backgroundColor: colors.card }]}>
            <View style={styles.rowBetween}>
              <Text style={[typography.sectionHeader, { color: colors.textSecondary }]}>
                主题内容
              </Text>
              <View style={styles.contentActions}>
                {ENABLE_IMAGE_UPLOAD ? (
                  <Pressable
                    onPress={() => void pickAndUploadImage()}
                    disabled={isUploadingImage}
                    hitSlop={6}
                    accessibilityRole="button"
                    accessibilityLabel="上传图片"
                    style={({ pressed }) => [
                      styles.encodeIconBtn,
                      {
                        backgroundColor: `${colors.brand}16`,
                        opacity: isUploadingImage ? 0.6 : pressed ? 0.7 : 1,
                      },
                    ]}
                  >
                    {isUploadingImage ? (
                      <ActivityIndicator size="small" color={colors.brand} />
                    ) : (
                      <Ionicons name="image-outline" size={15} color={colors.brand} />
                    )}
                  </Pressable>
                ) : null}
                <Pressable
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setEncodeModalOpen(true);
                  }}
                  hitSlop={6}
                  accessibilityRole="button"
                  accessibilityLabel="Base64 编码插入"
                  style={({ pressed }) => [
                    styles.encodeIconBtn,
                    {
                      backgroundColor: `${colors.brand}16`,
                      opacity: pressed ? 0.7 : 1,
                    },
                  ]}
                >
                  <Ionicons name="lock-closed-outline" size={15} color={colors.brand} />
                </Pressable>
              </View>
            </View>

            <TextInput
              value={title}
              onChangeText={setTitle}
              placeholder="输入主题标题（必填）"
              placeholderTextColor={colors.textTertiary}
              maxLength={120}
              multiline
              style={[
                styles.titleInput,
                {
                  color: colors.textPrimary,
                  borderBottomColor: colors.divider,
                },
              ]}
            />

            <TextInput
              value={content}
              onChangeText={setContent}
              onSelectionChange={(e) => {
                bodySelectionRef.current = e.nativeEvent.selection;
              }}
              placeholder="输入正文内容（选填，支持 Markdown 语法）..."
              placeholderTextColor={colors.textTertiary}
              multiline
              textAlignVertical="top"
              style={[styles.bodyInput, { color: colors.textPrimary }]}
            />
            {visibleUploadedImages.length > 0 ? (
              <View style={[styles.uploadedStripWrap, { borderTopColor: colors.divider }]}>
                <UploadedImageStrip
                  images={visibleUploadedImages}
                  onRemove={handleRemoveUploadedImage}
                />
              </View>
            ) : null}
          </View>

          {/* Submit Button */}
          <Pressable
            onPress={() => void handleSubmit()}
            disabled={!canSubmit}
            style={({ pressed }) => [
              styles.submitBtn,
              {
                backgroundColor: !canSubmit
                  ? colors.surface2
                  : pressed
                    ? colors.brandPressed
                    : colors.brand,
              },
            ]}
          >
            {createTopicMutation.isPending ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <>
                <Ionicons
                  name="paper-plane-outline"
                  size={17}
                  color={canSubmit ? '#FFFFFF' : colors.textTertiary}
                />
                <Text
                  style={[
                    typography.button,
                    { color: canSubmit ? '#FFFFFF' : colors.textTertiary },
                  ]}
                >
                  发布主题
                </Text>
              </>
            )}
          </Pressable>
        </ScrollView>
        <Base64EncodeModal
          visible={encodeModalOpen}
          onClose={() => setEncodeModalOpen(false)}
          onConfirm={(encoded) => {
            setContent((prev) =>
              prev && !/\s$/.test(prev) ? `${prev} ${encoded}` : `${prev}${encoded}`,
            );
          }}
        />
      </KeyboardAvoidingView>

      {/* Full Node Picker Modal */}
      <Modal
        visible={nodePickerVisible}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setNodePickerVisible(false)}
      >
        <View style={[styles.modalRoot, { backgroundColor: colors.canvas }]}>
          <View
            style={[
              styles.modalHeader,
              { backgroundColor: colors.card, borderBottomColor: colors.divider },
            ]}
          >
            <Text style={[typography.navTitle, { color: colors.textPrimary }]}>选择发布节点</Text>
            <Pressable hitSlop={8} onPress={() => setNodePickerVisible(false)}>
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
            {!nodeSearch.trim() && recentNodes.length > 0 ? (
              <View style={[styles.modalRecentSection, { borderBottomColor: colors.divider }]}>
                <View style={styles.rowBetween}>
                  <Text style={[typography.sectionHeader, { color: colors.textSecondary }]}>
                    最近使用
                  </Text>
                  <Pressable hitSlop={8} onPress={handleClearRecentNodes}>
                    <Text style={[typography.metadata, { color: colors.textTertiary }]}>清空</Text>
                  </Pressable>
                </View>
                <View style={styles.modalRecentPills}>
                  {recentNodes.map((node) => {
                    const active = selectedNode.name === node.name;
                    return (
                      <Pressable
                        key={node.name}
                        onPress={() => {
                          void Haptics.selectionAsync();
                          handleSelectNode(node);
                          setNodeSearch('');
                          setNodePickerVisible(false);
                        }}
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

            {!nodeSearch.trim() && recentNodes.length > 0 ? (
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
              const active = selectedNode.name === node.name;
              return (
                <Pressable
                  key={node.name}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    handleSelectNode({ name: node.name, title: node.title || node.name });
                    setNodePickerVisible(false);
                  }}
                  style={({ pressed }) => [
                    styles.modalNodeRow,
                    {
                      backgroundColor: pressed ? colors.surface2 : colors.card,
                      borderBottomColor: colors.divider,
                    },
                  ]}
                >
                  <View style={styles.flex}>
                    <Text
                      style={[typography.body, { color: colors.textPrimary, fontWeight: '600' }]}
                    >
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
    </SafeScreen>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  scrollContent: {
    padding: spacing.lg,
    gap: spacing.md,
  },
  card: {
    borderRadius: radius.card,
    padding: spacing.lg,
    gap: spacing.md,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  moreNodeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  selectedNodeBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
  },
  selectedNodeTitle: {
    fontWeight: '600',
  },
  quickNodeRow: {
    gap: spacing.sm,
  },
  quickNodePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radius.pill,
  },
  contentActions: {
    flexDirection: 'row',
    gap: 6,
  },
  encodeIconBtn: {
    width: 28,
    height: 24,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  titleInput: {
    fontSize: 17,
    fontWeight: '600',
    lineHeight: 24,
    paddingBottom: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  bodyInput: {
    fontSize: 15,
    lineHeight: 22,
    minHeight: 180,
    paddingTop: spacing.xs,
  },
  uploadedStripWrap: {
    paddingTop: spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  submitBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    height: 46,
    borderRadius: radius.pill,
    marginTop: spacing.xs,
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
