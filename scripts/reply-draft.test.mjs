import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

import {
  clearAllReplyDrafts,
  clearReplyDraft,
  EMPTY_REPLY_DRAFT,
  getReplyDraft,
  hasReplyDraft,
  hasReplyDraftContent,
  MAX_STORED_REPLY_DRAFTS,
  saveReplyDraft,
} from '../src/utils/replyDraftStore.ts';

test('replyDraftStore preserves text, parent, mentions, and images across hide/reopen for a topic', () => {
  clearAllReplyDrafts();

  saveReplyDraft(1001, {
    draft: {
      text: '@alice 这是一段很长的回复内容',
      parent: {
        id: 55,
        username: 'alice',
        floor: 3,
        text: '原楼层内容',
      },
      severalCount: 0,
      usernames: ['alice'],
    },
    images: [
      {
        id: 'img-1',
        url: 'https://i.imgur.com/example.png',
        previewUri: 'file:///tmp/example.png',
      },
    ],
  });

  assert.equal(hasReplyDraft(1001), true);
  assert.equal(hasReplyDraft(1002), false);

  const restored = getReplyDraft(1001);
  assert.ok(restored);
  assert.equal(restored.draft.text, '@alice 这是一段很长的回复内容');
  assert.equal(restored.draft.parent?.id, 55);
  assert.deepEqual(restored.draft.usernames, ['alice']);
  assert.equal(restored.images.length, 1);
  assert.equal(restored.images[0]?.url, 'https://i.imgur.com/example.png');

  // Mutating the restored object must not corrupt the stored draft.
  restored.draft.text = 'mutated';
  const restoredAgain = getReplyDraft(1001);
  assert.equal(restoredAgain?.draft.text, '@alice 这是一段很长的回复内容');

  clearReplyDraft(1001);
  assert.equal(hasReplyDraft(1001), false);
  assert.equal(getReplyDraft(1001), null);
});

test('replyDraftStore deletes empty or whitespace-only drafts while keeping image-only or parent-only drafts', () => {
  clearAllReplyDrafts();

  assert.equal(hasReplyDraftContent(null), false);
  assert.equal(hasReplyDraftContent({ draft: EMPTY_REPLY_DRAFT, images: [] }), false);

  saveReplyDraft(2001, {
    draft: { ...EMPTY_REPLY_DRAFT, text: '   \n\t  ' },
    images: [],
  });
  assert.equal(hasReplyDraft(2001), false);

  saveReplyDraft(2001, {
    draft: EMPTY_REPLY_DRAFT,
    images: [{ id: 'img-2', url: 'https://i.imgur.com/only.png', previewUri: 'https://i.imgur.com/only.png' }],
  });
  assert.equal(hasReplyDraft(2001), true);

  // Clearing text and images removes the draft automatically.
  saveReplyDraft(2001, { draft: EMPTY_REPLY_DRAFT, images: [] });
  assert.equal(hasReplyDraft(2001), false);
  assert.equal(getReplyDraft(2001), null);

  // Invalid topic IDs are ignored.
  saveReplyDraft(0, { draft: { ...EMPTY_REPLY_DRAFT, text: 'ignored' }, images: [] });
  assert.equal(getReplyDraft(0), null);
});

test('replyDraftStore evicts oldest topic drafts beyond MAX_STORED_REPLY_DRAFTS (LRU)', () => {
  clearAllReplyDrafts();

  for (let i = 1; i <= MAX_STORED_REPLY_DRAFTS + 3; i += 1) {
    saveReplyDraft(i, {
      draft: { ...EMPTY_REPLY_DRAFT, text: `draft-${i}` },
      images: [],
    });
  }

  assert.equal(hasReplyDraft(1), false);
  assert.equal(hasReplyDraft(2), false);
  assert.equal(hasReplyDraft(3), false);
  assert.equal(hasReplyDraft(4), true);
  assert.equal(getReplyDraft(MAX_STORED_REPLY_DRAFTS + 3)?.draft.text, `draft-${MAX_STORED_REPLY_DRAFTS + 3}`);

  clearAllReplyDrafts();
});

test('ReplyComposer, TopicBottomBar, and TopicDetailContent wire draft persistence and clear-on-submit only', () => {
  const composerSource = fs.readFileSync(
    new URL('../src/components/ReplyComposer.tsx', import.meta.url),
    'utf8',
  );
  const bottomBarSource = fs.readFileSync(
    new URL('../src/components/topicDetail/TopicBottomBar.tsx', import.meta.url),
    'utf8',
  );
  const detailSource = fs.readFileSync(
    new URL('../src/components/TopicDetailContent.tsx', import.meta.url),
    'utf8',
  );

  assert.ok(
    composerSource.includes('getReplyDraft(topicId)') &&
      composerSource.includes('saveReplyDraft(topicId, { draft, images })') &&
      composerSource.includes('initialImages: initialStored?.images'),
    'ReplyComposer should hydrate from and sync to replyDraftStore including uploaded images',
  );
  assert.ok(
    composerSource.includes('allowToggleOff: false'),
    'Reopening composer with the same reply target should not wipe the draft to empty',
  );
  assert.ok(
    bottomBarSource.includes('clearReplyDraft(topicId)') &&
      bottomBarSource.includes('hasReplyDraft(topicId)') &&
      bottomBarSource.includes('options?.clearDraft'),
    'TopicBottomBar should preserve drafts on hide and only clear when clearDraft is true',
  );
  assert.ok(
    detailSource.includes('bottomBarRef.current?.close({ clearDraft: true })'),
    'TopicDetailContent should clear the reply draft only after successful reply submission',
  );
});
