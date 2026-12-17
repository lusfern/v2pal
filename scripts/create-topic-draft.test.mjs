import test from 'node:test';
import assert from 'node:assert/strict';

import {
  draftUrlsToUploadedImages,
  MAX_RECENT_NODES,
  normalizeDraftNode,
  parseRecentNodes,
  parseStoredDraft,
  sanitizeDraftImageUrls,
  serializeDraft,
} from '../src/components/createTopic/draftUtils.ts';

test('parseRecentNodes handles empty, invalid, deduplication, fallback title, and max cap', () => {
  assert.deepEqual(parseRecentNodes(null), []);
  assert.deepEqual(parseRecentNodes('not json'), []);
  assert.deepEqual(parseRecentNodes('{}'), []);

  const raw = JSON.stringify([
    null,
    { name: '  ' },
    { name: 'programmer', title: '程序员' },
    { name: 'PROGRAMMER', title: 'Duplicate' },
    { name: 'apple', title: '' },
  ]);
  assert.deepEqual(parseRecentNodes(raw), [
    { name: 'programmer', title: '程序员' },
    { name: 'apple', title: 'apple' },
  ]);

  const overLimit = Array.from({ length: MAX_RECENT_NODES + 5 }, (_, idx) => ({
    name: `node-${idx}`,
    title: `Node ${idx}`,
  }));
  assert.equal(parseRecentNodes(JSON.stringify(overLimit)).length, MAX_RECENT_NODES);
});

test('normalizeDraftNode trims fields and falls back to node name', () => {
  assert.equal(normalizeDraftNode(null), null);
  assert.equal(normalizeDraftNode({ name: '   ' }), null);
  assert.deepEqual(normalizeDraftNode({ name: ' qna ', title: '  ' }), {
    name: 'qna',
    title: 'qna',
  });
  assert.deepEqual(normalizeDraftNode({ name: 'create', title: ' 分享创造 ' }), {
    name: 'create',
    title: '分享创造',
  });
});

test('sanitizeDraftImageUrls filters non-http URLs and deduplicates while preserving order', () => {
  const input = [
    123,
    '  ',
    'file:///local.png',
    'https://i.imgur.com/a.png',
    ' https://i.imgur.com/a.png ',
    'http://i.imgur.com/b.jpg',
  ];
  const clean = sanitizeDraftImageUrls(input);
  assert.deepEqual(clean, ['https://i.imgur.com/a.png', 'http://i.imgur.com/b.jpg']);

  assert.deepEqual(draftUrlsToUploadedImages(clean), [
    {
      id: 'draft_img_0_https://i.imgur.com/a.png',
      url: 'https://i.imgur.com/a.png',
      previewUri: 'https://i.imgur.com/a.png',
    },
    {
      id: 'draft_img_1_http://i.imgur.com/b.jpg',
      url: 'http://i.imgur.com/b.jpg',
      previewUri: 'http://i.imgur.com/b.jpg',
    },
  ]);
});

test('serializeDraft and parseStoredDraft ignore empty/node-only drafts and round-trip valid drafts', () => {
  assert.equal(serializeDraft('  ', '\n ', { name: 'qna', title: '问与答' }, []), '');
  assert.equal(parseStoredDraft(null), null);
  assert.equal(parseStoredDraft('bad json'), null);
  assert.equal(
    parseStoredDraft(JSON.stringify({ title: '  ', content: '', node: { name: 'qna' } })),
    null,
  );

  const imageOnlyJson = serializeDraft('', '', null, ['https://i.imgur.com/only.png']);
  assert.deepEqual(parseStoredDraft(imageOnlyJson), {
    title: '',
    content: '',
    node: null,
    images: ['https://i.imgur.com/only.png'],
  });

  const fullJson = serializeDraft(
    'Hello V2EX',
    'Body markdown',
    { name: 'share', title: '分享发现' },
    ['https://i.imgur.com/1.png', 'ftp://invalid.example/2.png'],
  );
  assert.deepEqual(parseStoredDraft(fullJson), {
    title: 'Hello V2EX',
    content: 'Body markdown',
    node: { name: 'share', title: '分享发现' },
    images: ['https://i.imgur.com/1.png'],
  });
});
