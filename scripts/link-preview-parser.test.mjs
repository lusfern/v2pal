// Run with node --test scripts/link-preview-parser.test.mjs (Node 24).
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { after, test } from 'node:test';

const hooks = registerHooks({
  resolve(name, context, next) {
    if (name === 'expo-router') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent(
            'export const useNavigation = () => ({ isFocused: () => true, addListener: () => () => {} });',
          ),
      };
    }
    if (name === 'react-native') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent(
            'export const AppState = { addEventListener: () => ({ remove() {} }) }; export const Dimensions = { get: () => ({ width: 390, height: 844 }) };',
          ),
      };
    }
    if (name === '@/api/v1') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent(
            'export const v1 = { topics: { get: async () => null }, nodes: { get: async () => null } };',
          ),
      };
    }
    if (name === '@/api/parsers') {
      return {
        shortCircuit: true,
        url: new URL('../src/api/parsers.ts', import.meta.url).href,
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
    if (name === '@/utils/format') {
      return {
        shortCircuit: true,
        url: 'data:text/javascript,' + encodeURIComponent('export const normalizeAvatarUrl = (x) => x;'),
      };
    }
    if (name.startsWith('@/components/rich-content/') || name.startsWith('@/api/')) {
      return {
        shortCircuit: true,
        url: new URL('../src/' + name.slice(2) + '.ts', import.meta.url).href,
      };
    }
    return next(name, context);
  },
});

const { prepareMarkdownSource } = await import('../src/components/rich-content/parser.ts');
const { extractLinkPreviews, parseLinkPreviewUrl, MAX_LINK_PREVIEWS } = await import(
  '../src/components/rich-content/link-preview/parser.ts'
);
const { isVideoMeasuredOffscreen } = await import(
  '../src/components/rich-content/link-preview/videoPlayerStore.ts'
);
const { fetchLinkPreviewData, resetGitHubPreviewRateLimitForTest } = await import(
  '../src/components/rich-content/link-preview/fetchers.ts'
);
const {
  BILIBILI_EMBED_ORIGIN,
  buildBilibiliEmbedHtml,
  buildBilibiliEmbedUrl,
  parseBilibiliPlaybackParams,
  shouldAllowBilibiliWebViewRequest,
} = await import('../src/components/rich-content/link-preview/videoEmbed.ts');

after(() => {
  hooks.deregister();
});

test('extractLinkPreviews short-circuits plain text replies with shared empty array', () => {
  const plain = '这是一条纯文本回复，没有任何链接，只讨论技术问题。';
  const a = extractLinkPreviews(plain);
  const b = extractLinkPreviews(plain);
  assert.equal(a.length, 0);
  assert.equal(a, b);
  assert.equal(extractLinkPreviews('').length, 0);
});

test('parseLinkPreviewUrl parses V2EX topic and node URLs and skips currentTopicId', () => {
  assert.deepEqual(parseLinkPreviewUrl('https://www.v2ex.com/t/1024567?p=2#r_998877'), {
    kind: 'v2ex_topic',
    key: 'v2ex_topic:1024567',
    url: 'https://www.v2ex.com/t/1024567?p=2#r_998877',
    topicId: 1024567,
    replyId: 998877,
    page: 2,
  });

  assert.deepEqual(parseLinkPreviewUrl('/t/1024567'), {
    kind: 'v2ex_topic',
    key: 'v2ex_topic:1024567',
    url: 'https://www.v2ex.com/t/1024567',
    topicId: 1024567,
  });

  // Self-reference topic is skipped when currentTopicId matches
  assert.equal(parseLinkPreviewUrl('https://v2ex.com/t/1024567#r_123', { currentTopicId: 1024567 }), null);

  assert.deepEqual(parseLinkPreviewUrl('https://v2ex.co/go/apple'), {
    kind: 'v2ex_node',
    key: 'v2ex_node:apple',
    url: 'https://v2ex.co/go/apple',
    nodeName: 'apple',
  });

  assert.deepEqual(parseLinkPreviewUrl('/go/Create'), {
    kind: 'v2ex_node',
    key: 'v2ex_node:create',
    url: 'https://www.v2ex.com/go/Create',
    nodeName: 'Create',
  });

  // Member and world links are not preview cards
  assert.equal(parseLinkPreviewUrl('https://www.v2ex.com/member/livid'), null);
  assert.equal(parseLinkPreviewUrl('https://www.v2ex.com/world'), null);
});

