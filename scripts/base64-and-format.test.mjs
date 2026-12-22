// Run with node --test scripts/base64-and-format.test.mjs (Node 24).
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

const {
  encodeTextToBase64,
  decodeBase64Text,
  canDecodeBase64Again,
  detectBase64Candidates,
} = await import('../src/utils/base64.ts');
const {
  formatRelativeTime,
  formatViewedTime,
  formatUploadedTime,
  formatDate,
  formatCount,
  normalizeAvatarUrl,
} = await import('../src/utils/format.ts');

const originalDateNow = Date.now;

afterEach(() => {
  Date.now = originalDateNow;
});

function bytesToBase64(bytes) {
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
}

test('encodeTextToBase64 encodes ASCII, Chinese, emoji, and empty string', () => {
  assert.equal(encodeTextToBase64(''), '');
  assert.equal(encodeTextToBase64('hello v2ex'), 'aGVsbG8gdjJleA==');
  assert.equal(encodeTextToBase64('你好 V2EX 🚀'), '5L2g5aW9IFYyRVgg8J+agA==');
});

test('decodeBase64Text decodes standard, URL-safe, unpadded, and whitespace-wrapped Base64', () => {
  const sample = '你好?a=1&b=🚀';
  const standard = encodeTextToBase64(sample);
  assert.deepEqual(decodeBase64Text(standard), {
    ok: true,
    decoded: sample,
    normalizedInput: standard,
  });

  // URL-safe without padding and with internal whitespace/newlines
  const urlSafeBytes = encodeTextToBase64('>>??<<~~');
  const urlSafeNoPad = urlSafeBytes.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const spaced = `${urlSafeNoPad.slice(0, 4)} \n ${urlSafeNoPad.slice(4)}`;
  const res = decodeBase64Text(spaced);
  assert.equal(res.ok, true);
  assert.equal(res.decoded, '>>??<<~~');
});

test('decodeBase64Text strips surrounding punctuation and extracts embedded tokens cleanly', () => {
  const encoded = encodeTextToBase64('test_wechat_id');
  const wrapped = `「(${encoded})」`;
  const strippedRes = decodeBase64Text(wrapped);
  assert.equal(strippedRes.ok, true);
  assert.equal(strippedRes.decoded, 'test_wechat_id');

  // Prose containing a short unpadded noise token (< 6 chars) and a valid longer embedded token
  const target = encodeTextToBase64('wx_v2pal_user');
  const prose = `请联系 abcd 或微信：${target} 谢谢`;
  const embeddedRes = decodeBase64Text(prose);
  assert.equal(embeddedRes.ok, true);
  assert.equal(embeddedRes.decoded, 'wx_v2pal_user');
  assert.equal(embeddedRes.normalizedInput, target);

  // Shortest padded token vs longer token: prefers longest valid token
  const shortTok = encodeTextToBase64('hi!');
  const longTok = encodeTextToBase64('longer_contact_id');
  const multi = `${shortTok} and ${longTok}`;
  const multiRes = decodeBase64Text(multi);
  assert.equal(multiRes.ok, true);
  assert.equal(multiRes.decoded, 'longer_contact_id');
});

test('decodeBase64Text rejects empty, malformed, control-char, and non-strict UTF-8 inputs', () => {
  assert.deepEqual(decodeBase64Text('   \n '), { ok: false, error: '未选中任何文字' });
  assert.equal(decodeBase64Text('abcde').ok, false); // unpadded length % 4 === 1
  assert.equal(decodeBase64Text('not!base64*text').ok, false);

  const badUtf8Payloads = [
    bytesToBase64([0xc0, 0xaf]), // 2-byte overlong '/'
    bytesToBase64([0xe0, 0x80, 0xaf]), // 3-byte overlong
    bytesToBase64([0xf0, 0x80, 0x80, 0xaf]), // 4-byte overlong
    bytesToBase64([0xed, 0xa0, 0x80]), // UTF-16 high surrogate U+D800
    bytesToBase64([0xf4, 0x90, 0x80, 0x80]), // > U+10FFFF
    bytesToBase64([0xe4, 0xb8]), // truncated 3-byte sequence
    bytesToBase64([0x00, 0x41]), // disallowed NUL
    bytesToBase64([0x07, 0x41]), // disallowed BEL
    bytesToBase64([0x7f, 0x41]), // disallowed DEL
    bytesToBase64([0xef, 0xbf, 0xbd]), // disallowed U+FFFD replacement char
  ];

  for (const payload of badUtf8Payloads) {
    assert.equal(decodeBase64Text(payload).ok, false, `Should reject ${payload}`);
  }
});

