import test from 'node:test';
import assert from 'node:assert/strict';

import {
  BLOCKED_V2EX_PAID_PATHS,
  buildDetectLoginJs,
  classifySigninRequest,
  isCloudflareHost,
  isTrustedV2exUrl,
  isV2exHost,
  shouldAutoCheckSigninUrl,
} from '../src/components/signin/webViewPolicy.ts';

test('isCloudflareHost and isV2exHost validate exact domain or subdomains', () => {
  assert.equal(isCloudflareHost('challenges.cloudflare.com'), true);
  assert.equal(isCloudflareHost('sub.cloudflare.com'), true);
  assert.equal(isCloudflareHost('cloudflare.com.evil.com'), false);
  assert.equal(isCloudflareHost('evilcloudflare.com'), false);

  assert.equal(isV2exHost('v2ex.com'), true);
  assert.equal(isV2exHost('www.v2ex.com'), true);
  assert.equal(isV2exHost('cn.v2ex.com'), true);
  assert.equal(isV2exHost('evilv2ex.com'), false);
  assert.equal(isV2exHost('v2ex.com.evil.com'), false);
});

test('classifySigninRequest handles schemes, iframes, OAuth, signup, paid routes, and V2EX flows', () => {
  assert.equal(classifySigninRequest('', true), 'block_other');
  assert.equal(classifySigninRequest('   ', true), 'block_other');

  assert.equal(classifySigninRequest('about:blank', true), 'allow');
  assert.equal(classifySigninRequest('blob:https://www.v2ex.com/abc', true), 'allow');
  assert.equal(classifySigninRequest('data:text/html,ok', true), 'allow');

  assert.equal(classifySigninRequest('not a url', true), 'block_other');
  assert.equal(classifySigninRequest('http://www.v2ex.com/signin', true), 'block_other');
  assert.equal(classifySigninRequest('javascript:alert(1)', true), 'block_other');

  // Subframes (iframes) only allow Cloudflare & V2EX
  assert.equal(
    classifySigninRequest('https://challenges.cloudflare.com/turnstile', false),
    'allow',
  );
  assert.equal(classifySigninRequest('https://www.v2ex.com/captcha', false), 'allow');
  assert.equal(
    classifySigninRequest('https://accounts.google.com/gsi/iframe', false),
    'block_other',
  );
  assert.equal(classifySigninRequest('https://example.com/embed', false), 'block_other');

  // Top frame Google / OAuth blocking with /auth/solana exception
  assert.equal(
    classifySigninRequest('https://accounts.google.com/o/oauth2/auth', true),
    'block_google',
  );
  assert.equal(classifySigninRequest('https://apis.google.com/js/api.js', true), 'block_google');
  assert.equal(classifySigninRequest('https://www.v2ex.com/auth/google', true), 'block_google');
  assert.equal(classifySigninRequest('https://www.v2ex.com/oauth/authorize', true), 'block_google');
  assert.equal(classifySigninRequest('https://www.v2ex.com/google/login', true), 'block_google');
  assert.equal(classifySigninRequest('https://www.v2ex.com/auth/solana', true), 'allow');

  // Top frame signup & paid routes on V2EX
  assert.equal(classifySigninRequest('https://www.v2ex.com/signup', true), 'block_signup');
  assert.equal(classifySigninRequest('https://v2ex.com/signup?next=/', true), 'block_signup');
  for (const prefix of BLOCKED_V2EX_PAID_PATHS) {
    assert.equal(classifySigninRequest(`https://www.v2ex.com${prefix}`, true), 'block_other');
  }

  // Allowed V2EX & Cloudflare top-frame navigations
  assert.equal(classifySigninRequest('https://www.v2ex.com/signin', true), 'allow');
  assert.equal(classifySigninRequest('https://www.v2ex.com/2fa', true), 'allow');
  assert.equal(classifySigninRequest('https://www.v2ex.com/', true), 'allow');
  assert.equal(classifySigninRequest('https://challenges.cloudflare.com/', true), 'allow');
  assert.equal(classifySigninRequest('https://example.com/', true), 'block_other');
});

test('isTrustedV2exUrl and shouldAutoCheckSigninUrl filter untrusted and auth-step URLs', () => {
  assert.equal(isTrustedV2exUrl(undefined), false);
  assert.equal(isTrustedV2exUrl(''), false);
  assert.equal(isTrustedV2exUrl('http://www.v2ex.com/'), false);
  assert.equal(isTrustedV2exUrl('https://evil.com/'), false);
  assert.equal(isTrustedV2exUrl('https://www.v2ex.com/signin'), true);

  assert.equal(shouldAutoCheckSigninUrl('https://www.v2ex.com/signin'), false);
  assert.equal(shouldAutoCheckSigninUrl('https://www.v2ex.com/2fa'), false);
  assert.equal(shouldAutoCheckSigninUrl('https://www.v2ex.com/cdn-cgi/challenge-platform'), false);
  assert.equal(shouldAutoCheckSigninUrl('https://www.v2ex.com/?__cf_chl_tk=123'), false);
  assert.equal(shouldAutoCheckSigninUrl('https://evil.com/'), false);
  assert.equal(shouldAutoCheckSigninUrl('https://www.v2ex.com/'), true);
  assert.equal(shouldAutoCheckSigninUrl('https://v2ex.com/member/livid'), true);
});

test('buildDetectLoginJs safely embeds secret and finishes with true;', () => {
  const secret = 'abc-"quote"-123';
  const script = buildDetectLoginJs(secret);
  assert.ok(script.includes(JSON.stringify(secret)));
  assert.ok(script.trimEnd().endsWith('true;'));
});
