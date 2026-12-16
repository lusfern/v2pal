import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from 'expo-haptics';
import React, { useCallback, useImperativeHandle, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { ENABLE_IMAGE_UPLOAD, type Reply } from '@/api';
import { Base64EncodeModal } from '@/components/Base64EncodeModal';
import { ReplyMentionModal } from '@/components/ReplyMentionModal';
import { UploadedImageStrip } from '@/components/UploadedImageStrip';
import {
  composeContentWithAttachments,
  type UploadedImageItem,
  useImgurImageUpload,
} from '@/hooks/useImgurImageUpload';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius } from '@/theme/tokens';
import {
  collectReplyMentionCandidates,
  extractMentionedUsernames,
  insertMentionIntoText,
} from '@/utils/replyMentions';

interface ReplyParentMeta {
  id: number;
  username: string;
  floor?: number;
  text: string;
}

interface ReplyDraft {
  text: string;
  parent: ReplyParentMeta | null;
  severalCount: number;
}

export type ReplyComposerIntent =
  { type: 'mention'; username: string } | { type: 'reply'; target: Reply };

export interface ReplyComposerHandle {
  apply: (intent: ReplyComposerIntent) => void;
  focus: () => void;
}

const EMPTY_DRAFT: ReplyDraft = { text: '', parent: null, severalCount: 0 };

function countReplyMentions(text: string): number {
  return new Set((text.match(/@[\w-]+/g) || []).map((at) => at.toLowerCase())).size;
}

function applyIntent(draft: ReplyDraft, intent: ReplyComposerIntent): ReplyDraft {
  if (intent.type === 'mention') {
    const mention = `@${intent.username} `;
    return draft.text.includes(mention) ? draft : { ...draft, text: `${draft.text}${mention}` };
  }

  const { target } = intent;
  const prefix = `@${target.member.username} `;
  const nextParent: ReplyParentMeta = {
    id: target.id,
    username: target.member.username,
    floor: target.floor,
    text: target.content
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^@[\w-]+\s+/, ''),
  };

  if (draft.text.length === 0) {
    return { text: prefix, parent: nextParent, severalCount: 0 };
  }
  if (draft.text !== prefix) {
    const text = `${draft.text}\n${prefix}`;
    if (!/^\s*(@[\w-]+\s*)+$/.test(draft.text)) {
      return { ...draft, text };
    }
    const several = countReplyMentions(text);
    return several > 1
      ? { text, parent: null, severalCount: several }
      : { text, parent: nextParent, severalCount: 0 };
  }
  if (draft.parent?.id === target.id) {
    return EMPTY_DRAFT;
  }
  return { ...draft, parent: nextParent, severalCount: 0 };
}

export interface ReplyComposerProps {
  ref?: React.Ref<ReplyComposerHandle>;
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
 * Mounted only while the composer is open; unmounting discards the draft.
 */
export function ReplyComposer({
  ref,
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
  const [draft, setDraft] = useState<ReplyDraft>(() =>
    initialIntent ? applyIntent(EMPTY_DRAFT, initialIntent) : EMPTY_DRAFT,
  );
  const [images, setImages] = useState<UploadedImageItem[]>([]);
  const [encodeModalOpen, setEncodeModalOpen] = useState(false);
  const [mentionModalOpen, setMentionModalOpen] = useState(false);
  const inputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const selectionRef = useRef<{ start: number; end: number } | null>(null);
  const pendingMentionFocusRef = useRef(false);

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

  const handleImageUploaded = useCallback((image: UploadedImageItem) => {
    setImages((prev) => (prev.some((item) => item.url === image.url) ? prev : [...prev, image]));
    setTimeout(() => inputRef.current?.focus(), 60);
  }, []);

  const handleRemoveImage = useCallback((id: string) => {
    setImages((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const existingImageUrls = useMemo(() => images.map((item) => item.url), [images]);
  const { isUploading: isUploadingImage, pickAndUpload: pickAndUploadImage } = useImgurImageUpload({
    onUploaded: handleImageUploaded,
    existingUrls: existingImageUrls,
  });

  const handleTextChange = (text: string) => {
    setDraft((prev) => {
      if (prev.severalCount > 1) {
        const several = countReplyMentions(text);
        return { ...prev, text, severalCount: several > 1 ? several : 0 };
      }
      return { ...prev, text };
    });
  };

  const handleSubmit = () => {
    if (isSubmitting) return;
    const payload = composeContentWithAttachments(draft.text, images, 'default').trim();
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

  const handleSelectMention = (username: string) => {
    setDraft((prev) => {
      const result = insertMentionIntoText(prev.text, username, selectionRef.current);
      if (!result.inserted) {
        return prev;
      }
      selectionRef.current = { start: result.cursor, end: result.cursor };
      if (prev.severalCount > 1) {
        const several = countReplyMentions(result.text);
        return { ...prev, text: result.text, severalCount: several > 1 ? several : 0 };
      }
      return { ...prev, text: result.text };
    });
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
      <TextInput
        ref={inputRef}
        autoFocus
        value={draft.text}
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
      <ReplyMentionModal
        visible={mentionModalOpen}
        candidates={mentionCandidates}
        mentionedUsernames={mentionedUsernames}
        hasMoreReplies={hasMoreReplies}
        isLoadingMoreReplies={isLoadingMoreReplies}
        onLoadMoreReplies={onLoadMoreReplies}
        onSelect={handleSelectMention}
        onClose={handleCloseMentionModal}
        onDismiss={handleMentionModalDismiss}
      />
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
