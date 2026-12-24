// Run with node --test scripts/rich-content-parser.test.mjs (Node 24).
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

import {
  clearImgurPreviewFallbackCache,
  getImgurPreviewUri,
  recordDetectedImgurEmojiUri,
} from '../src/utils/imgurPreview.ts';

const stubs = {
  '@/utils/format': 'export const normalizeAvatarUrl = (x) => x;',
};

const hooks = registerHooks({
  resolve(name, context, next) {
    if (Object.hasOwn(stubs, name)) {
      return {
        shortCircuit: true,
        url: 'data:text/javascript,' + encodeURIComponent(stubs[name]),
      };
    }
    if (name === '@/api') {
      return {
        shortCircuit: true,
        url: new URL('../src/api/parsers.ts', import.meta.url).href,
      };
    }
    if (name === '@/utils/imgurPreview') {
      return {
        shortCircuit: true,
        url: new URL('../src/utils/imgurPreview.ts', import.meta.url).href,
      };
    }
    if (name.startsWith('@/api/') || name.startsWith('@/components/rich-content/')) {
      return {
        shortCircuit: true,
        url: new URL('../src/' + name.slice(2) + '.ts', import.meta.url).href,
      };
    }
    return next(name, context);
  },
});

const { upgradeInsecureImageUrl } = await import('../src/components/rich-content/imageUrl.ts');
const { extractMarkdownImageUris, isLikelyInlineEmoji, prepareMarkdownSource } =
  await import('../src/components/rich-content/parser.ts');
const { parseV2exInternalLink } = await import('../src/components/rich-content/v2exLink.ts');
const { stripHtml } = await import('../src/api/parsers.ts');
hooks.deregister();

test('topic 1263510 API content converts CJK-adjacent bare URLs to autolinks and promotes images', () => {
  const content = [
    '知道这里的客户端没有一万也有八千了，但各有各的特色：',
    '',
    'https://i.imgur.com/OTMKXzH.png',
    'https://i.imgur.com/ZGJs6k7.png',
    'https://i.imgur.com/SRnIwyS.png',
    '',
    'github 地址：https://github.com/lusfern/v2pal',
    'appstore 地址: https://apps.apple.com/us/app/v2pal/id6843578318',
    '或搜索: v2pal',
  ].join('\n');

  const contentRendered = [
    '<p><a href="https://i.imgur.com/OTMKXzH.png" target="_blank"><img src="https://i.imgur.com/OTMKXzH.png"/></a><br/>',
    '<a href="https://i.imgur.com/ZGJs6k7.png" target="_blank"><img src="https://i.imgur.com/ZGJs6k7.png"/></a><br/>',
    '<a href="https://i.imgur.com/SRnIwyS.png" target="_blank"><img src="https://i.imgur.com/SRnIwyS.png"/></a></p>',
    '<p>github 地址：<a href="https://github.com/lusfern/v2pal" rel="nofollow">https://github.com/lusfern/v2pal</a><br/>',
    'appstore 地址: <a href="https://apps.apple.com/us/app/v2pal/id6843578318" rel="nofollow">https://apps.apple.com/us/app/v2pal/id6843578318</a><br/>',
    '或搜索: v2pal</p>',
  ].join('\n');

  const result = prepareMarkdownSource(content, contentRendered);

  assert.match(result, /!\[\]\(https:\/\/i\.imgur\.com\/OTMKXzH\.png\)/);
  assert.match(result, /!\[\]\(https:\/\/i\.imgur\.com\/ZGJs6k7\.png\)/);
  assert.match(result, /!\[\]\(https:\/\/i\.imgur\.com\/SRnIwyS\.png\)/);
  assert.ok(
    result.includes('github 地址：<https://github.com/lusfern/v2pal>'),
    `Expected autolink after Chinese colon, got:\n${result}`,
  );
  assert.ok(
    result.includes('appstore 地址: <https://apps.apple.com/us/app/v2pal/id6843578318>'),
    `Expected autolink after ASCII colon + space, got:\n${result}`,
  );
});

