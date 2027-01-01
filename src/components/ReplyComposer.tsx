import MarkdownTextInput from '@expensify/react-native-live-markdown/src/MarkdownTextInput';
import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from '@/utils/haptics';
import React, {
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  type TextInputInstance,
  View,
} from 'react-native';

import { ENABLE_IMAGE_UPLOAD, type Reply } from '@/api';
import { Base64EncodeModal } from '@/components/Base64EncodeModal';
import { ReplyMentionModal } from '@/components/ReplyMentionModal';
import { UploadedImageStrip } from '@/components/UploadedImageStrip';
import { useComposerAttachments } from '@/hooks/useComposerAttachments';
import { useAppTheme } from '@/theme/ThemeProvider';
import { darkColors, lightColors, radius } from '@/theme/tokens';
import {
  EMPTY_REPLY_DRAFT,
  getReplyDraft,
  saveReplyDraft,
  type ReplyDraft,
  type ReplyDraftParentMeta,
} from '@/utils/replyDraftStore';
import {
  applyReplyInputEdit,
  collectReplyMentionCandidates,
  deletedReplyMention,
  extractMentionedUsernames,
  formatReplyMentionSpacing,
  insertMentionsIntoText,
  removeReplyMention,
  replyMentionRanges,
} from '@/utils/replyMentions';

export type ReplyComposerIntent =
  { type: 'mention'; username: string } | { type: 'reply'; target: Reply };

export interface ReplyComposerHandle {
  apply: (intent: ReplyComposerIntent) => void;
  focus: () => void;
}

function countReplyMentions(text: string): number {
  return new Set((text.match(/@[\w-]+/g) || []).map((at) => at.toLowerCase())).size;
}

function applyIntent(
  draft: ReplyDraft,
  intent: ReplyComposerIntent,
  options?: { allowToggleOff?: boolean },
): ReplyDraft {
  if (intent.type === 'mention') {
    const result = insertMentionsIntoText(draft.text, [intent.username]);
    return result.inserted
      ? { ...draft, text: result.text, usernames: [...draft.usernames, intent.username] }
      : draft;
  }

  const { target } = intent;
  const prefix = `@${target.member.username} `;
  const usernames = draft.usernames.includes(target.member.username)
    ? draft.usernames
    : [...draft.usernames, target.member.username];
  const nextParent: ReplyDraftParentMeta = {
    id: target.id,
    username: target.member.username,
    floor: target.floor,
    text: target.content
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^@[\w-]+\s+/, ''),
  };

  if (draft.text.length === 0) {
    return { ...draft, usernames, text: prefix, parent: nextParent, severalCount: 0 };
  }
  if (draft.text !== prefix) {
    const text = `${draft.text}\n${prefix}`;
    if (!/^\s*(@[\w-]+\s*)+$/.test(draft.text)) {
      return { ...draft, usernames, text };
    }
    const several = countReplyMentions(text);
    return several > 1
      ? { ...draft, usernames, text, parent: null, severalCount: several }
      : { ...draft, usernames, text, parent: nextParent, severalCount: 0 };
  }
  if (draft.parent?.id === target.id) {
    return options?.allowToggleOff === false ? draft : EMPTY_REPLY_DRAFT;
  }
  return { ...draft, usernames, parent: nextParent, severalCount: 0 };
}

export interface ReplyComposerProps {
  ref?: React.Ref<ReplyComposerHandle>;
  topicId: number;
  /** Applied once on mount (e.g. opening the composer via a reply button). */
  initialIntent?: ReplyComposerIntent | null;
  replies?: readonly Reply[];
  opUsername?: string;
  hasMoreReplies?: boolean;
  isLoadingMoreReplies?: boolean;
  onLoadMoreReplies?: () => void;
  isSubmitting: boolean;
  onClose: () => void;
  onSubmit: (payload: string, parentReplyId?: number) => void;
}

/**
 * Owns the reply draft so typing only re-renders the composer, not the whole topic page.
 * Mounted only while the composer is open; drafts are persisted per-topic in memory across
 * hide/reopen cycles and cleared only after a successful reply submission.
 */