test('parseLinkPreviewUrl parses YouTube URL variants', () => {
  const variants = [
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s',
    'https://m.youtube.com/watch?v=dQw4w9WgXcQ',
    'https://music.youtube.com/watch?v=dQw4w9WgXcQ',
    'https://youtu.be/dQw4w9WgXcQ?si=abcdef',
    'https://www.youtube.com/shorts/dQw4w9WgXcQ',
    'https://www.youtube.com/live/dQw4w9WgXcQ?feature=share',
    'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ',
  ];

  for (const url of variants) {
    const parsed = parseLinkPreviewUrl(url);
    assert.ok(parsed, `Expected YouTube match for ${url}`);
    assert.equal(parsed.kind, 'youtube');
    assert.equal(parsed.videoId, 'dQw4w9WgXcQ');
    assert.equal(parsed.key, 'youtube:dQw4w9WgXcQ');
  }

  // Invalid / non-video YouTube URLs
  assert.equal(parseLinkPreviewUrl('https://www.youtube.com/@mkbhd'), null);
  assert.equal(parseLinkPreviewUrl('https://www.youtube.com/watch?v=short'), null);
});

test('parseLinkPreviewUrl parses Twitter / X URL variants', () => {
  const variants = [
    'https://twitter.com/jack/status/20',
    'https://x.com/vercel/status/1899123456789012345?s=20',
    'https://mobile.x.com/openai/status/1899123456789012345',
    'https://fxtwitter.com/expo/status/1899123456789012345',
  ];

  // tweetId '20' is too short (< 5 digits) so rejected; valid tweet IDs succeed
  assert.equal(parseLinkPreviewUrl(variants[0]), null);

  for (const url of variants.slice(1)) {
    const parsed = parseLinkPreviewUrl(url);
    assert.ok(parsed, `Expected Twitter match for ${url}`);
    assert.equal(parsed.kind, 'twitter');
    assert.equal(parsed.tweetId, '1899123456789012345');
    assert.equal(parsed.key, 'twitter:1899123456789012345');
  }

  assert.equal(parseLinkPreviewUrl('https://x.com/home'), null);
  assert.equal(parseLinkPreviewUrl('https://twitter.com/vercel'), null);
});

test('parseLinkPreviewUrl parses GitHub repo, issue, PR, and release URLs', () => {
  assert.deepEqual(parseLinkPreviewUrl('https://github.com/expo/expo'), {
    kind: 'github',
    key: 'github:repo:expo/expo',
    url: 'https://github.com/expo/expo',
    owner: 'expo',
    repo: 'expo',
    subType: 'repo',
  });

  assert.deepEqual(parseLinkPreviewUrl('https://github.com/Expo/Expo.git'), {
    kind: 'github',
    key: 'github:repo:expo/expo',
    url: 'https://github.com/Expo/Expo.git',
    owner: 'Expo',
    repo: 'Expo',
    subType: 'repo',
  });

  assert.deepEqual(parseLinkPreviewUrl('https://github.com/facebook/react/issues/12345'), {
    kind: 'github',
    key: 'github:issue:facebook/react:12345',
    url: 'https://github.com/facebook/react/issues/12345',
    owner: 'facebook',
    repo: 'react',
    subType: 'issue',
    number: 12345,
  });

  assert.deepEqual(parseLinkPreviewUrl('https://github.com/facebook/react/pull/6789/files'), {
    kind: 'github',
    key: 'github:pr:facebook/react:6789',
    url: 'https://github.com/facebook/react/pull/6789/files',
    owner: 'facebook',
    repo: 'react',
    subType: 'pr',
    number: 6789,
  });

  assert.deepEqual(parseLinkPreviewUrl('https://github.com/oven-sh/bun/releases/tag/bun-v1.2.0'), {
    kind: 'github',
    key: 'github:release:oven-sh/bun:bun-v1.2.0',
    url: 'https://github.com/oven-sh/bun/releases/tag/bun-v1.2.0',
    owner: 'oven-sh',
    repo: 'bun',
    subType: 'release',
    tag: 'bun-v1.2.0',
  });

  // Reserved or unsupported GitHub paths
  assert.equal(parseLinkPreviewUrl('https://github.com/settings/tokens'), null);
  assert.equal(parseLinkPreviewUrl('https://github.com/explore/trending'), null);
  assert.equal(parseLinkPreviewUrl('https://github.com/expo/expo/blob/main/README.md'), null);
});