test('canDecodeBase64Again detects double-encoded strings and rejects plain text or spaced strings', () => {
  const once = encodeTextToBase64('secret_handle');
  assert.equal(canDecodeBase64Again(once), true);
  assert.equal(canDecodeBase64Again('secret_handle'), false);
  assert.equal(canDecodeBase64Again(`${once} extra`), false);
  assert.equal(canDecodeBase64Again('abc'), false);
});

test('detectBase64Candidates detects padded, unpadded, hint-assisted, and deduplicated Base64', () => {
  const paddedWechat = encodeTextToBase64('wx_v2pal_2026');
  const unpaddedChinese = encodeTextToBase64('你好世界'); // 5L2g5aW95LiW55WM (16 chars, no =)
  const paddedEmail = encodeTextToBase64('dev@example.com');
  const shortPadded = encodeTextToBase64('vx123'); // dngxMjM= (8 chars, with =)

  const content = [
    `联系我：${paddedWechat}，或者中文 ${unpaddedChinese}`,
    `重复一次：${paddedWechat}`,
    `邮箱 (${paddedEmail})，短码 ${shortPadded}`,
  ].join('\n');

  const detected = detectBase64Candidates(content);
  assert.deepEqual(
    detected.map((item) => item.decoded),
    ['wx_v2pal_2026', '你好世界', 'dev@example.com', 'vx123'],
  );
  assert.equal(detected[0].encoded, paddedWechat);
  assert.equal(detected[1].encoded, unpaddedChinese);

  // Context hint relaxes unpadded length threshold to >= 8 (e.g. "testid" -> "dGVzdGlk")
  const shortUnpadded = encodeTextToBase64('testid');
  assert.equal(shortUnpadded.length, 8);
  assert.equal(shortUnpadded.endsWith('='), false);
  assert.equal(detectBase64Candidates(`随便写点 ${shortUnpadded} 结束`).length, 0);
  assert.deepEqual(
    detectBase64Candidates(`绿色：${shortUnpadded}`).map((i) => i.decoded),
    ['testid'],
  );
  assert.deepEqual(
    detectBase64Candidates(`vx: ${shortUnpadded}`).map((i) => i.decoded),
    ['testid'],
  );
  assert.deepEqual(
    detectBase64Candidates(`base64: ${shortUnpadded}`).map((i) => i.decoded),
    ['testid'],
  );

  // Caps at 5 unique items
  const many = Array.from({ length: 7 }, (_, i) => encodeTextToBase64(`contact_id_${i + 1}`)).join(
    ' ',
  );
  assert.equal(detectBase64Candidates(many).length, 5);
});

