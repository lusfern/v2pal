// Run with node --test scripts/imgur-preview-fallback.test.mjs (Node 24).
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  clearImgurPreviewFallbackCache,
  getImgurPreviewCandidates,
  getImgurPreviewUri,
  IMGUR_EMOJI_IDS,
  IMGUR_PREVIEW_CIRCUIT_COOLDOWN_MS,
  IMGUR_PREVIEW_CIRCUIT_THRESHOLD,
  isImgurEmojiUri,
  isImgurPreviewBypassed,
  isImgurPreviewUri,
  isPreviewUriKnownFailed,
  MAX_FAILED_PREVIEW_ENTRIES,
  recordDetectedImgurEmojiUri,
  recordPreviewFallbackSuccess,
  recordPreviewLoadSuccess,
  resolvePreviewImageCandidates,
} from '../src/utils/imgurPreview.ts';

test('resolvePreviewImageCandidates deduplicates, filters empty strings, and preserves sole original URL', () => {
  clearImgurPreviewFallbackCache();

  assert.deepEqual(
    resolvePreviewImageCandidates([
      '',
      '  ',
      null,
      undefined,
      ' https://example.com/a.png ',
      'https://example.com/a.png',
    ]),
    ['https://example.com/a.png'],
  );

  // Even when a thumbnail URL is known failed and circuit breaker is open, keep it if it is the sole/original URL
  const now = 10_000;
  for (let i = 0; i < IMGUR_PREVIEW_CIRCUIT_THRESHOLD; i += 1) {
    recordPreviewFallbackSuccess(
      `https://i.imgur.com/img000${i}h.png`,
      `https://i.imgur.com/img000${i}.png`,
      now,
    );
  }
  assert.equal(isImgurPreviewBypassed(now + 1), true);

  const soleThumbnail = 'https://i.imgur.com/img0000h.png';
  assert.deepEqual(resolvePreviewImageCandidates([soleThumbnail], now + 1), [soleThumbnail]);
  assert.deepEqual(resolvePreviewImageCandidates([soleThumbnail, soleThumbnail], now + 1), [
    soleThumbnail,
  ]);
});

test('getImgurPreviewCandidates returns expected chains for topic (h) and gallery (l + local)', () => {
  clearImgurPreviewFallbackCache();
  const original = 'https://i.imgur.com/AbC1234.png?foo=1';
  const expectedH = 'https://i.imgur.com/AbC1234_d.webp?maxwidth=1024&fidelity=grand';
  const expectedL = 'https://i.imgur.com/AbC1234_d.webp?maxwidth=640&fidelity=grand';
  const expectedS = 'https://i.imgur.com/AbC1234_d.webp?maxwidth=160&fidelity=medium';

  assert.deepEqual(getImgurPreviewCandidates(original), [expectedH, original]);
  assert.deepEqual(getImgurPreviewCandidates(original, 's'), [expectedS, original]);

  // Without local preview (or when localPreviewUri === originalUri), do not put original ahead of thumbnail
  assert.deepEqual(getImgurPreviewCandidates(original, 'l'), [expectedL, original]);
  assert.deepEqual(getImgurPreviewCandidates(original, 'l', original), [expectedL, original]);

  // With distinct local file preview, chain is local -> l -> original
  assert.deepEqual(getImgurPreviewCandidates(original, 'l', 'file:///tmp/photo.jpg'), [
    'file:///tmp/photo.jpg',
    expectedL,
    original,
  ]);

  // Non-Imgur URLs deduplicate to just [original]
  assert.deepEqual(getImgurPreviewCandidates('https://example.com/a.png'), [
    'https://example.com/a.png',
  ]);
});

test('single thumbnail failure skips only that preview URI without affecting other images', () => {
  clearImgurPreviewFallbackCache();
  const originalA = 'https://i.imgur.com/aaa1111.png';
  const thumbA = getImgurPreviewUri(originalA);
  const originalB = 'https://i.imgur.com/bbb2222.png';
  const thumbB = getImgurPreviewUri(originalB);

  recordPreviewFallbackSuccess(thumbA, originalA, 1000);

  assert.equal(isPreviewUriKnownFailed(thumbA), true);
  assert.equal(isImgurPreviewBypassed(1000), false);
  assert.deepEqual(getImgurPreviewCandidates(originalA, 'h', undefined, 1000), [originalA]);
  assert.deepEqual(getImgurPreviewCandidates(originalB, 'h', undefined, 1000), [thumbB, originalB]);
});

test('local file preview failure skips dead local file, falls back to l thumbnail, and does not trip Imgur circuit breaker', () => {
  clearImgurPreviewFallbackCache();
  const original = 'https://i.imgur.com/local01.png';
  const thumbL = getImgurPreviewUri(original, 'l');

  for (let i = 0; i < IMGUR_PREVIEW_CIRCUIT_THRESHOLD + 2; i += 1) {
    recordPreviewFallbackSuccess(`file:///tmp/missing-${i}.jpg`, thumbL, 2000);
  }

  assert.equal(isPreviewUriKnownFailed('file:///tmp/missing-0.jpg'), true);
  assert.equal(isImgurPreviewBypassed(2000), false);
  assert.deepEqual(getImgurPreviewCandidates(original, 'l', 'file:///tmp/missing-0.jpg', 2000), [
    thumbL,
    original,
  ]);
});

