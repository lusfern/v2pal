import Ionicons from '@react-native-vector-icons/ionicons';
import { GlassView, isLiquidGlassAvailable } from 'expo-glass-effect';
import * as Haptics from 'expo-haptics';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputInstance,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ENABLE_IMAGE_UPLOAD, useAllNodes, useCreateTopic, type NodeSummary } from '@/api';
import { Base64EncodeModal } from '@/components/Base64EncodeModal';
import { EmptyState } from '@/components/EmptyState';
import { HeaderToolbar } from '@/components/HeaderToolbar';
import { LinkInsertModal } from '@/components/LinkInsertModal';
import {
  MarkdownEditor,
  MarkdownToolbar,
  type MarkdownFormatAction,
} from '@/components/MarkdownEditor';
import { RichContent } from '@/components/RichContent';
import { SafeScreen } from '@/components/SafeScreen';
import { UploadedImageStrip } from '@/components/UploadedImageStrip';
import {
  composeContentWithAttachments,
  formatUploadedImageSnippet,
  insertImageAtSelection,
  removeUploadedImageFromContent,
  stripDamagedInlineImageToken,
  type UploadedImageItem,
  useImgurImageUpload,
} from '@/hooks/useImgurImageUpload';
import { useAuth } from '@/store/AuthProvider';
import { useModeration } from '@/store/ModerationProvider';
import { useCloudRevision } from '@/store/cloudEvents';
import { getScopedPrefItem, setScopedPrefItem, STORAGE_KEYS } from '@/store/storage';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing, typography } from '@/theme/tokens';
import {
  applyInlineWrap,
  insertAtSelection,
  insertCodeBlock,
  insertLink,
  toggleHeading,
  toggleLinePrefix,
  toggleOrderedList,
  type EditorMutation,
  type EditorSelection,
} from '@/utils/markdownEditorActions';
import { promptEulaConsent, showActionMenu } from '@/utils/moderationActions';
import { toastError, toastSuccess } from '@/utils/toast';

interface NodeOption {
  name: string;
  title: string;
}

interface StoredDraft {
  title?: string;
  content?: string;
  node?: Partial<NodeOption>;
  images?: string[];
}

interface EditorHistoryState {
  entries: string[];
  index: number;
}

type EditorMode = 'edit' | 'preview';

const MAX_RECENT_NODES = 12;
const MAX_HISTORY_ENTRIES = 50;
const HISTORY_COALESCE_MS = 800;
const DRAFT_SAVE_DEBOUNCE_MS = 500;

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

function normalizeDraftNode(node?: Partial<NodeOption> | null): NodeOption | null {
  const name = typeof node?.name === 'string' ? node.name.trim() : '';
  if (!name) return null;
  const title = typeof node?.title === 'string' && node.title.trim() ? node.title.trim() : name;
  return { name, title };
}

function sanitizeDraftImageUrls(rawUrls?: readonly unknown[]): string[] {
  if (!Array.isArray(rawUrls)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of rawUrls) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!/^https?:\/\//i.test(trimmed) || seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
  }
  return result;
}

function draftUrlsToUploadedImages(urls: readonly string[]): UploadedImageItem[] {
  return urls.map((url, index) => ({
    id: `draft_img_${index}_${url}`,
    url,
    previewUri: url,
  }));
}

function serializeDraft(
  title: string,
  content: string,
  node: NodeOption | null,
  imageUrls: readonly string[] = [],
): string {
  const cleanImages = sanitizeDraftImageUrls(imageUrls);
  if (title.trim().length === 0 && content.trim().length === 0 && cleanImages.length === 0) {
    return '';
  }
  const normalizedNode = normalizeDraftNode(node);
  const payload: StoredDraft = {
    title,
    content,
    ...(normalizedNode ? { node: normalizedNode } : {}),
    ...(cleanImages.length > 0 ? { images: cleanImages } : {}),
  };
  return JSON.stringify(payload);
}

