export type SigninNavigationDecision = 'allow' | 'block_signup' | 'block_google' | 'block_other';

export const WEBVIEW_ORIGIN_WHITELIST = ['https://*', 'about:*', 'blob:*', 'data:*'];

export const BLOCKED_V2EX_PAID_PATHS = ['/pro', '/balance', '/pay', '/donate', '/advertise'];

export function isCloudflareHost(hostname: string): boolean {
  return hostname === 'challenges.cloudflare.com' || hostname.endsWith('.cloudflare.com');
}

export function isV2exHost(hostname: string): boolean {
  return hostname === 'v2ex.com' || hostname.endsWith('.v2ex.com');
}

export function classifySigninRequest(
  rawUrl: string,
  isTopFrame: boolean,
): SigninNavigationDecision {
  const trimmed = rawUrl.trim();
  if (!trimmed) return 'block_other';

  const lower = trimmed.toLowerCase();
  if (lower.startsWith('about:') || lower.startsWith('blob:') || lower.startsWith('data:')) {
    return 'allow';
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return 'block_other';
  }

  if (parsed.protocol !== 'https:') {
    return 'block_other';
  }

  const hostname = parsed.hostname.toLowerCase();
  const pathname = parsed.pathname.toLowerCase();

  if (!isTopFrame) {
    if (isCloudflareHost(hostname) || isV2exHost(hostname)) {
      return 'allow';
    }
    return 'block_other';
  }

  if (
    hostname === 'accounts.google.com' ||
    hostname.endsWith('.google.com') ||
    (pathname.startsWith('/auth/') && !pathname.startsWith('/auth/solana')) ||
    pathname.startsWith('/oauth/') ||
    pathname.startsWith('/google')
  ) {
    return 'block_google';
  }

  if (isV2exHost(hostname)) {
    if (pathname.startsWith('/signup')) {
      return 'block_signup';
    }
    if (BLOCKED_V2EX_PAID_PATHS.some((prefix) => pathname.startsWith(prefix))) {
      return 'block_other';
    }
    return 'allow';
  }

  if (isCloudflareHost(hostname)) {
    return 'allow';
  }

  return 'block_other';
}

export const SIGNIN_CLEANUP_JS = `
(function() {
  try {
    if (window !== window.top) return;
    if (window.location.protocol !== 'https:') return;
    var host = (window.location.hostname || '').toLowerCase();
    if (host !== 'v2ex.com' && !host.endsWith('.v2ex.com')) return;
    var path = (window.location.pathname || '').toLowerCase();
    if (path.indexOf('/signin') !== 0) return;

    var styleId = 'v2pal-signin-cleanup';
    if (!document.getElementById(styleId)) {
      var style = document.createElement('style');
      style.id = styleId;
      style.textContent = [
        'a[href^="/signup"]',
        'a[href^="/pro"]',
        'a[href^="/auth/"]',
        'a[href*="/oauth/"]',
        'a[href*="google"]',
        'a[href*="accounts.google.com"]',
        '#signin_google',
        '.google-signin',
        '.oauth-login'
      ].join(', ') + ' { display: none !important; }';
      (document.head || document.documentElement).appendChild(style);
    }
  } catch (e) {}
})();
true;
`;

export function isTrustedV2exUrl(rawUrl?: string): boolean {
  if (!rawUrl) return false;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const hostname = parsed.hostname.toLowerCase();
    return hostname === 'v2ex.com' || hostname.endsWith('.v2ex.com');
  } catch {
    return false;
  }
}

export function shouldAutoCheckSigninUrl(url: string): boolean {
  if (!isTrustedV2exUrl(url)) return false;
  try {
    const parsed = new URL(url);
    const pathname = parsed.pathname.toLowerCase();
    return (
      !pathname.startsWith('/signin') &&
      !pathname.startsWith('/2fa') &&
      !pathname.startsWith('/cdn-cgi/') &&
      !parsed.search.includes('__cf_chl_')
    );
  } catch {
    return false;
  }
}

export function buildDetectLoginJs(secret: string): string {
  return `
(function() {
  try {
    if (window !== window.top) return;
    if (window.location.protocol !== 'https:') return;
    var host = (window.location.hostname || '').toLowerCase();
    if (host !== 'v2ex.com' && !host.endsWith('.v2ex.com')) return;

    var secret = ${JSON.stringify(secret)};
    var path = window.location.pathname || '';
    var titleText = document.title || '';
    var bodyText = (document.body && document.body.innerText) || '';
    var has2faForm = Boolean(document.querySelector('form[action*="/2fa"], input[name="code"]'));
    var isCloudflarePage =
      titleText.indexOf('Just a moment') !== -1 ||
      Boolean(
        document.querySelector(
          '#challenge-running, #cf-wrapper, iframe[src*="challenges.cloudflare.com"]'
        )
      );
    var isAuthStepPage =
      isCloudflarePage ||
      path.indexOf('/signin') === 0 ||
      path.indexOf('/2fa') === 0 ||
      path.indexOf('/cdn-cgi/') === 0 ||
      titleText.indexOf('两步验证') !== -1 ||
      has2faForm ||
      bodyText.indexOf('请输入两步验证码') !== -1;

    if (isAuthStepPage) {
      window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'status', secret: secret, loggedIn: false }));
      return;
    }

    var signoutLink = document.querySelector('a[href*="/signout"]');
    var isLoggedIn = Boolean(signoutLink);
    if (!isLoggedIn) {
      window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'status', secret: secret, loggedIn: false }));
      return;
    }

    var memberLink =
      document.querySelector('#Top a[href^="/member/"]') ||
      document.querySelector('a.top[href^="/member/"]') ||
      document.querySelector('span.bigger a[href^="/member/"]') ||
      document.querySelector('a[href^="/member/"]');

    var username = '';
    if (memberLink) {
      var href = memberLink.getAttribute('href') || '';
      var match = href.match(/^\\/member\\/([^\\/#?]+)/);
      if (match) username = match[1];
    }

    var avatarEl = document.querySelector('img.avatar');
    var avatar = avatarEl ? avatarEl.getAttribute('src') : '';

    var once = '';
    if (signoutLink) {
      var signoutHref = signoutLink.getAttribute('href') || '';
      var onceMatch = signoutHref.match(/once=(\\d+)/);
      if (onceMatch) once = onceMatch[1];
    }
    if (!once) {
      var onceInput = document.querySelector('input[name="once"]');
      if (onceInput) once = onceInput.value || '';
    }

    window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify({
      type: 'status',
      secret: secret,
      loggedIn: true,
      username: username,
      avatar: avatar,
      once: once
    }));
  } catch (e) {
    window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'error', secret: ${JSON.stringify(secret)}, message: String(e) }));
  }
})();
true;
`;
}