test('duplicate failures of the same thumbnail URI do not triple-count toward circuit breaker', () => {
  clearImgurPreviewFallbackCache();
  const original = 'https://i.imgur.com/same001.png';
  const thumb = getImgurPreviewUri(original);

  for (let i = 0; i < 5; i += 1) {
    recordPreviewFallbackSuccess(thumb, original, 3000 + i);
  }

  assert.equal(isImgurPreviewBypassed(3010), false);
  assert.deepEqual(
    getImgurPreviewCandidates('https://i.imgur.com/other01.png', 'h', undefined, 3010),
    [
      'https://i.imgur.com/other01_d.webp?maxwidth=1024&fidelity=grand',
      'https://i.imgur.com/other01.png',
    ],
  );
});

test('3 distinct Imgur thumbnail failures trip circuit breaker, bypass other thumbnails, and recover on success or cooldown', () => {
  clearImgurPreviewFallbackCache();
  const t0 = 50_000;

  for (let i = 0; i < IMGUR_PREVIEW_CIRCUIT_THRESHOLD; i += 1) {
    recordPreviewFallbackSuccess(
      `https://i.imgur.com/fail00${i}_d.webp?maxwidth=1024&fidelity=grand`,
      `https://i.imgur.com/fail00${i}.png`,
      t0,
    );
  }

  assert.equal(isImgurPreviewBypassed(t0 + 1000), true);
  assert.deepEqual(
    getImgurPreviewCandidates('https://i.imgur.com/fresh01.png', 'h', undefined, t0 + 1000),
    ['https://i.imgur.com/fresh01.png'],
  );
  // Gallery with local file still keeps local file and skips thumbnail while bypassed
  assert.deepEqual(
    getImgurPreviewCandidates(
      'https://i.imgur.com/fresh02.png',
      'l',
      'file:///tmp/fresh02.jpg',
      t0 + 1000,
    ),
    ['file:///tmp/fresh02.jpg', 'https://i.imgur.com/fresh02.png'],
  );

  // Cooldown expires automatically
  const afterCooldown = t0 + IMGUR_PREVIEW_CIRCUIT_COOLDOWN_MS;
  assert.equal(isImgurPreviewBypassed(afterCooldown), false);
  assert.deepEqual(
    getImgurPreviewCandidates('https://i.imgur.com/fresh01.png', 'h', undefined, afterCooldown),
    [
      'https://i.imgur.com/fresh01_d.webp?maxwidth=1024&fidelity=grand',
      'https://i.imgur.com/fresh01.png',
    ],
  );

  // Trip again, then confirm loading a 7-char original ID ending in `l` does NOT reset circuit breaker
  for (let i = 0; i < IMGUR_PREVIEW_CIRCUIT_THRESHOLD; i += 1) {
    recordPreviewFallbackSuccess(
      `https://i.imgur.com/trip00${i}_d.webp?maxwidth=640&fidelity=grand`,
      `https://i.imgur.com/trip00${i}.png`,
      afterCooldown + 10,
    );
  }
  assert.equal(isImgurPreviewBypassed(afterCooldown + 20), true);
  recordPreviewLoadSuccess('https://i.imgur.com/AbC123l.png');
  assert.equal(isImgurPreviewBypassed(afterCooldown + 20), true);

  // Recover immediately on an actual Imgur thumbnail load success
  const recoveredPreview = 'https://i.imgur.com/trip000_d.webp?maxwidth=640&fidelity=grand';
  recordPreviewLoadSuccess(recoveredPreview);
  assert.equal(isImgurPreviewBypassed(afterCooldown + 20), false);
  assert.equal(isPreviewUriKnownFailed(recoveredPreview), false);
});

test('isImgurPreviewUri matches dynamic _d.webp and legacy 5+1/7+1 thumbnails without matching originals', () => {
  assert.equal(
    isImgurPreviewUri('https://i.imgur.com/Tn5AT47_d.webp?maxwidth=1024&fidelity=grand'),
    true,
  );
  assert.equal(
    isImgurPreviewUri('https://i.imgur.com/Tn5AT47_d.webp?maxwidth=640&fidelity=grand'),
    true,
  );
  assert.equal(
    isImgurPreviewUri('https://i.imgur.com/Tn5AT47_d.webp?maxwidth=160&fidelity=medium'),
    true,
  );
  assert.equal(isImgurPreviewUri('https://i.imgur.com/AbC1234h.jpg'), true);
  assert.equal(isImgurPreviewUri('https://i.imgur.com/AbC1234l.png'), true);
  assert.equal(isImgurPreviewUri('https://i.imgur.com/aB12Zh.jpg'), true);
  // Original 7-char IDs ending in l/h or uppercase H/L must not be misidentified as thumbnails
  assert.equal(isImgurPreviewUri('https://i.imgur.com/AbC123l.png'), false);
  assert.equal(isImgurPreviewUri('https://i.imgur.com/AbC1234H.jpg'), false);
  assert.equal(isImgurPreviewUri('https://i.imgur.com/AbC1234.png'), false);
  assert.equal(isImgurPreviewUri('file:///tmp/AbC1234.png'), false);
});

