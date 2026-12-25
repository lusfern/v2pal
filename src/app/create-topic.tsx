import * as Haptics from '@/utils/haptics';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputInstance,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ENABLE_IMAGE_UPLOAD, useAllNodes, useCreateTopic } from '@/api';
import { Base64EncodeModal } from '@/components/Base64EncodeModal';
import {
  draftUrlsToUploadedImages,
  type NodeOption,
  type ParsedDraft,
} from '@/components/createTopic/draftUtils';
import { NodePickerModal, useRecentPublishNodes } from '@/components/createTopic/NodePickerModal';
import { PublishingOverlay } from '@/components/createTopic/PublishingOverlay';
import {
  type EditorMode,
  TopicEditorUtilityBar,
} from '@/components/createTopic/TopicEditorUtilityBar';
import { TopicPreviewPane } from '@/components/createTopic/TopicPreviewPane';
import { useMarkdownHistory } from '@/components/createTopic/useMarkdownHistory';
import { useTopicDraftSync } from '@/components/createTopic/useTopicDraftSync';
import { EmptyState } from '@/components/EmptyState';
import { HeaderToolbar } from '@/components/HeaderToolbar';
import { LinkInsertModal } from '@/components/LinkInsertModal';
import {
  MarkdownEditor,
  MarkdownToolbar,
  type MarkdownFormatAction,
} from '@/components/MarkdownEditor';
import { SafeScreen } from '@/components/SafeScreen';
import { UploadedImageStrip } from '@/components/UploadedImageStrip';
import { useComposerAttachments } from '@/hooks/useComposerAttachments';
import {
  formatUploadedImageSnippet,
  insertImageAtSelection,
  removeUploadedImageFromContent,
  stripDamagedInlineImageToken,
  type UploadedImageItem,
} from '@/hooks/useImgurImageUpload';
import { useAuth } from '@/store/AuthProvider';
import { useModeration } from '@/store/ModerationProvider';
import { useAppTheme } from '@/theme/ThemeProvider';
import { spacing, typography } from '@/theme/tokens';
import {
  applyInlineWrap,
  insertAtSelection,
  insertCodeBlock,
  insertHorizontalRule,
  insertLink,
  toggleHeading,
  toggleLinePrefix,
  toggleOrderedList,
  type EditorMutation,
  type EditorSelection,
} from '@/utils/markdownEditorActions';
import { promptEulaConsent, showActionMenu } from '@/utils/moderationActions';
import { toastError, toastSuccess } from '@/utils/toast';

