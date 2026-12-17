// Run with node --test scripts/reply-quotes-and-session.test.mjs (Node 24).
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { beforeEach, test } from 'node:test';

const pushedRoutes = [];

const stubs = {
  'expo-router': `
    export const router = {
      push(href) {
        globalThis.__TEST_PUSHED_ROUTES__.push(href);
      },
    };
  `,
  '@/components/rich-content/types': 'export {};',
};

globalThis.__TEST_PUSHED_ROUTES__ = pushedRoutes;

const hooks = registerHooks({
  resolve(name, context, next) {
    if (Object.hasOwn(stubs, name)) {
      return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(stubs[name]) };
    }
    if (name === '@/api') {
      return {
        shortCircuit: true,
        url: new URL('../src/api/parsers.ts', import.meta.url).href,
      };
    }
    if (name.startsWith('@/')) {
      return {
        shortCircuit: true,
        url: new URL('../src/' + name.slice(2) + '.ts', import.meta.url).href,
      };
    }
    return next(name, context);
  },
});

const { extractReplyMentions, buildReplyQuotesMap, getQuotedPreviewText } = await import(
  '../src/utils/replyQuotes.ts'
);
const { openImageViewer, getActiveImageViewerSession, clearImageViewerSession } = await import(
  '../src/components/rich-content/imageViewerSession.ts'
);
hooks.deregister();

function makeReply(id, username, content, overrides = {}) {
  return {
    id,
    content,
    contentRendered: overrides.contentRendered ?? content,
    created: 1_700_000_000 + id,
    member: { id: id * 10, username },
    thanks: 0,
    ...overrides,
  };
}

beforeEach(() => {
  pushedRoutes.length = 0;
  const active = getActiveImageViewerSession();
  if (active) {
    clearImageViewerSession(active.id);
  }
});

test('extractReplyMentions parses HTML member links and plain-text mentions while ignoring code and emails', () => {
  const htmlReply = makeReply(1, 'bob', '', {
    contentRendered:
      '@&nbsp;<a href="https://www.v2ex.com/member/Alice%20Kim">Alice Kim</a> #2 @<a href="/member/carol">carol</a>&nbsp;5楼',
  });
  assert.deepEqual(extractReplyMentions(htmlReply), [
    { username: 'Alice Kim', floorHint: 2 },
    { username: 'carol', floorHint: 5 },
  ]);

  const plainReply = makeReply(
    2,
    'dave',
    '联系 user@example.com 或 `@ignored` 或\n```\n@also_ignored\n```\n然后 @Eve #0 和 @Frank 12楼',
    { contentRendered: '' },
  );
  assert.deepEqual(extractReplyMentions(plainReply), [
    { username: 'Eve', floorHint: undefined },
    { username: 'Frank', floorHint: 12 },
  ]);
});

test('buildReplyQuotesMap resolves floor hints, falls back on mismatch, tracks OP, and deduplicates targets', () => {
  // Single reply has nothing to quote
  assert.equal(buildReplyQuotesMap([makeReply(1, 'alice', 'first')], 'alice').size, 0);

  const replies = [
    makeReply(101, 'alice', 'OP first comment', { floor: 1 }),
    makeReply(102, 'bob', 'Bob comment 2', { floor: 2 }),
    makeReply(103, 'alice', 'OP later comment', { floor: 3 }),
    makeReply(104, 'carol', '@Alice #1 @bob #99 @alice #3 @nobody', { floor: 4 }),
  ];

  const map = buildReplyQuotesMap(replies, 'ALICE');
  const carolQuotes = map.get(104);
  assert.ok(carolQuotes);
  assert.equal(carolQuotes.length, 3);
  assert.deepEqual(
    carolQuotes.map((q) => ({ id: q.reply.id, floor: q.floor, isOp: q.isOp })),
    [
      { id: 101, floor: 1, isOp: true },
      { id: 102, floor: 2, isOp: false }, // #99 belongs to no one, falls back to Bob's latest reply
      { id: 103, floor: 3, isOp: true },
    ],
  );

  // Deduplicates when mentioning same reply twice (e.g. via #1 and latest fallback when #1 is latest)
  const dupReplies = [
    makeReply(201, 'alice', 'only one', { floor: 1 }),
    makeReply(202, 'bob', '@alice #1 @ALICE', { floor: 2 }),
  ];
  const dupMap = buildReplyQuotesMap(dupReplies, 'alice');
  assert.equal(dupMap.get(202)?.length, 1);
});

test('getQuotedPreviewText formats plain content, images, HTML fallback, and collapses blank lines', () => {
  assert.equal(
    getQuotedPreviewText({
      content: '第一行\r\n\r\n![pic](https://i.imgur.com/abc.png)\n\n<img src="x" />',
      contentRendered: '',
    }),
    '第一行\n[图片]\n[图片]',
  );

  assert.equal(
    getQuotedPreviewText({
      content: '   ',
      contentRendered: '<p><img src="https://i.imgur.com/only.png" /></p>',
    }),
    '[图片]',
  );

  assert.equal(getQuotedPreviewText({ content: '', contentRendered: '' }), '');
});

test('openImageViewer and clearImageViewerSession manage bounds, defensive copies, and session IDs', () => {
  // Empty uris is a no-op
  openImageViewer({ uris: [], initialIndex: 0, knownSizes: {} });
  assert.equal(getActiveImageViewerSession(), null);
  assert.deepEqual(pushedRoutes, []);

  const inputUris = ['https://example.com/1.png', 'https://example.com/2.png'];
  const inputSizes = { 'https://example.com/1.png': { width: 100, height: 80 } };
  const onMeasureImage = () => {};

  openImageViewer({
    uris: inputUris,
    initialIndex: 99,
    knownSizes: inputSizes,
    onMeasureImage,
  });

  const first = getActiveImageViewerSession();
  assert.ok(first);
  assert.equal(first.initialIndex, 1);
  assert.deepEqual(pushedRoutes, ['/image-viewer']);

  // Defensive cloning prevents caller mutations from leaking into active session
  inputUris.push('https://example.com/3.png');
  inputSizes['https://example.com/2.png'] = { width: 1, height: 1 };
  assert.equal(first.uris.length, 2);
  assert.equal(first.knownSizes['https://example.com/2.png'], undefined);

  // Opening a second session supersedes the first; clearing stale first.id must not wipe second
  openImageViewer({ uris: ['https://example.com/a.jpg'], initialIndex: -2.4, knownSizes: {} });
  const second = getActiveImageViewerSession();
  assert.ok(second);
  assert.ok(second.id > first.id);
  assert.equal(second.initialIndex, 0);

  clearImageViewerSession(first.id);
  assert.equal(getActiveImageViewerSession()?.id, second.id);

  clearImageViewerSession(second.id);
  assert.equal(getActiveImageViewerSession(), null);
});