test('parseLinkPreviewUrl parses Bilibili and App Store URLs', () => {
  assert.deepEqual(
    parseLinkPreviewUrl('https://www.bilibili.com/video/BV1xx411c7mD/?p=2&spm_id_from=333'),
    {
      kind: 'bilibili',
      key: 'bilibili:BV1xx411c7mD',
      url: 'https://www.bilibili.com/video/BV1xx411c7mD/?p=2&spm_id_from=333',
      bvid: 'BV1xx411c7mD',
    },
  );

  assert.deepEqual(parseLinkPreviewUrl('https://m.bilibili.com/video/BV1GJ411x7h7'), {
    kind: 'bilibili',
    key: 'bilibili:BV1GJ411x7h7',
    url: 'https://m.bilibili.com/video/BV1GJ411x7h7',
    bvid: 'BV1GJ411x7h7',
  });

  assert.deepEqual(parseLinkPreviewUrl('http://www.bilibili.com/video/av5483091/'), {
    kind: 'bilibili',
    key: 'bilibili:av5483091',
    url: 'http://www.bilibili.com/video/av5483091/',
    aid: '5483091',
  });

  assert.deepEqual(parseLinkPreviewUrl('https://m.bilibili.com/video/AV170001'), {
    kind: 'bilibili',
    key: 'bilibili:av170001',
    url: 'https://m.bilibili.com/video/AV170001',
    aid: '170001',
  });

  assert.equal(parseLinkPreviewUrl('https://www.bilibili.com/video/invalid123'), null);

  assert.deepEqual(
    parseLinkPreviewUrl('https://apps.apple.com/cn/app/v2pal/id6740000001?mt=8'),
    {
      kind: 'appstore',
      key: 'appstore:6740000001',
      url: 'https://apps.apple.com/cn/app/v2pal/id6740000001?mt=8',
      trackId: '6740000001',
      country: 'cn',
    },
  );

  assert.deepEqual(parseLinkPreviewUrl('https://apps.apple.com/us/app/id389801252'), {
    kind: 'appstore',
    key: 'appstore:389801252',
    url: 'https://apps.apple.com/us/app/id389801252',
    trackId: '389801252',
    country: 'us',
  });

  assert.deepEqual(parseLinkPreviewUrl('https://apps.apple.com/app/id389801252'), {
    kind: 'appstore',
    key: 'appstore:389801252',
    url: 'https://apps.apple.com/app/id389801252',
    trackId: '389801252',
    country: 'cn',
  });
});

test('extractLinkPreviews skips code blocks, inline code, and markdown images', () => {
  const markdown = [
    '```ts',
    'const repo = "https://github.com/inside/fenced-backticks";',
    '```',
    '',
    '~~~bash',
    'curl https://github.com/inside/fenced-tildes',
    '~~~',
    '',
    '行内代码 `https://github.com/inside/inline-code` 以及 ``https://youtu.be/dQw4w9WgXcQ`` 不应提取',
    '图片 ![cover](https://github.com/inside/image-url) 不应提取',
    '正文里的有效链接：https://github.com/expo/expo。',
    '以及相对站内链接 [苹果节点](/go/apple)！',
  ].join('\n');

  const items = extractLinkPreviews(markdown);
  assert.deepEqual(
    items.map((item) => item.key),
    ['github:repo:expo/expo', 'v2ex_node:apple'],
  );
});

test('extractLinkPreviews deduplicates URL variants and caps at MAX_LINK_PREVIEWS', () => {
  const markdown = [
    '看这个视频 https://youtu.be/dQw4w9WgXcQ 和 https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    '推文 https://twitter.com/vercel/status/1899123456789012345 和 https://x.com/vercel/status/1899123456789012345',
    '仓库 [Expo](https://github.com/expo/expo) 和 <https://github.com/Expo/Expo.git>',
    '第四个：https://www.bilibili.com/video/BV1xx411c7mD',
    '第五个：https://apps.apple.com/cn/app/id389801252',
    '第六个：https://www.v2ex.com/t/1024567',
    '第七个应被截断：https://www.v2ex.com/go/apple',
  ].join('\n');

  const items = extractLinkPreviews(markdown);
  assert.equal(items.length, MAX_LINK_PREVIEWS);
  assert.deepEqual(
    items.map((item) => item.key),
    [
      'youtube:dQw4w9WgXcQ',
      'twitter:1899123456789012345',
      'github:repo:expo/expo',
      'bilibili:BV1xx411c7mD',
      'appstore:389801252',
      'v2ex_topic:1024567',
    ],
  );

  const customCapped = extractLinkPreviews(markdown, { maxCount: 2 });
  assert.equal(customCapped.length, 2);
});

