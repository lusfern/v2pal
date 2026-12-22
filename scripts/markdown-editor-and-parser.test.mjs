// Run with node --test scripts/markdown-editor-and-parser.test.mjs (Node 24).
import assert from 'node:assert/strict';
import { test } from 'node:test';

const {
  applyInlineWrap,
  toggleHeading,
  toggleLinePrefix,
  toggleOrderedList,
  insertCodeBlock,
  insertHorizontalRule,
  insertLink,
  insertAtSelection,
  applySmartNewline,
} = await import('../src/utils/markdownEditorActions.ts');
const { parseStandardMarkdown } = await import('../src/utils/markdownParser.ts');

test('applyInlineWrap covers wrap, unwrap (both cases), collapsed placeholder, and clamping', () => {
  // Case 4: collapsed cursor
  assert.deepEqual(applyInlineWrap('hello ', { start: 6, end: 6 }, '**', '**', '粗体'), {
    text: 'hello **粗体**',
    selection: { start: 8, end: 10 },
  });

  // Case 3: wrap selected text + reversed selection normalization
  assert.deepEqual(applyInlineWrap('hello world', { start: 11, end: 6 }, '**', '**', '粗体'), {
    text: 'hello **world**',
    selection: { start: 8, end: 13 },
  });

  // Case 1: selection includes prefix and suffix
  assert.deepEqual(applyInlineWrap('hello **world**', { start: 6, end: 15 }, '**', '**', '粗体'), {
    text: 'hello world',
    selection: { start: 6, end: 11 },
  });

  // Case 2: selection is immediately surrounded by prefix and suffix
  assert.deepEqual(applyInlineWrap('hello **world**', { start: 8, end: 13 }, '**', '**', '粗体'), {
    text: 'hello world',
    selection: { start: 6, end: 11 },
  });

  // Null and out-of-bounds clamping
  assert.deepEqual(applyInlineWrap('abc', null, '`', '`', 'code'), {
    text: 'abc`code`',
    selection: { start: 4, end: 8 },
  });
  assert.deepEqual(applyInlineWrap('abc', { start: -10, end: 99 }, '_', '_', 'x'), {
    text: '_abc_',
    selection: { start: 1, end: 4 },
  });
});

test('toggleHeading adds, switches levels, toggles off, and clamps cursor', () => {
  const added = toggleHeading('标题内容', { start: 2, end: 2 }, 2);
  assert.deepEqual(added, { text: '## 标题内容', selection: { start: 5, end: 5 } });

  const switched = toggleHeading(added.text, { start: 3, end: 3 }, 3);
  assert.deepEqual(switched, { text: '### 标题内容', selection: { start: 4, end: 4 } });

  const toggledOff = toggleHeading(switched.text, { start: 1, end: 1 }, 3);
  assert.deepEqual(toggledOff, { text: '标题内容', selection: { start: 0, end: 0 } });
});

test('toggleLinePrefix handles single-line and multi-line selections with blank lines', () => {
  const singleAdd = toggleLinePrefix('line1\nitem', { start: 8, end: 8 }, '- ');
  assert.deepEqual(singleAdd, { text: 'line1\n- item', selection: { start: 10, end: 10 } });

  const singleRemove = toggleLinePrefix(singleAdd.text, singleAdd.selection, '- ');
  assert.deepEqual(singleRemove, { text: 'line1\nitem', selection: { start: 8, end: 8 } });

  // Multi-line where one line is blank: adding prefixes each, removing recognizes all non-empty are prefixed
  const multiAdd = toggleLinePrefix('first\n\nsecond', { start: 0, end: 13 }, '> ');
  assert.deepEqual(multiAdd, {
    text: '> first\n> \n> second',
    selection: { start: 0, end: 19 },
  });

  const multiRemove = toggleLinePrefix('> first\n\n> second', { start: 1, end: 16 }, '> ');
  assert.deepEqual(multiRemove, {
    text: 'first\n\nsecond',
    selection: { start: 0, end: 13 },
  });
});

test('toggleOrderedList numbers, renumbers, toggles off, and updates collapsed cursor', () => {
  const multi = toggleOrderedList('a\n\nb', { start: 0, end: 4 });
  assert.deepEqual(multi, { text: '1. a\n\n2. b', selection: { start: 0, end: 10 } });

  const off = toggleOrderedList(multi.text, multi.selection);
  assert.deepEqual(off, { text: 'a\n\nb', selection: { start: 0, end: 4 } });

  const singleOn = toggleOrderedList('task', { start: 2, end: 2 });
  assert.deepEqual(singleOn, { text: '1. task', selection: { start: 5, end: 5 } });

  const singleOff = toggleOrderedList(singleOn.text, singleOn.selection);
  assert.deepEqual(singleOff, { text: 'task', selection: { start: 2, end: 2 } });
});