test('topic 1263510 reply #68 converts comma-adjacent bare URL to autolink', () => {
  const html =
    '<div class="markdown_body"><p>@<a href="/member/error">error</a> #67 感谢建议<br/>' +
    '链接现在是有识别直接能打开的，可以把有问题的帖子发我看下，<a href="https://github.com/lusfern/v2pal/issues/12" rel="nofollow">https://github.com/lusfern/v2pal/issues/12</a></p></div>';
  const content = stripHtml(html);

  const result = prepareMarkdownSource(content, html);
  assert.ok(
    result.includes('发我看下，<https://github.com/lusfern/v2pal/issues/12>'),
    `Expected autolink after Chinese comma, got:\n${result}`,
  );
  assert.ok(
    result.includes('@[error](<https://www.v2ex.com/member/error>)'),
    `Expected member link to be preserved, got:\n${result}`,
  );
});

test('handles bare URLs adjacent to CJK punctuation, quotes, balanced parens, ports, and invalid URLs', () => {
  const input = [
    '中文括号（https://example.com/a）结束',
    '中文引号“https://example.com/b”结束',
    '中文句号https://example.com/c。后面',
    '冒号:https://example.com:8443/path?a=1&b=2#sec',
    '维基https://en.wikipedia.org/wiki/Foo_(bar)。',
    '无效链接 https:// 不应转换',
    '本地开发 http://localhost:8081/test',
  ].join('\n');

  const result = prepareMarkdownSource(input);

  assert.ok(result.includes('中文括号（<https://example.com/a>）结束'));
  assert.ok(result.includes('中文引号“<https://example.com/b>”结束'));
  assert.ok(result.includes('中文句号<https://example.com/c>。后面'));
  assert.ok(result.includes('冒号:<https://example.com:8443/path?a=1&b=2#sec>'));
  assert.ok(result.includes('维基<https://en.wikipedia.org/wiki/Foo_(bar)>。'));
  assert.ok(result.includes('无效链接 https:// 不应转换'));
  assert.ok(result.includes('本地开发 <http://localhost:8081/test>'));
});

test('preserves code segments, existing markdown links, angle autolinks, reference defs, and raw HTML attributes', () => {
  const input = [
    '行内代码 `https://inline.example.com` 不转换',
    '',
    '```ts',
    'const url = "https://fenced.example.com";',
    '```',
    '',
    '已有链接 [官网](https://example.com/docs(v1)) 保持原样',
    '尖括号 <https://already-autolink.example.com> 保持原样',
    '引用定义 [ref]: https://ref.example.com 不重复包裹吗?',
    '<div data-url="https://raw-attr.example.com">块</div>',
  ].join('\n');

  const result = prepareMarkdownSource(input);

  assert.ok(result.includes('`https://inline.example.com`'));
  assert.ok(result.includes('const url = "https://fenced.example.com";'));
  assert.ok(result.includes('[官网](https://example.com/docs(v1))'));
  assert.ok(result.includes('<https://already-autolink.example.com>'));
  assert.ok(!result.includes('<<https://already-autolink.example.com>>'));
  assert.ok(result.includes('<div data-url="https://raw-attr.example.com">块</div>'));
});

test('converts raw HTML anchor tags pasted inside Markdown content', () => {
  const input =
    '参考 <a href="https://example.com/guide" target="_blank">使用指南[v1]</a> 获取更多信息。';
  const result = prepareMarkdownSource(input);

  assert.equal(result, '参考 [使用指南\\[v1\\]](<https://example.com/guide>) 获取更多信息。');
});

test('HTML-only content (supplements / web-parsed topics & replies) preserves custom-label links, relative links, and linked images', () => {
  const html = [
    '<p>查看 <a href="/t/1263510">原帖地址</a> 和 <a href="/member/tester">tester</a></p>',
    '<p>外链：<a href="https://example.com/download?q=a&amp;b=1">点击下载</a></p>',
    '<p><a href="https://example.com/landing"><img src="https://cdn.example.com/banner.png" alt="banner"/></a></p>',
  ].join('\n');

  const content = stripHtml(html);
  const result = prepareMarkdownSource(content, html);

  assert.ok(result.includes('[原帖地址](<https://www.v2ex.com/t/1263510>)'));
  assert.ok(result.includes('[tester](<https://www.v2ex.com/member/tester>)'));
  assert.ok(result.includes('[点击下载](<https://example.com/download?q=a&b=1>)'));
  assert.ok(
    result.includes('[![banner](https://cdn.example.com/banner.png)](https://example.com/landing)'),
  );

  // When content is omitted (web-parsed or supplement fallback)
  const fallbackResult = prepareMarkdownSource(undefined, html);
  assert.equal(fallbackResult, result);
});