test('embedded video iframe HTML in contentRendered or content is preserved and extracted', () => {
  const ytIframeHtml =
    '<div class="embedded_video_wrapper"><iframe src="https://www.youtube.com/embed/D7TB8b2t3QE" class="embedded_video" allowfullscreen="" type="text/html" id="ytplayer" frameborder="0"></iframe></div>';

  // Case 1: Only contentRendered is provided (e.g. web-parsed topic/reply)
  const mdFromRendered = prepareMarkdownSource('', ytIframeHtml);
  const ytFromRendered = extractLinkPreviews(mdFromRendered);
  assert.deepEqual(ytFromRendered, [
    {
      kind: 'youtube',
      key: 'youtube:D7TB8b2t3QE',
      url: 'https://www.youtube.com/watch?v=D7TB8b2t3QE',
      videoId: 'D7TB8b2t3QE',
    },
  ]);

  // Case 2: Rich HTML with paragraph + embedded video wrapper (htmlToMarkdown path)
  const richHtml = `<p>分享一个视频：</p>${ytIframeHtml}<p><strong>很好看</strong></p>`;
  const mdFromRich = prepareMarkdownSource('', richHtml);
  assert.deepEqual(
    extractLinkPreviews(mdFromRich).map((i) => i.key),
    ['youtube:D7TB8b2t3QE'],
  );

  // Case 3: Bilibili player iframe (protocol-relative src with aid and bvid)
  const biliIframeHtml =
    '<div class="embedded_video_wrapper"><iframe src="//player.bilibili.com/player.html?aid=5483091&page=1"></iframe></div>';
  const mdFromBili = prepareMarkdownSource('', biliIframeHtml);
  assert.deepEqual(extractLinkPreviews(mdFromBili), [
    {
      kind: 'bilibili',
      key: 'bilibili:av5483091',
      url: 'https://www.bilibili.com/video/av5483091',
      aid: '5483091',
    },
  ]);
});

test('isVideoMeasuredOffscreen never kills fullscreen or landscape-rotated video playback', () => {
  // Normal visible card in portrait
  assert.equal(
    isVideoMeasuredOffscreen({
      x: 16,
      y: 300,
      width: 358,
      height: 200,
      windowWidth: 390,
      windowHeight: 844,
      initialWindowWidth: 390,
      initialWindowHeight: 844,
      isFullscreen: false,
    }),
    false,
  );

  // Portrait card rotated into landscape fullscreen (y=450 now > windowHeight=390)
  assert.equal(
    isVideoMeasuredOffscreen({
      x: 16,
      y: 450,
      width: 358,
      height: 200,
      windowWidth: 844,
      windowHeight: 390,
      initialWindowWidth: 390,
      initialWindowHeight: 844,
      isFullscreen: false,
    }),
    false,
  );

  // Android Modal fullscreen hides underlying WebView rootView -> width/height=0
  assert.equal(
    isVideoMeasuredOffscreen({
      x: 0,
      y: 0,
      width: 0,
      height: 0,
      windowWidth: 390,
      windowHeight: 844,
      initialWindowWidth: 390,
      initialWindowHeight: 844,
      isFullscreen: true,
    }),
    false,
  );

  // Scrolled off-screen vertically or horizontally while not fullscreen -> stop
  assert.equal(
    isVideoMeasuredOffscreen({
      x: 16,
      y: -240,
      width: 358,
      height: 200,
      windowWidth: 390,
      windowHeight: 844,
      initialWindowWidth: 390,
      initialWindowHeight: 844,
      isFullscreen: false,
    }),
    true,
  );
  assert.equal(
    isVideoMeasuredOffscreen({
      x: 400,
      y: 300,
      width: 358,
      height: 200,
      windowWidth: 390,
      windowHeight: 844,
      initialWindowWidth: 390,
      initialWindowHeight: 844,
      isFullscreen: false,
    }),
    true,
  );
});