export default function CreateTopicScreen() {
  const { colors } = useAppTheme();
  const { hasWebSession, accountKey } = useAuth();
  const { eulaAccepted, acceptEula } = useModeration();
  const insets = useSafeAreaInsets();

  const params = useLocalSearchParams<{
    nodeName?: string | string[];
    nodeTitle?: string | string[];
  }>();
  const rawInitialNodeName = Array.isArray(params.nodeName) ? params.nodeName[0] : params.nodeName;
  const rawInitialNodeTitle = Array.isArray(params.nodeTitle)
    ? params.nodeTitle[0]
    : params.nodeTitle;
  const initialNodeParam = useMemo<NodeOption | null>(() => {
    const name = rawInitialNodeName?.trim() ?? '';
    if (!name) return null;
    const title = rawInitialNodeTitle?.trim() || name;
    return { name, title };
  }, [rawInitialNodeName, rawInitialNodeTitle]);

  const [mode, setMode] = useState<EditorMode>('edit');
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [selectedNodeState, setSelectedNode] = useState<NodeOption | null>(() => initialNodeParam);
  const [nodePickerVisible, setNodePickerVisible] = useState(false);
  const [encodeModalOpen, setEncodeModalOpen] = useState(false);
  const [linkModalOpen, setLinkModalOpen] = useState(false);
  const [linkInitialLabel, setLinkInitialLabel] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const { data: allNodes = [] } = useAllNodes();
  const createTopicMutation = useCreateTopic();

  const selectedNode = useMemo<NodeOption | null>(() => {
    if (!selectedNodeState) return null;
    if (allNodes.length === 0) return selectedNodeState;
    const matched = allNodes.find(
      (item) => item.name.toLowerCase() === selectedNodeState.name.toLowerCase(),
    );
    if (!matched) return selectedNodeState;
    const canonicalTitle = matched.title?.trim() || matched.name;
    if (selectedNodeState.name === matched.name && selectedNodeState.title === canonicalTitle) {
      return selectedNodeState;
    }
    return { name: matched.name, title: canonicalTitle };
  }, [allNodes, selectedNodeState]);
  const isPublishing = isSubmitting || createTopicMutation.isPending;

  const submittingRef = useRef(false);
  const bodyInputRef = useRef<TextInputInstance | null>(null);
  const bodySelectionRef = useRef<EditorSelection | null>(null);
  const latestContentRef = useRef(content);
  const latestImageUrlsRef = useRef<string[]>([]);

  const { canUndo, canRedo, resetHistory, pushHistorySnapshot, stepUndo, stepRedo } =
    useMarkdownHistory();

  const {
    images: uploadedImages,
    setImages: setUploadedImages,
    existingUrls: existingImageUrls,
    isUploading: isUploadingImage,
    pickAndUpload: pickAndUploadImage,
    removeImage: handleRemoveUploadedImage,
    clearImages: clearUploadedImages,
    composePayload,
  } = useComposerAttachments({
    onBeforeRemove: (target) => {
      if (latestContentRef.current.includes(target.url)) {
        const nextText = removeUploadedImageFromContent(latestContentRef.current, target.url);
        pushHistorySnapshot(nextText, false);
        setContent(nextText);
      }
    },
  });

  useEffect(() => {
    latestContentRef.current = content;
    latestImageUrlsRef.current = existingImageUrls;
  }, [content, existingImageUrls]);

  const handleApplyDraft = useCallback(
    (parsed: ParsedDraft | null) => {
      if (parsed) {
        setTitle(parsed.title);
        setContent(parsed.content);
        setSelectedNode(initialNodeParam ?? parsed.node);
        setUploadedImages(draftUrlsToUploadedImages(parsed.images));
        resetHistory(parsed.content);
      } else {
        setTitle('');
        setContent('');
        setSelectedNode(null);
        clearUploadedImages();
        bodySelectionRef.current = { start: 0, end: 0 };
        resetHistory('');
      }
    },
    [clearUploadedImages, initialNodeParam, resetHistory, setUploadedImages],
  );

  const { draftBannerMode, setDraftBannerMode, saveDraftNow, clearDraftNow, markSkipDraftPersist } =
    useTopicDraftSync({
      accountKey,
      hasWebSession,
      title,
      content,
      selectedNode,
      uploadedImages,
      submittingRef,
      onApplyDraft: handleApplyDraft,
    });

  const { recentNodes, recordRecentNode, clearRecentNodes } = useRecentPublishNodes(accountKey);

  const handleSelectNode = useCallback(
    (node: NodeOption) => {
      setSelectedNode(node);
      recordRecentNode(node);
    },
    [recordRecentNode],
  );

  const applyEditorMutation = useCallback(
    (mutation: EditorMutation) => {
      pushHistorySnapshot(mutation.text, false);
      bodySelectionRef.current = mutation.selection;
      setContent(mutation.text);
      requestAnimationFrame(() => {
        bodyInputRef.current?.setSelection(mutation.selection.start, mutation.selection.end);
      });
    },
    [pushHistorySnapshot],
  );

  const handleBodyChange = useCallback(
    (nextText: string) => {
      const prevContent = latestContentRef.current;
      const urls = latestImageUrlsRef.current;
      if (urls.length > 0) {
        const cleaned = stripDamagedInlineImageToken(prevContent, nextText, urls);
        if (cleaned) {
          applyEditorMutation({
            text: cleaned.text,
            selection: { start: cleaned.cursor, end: cleaned.cursor },
          });
          return;
        }
      }
      pushHistorySnapshot(nextText, true);
      setContent(nextText);
    },
    [applyEditorMutation, pushHistorySnapshot],
  );

  const handleBodySelectionChange = useCallback((selection: EditorSelection) => {
    bodySelectionRef.current = selection;
  }, []);

  const handleUndo = useCallback(() => {
    const prevText = stepUndo();
    if (prevText === null) return;
    setContent(prevText);
    const cursor = prevText.length;
    bodySelectionRef.current = { start: cursor, end: cursor };
    requestAnimationFrame(() => {
      bodyInputRef.current?.setSelection(cursor, cursor);
    });
  }, [stepUndo]);

  const handleRedo = useCallback(() => {
    const nextText = stepRedo();
    if (nextText === null) return;
    setContent(nextText);
    const cursor = nextText.length;
    bodySelectionRef.current = { start: cursor, end: cursor };
    requestAnimationFrame(() => {
      bodyInputRef.current?.setSelection(cursor, cursor);
    });
  }, [stepRedo]);

  const handleFormatAction = useCallback(
    (action: MarkdownFormatAction) => {
      const currentText = latestContentRef.current;
      const sel = bodySelectionRef.current;

      if (action === 'link') {
        const start = sel ? Math.min(sel.start, sel.end) : currentText.length;
        const end = sel ? Math.max(sel.start, sel.end) : currentText.length;
        const selected = currentText.slice(start, end);
        setLinkInitialLabel(selected.includes('\n') ? '' : selected);
        setLinkModalOpen(true);
        return;
      }

      let mutation: EditorMutation;
      switch (action) {
        case 'heading-1':
          mutation = toggleHeading(currentText, sel, 1);
          break;
        case 'heading-2':
          mutation = toggleHeading(currentText, sel, 2);
          break;
        case 'heading-3':
          mutation = toggleHeading(currentText, sel, 3);
          break;
        case 'bold':
          mutation = applyInlineWrap(currentText, sel, '**', '**', '粗体');
          break;
        case 'italic':
          mutation = applyInlineWrap(currentText, sel, '*', '*', '斜体');
          break;
        case 'strikethrough':
          mutation = applyInlineWrap(currentText, sel, '~~', '~~', '删除线');
          break;
        case 'code':
          mutation = applyInlineWrap(currentText, sel, '`', '`', 'code');
          break;
        case 'codeblock':
          mutation = insertCodeBlock(currentText, sel);
          break;
        case 'quote':
          mutation = toggleLinePrefix(currentText, sel, '> ');
          break;
        case 'divider':
          mutation = insertHorizontalRule(currentText, sel);
          break;
        case 'unordered-list':
          mutation = toggleLinePrefix(currentText, sel, '- ');
          break;
        case 'ordered-list':
          mutation = toggleOrderedList(currentText, sel);
          break;
      }

      bodyInputRef.current?.focus();
      applyEditorMutation(mutation);
    },
    [applyEditorMutation],
  );

  const handleInsertLink = useCallback(
    (label: string, url: string) => {
      const currentText = latestContentRef.current;
      const mutation = insertLink(currentText, bodySelectionRef.current, label, url);
      bodyInputRef.current?.focus();
      applyEditorMutation(mutation);
    },
    [applyEditorMutation],
  );

  const handleInsertBase64 = useCallback(
    (encoded: string) => {
      const currentText = latestContentRef.current;
      const mutation = insertAtSelection(currentText, bodySelectionRef.current, encoded);
      bodyInputRef.current?.focus();
      applyEditorMutation(mutation);
    },
    [applyEditorMutation],
  );

  const handleInsertUploadedImage = useCallback(
    (image: UploadedImageItem) => {
      const snippet = formatUploadedImageSnippet(image.url, 'markdown');
      const currentText = latestContentRef.current;
      const { nextText, nextCursor } = insertImageAtSelection(
        currentText,
        bodySelectionRef.current,
        snippet,
      );
      bodyInputRef.current?.focus();
      applyEditorMutation({
        text: nextText,
        selection: { start: nextCursor, end: nextCursor },
      });
      toastSuccess('已插入正文', { message: '发布时不会重复附加' });
    },
    [applyEditorMutation],
  );

  const handlePickAndUploadImage = useCallback(() => {
    void pickAndUploadImage();
  }, [pickAndUploadImage]);

  const inlineImageUrls = useMemo(
    () =>
      new Set(uploadedImages.filter((item) => content.includes(item.url)).map((item) => item.url)),
    [uploadedImages, content],
  );

  const allImagesInline =
    uploadedImages.length > 0 && uploadedImages.every((item) => inlineImageUrls.has(item.url));

  const previewContent = useMemo(
    () => composePayload(content, 'markdown'),
    [composePayload, content],
  );

  const hasAnyInput = title.length > 0 || content.length > 0 || uploadedImages.length > 0;
  const hasUnsavedDraft =
    title.trim().length > 0 || content.trim().length > 0 || uploadedImages.length > 0;
  const canSubmit =
    hasWebSession && title.trim().length > 0 && Boolean(selectedNode?.name) && !isPublishing;

  const handleClearContent = useCallback(() => {
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setContent('');
    clearUploadedImages();
    resetHistory('');
    bodySelectionRef.current = { start: 0, end: 0 };
  }, [clearUploadedImages, resetHistory]);

  const handleClearAll = useCallback(() => {
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setTitle('');
    setContent('');
    setSelectedNode(null);
    clearUploadedImages();
    setDraftBannerMode(null);
    resetHistory('');
    bodySelectionRef.current = { start: 0, end: 0 };
    void clearDraftNow();
  }, [clearDraftNow, clearUploadedImages, resetHistory, setDraftBannerMode]);

  const handleOpenClearMenu = useCallback(() => {
    void Haptics.selectionAsync();
    showActionMenu('清空', '请选择要清空的范围', [
      {
        label: '清空内容',
        onPress: handleClearContent,
      },
      {
        label: '清空所有',
        destructive: true,
        onPress: handleClearAll,
      },
    ]);
  }, [handleClearAll, handleClearContent]);

  const handleClose = () => {
    if (submittingRef.current || isPublishing) return;
    if (hasUnsavedDraft) {
      Alert.alert('草稿尚未发布', '是否保留当前草稿，以便下次继续编辑？', [
        { text: '继续编辑', style: 'cancel' },
        {
          text: '保留草稿并关闭',
          onPress: () => {
            void saveDraftNow().finally(() => {
              markSkipDraftPersist();
              router.back();
            });
          },
        },
        {
          text: '放弃草稿',
          style: 'destructive',
          onPress: () => {
            markSkipDraftPersist();
            void clearDraftNow().finally(() => {
              router.back();
            });
          },
        },
      ]);
      return;
    }
    router.back();
  };

  const submitTopicNow = async (trimmedTitle: string) => {
    if (submittingRef.current || isPublishing) return;
    const targetNode = selectedNode;
    if (!targetNode?.name) return;
    Keyboard.dismiss();
    submittingRef.current = true;
    setIsSubmitting(true);
    try {
      const finalContent = composePayload(content, 'markdown');
      const result = await createTopicMutation.mutateAsync({
        title: trimmedTitle,
        content: finalContent,
        nodeName: targetNode.name,
        syntax: 'markdown',
      });
      recordRecentNode(targetNode);
      markSkipDraftPersist();
      await clearDraftNow();
      toastSuccess('主题已发布');
      if (result.topicId) {
        const targetId = String(result.topicId);
        if (router.canDismiss()) {
          router.dismiss();
          setTimeout(
            () => {
              router.push({ pathname: '/topic/[id]', params: { id: targetId } });
            },
            Platform.OS === 'ios' ? 360 : 140,
          );
        } else {
          router.replace({ pathname: '/topic/[id]', params: { id: targetId } });
        }
      } else {
        router.back();
      }
    } catch (err) {
      submittingRef.current = false;
      setIsSubmitting(false);
      toastError('发布失败', err instanceof Error ? err.message : '请稍后重试');
    }
  };

  const handleSubmit = async () => {
    if (submittingRef.current || isPublishing) return;
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      Alert.alert('提示', '请输入主题标题');
      return;
    }
    if (!selectedNode?.name) {
      Alert.alert('提示', '请先选择发布节点', [
        { text: '取消', style: 'cancel' },
        {
          text: '去选择',
          onPress: () => setNodePickerVisible(true),
        },
      ]);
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

  const handleSwitchMode = useCallback((nextMode: EditorMode) => {
    setMode((prev) => {
      if (prev === nextMode) return prev;
      void Haptics.selectionAsync();
      if (nextMode === 'preview') {
        Keyboard.dismiss();
      }
      return nextMode;
    });
  }, []);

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

  const editScrollBody = (
    <ScrollView
      style={styles.flex}
      contentContainerStyle={[
        styles.editorScrollContent,
        Platform.OS === 'ios' ? { paddingBottom: Math.max(insets.bottom, spacing.md) + 72 } : null,
      ]}
      automaticallyAdjustKeyboardInsets={Platform.OS === 'ios' && !Platform.isPad}
      keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
      keyboardShouldPersistTaps="handled"
    >
      {/* Editorial Canvas */}
      <View style={styles.titleRow}>
        <TextInput
          value={title}
          onChangeText={setTitle}
          placeholder="输入主题标题（必填）"
          placeholderTextColor={colors.textTertiary}
          maxLength={120}
          multiline
          style={[styles.titleInput, { color: colors.textPrimary }]}
        />
        {title.length >= 80 ? (
          <Text
            style={[
              typography.metadata,
              styles.titleCounter,
              { color: title.length >= 115 ? colors.alert : colors.textTertiary },
            ]}
            allowFontScaling={false}
          >
            {title.length}/120
          </Text>
        ) : null}
      </View>

      <View style={[styles.hairlineDivider, { backgroundColor: colors.divider }]} />

      <MarkdownEditor
        inputRef={bodyInputRef}
        value={content}
        onChangeText={handleBodyChange}
        onSelectionChange={handleBodySelectionChange}
        onSmartMutation={applyEditorMutation}
        style={ENABLE_IMAGE_UPLOAD ? styles.bodyEditorWithMedia : undefined}
      />

      {ENABLE_IMAGE_UPLOAD || uploadedImages.length > 0 ? (
        <View style={styles.uploadedStripWrap}>
          {uploadedImages.length > 0 ? (
            <Text
              style={[
                typography.metadata,
                styles.uploadedStripHint,
                { color: colors.textTertiary },
              ]}
            >
              {allImagesInline
                ? `附图（${uploadedImages.length}）· 已全部放入正文`
                : `附图（${uploadedImages.length}）· 默认附在文末`}
            </Text>
          ) : null}
          <UploadedImageStrip
            images={uploadedImages}
            inlineUrls={inlineImageUrls}
            onInsertInline={handleInsertUploadedImage}
            onRemove={handleRemoveUploadedImage}
            onAdd={ENABLE_IMAGE_UPLOAD ? handlePickAndUploadImage : undefined}
            isAdding={isUploadingImage}
            addLabel="添加图片"
            tileSize={96}
          />
        </View>
      ) : null}
    </ScrollView>
  );

  const toolbarElement = (
    <MarkdownToolbar
      onAction={handleFormatAction}
      onUploadImage={handlePickAndUploadImage}
      isUploadingImage={isUploadingImage}
      showUploadImage={ENABLE_IMAGE_UPLOAD}
      onOpenBase64={() => setEncodeModalOpen(true)}
      onUndo={handleUndo}
      onRedo={handleRedo}
      canUndo={canUndo}
      canRedo={canRedo}
      onDismissKeyboard={() => Keyboard.dismiss()}
    />
  );

  return (
    <SafeScreen style={{ backgroundColor: colors.card }}>
      <Stack.Screen
        options={{
          title: '发布新主题',
          gestureEnabled: !hasUnsavedDraft && !isPublishing,
          contentStyle: { backgroundColor: colors.card },
        }}
      />
      {Platform.OS === 'ios' ? (
        <HeaderToolbar
          placement="left"
          items={[
            {
              key: 'cancel',
              label: '取消',
              sfIcon: 'xmark',
              accessibilityLabel: '关闭',
              disabled: isPublishing,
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
            label: isPublishing ? '发布中' : '发布',
            sfIcon: 'paperplane.fill',
            androidIcon: 'send',
            loading: isPublishing,
            disabled: !canSubmit,
            onPress: () => void handleSubmit(),
          },
        ]}
      />

      <View style={[styles.flex, { backgroundColor: colors.card }]}>
        <TopicEditorUtilityBar
          selectedNode={selectedNode}
          mode={mode}
          hasAnyInput={hasAnyInput}
          draftBannerMode={draftBannerMode}
          onOpenNodePicker={() => setNodePickerVisible(true)}
          onOpenClearMenu={handleOpenClearMenu}
          onSwitchMode={handleSwitchMode}
        />

        {mode === 'edit' ? (
          Platform.OS === 'ios' && Platform.isPad ? (
            <KeyboardAvoidingView
              style={styles.flex}
              behavior="padding"
              keyboardVerticalOffset={56}
            >
              {editScrollBody}
              {toolbarElement}
            </KeyboardAvoidingView>
          ) : (
            <View style={styles.flex}>
              {editScrollBody}
              {toolbarElement}
            </View>
          )
        ) : (
          <TopicPreviewPane
            selectedNode={selectedNode}
            title={title}
            previewContent={previewContent}
            onOpenNodePicker={() => setNodePickerVisible(true)}
          />
        )}

        <Base64EncodeModal
          visible={encodeModalOpen}
          onClose={() => setEncodeModalOpen(false)}
          onConfirm={handleInsertBase64}
        />

        <LinkInsertModal
          visible={linkModalOpen}
          initialLabel={linkInitialLabel}
          onClose={() => setLinkModalOpen(false)}
          onConfirm={handleInsertLink}
        />

        <NodePickerModal
          visible={nodePickerVisible}
          allNodes={allNodes}
          recentNodes={recentNodes}
          selectedNode={selectedNode}
          onSelect={handleSelectNode}
          onClearRecentNodes={clearRecentNodes}
          onClose={() => setNodePickerVisible(false)}
        />

        <PublishingOverlay visible={isPublishing} />
      </View>
    </SafeScreen>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  editorScrollContent: {
    flexGrow: 1,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
    paddingBottom: spacing.xl,
    gap: spacing.md,
  },
  titleRow: {
    gap: 4,
  },
  titleInput: {
    fontSize: 20,
    fontWeight: '700',
    lineHeight: 28,
    paddingVertical: 0,
  },
  titleCounter: {
    alignSelf: 'flex-end',
  },
  hairlineDivider: {
    height: StyleSheet.hairlineWidth,
  },
  bodyEditorWithMedia: {
    minHeight: 160,
    paddingBottom: spacing.md,
  },
  uploadedStripWrap: {
    paddingTop: spacing.xs,
  },
  uploadedStripHint: {
    marginBottom: 2,
  },
});