test('Imgur previews use dynamic _d.webp (maxwidth=1024) thumbnails while the gallery keeps original URLs in order', () => {
  const originals = [
    'https://i.imgur.com/OTMKXzH.png?source=topic#image',
    'https://example.com/other.png',
    'https://i.imgur.com/aB12Z.JPG',
  ];
  const markdown = prepareMarkdownSource(originals.join('\n'));
  const gallery = extractMarkdownImageUris(markdown);
  assert.deepEqual(
    gallery.map((uri) => getImgurPreviewUri(uri)),
    [
      'https://i.imgur.com/OTMKXzH_d.webp?maxwidth=1024&fidelity=grand',
      originals[1],
      'https://i.imgur.com/aB12Z_d.webp?maxwidth=1024&fidelity=grand',
    ],
  );
  assert.deepEqual(gallery, originals);
});

test('Imgur previews normalize existing variants, respect case-sensitive IDs, and skip GIFs/non-direct paths', () => {
  const preview = 'https://i.imgur.com/AbC1234_d.webp?maxwidth=1024&fidelity=grand';
  for (const uri of [
    'https://i.imgur.com/AbC1234',
    'http://I.IMGUR.COM/AbC1234.jpeg',
    'https://i.imgur.com/AbC1234_d.webp?maxwidth=640&shape=thumb',
    'https://i.imgur.com/AbC1234l.jpg',
    'https://i.imgur.com/AbC1234h.png',
    preview,
  ]) {
    assert.equal(getImgurPreviewUri(uri), preview);
  }
  // 7-char ID ending in lowercase `l` is not stripped; 6-char ID with `l` suffix replaces suffix
  assert.equal(
    getImgurPreviewUri('https://i.imgur.com/AbC123l.png'),
    'https://i.imgur.com/AbC123l_d.webp?maxwidth=1024&fidelity=grand',
  );
  assert.equal(
    getImgurPreviewUri('https://i.imgur.com/aB12Zl.png'),
    'https://i.imgur.com/aB12Z_d.webp?maxwidth=1024&fidelity=grand',
  );

  for (const uri of [
    'https://i.imgur.com/AbC1234.gif',
    'https://imgur.com/AbC1234.png',
    'https://i.imgur.com.example.org/AbC1234.png',
    'https://i.imgur.com/album/AbC1234.png',
    'https://i.imgur.com/AbC1234.mp4',
    'https://example.org/?url=https://i.imgur.com/AbC1234.png',
    'file:///AbC1234.png',
  ]) {
    assert.equal(getImgurPreviewUri(uri), uri);
  }
});

test('uploaded gallery uses dynamic _d.webp (maxwidth=640) thumbnails without changing local previews or post widths', () => {
  const original = 'https://i.imgur.com/AbC1234.png?foo=1';
  const tile = 'https://i.imgur.com/AbC1234_d.webp?maxwidth=640&fidelity=grand';
  assert.equal(getImgurPreviewUri(original, 'l'), tile);
  assert.equal(getImgurPreviewUri(getImgurPreviewUri(original), 'l'), tile);
  assert.equal(
    getImgurPreviewUri(original),
    'https://i.imgur.com/AbC1234_d.webp?maxwidth=1024&fidelity=grand',
  );
  for (const uri of ['file:///tmp/AbC1234.png', 'https://example.com/AbC1234.png']) {
    assert.equal(getImgurPreviewUri(uri, 'l'), uri);
  }
});

