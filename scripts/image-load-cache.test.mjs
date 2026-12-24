// Run with node --test scripts/image-load-cache.test.mjs (Node 24).
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

const prefetchCalls = [];

const hooks = registerHooks({
  resolve(name, context, next) {
    if (name === '@/utils/imgurPreview') {
      return {
        shortCircuit: true,
        url: new URL('../src/utils/imgurPreview.ts', import.meta.url).href,
      };
    }
    if (name.startsWith('@/components/rich-content/')) {
      return {
        shortCircuit: true,
        url: new URL('../src/' + name.slice(2) + '.ts', import.meta.url).href,
      };
    }
    if (name === 'expo-image') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent('export const Image = { prefetch: async () => true };'),
      };
    }
    return next(name, context);
  },
});

const { Image } = await import('expo-image');
Image.prefetch = async (urls, options) => {
  prefetchCalls.push({ urls, options });
  return true;
};

const {
  MAX_IMAGE_CACHE_ENTRIES,
  clearImageLoadCaches,
  computeBlockImageLayout,
  imageSizeCache,
  isImageKnownLoaded,
  isSmallEmojiSize,
  markImageLoaded,
  prefetchImages,
  setCachedImageSize,
  subscribeImageSize,
} = await import('../src/components/rich-content/types.ts');
const {
  IMGUR_PREVIEW_CIRCUIT_THRESHOLD,
  isImgurPreviewBypassed,
  isPreviewUriKnownFailed,
  recordPreviewFallbackSuccess,
} = await import('../src/utils/imgurPreview.ts');
hooks.deregister();

test('setCachedImageSize enforces bounded LRU eviction and updates recency', () => {
  clearImageLoadCaches();

  for (let i = 0; i < MAX_IMAGE_CACHE_ENTRIES; i += 1) {
    setCachedImageSize(`https://example.com/${i}.png`, { width: 100 + i, height: 100 });
  }
  assert.equal(imageSizeCache.size, MAX_IMAGE_CACHE_ENTRIES);

  // Touch the oldest entry so entry 1 becomes the oldest
  setCachedImageSize('https://example.com/0.png', { width: 200, height: 200 });
  setCachedImageSize('https://example.com/new.png', { width: 300, height: 300 });

  assert.equal(imageSizeCache.size, MAX_IMAGE_CACHE_ENTRIES);
  assert.deepEqual(imageSizeCache.get('https://example.com/0.png'), { width: 200, height: 200 });
  assert.equal(imageSizeCache.has('https://example.com/1.png'), false);
  assert.deepEqual(imageSizeCache.get('https://example.com/new.png'), { width: 300, height: 300 });
});

test('markImageLoaded tracks bounded loaded URIs and clearImageLoadCaches resets everything', () => {
  clearImageLoadCaches();

  for (let i = 0; i < MAX_IMAGE_CACHE_ENTRIES + 5; i += 1) {
    markImageLoaded(`https://example.com/img-${i}.png`);
  }
  assert.equal(isImageKnownLoaded('https://example.com/img-0.png'), false);
  assert.equal(
    isImageKnownLoaded(`https://example.com/img-${MAX_IMAGE_CACHE_ENTRIES + 4}.png`),
    true,
  );

  setCachedImageSize('https://example.com/size.png', { width: 50, height: 50 });
  clearImageLoadCaches();
  assert.equal(imageSizeCache.size, 0);
  assert.equal(
    isImageKnownLoaded(`https://example.com/img-${MAX_IMAGE_CACHE_ENTRIES + 4}.png`),
    false,
  );
});