test('fetchLinkPreviewData throws on abort/transient errors instead of caching null, returns null on 404, and cools down GitHub 429', async () => {
  const originalFetch = globalThis.fetch;
  const dummyQueryClient = {
    getQueryData: () => undefined,
    getQueriesData: () => [],
  };

  try {
    resetGitHubPreviewRateLimitForTest();

    // 1. Pre-aborted signal must throw AbortError (must not resolve null)
    const aborted = new AbortController();
    aborted.abort();
    await assert.rejects(
      () =>
        fetchLinkPreviewData(
          {
            kind: 'github',
            key: 'github:repo:expo/expo',
            url: 'https://github.com/expo/expo',
            subType: 'repo',
            owner: 'expo',
            repo: 'expo',
          },
          dummyQueryClient,
          aborted.signal,
        ),
      (err) => err?.name === 'AbortError',
    );

    // 2. Network failure must throw transient error (not resolve null)
    globalThis.fetch = async () => {
      throw new TypeError('Network request failed');
    };
    await assert.rejects(
      () =>
        fetchLinkPreviewData(
          {
            kind: 'bilibili',
            key: 'bilibili:BV1xx411c7mD',
            url: 'https://www.bilibili.com/video/BV1xx411c7mD',
            bvid: 'BV1xx411c7mD',
          },
          dummyQueryClient,
        ),
      /transiently/,
    );

    // 3. Definitive 404 resolves null
    globalThis.fetch = async () => ({
      ok: false,
      status: 404,
      headers: new Headers(),
      json: async () => ({}),
    });
    const notFound = await fetchLinkPreviewData(
      {
        kind: 'github',
        key: 'github:repo:nonexistent/repo',
        url: 'https://github.com/nonexistent/repo',
        subType: 'repo',
        owner: 'nonexistent',
        repo: 'repo',
      },
      dummyQueryClient,
    );
    assert.equal(notFound, null);

    // 4. GitHub 429 triggers cooldown and skips subsequent HTTP requests
    let ghCalls = 0;
    globalThis.fetch = async () => {
      ghCalls += 1;
      return {
        ok: false,
        status: 429,
        headers: new Headers(),
        json: async () => ({}),
      };
    };
    const ghTarget = {
      kind: 'github',
      key: 'github:repo:expo/expo',
      url: 'https://github.com/expo/expo',
      subType: 'repo',
      owner: 'expo',
      repo: 'expo',
    };
    await assert.rejects(() => fetchLinkPreviewData(ghTarget, dummyQueryClient), /HTTP 429/);
    await assert.rejects(() => fetchLinkPreviewData(ghTarget, dummyQueryClient), /rate limited/);
    assert.equal(ghCalls, 1);

    // 5. Bilibili preview resolves matching cid for multi-part (?p=2) and default (?p=1) URLs
    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      headers: new Headers(),
      json: async () => ({
        code: 0,
        data: {
          bvid: 'BV1xx411c7mD',
          aid: 170001,
          cid: 11111,
          pages: [
            { page: 1, cid: 11111 },
            { page: 2, cid: 22222 },
          ],
          title: 'Multi-part Bilibili Video',
          pic: 'http://i0.hdslb.com/bfs/archive/cover.jpg',
          duration: 125,
          owner: { name: 'UP主' },
          stat: { view: 9876 },
        },
      }),
    });

    const p2Data = await fetchLinkPreviewData(
      {
        kind: 'bilibili',
        key: 'bilibili:BV1xx411c7mD',
        url: 'https://www.bilibili.com/video/BV1xx411c7mD/?p=2&t=45',
        bvid: 'BV1xx411c7mD',
      },
      dummyQueryClient,
    );
    assert.equal(p2Data?.cid, 22222);
    assert.equal(p2Data?.coverUrl, 'https://i0.hdslb.com/bfs/archive/cover.jpg');

    const p1Data = await fetchLinkPreviewData(
      {
        kind: 'bilibili',
        key: 'bilibili:BV1xx411c7mD',
        url: 'https://www.bilibili.com/video/BV1xx411c7mD',
        bvid: 'BV1xx411c7mD',
      },
      dummyQueryClient,
    );
    assert.equal(p1Data?.cid, 11111);
  } finally {
    resetGitHubPreviewRateLimitForTest();
    globalThis.fetch = originalFetch;
  }
});