test('parseV2exInternalLink parses V2EX topic, reply anchor, node, and member URLs across hosts and formats', () => {
  assert.deepEqual(parseV2exInternalLink('https://v2ex.com/t/1222945#r_17799736'), {
    type: 'topic',
    topicId: '1222945',
    replyId: 17799736,
  });
  assert.deepEqual(parseV2exInternalLink('http://v2ex.com/t/1222945#r_17799736'), {
    type: 'topic',
    topicId: '1222945',
    replyId: 17799736,
  });
  assert.deepEqual(parseV2exInternalLink('https://www.v2ex.com/t/1222945?p=2#r_17799736'), {
    type: 'topic',
    topicId: '1222945',
    replyId: 17799736,
    page: 2,
  });
  assert.deepEqual(parseV2exInternalLink('https://v2ex.com/t/1222945/?p=2#r_17799736'), {
    type: 'topic',
    topicId: '1222945',
    replyId: 17799736,
    page: 2,
  });
  assert.deepEqual(parseV2exInternalLink('https://v2ex.com/t/1222945#reply38'), {
    type: 'topic',
    topicId: '1222945',
  });
  assert.deepEqual(parseV2exInternalLink('https://m.v2ex.com/t/1222945#r_17799736'), {
    type: 'topic',
    topicId: '1222945',
    replyId: 17799736,
  });
  assert.deepEqual(parseV2exInternalLink('https://v2ex.co/t/1222945#r_17799736'), {
    type: 'topic',
    topicId: '1222945',
    replyId: 17799736,
  });
  assert.deepEqual(parseV2exInternalLink('https://global.v2ex.co/t/1222945#r_17799736'), {
    type: 'topic',
    topicId: '1222945',
    replyId: 17799736,
  });
  assert.deepEqual(parseV2exInternalLink('//v2ex.com/t/1222945#r_17799736'), {
    type: 'topic',
    topicId: '1222945',
    replyId: 17799736,
  });
  assert.deepEqual(parseV2exInternalLink('v2ex.com/t/1222945#r_17799736'), {
    type: 'topic',
    topicId: '1222945',
    replyId: 17799736,
  });
  assert.deepEqual(parseV2exInternalLink('<https://v2ex.com/t/1222945#r_17799736>'), {
    type: 'topic',
    topicId: '1222945',
    replyId: 17799736,
  });

  // Relative paths with query/hash
  assert.deepEqual(parseV2exInternalLink('/t/1222945#r_17799736'), {
    type: 'topic',
    topicId: '1222945',
    replyId: 17799736,
  });
  assert.deepEqual(parseV2exInternalLink('/t/1222945?p=2#r_17799736'), {
    type: 'topic',
    topicId: '1222945',
    replyId: 17799736,
    page: 2,
  });
  assert.deepEqual(parseV2exInternalLink('/t/1222945#reply10'), {
    type: 'topic',
    topicId: '1222945',
  });
  assert.deepEqual(parseV2exInternalLink('/go/apple?p=2'), {
    type: 'node',
    name: 'apple',
  });
  assert.deepEqual(parseV2exInternalLink('/member/alice#replies'), {
    type: 'member',
    username: 'alice',
  });
  assert.deepEqual(parseV2exInternalLink('/u/alice?tab=topics'), {
    type: 'member',
    username: 'alice',
  });

  // Negative cases
  for (const invalid of [
    '',
    'https://notv2ex.com/t/1222945#r_17799736',
    'https://v2ex.com.evil.com/t/1222945',
    'https://v2ex.com/settings/tokens',
    'https://github.com/lusfern/v2pal',
    'javascript:alert(1)',
  ]) {
    assert.equal(parseV2exInternalLink(invalid), null, `Expected null for ${invalid}`);
  }
});

test('prepareMarkdownSource preserves V2EX topic reply links from bare URLs, CRLF HTML pairs, and standalone /t/ paths', () => {
  assert.equal(
    prepareMarkdownSource('https://v2ex.com/t/1222945#r_17799736'),
    '<https://v2ex.com/t/1222945#r_17799736>',
  );
  assert.equal(
    prepareMarkdownSource('参考：https://v2ex.com/t/1222945#r_17799736。'),
    '参考：<https://v2ex.com/t/1222945#r_17799736>。',
  );

  // CRLF in API content paired with rendered HTML anchors
  const crlfHtml =
    '<p>第一行<br/>看这条回复 <a href="/t/1222945#r_17799736">https://v2ex.com/t/1222945#r_17799736</a></p>';
  const crlfContent = stripHtml(crlfHtml).replace(/\n/g, '\r\n');
  assert.equal(
    prepareMarkdownSource(crlfContent, crlfHtml),
    '第一行\n看这条回复 [https://v2ex.com/t/1222945#r_17799736](<https://www.v2ex.com/t/1222945#r_17799736>)',
  );

  const absHtml =
    '<p>见 <a href="https://v2ex.com/t/1222945#r_17799736">https://v2ex.com/t/1222945#r_17799736</a></p>';
  assert.equal(
    prepareMarkdownSource(stripHtml(absHtml), absHtml),
    '见 <https://v2ex.com/t/1222945#r_17799736>',
  );

  // Standalone /t/ paths auto-link, while non-standalone paths and inline code stay untouched
  const pathInput = [
    '见 /t/1222945#r_17799736 回复',
    '跳过 /foo/t/1222945 和 /t/1222945/bar',
    '代码 `/t/1222945#r_17799736` 不转换',
  ].join('\n');
  const pathResult = prepareMarkdownSource(pathInput);
  assert.ok(
    pathResult.includes(
      '见 [/t/1222945#r_17799736](<https://www.v2ex.com/t/1222945#r_17799736>) 回复',
    ),
  );
  assert.ok(pathResult.includes('跳过 /foo/t/1222945 和 /t/1222945/bar'));
  assert.ok(pathResult.includes('代码 `/t/1222945#r_17799736` 不转换'));
});