test('failedPreviewUris enforces bounded LRU eviction and clearImgurPreviewFallbackCache resets state', () => {
  clearImgurPreviewFallbackCache();

  for (let i = 0; i < MAX_FAILED_PREVIEW_ENTRIES; i += 1) {
    recordPreviewFallbackSuccess(
      `file:///tmp/img-${i}.jpg`,
      `https://example.com/img-${i}.jpg`,
      100,
    );
  }
  assert.equal(isPreviewUriKnownFailed('file:///tmp/img-0.jpg'), true);

  // Touch oldest so img-1 becomes oldest, then insert one more
  recordPreviewFallbackSuccess('file:///tmp/img-0.jpg', 'https://example.com/img-0.jpg', 100);
  recordPreviewFallbackSuccess('file:///tmp/img-new.jpg', 'https://example.com/img-new.jpg', 100);

  assert.equal(isPreviewUriKnownFailed('file:///tmp/img-0.jpg'), true);
  assert.equal(isPreviewUriKnownFailed('file:///tmp/img-1.jpg'), false);
  assert.equal(isPreviewUriKnownFailed('file:///tmp/img-new.jpg'), true);

  clearImgurPreviewFallbackCache();
  assert.equal(isPreviewUriKnownFailed('file:///tmp/img-0.jpg'), false);
  assert.equal(isPreviewUriKnownFailed('file:///tmp/img-new.jpg'), false);
});

test('IMGUR_EMOJI_IDS whitelist skips thumbnail rewriting, respects case sensitivity, and preserves 7-char IDs ending in h/s', () => {
  clearImgurPreviewFallbackCache();
  assert.equal(IMGUR_EMOJI_IDS.size, 126);

  for (const uri of [
    'https://i.imgur.com/NIvxivj.png',
    'https://i.imgur.com/h8edr5G.png',
    'https://i.imgur.com/YGIx7lh.png',
    'https://i.imgur.com/hpVvbVh.png',
    'https://i.imgur.com/fLp3t8s.png',
    'https://i.imgur.com/HgxsUD2.png',
    'https://i.imgur.com/abBCCK9.png',
    'https://i.imgur.com/io2SM1h.png',
    'https://i.imgur.com/0icl60r.png',
    'https://i.imgur.com/qqBqgVm.png',
    'https://i.imgur.com/iMXxNxh.png',
  ]) {
    assert.equal(isImgurEmojiUri(uri), true, `Expected ${uri} to match emoji whitelist`);
    assert.equal(getImgurPreviewUri(uri), uri);
    assert.equal(getImgurPreviewUri(uri, 'l'), uri);
    assert.deepEqual(getImgurPreviewCandidates(uri), [uri]);
    assert.deepEqual(getImgurPreviewCandidates(uri, 'l'), [uri]);
  }

  // Case-sensitive check: wrong casing must not match
  assert.equal(isImgurEmojiUri('https://i.imgur.com/nivxivj.png'), false);
  assert.equal(
    getImgurPreviewUri('https://i.imgur.com/nivxivj.png'),
    'https://i.imgur.com/nivxivj_d.webp?maxwidth=1024&fidelity=grand',
  );
  assert.equal(isImgurEmojiUri('https://i.imgur.com/AbC1234.png'), false);

  // GIF / bare imgur.com variants also match isImgurEmojiUri
  assert.equal(isImgurEmojiUri('https://i.imgur.com/io2SM1h.gif'), true);
  assert.equal(isImgurEmojiUri('https://imgur.com/io2SM1h.png'), true);
});

test('non-whitelisted Imgur emoji uses non-upscaling _d.webp preview and switches to direct original once learned', () => {
  clearImgurPreviewFallbackCache();
  const emojiUri = 'https://i.imgur.com/Tn5AT47.png';

  assert.equal(isImgurEmojiUri(emojiUri), false);
  assert.equal(
    getImgurPreviewUri(emojiUri),
    'https://i.imgur.com/Tn5AT47_d.webp?maxwidth=1024&fidelity=grand',
  );

  // Once BlockImage measures a small dimension and records it, future lookups skip preview rewriting
  assert.equal(recordDetectedImgurEmojiUri(emojiUri), true);
  assert.equal(recordDetectedImgurEmojiUri(emojiUri), false);
  assert.equal(isImgurEmojiUri(emojiUri), true);
  assert.equal(getImgurPreviewUri(emojiUri), emojiUri);
  assert.deepEqual(getImgurPreviewCandidates(emojiUri), [emojiUri]);

  // Clearing caches resets learned emojis
  clearImgurPreviewFallbackCache();
  assert.equal(isImgurEmojiUri(emojiUri), false);
});