test('Bilibili inline embed builder and WebView navigation guard', () => {
  assert.deepEqual(parseBilibiliPlaybackParams('https://www.bilibili.com/video/BV1xx411c7mD/?p=3&t=92.8'), {
    page: 3,
    startSec: 92,
  });
  assert.deepEqual(parseBilibiliPlaybackParams('https://player.bilibili.com/player.html?aid=5483091&page=2'), {
    page: 2,
  });
  assert.deepEqual(parseBilibiliPlaybackParams('not-a-url'), { page: 1 });

  const embedUrl = buildBilibiliEmbedUrl({
    bvid: 'BV1xx411c7mD',
    cid: 22222,
    page: 2,
    startSec: 45,
  });
  assert.ok(embedUrl);
  const parsed = new URL(embedUrl);
  assert.equal(parsed.origin, 'https://player.bilibili.com');
  assert.equal(parsed.pathname, '/player.html');
  assert.equal(parsed.searchParams.get('bvid'), 'BV1xx411c7mD');
  assert.equal(parsed.searchParams.get('cid'), '22222');
  assert.equal(parsed.searchParams.get('p'), '2');
  assert.equal(parsed.searchParams.get('t'), '45');
  assert.equal(parsed.searchParams.get('autoplay'), '1');
  assert.equal(parsed.searchParams.get('high_quality'), '1');
  assert.equal(parsed.searchParams.get('danmaku'), '0');
  assert.equal(parsed.searchParams.get('isOutside'), 'true');

  const aidEmbedUrl = buildBilibiliEmbedUrl({ aid: 5483091 });
  assert.ok(aidEmbedUrl?.includes('aid=5483091'));
  assert.equal(buildBilibiliEmbedUrl({}), null);

  const html = buildBilibiliEmbedHtml(embedUrl);
  assert.ok(html.includes('sandbox="allow-scripts allow-same-origin allow-presentation"'));
  assert.ok(html.includes('allowfullscreen'));
  assert.ok(html.includes('fullscreenchange'));
  assert.ok(html.includes('https://player.bilibili.com/player.html?'));

  assert.equal(shouldAllowBilibiliWebViewRequest('about:blank'), true);
  assert.equal(shouldAllowBilibiliWebViewRequest(BILIBILI_EMBED_ORIGIN), true);
  assert.equal(shouldAllowBilibiliWebViewRequest(`${BILIBILI_EMBED_ORIGIN}/`), true);
  assert.equal(shouldAllowBilibiliWebViewRequest(embedUrl), true);
  assert.equal(
    shouldAllowBilibiliWebViewRequest('https://www.bilibili.com/blackboard/html5mobileplayer.html?bvid=BV1xx411c7mD'),
    true,
  );
  // Block app-jump schemes and redirects out of the inline player
  assert.equal(shouldAllowBilibiliWebViewRequest('bilibili://video/170001'), false);
  assert.equal(shouldAllowBilibiliWebViewRequest('https://m.bilibili.com/video/BV1xx411c7mD'), false);
  assert.equal(shouldAllowBilibiliWebViewRequest('https://www.bilibili.com/video/BV1xx411c7mD'), false);
  assert.equal(shouldAllowBilibiliWebViewRequest('https://dl.hdslb.com/mobile/latest'), false);
  assert.equal(shouldAllowBilibiliWebViewRequest(''), false);
});

test('extractLinkPreviews caches results by markdown and options without cross-contaminating options', () => {
  const md = 'https://www.v2ex.com/t/1024567 和 https://github.com/expo/expo';
  const first = extractLinkPreviews(md, { maxCount: 2 });
  const second = extractLinkPreviews(md, { maxCount: 2 });
  assert.equal(first, second);
  assert.deepEqual(
    first.map((item) => item.key),
    ['v2ex_topic:1024567', 'github:repo:expo/expo'],
  );

  const limited = extractLinkPreviews(md, { maxCount: 1 });
  assert.equal(limited.length, 1);
  assert.equal(limited[0].key, 'v2ex_topic:1024567');

  const excludingCurrent = extractLinkPreviews(md, { maxCount: 2, currentTopicId: 1024567 });
  assert.deepEqual(
    excludingCurrent.map((item) => item.key),
    ['github:repo:expo/expo'],
  );
});