test('detectBase64Candidates skips code blocks, inline code, URLs, digits, hex hashes, identifiers, and gibberish', () => {
  const realToken = encodeTextToBase64('should_not_detect_here');
  const gibberishBytes = bytesToBase64([0x5e, 0x7e, 0x7c, 0x60, 0x5c, 0x24, 0x7b, 0x7d, 0x5e]); // ^~|`\${}^
  const badUtf8 = bytesToBase64([0xff, 0xfe, 0xfd, 0xfc, 0xfb, 0xfa]);
  const shortPaddedUnder8 = encodeTextToBase64('hi'); // aGk= (4 chars < 8)

  const markdown = [
    '```js',
    `const secret = "${realToken}";`,
    '```',
    '',
    `行内代码 \`${realToken}\` 不应触发`,
    `链接 [点击这里](https://example.com/?token=${realToken}) 和图片 ![img](https://img.example.com/${realToken}.png)`,
    `裸链接 https://example.com/path/${realToken} 与 www.example.com/${realToken}`,
    '纯数字 123456789012 和 2026122218300000',
    '十六进制哈希 e3b0c44298fc1c149afbf4c8996fb924 与 deadbeef1234 与 A1B2C3D4E5F6',
    '英文标识符 AuthenticationProvider NotificationCenter ReactNativeViewController abcdefghijkl',
    `短填充 ${shortPaddedUnder8}`,
    `乱码 ${gibberishBytes} 和无效UTF8 ${badUtf8}`,
  ].join('\n');

  assert.deepEqual(detectBase64Candidates(markdown), []);

  // Fast-path Chinese prose & pathological backtick lines return shared empty result cleanly
  const chineseOnly = '这是一条普通的中文回复，没有任何编码内容，只是随便聊聊技术话题。';
  assert.equal(detectBase64Candidates(chineseOnly), detectBase64Candidates(chineseOnly));
  assert.equal(detectBase64Candidates(chineseOnly).length, 0);

  const manyBackticks = `${'`a'.repeat(500)} ${realToken} ${'`'.repeat(500)}`;
  assert.deepEqual(
    detectBase64Candidates(manyBackticks).map((i) => i.decoded),
    ['should_not_detect_here'],
  );
});

test('formatRelativeTime and date/viewed/uploaded helpers format all time buckets accurately', () => {
  const fixedNowMs = new Date(2026, 6, 15, 12, 0, 0).getTime();
  const fixedNowSec = Math.floor(fixedNowMs / 1000);
  Date.now = () => fixedNowMs;

  assert.equal(formatRelativeTime(undefined), '');
  assert.equal(formatRelativeTime(0), '');
  assert.equal(formatRelativeTime(fixedNowSec + 120), '刚刚'); // future clamped to 0
  assert.equal(formatRelativeTime(fixedNowSec - 30), '刚刚');
  assert.equal(formatRelativeTime(fixedNowSec - 5 * 60), '5 分钟前');
  assert.equal(formatRelativeTime(fixedNowSec - 3 * 3600), '3 小时前');
  assert.equal(formatRelativeTime(fixedNowSec - 10 * 86400), '10 天前');

  const oldSec = Math.floor(new Date(2026, 4, 2, 8, 30, 0).getTime() / 1000);
  assert.equal(formatRelativeTime(oldSec), '2026-05-02');
  assert.equal(formatDate(undefined), '-');
  assert.equal(formatDate(oldSec), '2026-05-02');

  assert.equal(formatViewedTime(undefined), '');
  assert.equal(formatViewedTime(fixedNowMs - 10_000), '刚刚浏览');
  assert.equal(formatViewedTime(fixedNowMs - 5 * 60_000), '5 分钟前浏览');
  assert.equal(formatViewedTime(oldSec * 1000), '浏览于 2026-05-02');

  assert.equal(formatUploadedTime(undefined), '');
  assert.equal(formatUploadedTime(fixedNowMs - 10_000), '刚刚上传');
  assert.equal(formatUploadedTime(fixedNowMs - 3 * 3600_000), '3 小时前上传');
  assert.equal(formatUploadedTime(oldSec * 1000), '上传于 2026-05-02');
});

test('formatCount and normalizeAvatarUrl handle thresholds and protocol-relative URLs', () => {
  assert.equal(formatCount(0), '0');
  assert.equal(formatCount(999), '999');
  assert.equal(formatCount(1000), '1.0k');
  assert.equal(formatCount(2450), '2.5k');
  assert.equal(formatCount(10000), '1.0w');
  assert.equal(formatCount(12500), '1.3w');

  assert.equal(normalizeAvatarUrl(undefined), undefined);
  assert.equal(normalizeAvatarUrl(null), undefined);
  assert.equal(normalizeAvatarUrl(''), undefined);
  assert.equal(
    normalizeAvatarUrl('//cdn.v2ex.com/avatar/a.png'),
    'https://cdn.v2ex.com/avatar/a.png',
  );
  assert.equal(
    normalizeAvatarUrl('https://cdn.v2ex.com/avatar/b.png'),
    'https://cdn.v2ex.com/avatar/b.png',
  );
});