test('whitelisted Imgur emojis stay inline with text and skip thumbnail rewriting', () => {
  const inlineText = [
    '太真实了 https://i.imgur.com/NIvxivj.png 笑死 https://i.imgur.com/h8edr5G.png',
    '蹲一个 https://i.imgur.com/YGIx7lh.png 和 https://i.imgur.com/hpVvbVh.png',
    '小红薯 https://i.imgur.com/HgxsUD2.png 加一 https://i.imgur.com/abBCCK9.png',
    '经典狗头 https://i.imgur.com/io2SM1h.png 愤怒 https://i.imgur.com/iMXxNxh.png',
  ].join('\n');

  const md = prepareMarkdownSource(inlineText);
  assert.equal(
    md,
    [
      '太真实了 ![](https://i.imgur.com/NIvxivj.png) 笑死 ![](https://i.imgur.com/h8edr5G.png)',
      '蹲一个 ![](https://i.imgur.com/YGIx7lh.png) 和 ![](https://i.imgur.com/hpVvbVh.png)',
      '小红薯 ![](https://i.imgur.com/HgxsUD2.png) 加一 ![](https://i.imgur.com/abBCCK9.png)',
      '经典狗头 ![](https://i.imgur.com/io2SM1h.png) 愤怒 ![](https://i.imgur.com/iMXxNxh.png)',
    ].join('\n'),
  );

  for (const uri of [
    'https://i.imgur.com/NIvxivj.png',
    'https://i.imgur.com/h8edr5G.png',
    'https://i.imgur.com/YGIx7lh.png',
    'https://i.imgur.com/hpVvbVh.png',
    'https://i.imgur.com/HgxsUD2.png',
    'https://i.imgur.com/abBCCK9.png',
    'https://i.imgur.com/io2SM1h.png',
    'https://i.imgur.com/iMXxNxh.png',
  ]) {
    assert.equal(getImgurPreviewUri(uri), uri);
    assert.equal(getImgurPreviewUri(uri, 'l'), uri);
  }

  // Non-whitelisted Imgur image alongside text is still promoted to a standalone block and uses `_d.webp` thumbnail
  const nonEmoji = prepareMarkdownSource('截图如下 https://i.imgur.com/OTMKXzH.png 请看');
  assert.equal(nonEmoji, '截图如下\n\n![](https://i.imgur.com/OTMKXzH.png)\n\n请看');
  assert.equal(
    getImgurPreviewUri('https://i.imgur.com/OTMKXzH.png'),
    'https://i.imgur.com/OTMKXzH_d.webp?maxwidth=1024&fidelity=grand',
  );

  // Leading inline emojis in lines, soft breaks, blockquotes, and list items get Word Joiner anchor
  // so native EnrichedMarkdownText keeps them inline (24px) rather than 340px block images.
  assert.equal(
    prepareMarkdownSource('https://i.imgur.com/io2SM1h.png 狗头保命'),
    '\u2060![](https://i.imgur.com/io2SM1h.png) 狗头保命',
  );
  assert.equal(
    prepareMarkdownSource('https://i.imgur.com/io2SM1h.png https://i.imgur.com/NIvxivj.png'),
    '\u2060![](https://i.imgur.com/io2SM1h.png) ![](https://i.imgur.com/NIvxivj.png)',
  );
  assert.equal(
    prepareMarkdownSource('第一行\nhttps://i.imgur.com/io2SM1h.png 哈哈'),
    '第一行\n\u2060![](https://i.imgur.com/io2SM1h.png) 哈哈',
  );
  assert.equal(
    prepareMarkdownSource('- https://i.imgur.com/io2SM1h.png'),
    '- \u2060![](https://i.imgur.com/io2SM1h.png)',
  );
  assert.equal(
    prepareMarkdownSource('> https://i.imgur.com/io2SM1h.png 确实'),
    '> \u2060![](https://i.imgur.com/io2SM1h.png) 确实',
  );

  // Standalone single emoji at root stays unanchored so it renders via BlockImage
  const standaloneEmojiMd = prepareMarkdownSource('https://i.imgur.com/io2SM1h.png');
  assert.equal(standaloneEmojiMd, '![](https://i.imgur.com/io2SM1h.png)');
  assert.deepEqual(extractMarkdownImageUris(standaloneEmojiMd), [
    'https://i.imgur.com/io2SM1h.png',
  ]);
  assert.deepEqual(
    extractMarkdownImageUris(prepareMarkdownSource('https://i.imgur.com/io2SM1h.png 狗头保命')),
    ['https://i.imgur.com/io2SM1h.png'],
  );
});