export function ReplyComposer({
  ref,
  topicId,
  initialIntent,
  replies,
  opUsername,
  hasMoreReplies = false,
  isLoadingMoreReplies = false,
  onLoadMoreReplies,
  isSubmitting,
  onClose,
  onSubmit,
}: ReplyComposerProps) {
  const { colors } = useAppTheme();
  const [initialStored] = useState(() => getReplyDraft(topicId));
  const [draft, setDraft] = useState<ReplyDraft>(() => {
    const baseDraft = initialStored?.draft ?? EMPTY_REPLY_DRAFT;
    return initialIntent
      ? applyIntent(baseDraft, initialIntent, { allowToggleOff: false })
      : baseDraft;
  });
  const [encodeModalOpen, setEncodeModalOpen] = useState(false);
  const [mentionModalMounted, setMentionModalMounted] = useState(false);
  const [mentionModalOpen, setMentionModalOpen] = useState(false);
  const inputRef = useRef<TextInputInstance>(null);
  const selectionRef = useRef<{ start: number; end: number } | null>(null);
  const pendingMentionFocusRef = useRef(false);

  useEffect(() => {
    const rafId = requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
    return () => {
      cancelAnimationFrame(rafId);
    };
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      apply: (intent) => {
        selectionRef.current = null;
        setDraft((prev) => applyIntent(prev, intent));
        inputRef.current?.focus();
      },
      focus: () => inputRef.current?.focus(),
    }),
    [],
  );

  const {
    images,
    isUploading: isUploadingImage,
    pickAndUpload: pickAndUploadImage,
    removeImage: handleRemoveImage,
    composePayload,
  } = useComposerAttachments({
    initialImages: initialStored?.images,
    onAfterUpload: () => {
      setTimeout(() => inputRef.current?.focus(), 60);
    },
  });

  useEffect(() => {
    saveReplyDraft(topicId, { draft, images });
  }, [topicId, draft, images]);

  const { usernames } = draft;
  const parseMentions = useMemo(() => {
    return (text: string) => {
      'worklet';
      return replyMentionRanges(text, usernames);
    };
  }, [usernames]);
  const mentionStyle = useMemo(
    () => ({
      mentionUser: {
        color: colors.isDark ? darkColors.link : lightColors.link,
        backgroundColor: 'transparent',
        borderRadius: 0,
      },
    }),
    [colors.isDark],
  );
  const ranges = useMemo(() => parseMentions(draft.text), [draft.text, parseMentions]);
  const displayText = useMemo(
    () => formatReplyMentionSpacing(draft.text, ranges),
    [draft.text, ranges],
  );

  const updateText = (text: string, added: readonly string[] = []) => {
    setDraft((prev) => {
      const names = added.length ? [...prev.usernames, ...added] : prev.usernames;
      const present = names.length ? extractMentionedUsernames(text) : null;
      const remaining = present ? names.filter((name) => present.has(name.toLowerCase())) : names;
      const several = prev.severalCount > 1 ? countReplyMentions(text) : 0;
      return {
        ...prev,
        text,
        usernames: remaining.length === names.length ? names : remaining,
        severalCount: several > 1 ? several : 0,
      };
    });
  };

  const placeCursor = (cursor: number) => {
    selectionRef.current = { start: cursor, end: cursor };
    requestAnimationFrame(() => inputRef.current?.setSelection(cursor, cursor));
  };

  const handleTextChange = (value: string) => {
    const text = applyReplyInputEdit(draft.text, displayText, value);
    const deleted = deletedReplyMention(draft.text, text, ranges);
    if (deleted) {
      const result = removeReplyMention(draft.text, deleted);
      updateText(result.text);
      placeCursor(result.cursor);
      return;
    }
    updateText(text);
  };

  const handleSubmit = () => {
    if (isSubmitting) return;
    const payload = composePayload(draft.text, 'default').trim();
    if (!payload) return;
    onSubmit(payload, draft.parent?.id);
  };

  const mentionCandidates = useMemo(
    () => (mentionModalOpen ? collectReplyMentionCandidates(replies ?? [], { opUsername }) : []),
    [mentionModalOpen, opUsername, replies],
  );
  const mentionedUsernames = useMemo(
    () => (mentionModalOpen ? extractMentionedUsernames(draft.text) : new Set<string>()),
    [draft.text, mentionModalOpen],
  );

  const handleConfirmMentions = (usernames: readonly string[]) => {
    const result = insertMentionsIntoText(draft.text, usernames, selectionRef.current);
    if (result.inserted) {
      updateText(result.text, usernames);
      placeCursor(result.cursor);
    }
    pendingMentionFocusRef.current = true;
    setMentionModalOpen(false);
    if (Platform.OS !== 'ios') {
      pendingMentionFocusRef.current = false;
      setTimeout(() => inputRef.current?.focus(), 60);
    }
  };

  const handleCloseMentionModal = useCallback(() => {
    pendingMentionFocusRef.current = false;
    setMentionModalOpen(false);
  }, []);

  const handleMentionModalDismiss = useCallback(() => {
    if (!pendingMentionFocusRef.current) return;
    pendingMentionFocusRef.current = false;
    inputRef.current?.focus();
  }, []);

  const hasPayload = Boolean(draft.text.trim() || images.length > 0);
  const toolNeutralBg = colors.isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(0, 0, 0, 0.05)';
  const { parent, severalCount } = draft;

  return (
    <>
      {parent ? (
        <View style={[styles.replyParentBar, { backgroundColor: `${colors.brand}14` }]}>
          <Ionicons name="return-down-forward-outline" size={14} color={colors.brand} />
          <Text
            style={[styles.replyParentBarText, { color: colors.textSecondary }]}
            numberOfLines={1}
          >
            <Text style={{ color: colors.textPrimary, fontWeight: '600' }}>@{parent.username}</Text>
            {parent.floor ? ` #${parent.floor}` : ''}
            {parent.text ? ` · ${parent.text}` : ''}
          </Text>
          <Pressable
            hitSlop={8}
            onPress={() => {
              void Haptics.selectionAsync();
              setDraft((prev) => ({ ...prev, parent: null }));
            }}
            accessibilityRole="button"
            accessibilityLabel="取消回复指定楼层"
            style={({ pressed }) => [styles.replyParentCancelBtn, pressed && { opacity: 0.65 }]}
          >
            <Ionicons name="close" size={15} color={colors.textSecondary} />
          </Pressable>
        </View>
      ) : severalCount > 1 ? (
        <View style={[styles.replyParentBar, { backgroundColor: `${colors.brand}10` }]}>
          <Ionicons name="people-outline" size={14} color={colors.brand} />
          <Text
            style={[styles.replyParentBarText, { color: colors.textSecondary }]}
            numberOfLines={1}
          >
            正在回复 {severalCount} 位用户（将作为主题回复发表）
          </Text>
        </View>
      ) : null}
      {images.length > 0 ? (
        <View style={styles.attachmentWrap}>
          <UploadedImageStrip images={images} onRemove={handleRemoveImage} compact />
        </View>
      ) : null}
      <MarkdownTextInput
        parser={parseMentions}
        markdownStyle={mentionStyle}
        ref={inputRef}
        value={displayText}
        onChangeText={handleTextChange}
        onSelectionChange={(e) => {
          selectionRef.current = e.nativeEvent.selection;
        }}
        placeholder="添加回复..."
        placeholderTextColor={colors.textTertiary}
        multiline
        maxLength={2000}
        style={[styles.input, { color: colors.textPrimary }]}
      />
      <View style={styles.toolbar}>
        <View style={styles.toolbarLeft}>
          <Pressable
            hitSlop={6}
            onPress={onClose}
            accessibilityRole="button"
            accessibilityLabel="关闭回复框"
            style={({ pressed }) => [
              styles.toolBtn,
              {
                backgroundColor: toolNeutralBg,
                opacity: pressed ? 0.65 : 1,
              },
            ]}
          >
            <Ionicons name="close" size={18} color={colors.textSecondary} />
          </Pressable>

          {ENABLE_IMAGE_UPLOAD ? (
            <Pressable
              hitSlop={6}
              disabled={isUploadingImage}
              onPress={() => void pickAndUploadImage()}
              accessibilityRole="button"
              accessibilityLabel="上传图片"
              style={({ pressed }) => [
                styles.toolBtn,
                {
                  backgroundColor: `${colors.brand}16`,
                  opacity: isUploadingImage ? 0.6 : pressed ? 0.7 : 1,
                },
              ]}
            >
              {isUploadingImage ? (
                <ActivityIndicator size="small" color={colors.brand} />
              ) : (
                <Ionicons name="image-outline" size={18} color={colors.brand} />
              )}
            </Pressable>
          ) : null}

          <Pressable
            hitSlop={6}
            onPress={() => {
              void Haptics.selectionAsync();
              pendingMentionFocusRef.current = false;
              setMentionModalMounted(true);
              setMentionModalOpen(true);
            }}
            accessibilityRole="button"
            accessibilityLabel="提及回复用户"
            style={({ pressed }) => [
              styles.toolBtn,
              {
                backgroundColor: `${colors.brand}16`,
                opacity: pressed ? 0.7 : 1,
              },
            ]}
          >
            <Ionicons name="at-outline" size={18} color={colors.brand} />
          </Pressable>

          <Pressable
            hitSlop={6}
            onPress={() => {
              void Haptics.selectionAsync();
              setEncodeModalOpen(true);
            }}
            accessibilityRole="button"
            accessibilityLabel="Base64 编码插入"
            style={({ pressed }) => [
              styles.toolBtn,
              {
                backgroundColor: `${colors.brand}16`,
                opacity: pressed ? 0.7 : 1,
              },
            ]}
          >
            <Ionicons name="lock-closed-outline" size={18} color={colors.brand} />
          </Pressable>
        </View>

        <Pressable
          onPress={handleSubmit}
          disabled={!hasPayload || isSubmitting}
          accessibilityRole="button"
          accessibilityLabel="发送回复"
          style={({ pressed }) => [
            styles.toolBtn,
            {
              backgroundColor:
                hasPayload && !isSubmitting
                  ? pressed
                    ? colors.brandPressed
                    : colors.brand
                  : toolNeutralBg,
            },
          ]}
        >
          {isSubmitting ? (
            <ActivityIndicator size="small" color={colors.brand} />
          ) : (
            <Ionicons
              name="arrow-up"
              size={18}
              color={hasPayload ? '#FFFFFF' : colors.textTertiary}
            />
          )}
        </Pressable>
      </View>
      {encodeModalOpen ? (
        <Base64EncodeModal
          visible={encodeModalOpen}
          onClose={() => setEncodeModalOpen(false)}
          onConfirm={(encoded) => {
            setDraft((prev) => ({
              ...prev,
              text:
                prev.text && !/\s$/.test(prev.text)
                  ? `${prev.text} ${encoded}`
                  : `${prev.text}${encoded}`,
            }));
            setTimeout(() => inputRef.current?.focus(), 60);
          }}
        />
      ) : null}
      {mentionModalMounted ? (
        <ReplyMentionModal
          visible={mentionModalOpen}
          candidates={mentionCandidates}
          mentionedUsernames={mentionedUsernames}
          hasMoreReplies={hasMoreReplies}
          isLoadingMoreReplies={isLoadingMoreReplies}
          onLoadMoreReplies={onLoadMoreReplies}
          onConfirm={handleConfirmMentions}
          onClose={handleCloseMentionModal}
          onDismiss={handleMentionModalDismiss}
        />
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  attachmentWrap: {
    paddingHorizontal: 2,
  },
  replyParentBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radius.md,
  },
  replyParentBarText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 16,
  },
  replyParentCancelBtn: {
    padding: 2,
  },
  input: {
    width: '100%',
    minHeight: 38,
    maxHeight: 128,
    paddingHorizontal: 6,
    paddingTop: 4,
    paddingBottom: 4,
    fontSize: 15,
    lineHeight: 21,
    textAlignVertical: 'top',
  },
  toolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 2,
  },
  toolbarLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  toolBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