test('prefetchImages skips local, already-loaded, and already-prefetched URIs', () => {
  clearImageLoadCaches();
  prefetchCalls.length = 0;

  markImageLoaded('https://example.com/already-loaded.png');
  prefetchImages([
    '',
    'file:///tmp/local.png',
    'data:image/png;base64,abc',
    'https://example.com/already-loaded.png',
    'https://example.com/a.png',
    'https://example.com/b.png',
  ]);

  assert.equal(prefetchCalls.length, 1);
  assert.deepEqual(prefetchCalls[0], {
    urls: ['https://example.com/a.png', 'https://example.com/b.png'],
    options: { cachePolicy: 'disk' },
  });

  // Subsequent call for same URLs is deduped
  prefetchImages(['https://example.com/a.png', 'https://example.com/c.png']);
  assert.equal(prefetchCalls.length, 2);
  assert.deepEqual(prefetchCalls[1], {
    urls: ['https://example.com/c.png'],
    options: { cachePolicy: 'disk' },
  });

  // Plain http:// image URLs are upgraded to https:// before prefetch and deduped against https://
  prefetchImages([
    'http://example.com/a.png',
    'http://diary-container.kylebing.cn/FhxH5P5-3I5x-oqPl88rssvplT4G',
  ]);
  assert.equal(prefetchCalls.length, 3);
  assert.deepEqual(prefetchCalls[2], {
    urls: ['https://diary-container.kylebing.cn/FhxH5P5-3I5x-oqPl88rssvplT4G'],
    options: { cachePolicy: 'disk' },
  });
});

test('subscribeImageSize notifies matching URI listeners only when size changes', () => {
  clearImageLoadCaches();
  let callsA = 0;
  let callsB = 0;
  const unsubA = subscribeImageSize('https://example.com/a.png', () => {
    callsA += 1;
  });
  const unsubB = subscribeImageSize('https://example.com/b.png', () => {
    callsB += 1;
  });

  setCachedImageSize('https://example.com/a.png', { width: 100, height: 80 });
  assert.equal(callsA, 1);
  assert.equal(callsB, 0);

  // Identical size should not trigger duplicate notifications
  setCachedImageSize('https://example.com/a.png', { width: 100, height: 80 });
  assert.equal(callsA, 1);

  setCachedImageSize('https://example.com/a.png', { width: 120, height: 90 });
  assert.equal(callsA, 2);

  unsubA();
  unsubB();
});

test('clearImageLoadCaches resets failed preview URIs and Imgur preview circuit breaker', () => {
  clearImageLoadCaches();
  const now = 1_000_000;

  for (let i = 0; i < IMGUR_PREVIEW_CIRCUIT_THRESHOLD; i += 1) {
    recordPreviewFallbackSuccess(
      `https://i.imgur.com/test00${i}h.png`,
      `https://i.imgur.com/test00${i}.png`,
      now,
    );
  }

  assert.equal(isPreviewUriKnownFailed('https://i.imgur.com/test000h.png'), true);
  assert.equal(isImgurPreviewBypassed(now + 1), true);

  clearImageLoadCaches();

  assert.equal(isPreviewUriKnownFailed('https://i.imgur.com/test000h.png'), false);
  assert.equal(isImgurPreviewBypassed(now + 1), false);
});