test('topic 1259361 web-scraped markdown_body reply restores headings, emphasis, blockquotes, lists, code blocks, and GFM tables', () => {
  const html = [
    '<div class="markdown_body"><h1>h1 Heading 8-)</h1>',
    '<h2>h2 Heading</h2>',
    '<hr/>',
    '<p><strong>Bold</strong> and <em>Italic</em> and <del>Strike</del> and inline <code>`</code> and <code>&lt;pre&gt;</code></p>',
    '<blockquote>',
    '<p>Outer quote</p>',
    '<blockquote>',
    '<p>Nested quote</p>',
    '</blockquote>',
    '</blockquote>',
    '<ul>',
    '<li>First item<ul><li>Sub item</li></ul></li>',
    '<li>Second item</li>',
    '</ul>',
    '<ol start="3">',
    '<li>Third</li>',
    '<li>Fourth</li>',
    '</ol>',
    '<pre><code class="language-js">const url = "https://example.com";\nconsole.log(&lt;div&gt;);\n</code></pre>',
    '<table>',
    '<thead>',
    '<tr><th align="left">Option</th><th align="center">Type</th><th align="right">Description</th></tr>',
    '</thead>',
    '<tbody>',
    '<tr><td align="left"><code>data</code></td><td align="center">a | b</td><td align="right">path to files</td></tr>',
    '<tr><td align="left">ext</td><td align="center">string</td><td align="right">file extension</td></tr>',
    '</tbody></table><p>After table</p>',
    '<h3><a href="https://github.com/markdown-it/markdown-it-emoji" rel="nofollow">Emojies</a></h3>',
    '</div>',
  ].join('\n');

  const content = stripHtml(html);
  const result = prepareMarkdownSource(content, html);

  assert.ok(result.includes('# h1 Heading 8-)'), `Missing h1:\n${result}`);
  assert.ok(result.includes('## h2 Heading'), `Missing h2:\n${result}`);
  assert.ok(result.includes('\n\n---\n\n'), `Missing hr:\n${result}`);
  assert.ok(
    result.includes('**Bold** and *Italic* and ~~Strike~~ and inline `` ` `` and `<pre>`'),
    `Missing inline styles/code:\n${result}`,
  );
  assert.ok(result.includes('> Outer quote\n>\n> > Nested quote'), `Missing nested blockquote:\n${result}`);
  assert.ok(result.includes('- First item\n  - Sub item\n- Second item'), `Missing nested ul:\n${result}`);
  assert.ok(result.includes('3. Third\n4. Fourth'), `Missing ordered list with start:\n${result}`);
  assert.ok(
    result.includes('```js\nconst url = "https://example.com";\nconsole.log(<div>);\n```'),
    `Missing fenced code block:\n${result}`,
  );
  assert.ok(
    result.includes(
      [
        '| Option | Type | Description |',
        '| :--- | :---: | ---: |',
        '| `data` | a \\| b | path to files |',
        '| ext | string | file extension |',
      ].join('\n'),
    ),
    `Missing GFM table:\n${result}`,
  );
  assert.ok(result.includes('| ext | string | file extension |\n\nAfter table'), `Missing table/paragraph break:\n${result}`);
  assert.ok(
    result.includes('### [Emojies](<https://github.com/markdown-it/markdown-it-emoji>)'),
    `Missing heading link:\n${result}`,
  );

  // Omitting content falls back to the exact same converted Markdown
  assert.equal(prepareMarkdownSource(undefined, html), result);
});