test('insertCodeBlock, insertLink, and insertAtSelection handle boundaries and spacing', () => {
  // Mid-line adds leading and trailing newlines
  assert.deepEqual(insertCodeBlock('before after', { start: 7, end: 12 }), {
    text: 'before \n```\nafter\n```',
    selection: { start: 12, end: 17 },
  });

  // At line boundaries omits extra newlines
  assert.deepEqual(insertCodeBlock('before\ncode\nafter', { start: 7, end: 11 }), {
    text: 'before\n```\ncode\n```\nafter',
    selection: { start: 11, end: 15 },
  });

  // insertLink with explicit label vs blank label fallback
  assert.deepEqual(insertLink('see ', { start: 4, end: 4 }, 'V2EX', ' https://v2ex.com '), {
    text: 'see [V2EX](https://v2ex.com)',
    selection: { start: 28, end: 28 },
  });
  assert.deepEqual(insertLink('', null, '   ', ' https://v2ex.com '), {
    text: '[https://v2ex.com](https://v2ex.com)',
    selection: { start: 36, end: 36 },
  });

  // insertAtSelection spaces only when adjacent non-whitespace
  assert.deepEqual(insertAtSelection('helloWorld', { start: 5, end: 5 }, '@alice'), {
    text: 'hello @alice World',
    selection: { start: 12, end: 12 },
  });
  assert.deepEqual(insertAtSelection('hello ', { start: 6, end: 6 }, '@alice'), {
    text: 'hello @alice',
    selection: { start: 12, end: 12 },
  });
});

test('insertHorizontalRule inserts --- with blank-line isolation to avoid Setext headings', () => {
  // Empty document
  assert.deepEqual(insertHorizontalRule('', { start: 0, end: 0 }), {
    text: '---\n\n',
    selection: { start: 5, end: 5 },
  });

  // End of non-empty line adds blank line before and after
  assert.deepEqual(insertHorizontalRule('hello', { start: 5, end: 5 }), {
    text: 'hello\n\n---\n\n',
    selection: { start: 12, end: 12 },
  });

  // Single trailing newline still adds one more newline so `hello` does not become H2
  assert.deepEqual(insertHorizontalRule('hello\n', { start: 6, end: 6 }), {
    text: 'hello\n\n---\n\n',
    selection: { start: 12, end: 12 },
  });

  // Existing blank line before cursor does not duplicate blank lines
  assert.deepEqual(insertHorizontalRule('hello\n\n', { start: 7, end: 7 }), {
    text: 'hello\n\n---\n\n',
    selection: { start: 12, end: 12 },
  });

  // Replacing selected text between two words isolates both sides
  assert.deepEqual(insertHorizontalRule('hello world', { start: 5, end: 6 }), {
    text: 'hello\n\n---\n\nworld',
    selection: { start: 12, end: 12 },
  });

  // Between paragraphs separated by blank line keeps clean spacing
  assert.deepEqual(insertHorizontalRule('hello\n\nworld', { start: 7, end: 7 }), {
    text: 'hello\n\n---\n\nworld',
    selection: { start: 12, end: 12 },
  });

  // Immediately before existing blank line avoids extra newlines after ---
  assert.deepEqual(insertHorizontalRule('hello\n\nworld', { start: 5, end: 5 }), {
    text: 'hello\n\n---\n\nworld',
    selection: { start: 10, end: 10 },
  });
});

