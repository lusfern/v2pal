export interface ReplyDraftParentMeta {
  id: number;
  username: string;
  floor?: number;
  text: string;
}

export interface ReplyDraftImage {
  id: string;
  url: string;
  previewUri: string;
}

export interface ReplyDraft {
  text: string;
  parent: ReplyDraftParentMeta | null;
  severalCount: number;
  usernames: readonly string[];
}

export interface StoredReplyDraft {
  draft: ReplyDraft;
  images: readonly ReplyDraftImage[];
}

export const EMPTY_REPLY_DRAFT: ReplyDraft = {
  text: '',
  parent: null,
  severalCount: 0,
  usernames: [],
};

export const MAX_STORED_REPLY_DRAFTS = 50;

const draftsByTopicId = new Map<number, StoredReplyDraft>();

export function hasReplyDraftContent(entry: StoredReplyDraft | null | undefined): boolean {
  if (!entry) return false;
  return (
    entry.draft.text.trim().length > 0 ||
    entry.draft.parent !== null ||
    entry.images.length > 0
  );
}

export function getReplyDraft(topicId: number): StoredReplyDraft | null {
  if (topicId <= 0) return null;
  const entry = draftsByTopicId.get(topicId);
  if (!entry || !hasReplyDraftContent(entry)) return null;
  return {
    draft: {
      ...entry.draft,
      parent: entry.draft.parent ? { ...entry.draft.parent } : null,
      usernames: [...entry.draft.usernames],
    },
    images: entry.images.map((item) => ({ ...item })),
  };
}

export function hasReplyDraft(topicId: number): boolean {
  return topicId > 0 && hasReplyDraftContent(draftsByTopicId.get(topicId));
}

export function saveReplyDraft(topicId: number, entry: StoredReplyDraft): void {
  if (topicId <= 0) return;
  if (!hasReplyDraftContent(entry)) {
    draftsByTopicId.delete(topicId);
    return;
  }

  draftsByTopicId.delete(topicId);
  draftsByTopicId.set(topicId, {
    draft: {
      ...entry.draft,
      parent: entry.draft.parent ? { ...entry.draft.parent } : null,
      usernames: [...entry.draft.usernames],
    },
    images: entry.images.map((item) => ({ ...item })),
  });

  while (draftsByTopicId.size > MAX_STORED_REPLY_DRAFTS) {
    const oldestKey = draftsByTopicId.keys().next().value;
    if (oldestKey === undefined) break;
    draftsByTopicId.delete(oldestKey);
  }
}

export function clearReplyDraft(topicId: number): void {
  draftsByTopicId.delete(topicId);
}

export function clearAllReplyDrafts(): void {
  draftsByTopicId.clear();
}