test('rich HTML without links or images still converts when content equals stripHtml(contentRendered)', () => {
  const html =
    '<div class="markdown_body"><p>普通文字 <strong>加粗</strong> 和 <code>npm test</code></p><table><thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table></div>';
  const result = prepareMarkdownSource(stripHtml(html), html);

  assert.ok(result.includes('普通文字 **加粗** 和 `npm test`'), `Got:\n${result}`);
  assert.ok(result.includes('| A | B |\n| --- | --- |\n| 1 | 2 |'), `Got:\n${result}`);
});

test('raw API Markdown content is preserved verbatim instead of overwritten by rendered HTML', () => {
  const rawMarkdown = '# Original Title\n\n| Col1 | Col2 |\n| --- | --- |\n| a | b |';
  const html =
    '<div class="markdown_body"><h1>Original Title</h1><table><thead><tr><th>Col1</th><th>Col2</th></tr></thead><tbody><tr><td>a</td><td>b</td></tr></tbody></table></div>';
  const result = prepareMarkdownSource(rawMarkdown, html);

  assert.equal(result, rawMarkdown);
});

test('upgradeInsecureImageUrl upgrades public http image URLs to https while preserving local, IP, and custom-port URLs', () => {
  assert.equal(
    upgradeInsecureImageUrl('http://diary-container.kylebing.cn/FhxH5P5-3I5x-oqPl88rssvplT4G'),
    'https://diary-container.kylebing.cn/FhxH5P5-3I5x-oqPl88rssvplT4G',
  );
  assert.equal(
    upgradeInsecureImageUrl('HTTP://cdn.example.com/img.png?w=600&h=400#top'),
    'https://cdn.example.com/img.png?w=600&h=400#top',
  );
  assert.equal(
    upgradeInsecureImageUrl('http://cdn.example.com:80/img.png'),
    'https://cdn.example.com/img.png',
  );

  for (const unchanged of [
    '',
    'https://diary-container.kylebing.cn/FhxH5P5-3I5x-oqPl88rssvplT4G',
    'file:///tmp/photo.png',
    'data:image/png;base64,abc',
    'http://localhost/img.png',
    'http://localhost:8081/img.png',
    'http://dev.localhost/img.png',
    'http://nas.local/img.png',
    'http://192.168.1.10/img.png',
    'http://127.0.0.1/img.png',
    'http://[::1]/img.png',
    'http://cdn.example.com:8080/img.png',
  ]) {
    assert.equal(upgradeInsecureImageUrl(unchanged), unchanged);
  }
});

test('topic 1266687 upgrades http:// images (including extensionless Qiniu URLs) to https:// without altering regular http:// links', () => {
  const apiContent = [
    '# 玫枫五笔输入法',
    '',
    '![macOS](http://diary-container.kylebing.cn/FhxH5P5-3I5x-oqPl88rssvplT4G)',
    '',
    '普通网页链接 http://example.com/docs 不应改写为 https',
    '裸图片链接 http://cdn.example.com/demo.png',
  ].join('\n');

  const apiRendered = [
    '<h1>玫枫五笔输入法</h1>',
    '<p><img alt="macOS" class="embedded_image" src="http://diary-container.kylebing.cn/FhxH5P5-3I5x-oqPl88rssvplT4G"/></p>',
    '<p>普通网页链接 <a href="http://example.com/docs">http://example.com/docs</a> 不应改写为 https</p>',
    '<p>裸图片链接 <a href="http://cdn.example.com/demo.png"><img src="http://cdn.example.com/demo.png"/></a></p>',
  ].join('\n');

  const fromApi = prepareMarkdownSource(apiContent, apiRendered);
  assert.ok(
    fromApi.includes('![macOS](https://diary-container.kylebing.cn/FhxH5P5-3I5x-oqPl88rssvplT4G)'),
    `Expected upgraded Markdown image, got:\n${fromApi}`,
  );
  assert.ok(
    fromApi.includes('![](https://cdn.example.com/demo.png)'),
    `Expected upgraded bare image URL, got:\n${fromApi}`,
  );
  assert.ok(
    fromApi.includes('<http://example.com/docs>'),
    `Expected non-image http link to stay http, got:\n${fromApi}`,
  );
  assert.deepEqual(extractMarkdownImageUris(fromApi), [
    'https://diary-container.kylebing.cn/FhxH5P5-3I5x-oqPl88rssvplT4G',
    'https://cdn.example.com/demo.png',
  ]);

  // Web-scraped HTML-only path (including redundant <a><img></a> wrapping an extensionless http image)
  const webHtml = [
    '<div class="markdown_body">',
    '<p><a href="http://diary-container.kylebing.cn/FhxH5P5-3I5x-oqPl88rssvplT4G">' +
      '<img alt="macOS" src="http://diary-container.kylebing.cn/FhxH5P5-3I5x-oqPl88rssvplT4G"/></a></p>',
    '<p><a href="http://example.com/docs">文档</a></p>',
    '</div>',
  ].join('\n');
  const fromWeb = prepareMarkdownSource(stripHtml(webHtml), webHtml);
  assert.equal(
    fromWeb,
    '![macOS](https://diary-container.kylebing.cn/FhxH5P5-3I5x-oqPl88rssvplT4G)\n\n[文档](<http://example.com/docs>)',
  );
});