test('setCachedImageSize skips actively subscribed URIs during eviction and notifies if all subscribed', () => {
  clearImageLoadCaches();

  const pinnedUri = 'https://example.com/pinned-0.png';
  let pinnedNotifications = 0;
  const unsubPinned = subscribeImageSize(pinnedUri, () => {
    pinnedNotifications += 1;
  });

  setCachedImageSize(pinnedUri, { width: 100, height: 100 });
  assert.equal(pinnedNotifications, 1);

  for (let i = 1; i < MAX_IMAGE_CACHE_ENTRIES; i += 1) {
    setCachedImageSize(`https://example.com/unsubscribed-${i}.png`, { width: 80, height: 80 });
  }
  assert.equal(imageSizeCache.size, MAX_IMAGE_CACHE_ENTRIES);

  // Adding a new entry should evict the oldest unsubscribed entry instead of pinnedUri
  setCachedImageSize('https://example.com/overflow-1.png', { width: 90, height: 90 });
  assert.equal(imageSizeCache.has(pinnedUri), true);
  assert.equal(imageSizeCache.has('https://example.com/unsubscribed-1.png'), false);
  assert.equal(pinnedNotifications, 1);
  unsubPinned();

  // When every entry in the cache has an active subscriber, fallback eviction notifies listeners
  clearImageLoadCaches();
  let oldestNotified = 0;
  const unsubs = [];
  const oldestUri = 'https://example.com/all-sub-0.png';
  unsubs.push(
    subscribeImageSize(oldestUri, () => {
      oldestNotified += 1;
    }),
  );
  setCachedImageSize(oldestUri, { width: 50, height: 50 });

  for (let i = 1; i < MAX_IMAGE_CACHE_ENTRIES; i += 1) {
    const uri = `https://example.com/all-sub-${i}.png`;
    unsubs.push(subscribeImageSize(uri, () => {}));
    setCachedImageSize(uri, { width: 50, height: 50 });
  }
  assert.equal(oldestNotified, 1);

  setCachedImageSize('https://example.com/all-sub-overflow.png', { width: 60, height: 60 });
  assert.equal(imageSizeCache.has(oldestUri), false);
  assert.equal(oldestNotified, 2);

  for (const unsub of unsubs) {
    unsub();
  }
});

test('computeBlockImageLayout caps small and @2x emojis and prevents fullWidthImages from stretching medium stickers', () => {
  assert.equal(isSmallEmojiSize({ width: 48, height: 48 }), true);
  assert.equal(isSmallEmojiSize({ width: 128, height: 128 }), true);
  assert.equal(isSmallEmojiSize({ width: 160, height: 160 }), true);
  assert.equal(isSmallEmojiSize({ width: 200, height: 200 }), false);

  // Known emoji: capped at 40pt
  assert.deepEqual(
    computeBlockImageLayout({
      isKnownEmoji: true,
      resolvedSize: { width: 128, height: 128 },
      maxWidth: 340,
      fullWidthImages: true,
    }),
    {
      frameSize: { width: 40, height: 40 },
      innerWidth: '100%',
      innerHeight: '100%',
      isSmall: true,
    },
  );

  // Non-whitelisted @2x emoji (128x128): treated as small and capped at 48pt even with fullWidthImages=true
  assert.deepEqual(
    computeBlockImageLayout({
      isKnownEmoji: false,
      resolvedSize: { width: 128, height: 128 },
      maxWidth: 340,
      fullWidthImages: true,
    }),
    {
      frameSize: { width: 48, height: 48 },
      innerWidth: '100%',
      innerHeight: '100%',
      isSmall: true,
    },
  );

  // Wide badge (120x20): preserves aspect ratio without squishing width to 48
  assert.deepEqual(
    computeBlockImageLayout({
      isKnownEmoji: false,
      resolvedSize: { width: 120, height: 20 },
      maxWidth: 340,
      fullWidthImages: true,
    }),
    {
      frameSize: { width: 120, height: 20 },
      innerWidth: '100%',
      innerHeight: '100%',
      isSmall: true,
    },
  );

  // Medium sticker (200x200): below FULL_WIDTH_IMAGE_MIN_PX (280), so fullWidthImages does not stretch it to 100%
  assert.deepEqual(
    computeBlockImageLayout({
      isKnownEmoji: false,
      resolvedSize: { width: 200, height: 200 },
      maxWidth: 340,
      fullWidthImages: true,
    }),
    {
      frameSize: { width: '100%', height: 200 },
      innerWidth: 200,
      innerHeight: 200,
      isSmall: false,
    },
  );

  // Large screenshot (1200x800): fullWidthImages stretches to 100% with aspectRatio
  assert.deepEqual(
    computeBlockImageLayout({
      isKnownEmoji: false,
      resolvedSize: { width: 1200, height: 800 },
      maxWidth: 340,
      fullWidthImages: true,
    }),
    {
      frameSize: { width: '100%', aspectRatio: 1.5 },
      innerWidth: '100%',
      innerHeight: '100%',
      isSmall: false,
    },
  );
});