function parseStoredDraft(raw: string | null): {
  title: string;
  content: string;
  node: NodeOption | null;
  images: string[];
} | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return null;
    const candidate = parsed as StoredDraft;
    const savedTitle = typeof candidate.title === 'string' ? candidate.title : '';
    const savedContent = typeof candidate.content === 'string' ? candidate.content : '';
    const savedImages = sanitizeDraftImageUrls(candidate.images);
    if (
      savedTitle.trim().length === 0 &&
      savedContent.trim().length === 0 &&
      savedImages.length === 0
    ) {
      return null;
    }
    return {
      title: savedTitle,
      content: savedContent,
      node: normalizeDraftNode(candidate.node),
      images: savedImages,
    };
  } catch {
    return null;
  }
}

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
  const [uploadedImages, setUploadedImages] = useState<UploadedImageItem[]>([]);
  const [recentNodes, setRecentNodes] = useState<NodeOption[]>([]);
  const [selectedNodeState, setSelectedNode] = useState<NodeOption | null>(() => initialNodeParam);
  const [nodePickerVisible, setNodePickerVisible] = useState(false);
  const [encodeModalOpen, setEncodeModalOpen] = useState(false);
  const [linkModalOpen, setLinkModalOpen] = useState(false);
  const [linkInitialLabel, setLinkInitialLabel] = useState('');
  const [nodeSearch, setNodeSearch] = useState('');
  const [draftBannerMode, setDraftBannerMode] = useState<'restored' | 'synced' | null>(null);
  const [historyFlags, setHistoryFlags] = useState({ canUndo: false, canRedo: false });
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
  const useLiquidGlass = Platform.OS === 'ios' && isLiquidGlassAvailable();

  const submittingRef = useRef(false);
  const bodyInputRef = useRef<TextInputInstance | null>(null);
  const bodySelectionRef = useRef<EditorSelection | null>(null);
  const draftHydratedRef = useRef(false);
  const lastPersistedDraftRef = useRef('');
  const draftDebounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const skipDraftPersistRef = useRef(false);
  const historyRef = useRef<EditorHistoryState>({ entries: [''], index: 0 });
  const lastTypedAtRef = useRef(0);
  const latestStateRef = useRef({ title, content, selectedNode, uploadedImages });

  useEffect(() => {
    latestStateRef.current = { title, content, selectedNode, uploadedImages };
  }, [title, content, selectedNode, uploadedImages]);

  const syncHistoryFlags = useCallback(() => {
    const { entries, index } = historyRef.current;
    setHistoryFlags({
      canUndo: index > 0,
      canRedo: index < entries.length - 1,
    });
  }, []);

  const resetHistory = useCallback(
    (initialText: string) => {
      historyRef.current = { entries: [initialText], index: 0 };
      lastTypedAtRef.current = 0;
      syncHistoryFlags();
    },
    [syncHistoryFlags],
  );

  const pushHistorySnapshot = useCallback(
    (nextText: string, coalesce: boolean) => {
      const state = historyRef.current;
      if (state.entries[state.index] === nextText) return;

      const now = Date.now();
      const canCoalesce =
        coalesce &&
        state.index > 0 &&
        state.index === state.entries.length - 1 &&
        now - lastTypedAtRef.current < HISTORY_COALESCE_MS;

      if (canCoalesce) {
        state.entries[state.index] = nextText;
      } else {
        const sliced = state.entries.slice(0, state.index + 1);
        sliced.push(nextText);
        if (sliced.length > MAX_HISTORY_ENTRIES) {
          sliced.shift();
        }
        state.entries = sliced;
        state.index = sliced.length - 1;
      }

      lastTypedAtRef.current = coalesce ? now : 0;
      syncHistoryFlags();
    },
    [syncHistoryFlags],
  );

  const nodesCloudRevision = useCloudRevision('nodes');
  const draftCloudRevision = useCloudRevision('draft');
  const latestDraftCloudRevisionRef = useRef(draftCloudRevision);
  const appliedDraftCloudRevisionRef = useRef(draftCloudRevision);

  useEffect(() => {
    latestDraftCloudRevisionRef.current = draftCloudRevision;
  }, [draftCloudRevision]);

  // Load local draft once per account
  useEffect(() => {
    skipDraftPersistRef.current = false;
    if (!hasWebSession) {
      draftHydratedRef.current = false;
      return;
    }

    let active = true;
    draftHydratedRef.current = false;

    (async () => {
      try {
        let revisionAtRead = latestDraftCloudRevisionRef.current;
        let raw = await getScopedPrefItem(STORAGE_KEYS.CREATE_TOPIC_DRAFT, accountKey);
        if (!active) return;
        if (latestDraftCloudRevisionRef.current !== revisionAtRead) {
          revisionAtRead = latestDraftCloudRevisionRef.current;
          raw = await getScopedPrefItem(STORAGE_KEYS.CREATE_TOPIC_DRAFT, accountKey);
          if (!active) return;
        }
        appliedDraftCloudRevisionRef.current = revisionAtRead;
        const parsed = parseStoredDraft(raw);
        if (parsed) {
          lastPersistedDraftRef.current = serializeDraft(
            parsed.title,
            parsed.content,
            parsed.node,
            parsed.images,
          );
          setTitle(parsed.title);
          setContent(parsed.content);
          setSelectedNode(initialNodeParam ?? parsed.node);
          setUploadedImages(draftUrlsToUploadedImages(parsed.images));
          resetHistory(parsed.content);
          setDraftBannerMode('restored');
        } else {
          lastPersistedDraftRef.current = '';
        }
      } catch {
        // Ignore malformed local draft
      } finally {
        if (active) {
          draftHydratedRef.current = true;
        }
      }
    })();

    return () => {
      active = false;
    };
  }, [accountKey, hasWebSession, initialNodeParam, resetHistory]);

  // Apply incoming iCloud draft updates if there are no unpersisted local edits
  useEffect(() => {
    if (
      !hasWebSession ||
      !draftHydratedRef.current ||
      skipDraftPersistRef.current ||
      submittingRef.current ||
      draftCloudRevision <= appliedDraftCloudRevisionRef.current
    ) {
      return;
    }

    let active = true;
    appliedDraftCloudRevisionRef.current = draftCloudRevision;

    (async () => {
      const raw = await getScopedPrefItem(STORAGE_KEYS.CREATE_TOPIC_DRAFT, accountKey);
      if (!active || skipDraftPersistRef.current || submittingRef.current) return;
      const parsed = parseStoredDraft(raw);
      const incomingCanonical = parsed
        ? serializeDraft(parsed.title, parsed.content, parsed.node, parsed.images)
        : '';
      if (incomingCanonical === lastPersistedDraftRef.current) return;

      const latest = latestStateRef.current;
      if (
        serializeDraft(
          latest.title,
          latest.content,
          latest.selectedNode,
          latest.uploadedImages.map((item) => item.url),
        ) !== lastPersistedDraftRef.current
      ) {
        return;
      }

      if (draftDebounceTimerRef.current) {
        clearTimeout(draftDebounceTimerRef.current);
        draftDebounceTimerRef.current = null;
      }
      lastPersistedDraftRef.current = incomingCanonical;
      if (parsed) {
        setTitle(parsed.title);
        setContent(parsed.content);
        setSelectedNode(initialNodeParam ?? parsed.node);
        setUploadedImages(draftUrlsToUploadedImages(parsed.images));
        resetHistory(parsed.content);
        setDraftBannerMode('synced');
      } else {
        setTitle('');
        setContent('');
        setSelectedNode(null);
        setUploadedImages([]);
        bodySelectionRef.current = { start: 0, end: 0 };
        resetHistory('');
        setDraftBannerMode(null);
      }
    })();

    return () => {
      active = false;
    };
  }, [accountKey, draftCloudRevision, hasWebSession, initialNodeParam, resetHistory]);

  // Debounced local auto-save of draft
  useEffect(() => {
    if (!hasWebSession || !draftHydratedRef.current || skipDraftPersistRef.current) return;
    const nextCanonical = serializeDraft(
      title,
      content,
      selectedNode,
      uploadedImages.map((item) => item.url),
    );
    if (nextCanonical === lastPersistedDraftRef.current) return;

    const timer = setTimeout(() => {
      draftDebounceTimerRef.current = null;
      if (skipDraftPersistRef.current) return;
      lastPersistedDraftRef.current = nextCanonical;
      void setScopedPrefItem(STORAGE_KEYS.CREATE_TOPIC_DRAFT, accountKey, nextCanonical);
    }, DRAFT_SAVE_DEBOUNCE_MS);
    draftDebounceTimerRef.current = timer;

    return () => {
      clearTimeout(timer);
      if (draftDebounceTimerRef.current === timer) {
        draftDebounceTimerRef.current = null;
      }
    };
  }, [accountKey, content, hasWebSession, selectedNode, title, uploadedImages]);

  const saveDraftNow = useCallback(async () => {
    if (draftDebounceTimerRef.current) {
      clearTimeout(draftDebounceTimerRef.current);
      draftDebounceTimerRef.current = null;
    }
    if (!hasWebSession || !draftHydratedRef.current || skipDraftPersistRef.current) return;
    const latest = latestStateRef.current;
    const nextCanonical = serializeDraft(
      latest.title,
      latest.content,
      latest.selectedNode,
      latest.uploadedImages.map((item) => item.url),
    );
    if (nextCanonical === lastPersistedDraftRef.current) return;
    lastPersistedDraftRef.current = nextCanonical;
    await setScopedPrefItem(STORAGE_KEYS.CREATE_TOPIC_DRAFT, accountKey, nextCanonical);
  }, [accountKey, hasWebSession]);

  const clearDraftNow = useCallback(async () => {
    if (draftDebounceTimerRef.current) {
      clearTimeout(draftDebounceTimerRef.current);
      draftDebounceTimerRef.current = null;
    }
    if (lastPersistedDraftRef.current === '') return;
    lastPersistedDraftRef.current = '';
    await setScopedPrefItem(STORAGE_KEYS.CREATE_TOPIC_DRAFT, accountKey, '');
  }, [accountKey]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') {
        void saveDraftNow();
      }
    });
    return () => {
      sub.remove();
      void saveDraftNow();
    };
  }, [saveDraftNow]);

  useEffect(() => {
    let active = true;

    (async () => {
      const raw = await getScopedPrefItem(STORAGE_KEYS.RECENT_PUBLISH_NODES, accountKey);
      if (!active) return;
      const loaded = parseRecentNodes(raw);
      setRecentNodes(loaded);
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

  const handleSelectNode = useCallback(
    (node: NodeOption) => {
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
      const prevContent = latestStateRef.current.content;
      const urls = latestStateRef.current.uploadedImages.map((item) => item.url);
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
    const state = historyRef.current;
    if (state.index <= 0) return;
    state.index -= 1;
    const prevText = state.entries[state.index] ?? '';
    lastTypedAtRef.current = 0;
    syncHistoryFlags();
    setContent(prevText);
    const cursor = prevText.length;
    bodySelectionRef.current = { start: cursor, end: cursor };
    requestAnimationFrame(() => {
      bodyInputRef.current?.setSelection(cursor, cursor);
    });
  }, [syncHistoryFlags]);

  const handleRedo = useCallback(() => {
    const state = historyRef.current;
    if (state.index >= state.entries.length - 1) return;
    state.index += 1;
    const nextText = state.entries[state.index] ?? '';
    lastTypedAtRef.current = 0;
    syncHistoryFlags();
    setContent(nextText);
    const cursor = nextText.length;
    bodySelectionRef.current = { start: cursor, end: cursor };
    requestAnimationFrame(() => {
      bodyInputRef.current?.setSelection(cursor, cursor);
    });
  }, [syncHistoryFlags]);

  const handleFormatAction = useCallback(
    (action: MarkdownFormatAction) => {
      const currentText = latestStateRef.current.content;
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
      const currentText = latestStateRef.current.content;
      const mutation = insertLink(currentText, bodySelectionRef.current, label, url);
      bodyInputRef.current?.focus();
      applyEditorMutation(mutation);
    },
    [applyEditorMutation],
  );

  const handleInsertBase64 = useCallback(
    (encoded: string) => {
      const currentText = latestStateRef.current.content;
      const mutation = insertAtSelection(currentText, bodySelectionRef.current, encoded);
      bodyInputRef.current?.focus();
      applyEditorMutation(mutation);
    },
    [applyEditorMutation],
  );

  const handleImageUploaded = useCallback((image: UploadedImageItem) => {
    setUploadedImages((prev) =>
      prev.some((item) => item.url === image.url) ? prev : [...prev, image],
    );
  }, []);

  const handleInsertUploadedImage = useCallback(
    (image: UploadedImageItem) => {
      const snippet = formatUploadedImageSnippet(image.url, 'markdown');
      const currentText = latestStateRef.current.content;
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

  const handleRemoveUploadedImage = useCallback(
    (id: string) => {
      const target = latestStateRef.current.uploadedImages.find((item) => item.id === id);
      if (target && latestStateRef.current.content.includes(target.url)) {
        const nextText = removeUploadedImageFromContent(latestStateRef.current.content, target.url);
        pushHistorySnapshot(nextText, false);
        setContent(nextText);
      }
      setUploadedImages((prev) => prev.filter((item) => item.id !== id));
    },
    [pushHistorySnapshot],
  );

  const inlineImageUrls = useMemo(
    () =>
      new Set(uploadedImages.filter((item) => content.includes(item.url)).map((item) => item.url)),
    [uploadedImages, content],
  );

  const allImagesInline =
    uploadedImages.length > 0 && uploadedImages.every((item) => inlineImageUrls.has(item.url));

  const previewContent = useMemo(
    () => composeContentWithAttachments(content, uploadedImages, 'markdown'),
    [content, uploadedImages],
  );

  const existingImageUrls = useMemo(() => uploadedImages.map((item) => item.url), [uploadedImages]);

  const { isUploading: isUploadingImage, pickAndUpload: pickAndUploadImage } = useImgurImageUpload({
    onUploaded: handleImageUploaded,
    existingUrls: existingImageUrls,
  });

  const handlePickAndUploadImage = useCallback(() => {
    void pickAndUploadImage();
  }, [pickAndUploadImage]);

  const filteredNodes = useMemo<NodeSummary[]>(() => {
    const q = nodeSearch.trim().toLowerCase();
    if (!q) return allNodes.slice(0, 60);
    return allNodes
      .filter((n) => n.title.toLowerCase().includes(q) || n.name.toLowerCase().includes(q))
      .slice(0, 60);
  }, [allNodes, nodeSearch]);

  const hasAnyInput = title.length > 0 || content.length > 0 || uploadedImages.length > 0;

  const hasUnsavedDraft =
    title.trim().length > 0 || content.trim().length > 0 || uploadedImages.length > 0;

  const canSubmit =
    hasWebSession && title.trim().length > 0 && Boolean(selectedNode?.name) && !isPublishing;

  const handleClearContent = useCallback(() => {
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setContent('');
    setUploadedImages([]);
    resetHistory('');
    bodySelectionRef.current = { start: 0, end: 0 };
  }, [resetHistory]);

  const handleClearAll = useCallback(() => {
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setTitle('');
    setContent('');
    setSelectedNode(null);
    setUploadedImages([]);
    setDraftBannerMode(null);
    resetHistory('');
    bodySelectionRef.current = { start: 0, end: 0 };
    void clearDraftNow();
  }, [clearDraftNow, resetHistory]);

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
              skipDraftPersistRef.current = true;
              router.back();
            });
          },
        },
        {
          text: '放弃草稿',
          style: 'destructive',
          onPress: () => {
            skipDraftPersistRef.current = true;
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
      const finalContent = composeContentWithAttachments(content, uploadedImages, 'markdown');
      const result = await createTopicMutation.mutateAsync({
        title: trimmedTitle,
        content: finalContent,
        nodeName: targetNode.name,
        syntax: 'markdown',
      });
      recordRecentNode(targetNode);
      skipDraftPersistRef.current = true;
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
          onPress: () => {
            setNodeSearch('');
            setNodePickerVisible(true);
          },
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
      canUndo={historyFlags.canUndo}
      canRedo={historyFlags.canRedo}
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
              setNodeSearch('');
              setNodePickerVisible(true);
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
                <Text
                  style={[typography.metadata, { color: colors.textTertiary }]}
                  numberOfLines={1}
                >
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
                onPress={handleOpenClearMenu}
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
                onPress={() => handleSwitchMode('edit')}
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
                onPress={() => handleSwitchMode('preview')}
                accessibilityRole="button"
                accessibilityState={{ selected: mode === 'preview' }}
                style={[
                  styles.segmentedBtn,
                  mode === 'preview' && [
                    styles.segmentedBtnActive,
                    { backgroundColor: colors.card },
                  ],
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
            <Pressable hitSlop={8} onPress={handleOpenClearMenu}>
              <Text style={[typography.metadata, { color: colors.brand, fontWeight: '600' }]}>
                清空
              </Text>
            </Pressable>
          </View>
        ) : null}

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
                    setNodeSearch('');
                    setNodePickerVisible(true);
                  }}
                  style={[styles.previewNodeBadge, { backgroundColor: `${colors.brand}12` }]}
                >
                  <Text
                    style={[typography.nodePill, { color: colors.brand }]}
                    allowFontScaling={false}
                  >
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
              <RichContent content={previewContent} />
            ) : (
              <Text style={[typography.body, { color: colors.textTertiary }]}>
                暂无正文内容，切换回「编辑」继续编写。
              </Text>
            )}
          </ScrollView>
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
              {!nodeSearch.trim() ? (
                recentNodes.length > 0 ? (
                  <View style={[styles.modalRecentSection, { borderBottomColor: colors.divider }]}>
                    <View style={styles.rowBetween}>
                      <Text style={[typography.sectionHeader, { color: colors.textSecondary }]}>
                        最近使用
                      </Text>
                      <Pressable hitSlop={8} onPress={handleClearRecentNodes}>
                        <Text style={[typography.metadata, { color: colors.textTertiary }]}>
                          清空
                        </Text>
                      </Pressable>
                    </View>
                    <View style={styles.modalRecentPills}>
                      {recentNodes.map((node) => {
                        const active = selectedNode?.name === node.name;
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
                ) : (
                  <View style={[styles.modalRecentSection, { borderBottomColor: colors.divider }]}>
                    <Text style={[typography.sectionHeader, { color: colors.textSecondary }]}>
                      常用节点
                    </Text>
                    <View style={styles.modalRecentPills}>
                      {QUICK_NODES.map((node) => {
                        const active = selectedNode?.name === node.name;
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
                )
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

        {isPublishing ? (
          <View
            accessibilityViewIsModal
            accessibilityLabel="正在发布主题"
            style={[
              StyleSheet.absoluteFill,
              styles.submittingOverlay,
              { backgroundColor: colors.isDark ? 'rgba(0, 0, 0, 0.36)' : 'rgba(0, 0, 0, 0.16)' },
            ]}
          >
            {useLiquidGlass ? (
              <GlassView
                glassEffectStyle="regular"
                colorScheme={colors.isDark ? 'dark' : 'light'}
                style={styles.submittingHudGlass}
              >
                <ActivityIndicator size="small" color={colors.textPrimary} />
                <Text
                  style={[typography.body, styles.submittingLabel, { color: colors.textPrimary }]}
                >
                  正在发布主题...
                </Text>
              </GlassView>
            ) : (
              <View
                style={[
                  styles.submittingHudCard,
                  { backgroundColor: colors.card, borderColor: colors.divider },
                ]}
              >
                <ActivityIndicator size="small" color={colors.brand} />
                <Text
                  style={[typography.body, styles.submittingLabel, { color: colors.textPrimary }]}
                >
                  正在发布主题...
                </Text>
              </View>
            )}
          </View>
        ) : null}
      </View>
    </SafeScreen>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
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
  submittingOverlay: {
    zIndex: 50,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xl,
  },
  submittingHudGlass: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.md,
    borderRadius: radius.pill,
    overflow: 'hidden',
  },
  submittingHudCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.md,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    shadowColor: '#000',
    shadowOpacity: 0.12,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 6,
  },
  submittingLabel: {
    fontWeight: '600',
  },
});