test('prepareMarkdownSource handles CRLF in web contentRendered and deeply nested unclosed HTML without crashing', () => {
  // CRLF in contentRendered must not bypass htmlToMarkdown
  const crlfHtml =
    '<div class="markdown_body">\r\n<h2>更新日志</h2>\r\n<p>详见 <a href="https://example.com/v2">说明</a></p>\r\n</div>';
  const crlfResult = prepareMarkdownSource(stripHtml(crlfHtml), crlfHtml);
  assert.ok(
    crlfResult.includes('## 更新日志'),
    `Expected heading preserved for CRLF web HTML, got:\n${crlfResult}`,
  );
  assert.ok(
    crlfResult.includes('[说明](<https://example.com/v2>)'),
    `Expected link preserved for CRLF web HTML, got:\n${crlfResult}`,
  );

  // Pathological deeply nested unclosed HTML must not throw RangeError (stack overflow)
  const deeplyNested = '<div>'.repeat(1500) + '深层文本' + '</div>'.repeat(1500);
  const nestedResult = prepareMarkdownSource('', deeplyNested);
  assert.equal(nestedResult, '深层文本');
});

test('isLikelyInlineEmoji recognizes emoji alt patterns, Bilibili emotes, and dynamically learned Imgur emojis', () => {
  clearImgurPreviewFallbackCache();

  assert.equal(isLikelyInlineEmoji('https://i.imgur.com/Tn5AT47.png', '[doge]'), true);
  assert.equal(isLikelyInlineEmoji('https://i.imgur.com/Tn5AT47.png', ':smile:'), true);
  assert.equal(isLikelyInlineEmoji('https://i.imgur.com/Tn5AT47.png', '表情'), true);
  assert.equal(isLikelyInlineEmoji('https://i0.hdslb.com/bfs/emote/123456.png'), true);

  // Non-emoji alts must not false-positive
  assert.equal(isLikelyInlineEmoji('https://i.imgur.com/Tn5AT47.png', '[1]'), false);
  assert.equal(isLikelyInlineEmoji('https://i.imgur.com/Tn5AT47.png', '[图1]'), false);
  assert.equal(isLikelyInlineEmoji('https://i.imgur.com/Tn5AT47.png', 'macOS'), false);

  // Emoji alt keeps non-whitelisted Imgur image inline alongside text
  assert.equal(
    prepareMarkdownSource('哈哈哈 ![[doge]](https://i.imgur.com/Tn5AT47.png) 笑死'),
    '哈哈哈 ![[doge]](https://i.imgur.com/Tn5AT47.png) 笑死',
  );

  // Dynamically learned Imgur emoji keeps bare URL inline on subsequent parses
  recordDetectedImgurEmojiUri('https://i.imgur.com/Tn5AT47.png');
  assert.equal(
    prepareMarkdownSource('确实如此 https://i.imgur.com/Tn5AT47.png'),
    '确实如此 ![](https://i.imgur.com/Tn5AT47.png)',
  );
  clearImgurPreviewFallbackCache();
});
