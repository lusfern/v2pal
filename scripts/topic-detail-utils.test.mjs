import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  computeReplyItemType,
  dedupeAndFilterReplies,
  resolveTopicSupplements,
} from '../src/components/topicDetail/replyListUtils.ts';
import { buildReplyMoreMenuConfig } from '../src/components/topicDetail/replyMoreMenuUtils.ts';

test('resolveTopicSupplements chooses longer actionSupplements or falls back to topicSupplements', () => {
  const s1 = { id: 1, content: 'sup 1' };
  const s2 = { id: 2, content: 'sup 2' };

  assert.equal(resolveTopicSupplements(undefined, undefined), undefined);
  assert.deepEqual(resolveTopicSupplements([s1], undefined), [s1]);
  assert.deepEqual(resolveTopicSupplements([s1], []), [s1]);
  assert.deepEqual(resolveTopicSupplements([], [s1]), [s1]);
  assert.deepEqual(resolveTopicSupplements([s1], [s1, s2]), [s1, s2]);
  assert.deepEqual(resolveTopicSupplements([s1, s2], [s1]), [s1, s2]);
});

test('dedupeAndFilterReplies deduplicates by id, backfills sequential floors, and filters hidden/blocked', () => {
  const pages = [
    {
      items: [
        { id: 101, member: { id: 1, username: 'alice' } },
        { id: 102, floor: 5, member: { id: 2, username: 'bob' } },
      ],
    },
    {
      items: [
        { id: 102, floor: 5, member: { id: 2, username: 'bob' } },
        { id: 103, member: { id: 3, username: 'charlie' } },
        { id: 104, member: { id: 4, username: 'dave' } },
      ],
    },
  ];

  const result = dedupeAndFilterReplies(
    pages,
    (id) => id === 103,
    (username) => username === 'bob',
  );

  assert.deepEqual(
    result.map((r) => ({ id: r.id, floor: r.floor })),
    [
      { id: 101, floor: 1 },
      { id: 104, floor: 4 },
    ],
  );
  assert.deepEqual(
    dedupeAndFilterReplies(
      undefined,
      () => false,
      () => false,
    ),
    [],
  );
});

test('computeReplyItemType classifies style prefixes and media/quote/text buckets', () => {
  assert.equal(
    computeReplyItemType({ content: 'hello ![](https://i.imgur.com/a.png)' }, 'tree', true),
    'tree-media',
  );
  assert.equal(
    computeReplyItemType({ contentRendered: '<img src="a.jpg">' }, 'lines', false),
    'lines-media',
  );
  assert.equal(
    computeReplyItemType({ content: 'see https://example.com/pic.WEBP' }, 'nested', false),
    'nested-media',
  );
  assert.equal(computeReplyItemType({ content: '@alice thanks' }, 'strip', true), 'flat-quote');
  assert.equal(computeReplyItemType({ content: 'plain text' }, undefined, false), 'flat-text');
  assert.equal(
    computeReplyItemType(
      {
        content: 'Option Description',
        contentRendered: '<div class="markdown_body"><table><tr><th>Option</th></tr></table></div>',
      },
      'tree',
      false,
    ),
    'tree-markdown',
  );
  assert.equal(
    computeReplyItemType(
      {
        content: 'just a simple reply',
        contentRendered: '<div class="markdown_body"><p>just a simple reply</p></div>',
      },
      undefined,
      false,
    ),
    'flat-text',
  );
});

test('buildReplyMoreMenuConfig includes report and block for other users and omits block for self', () => {
  const otherUserMenu = buildReplyMoreMenuConfig('alice', 'bob');
  assert.equal(otherUserMenu.title, 'alice');
  assert.deepEqual(otherUserMenu.options, [
    {
      id: 'report',
      label: '举报此回复',
      icon: 'exclamationmark.bubble',
    },
    {
      id: 'block',
      label: '屏蔽用户',
      icon: 'hand.raised',
      destructive: true,
    },
  ]);

  const selfCaseInsensitiveMenu = buildReplyMoreMenuConfig('Alice', 'alice');
  assert.equal(selfCaseInsensitiveMenu.title, 'Alice');
  assert.deepEqual(selfCaseInsensitiveMenu.options, [
    {
      id: 'report',
      label: '举报此回复',
      icon: 'exclamationmark.bubble',
    },
  ]);

  const guestMenu = buildReplyMoreMenuConfig('alice', undefined);
  assert.equal(guestMenu.options.length, 2);
  assert.equal(guestMenu.options[1]?.id, 'block');
});