test('applySmartNewline continues and exits ordered, unordered, task lists, and blockquotes', () => {
  // Ignores non-single-char or non-newline edits
  assert.equal(applySmartNewline('- a', '- a'), null);
  assert.equal(applySmartNewline('- a', '- ab'), null);
  assert.equal(applySmartNewline('- a', '- a\n\n'), null);

  // Ordered list continue & exit
  assert.deepEqual(applySmartNewline('  1. item', '  1. item\n'), {
    text: '  1. item\n  2. ',
    selection: { start: 15, end: 15 },
  });
  assert.deepEqual(applySmartNewline('  2. ', '  2. \n'), {
    text: '',
    selection: { start: 0, end: 0 },
  });

  // Unordered & task checkbox continue & exit
  assert.deepEqual(applySmartNewline('- [x] done', '- [x] done\n'), {
    text: '- [x] done\n- [ ] ',
    selection: { start: 17, end: 17 },
  });
  assert.deepEqual(applySmartNewline('first\n- [ ] ', 'first\n- [ ] \n'), {
    text: 'first\n',
    selection: { start: 6, end: 6 },
  });
  assert.deepEqual(applySmartNewline('* star', '* star\n'), {
    text: '* star\n* ',
    selection: { start: 9, end: 9 },
  });

  // Blockquote continue (including missing trailing space & exit)
  assert.deepEqual(applySmartNewline('> quote', '> quote\n'), {
    text: '> quote\n> ',
    selection: { start: 10, end: 10 },
  });
  assert.deepEqual(applySmartNewline('>>nested', '>>nested\n'), {
    text: '>>nested\n>> ',
    selection: { start: 12, end: 12 },
  });
  assert.deepEqual(applySmartNewline('> ', '> \n'), {
    text: '',
    selection: { start: 0, end: 0 },
  });
});

test('parseStandardMarkdown guards empty and oversized inputs', () => {
  assert.deepEqual(parseStandardMarkdown(''), []);
  assert.deepEqual(parseStandardMarkdown('a'.repeat(12001)), []);
});

test('parseStandardMarkdown parses block constructs and excludes inner syntax inside fences/HR', () => {
  const md = [
    '# Heading 1',
    '> > Nested **quote**',
    '---',
    '- [x] Task',
    '```ts',
    '**not bold** @alice https://example.com',
    '```',
    '~~~',
    'unclosed',
  ].join('\n');

  const ranges = parseStandardMarkdown(md);
  const byType = (type) => ranges.filter((r) => r.type === type);

  assert.equal(byType('h1').length, 1);
  assert.equal(md.slice(byType('h1')[0].start, byType('h1')[0].start + byType('h1')[0].length), 'Heading 1');

  assert.equal(byType('blockquote').length, 1);
  assert.equal(byType('blockquote')[0].depth, 2);

  // Two codeblocks: closed ```ts block and unclosed ~~~ block
  assert.equal(byType('codeblock').length, 2);
  assert.equal(byType('pre').length, 2);

  // **quote** outside code block is bold, while **not bold** inside codeblock is excluded
  assert.equal(byType('bold').length, 1);
  assert.equal(byType('mention-user').length, 0);
  assert.equal(byType('link').length, 0);

  // Info string containing backticks should NOT open a CommonMark fenced code block
  const badFence = '```js`oops\n**isBold**\n```';
  const badFenceRanges = parseStandardMarkdown(badFence);
  assert.equal(badFenceRanges.some((r) => r.type === 'bold'), true);
});

test('parseStandardMarkdown parses inline formatting, links, bare URLs, word boundaries, and mentions', () => {
  const md = [
    '`@ignored` ![alt](https://img.example/a.png) [v2](https://v2ex.com)',
    '访问 https://v2ex.com/t/1， 联系 @alice 和 mail@domain.com。',
    '***bi*** **b** __ub__ foo__not__bar *i* _ui_ snake_case_name ~~del~~',
  ].join('\n');

  const ranges = parseStandardMarkdown(md);
  const sliceOf = (r) => md.slice(r.start, r.start + r.length);

  assert.deepEqual(
    ranges.filter((r) => r.type === 'code').map(sliceOf),
    ['@ignored'],
  );
  assert.deepEqual(
    ranges.filter((r) => r.type === 'link').map(sliceOf),
    ['https://img.example/a.png', 'v2', 'https://v2ex.com/t/1'],
  );
  assert.deepEqual(
    ranges.filter((r) => r.type === 'mention-user').map(sliceOf),
    ['@alice'],
  );
  assert.deepEqual(
    ranges.filter((r) => r.type === 'bold').map(sliceOf),
    ['bi', 'b', 'ub'],
  );
  assert.deepEqual(
    ranges.filter((r) => r.type === 'italic').map(sliceOf),
    ['bi', 'i', 'ui'],
  );
  assert.deepEqual(
    ranges.filter((r) => r.type === 'strikethrough').map(sliceOf),
    ['del'],
  );

  // Output is sorted by start asc, then length desc
  for (let i = 1; i < ranges.length; i += 1) {
    const prev = ranges[i - 1];
    const curr = ranges[i];
    assert.ok(
      prev.start < curr.start || (prev.start === curr.start && prev.length >= curr.length),
    );
  }
});