test('TopicBottomBar and Duo Stack.Toolbar merge favorite/thank into a left popup menu before reply', () => {
  const bottomBarSource = readFileSync(
    new URL('../src/components/topicDetail/TopicBottomBar.tsx', import.meta.url),
    'utf8',
  );
  const glassRow = bottomBarSource.slice(
    bottomBarSource.indexOf('styles.glassIdleRow'),
    bottomBarSource.indexOf('styles.composer,'),
  );
  assert.ok(
    glassRow.indexOf('<TopicActionsDial') > 0 &&
      glassRow.indexOf('<TopicActionsDial') < glassRow.indexOf('onRequestOpenComposer'),
    'Liquid Glass idle row should place TopicActionsDial on the left and reply on the right',
  );

  const solidRow = bottomBarSource.slice(
    bottomBarSource.indexOf('styles.solidIdleRow'),
    bottomBarSource.indexOf('<ReplyScrubPreviewBubble'),
  );
  assert.ok(
    solidRow.indexOf('<TopicActionsDial') > 0 &&
      solidRow.indexOf('<TopicActionsDial') < solidRow.indexOf('onRequestOpenComposer'),
    'Solid idle row should place TopicActionsDial on the left and reply on the right',
  );

  const dialSource = readFileSync(
    new URL('../src/components/topicDetail/TopicActionsDial.tsx', import.meta.url),
    'utf8',
  );
  assert.ok(
    dialSource.includes('GlassView') &&
      dialSource.includes('onToggleFavorite') &&
      dialSource.includes('onThankTopic'),
    'TopicActionsDial should render separated GlassView / solid buttons for favorite and thank actions',
  );

  const detailSource = readFileSync(
    new URL('../src/components/TopicDetailContent.tsx', import.meta.url),
    'utf8',
  );
  const duoToolbar = detailSource.slice(
    detailSource.indexOf('<Stack.Toolbar'),
    detailSource.indexOf('</Stack.Toolbar>'),
  );
  assert.ok(
    duoToolbar.includes('<Stack.Toolbar.Menu') &&
      duoToolbar.indexOf('<Stack.Toolbar.Menu') < duoToolbar.indexOf('handleOpenComposer'),
    'Duo Stack.Toolbar should merge favorite/thank into a left Stack.Toolbar.Menu before reply',
  );
  assert.ok(
    duoToolbar.includes('handleToggleFavorite') && duoToolbar.includes('handleThankTopic'),
    'Duo Stack.Toolbar.Menu should include both favorite and thank actions',
  );
});

test('TopicBottomBar renders outside-tap backdrop only for composer and lets list scroll/touch dismiss actions dial', () => {
  const bottomBarSource = readFileSync(
    new URL('../src/components/topicDetail/TopicBottomBar.tsx', import.meta.url),
    'utf8',
  );
  const backdropIndex = bottomBarSource.indexOf('styles.composerBackdrop');
  const glassOverlayIndex = bottomBarSource.indexOf('styles.glassComposerOverlay');
  const solidComposerIndex = bottomBarSource.indexOf('styles.composer,');

  assert.ok(backdropIndex > 0, 'composerBackdrop should be rendered when composerOpen is true');
  assert.ok(
    backdropIndex < glassOverlayIndex && backdropIndex < solidComposerIndex,
    'composerBackdrop should render before both composer containers',
  );
  assert.match(
    bottomBarSource,
    /\{composerOpen \? \([\s\S]*?\[StyleSheet\.absoluteFill,\s*styles\.composerBackdrop\][\s\S]*?onPress=\{handleCloseComposer\}/,
    'blocking backdrop should only mount for composerOpen so actions dial never blocks scrolling',
  );
  assert.match(bottomBarSource, /composerBackdrop:\s*\{[\s\S]*?zIndex:\s*15/);
  assert.match(bottomBarSource, /composerRaised:\s*\{[\s\S]*?zIndex:\s*20/);
  assert.ok(
    bottomBarSource.includes('(composerOpen || isActionsMenuVisible) && styles.composerRaised'),
    'open composer or actions dial container should be raised above list content',
  );

  const detailSource = readFileSync(
    new URL('../src/components/TopicDetailContent.tsx', import.meta.url),
    'utf8',
  );
  assert.ok(
    detailSource.includes('onTouchStart={handleListTouchStart}') &&
      detailSource.includes('bottomBarRef.current?.closeActionsMenu()'),
    'touching or scrolling the topic list should dismiss the actions dial without blocking scroll',
  );
});

test('TopicDetailHeader renders TopicBodySkeleton when preview topic has no prefilled body', () => {
  const headerSource = readFileSync(
    new URL('../src/components/topicDetail/TopicDetailHeader.tsx', import.meta.url),
    'utf8',
  );
  const skeletonSource = readFileSync(
    new URL('../src/components/topicDetail/TopicBodySkeleton.tsx', import.meta.url),
    'utf8',
  );

  assert.match(
    headerSource,
    /import\s+\{\s*TopicBodySkeleton\s*\}\s+from\s+'@\/components\/topicDetail\/TopicBodySkeleton';/,
    'TopicDetailHeader should import TopicBodySkeleton',
  );
  assert.match(
    headerSource,
    /\{isTopicPreview\s*&&\s*\(isTopicPaused\s*\?[\s\S]*?:\s*hasBody\s*\?\s*\(\s*<ActivityIndicator[\s\S]*?\)\s*:\s*\(\s*<TopicBodySkeleton\s*\/>\s*\)\)\}/,
    'TopicDetailHeader should render TopicBodySkeleton when preview has no prefilled body and keep ActivityIndicator when body is prefilled',
  );
  assert.match(
    skeletonSource,
    /useSkeletonPulseStyle/,
    'TopicBodySkeleton should reuse the shared skeleton pulse animation',
  );
  assert.match(
    skeletonSource,
    /accessibilityRole="progressbar"/,
    'TopicBodySkeleton should expose progressbar accessibility semantics',
  );
});
