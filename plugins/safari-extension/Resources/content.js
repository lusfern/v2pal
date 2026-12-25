(function () {
  if (window.top !== window.self) return;

  var STORAGE_KEY = 'v2pal_redirect_mode';
  var DISMISSED_PREFIX = 'v2pal_dismissed:';
  var REDIRECTED_PREFIX = 'v2pal_redirected:';
  var BANNER_HOST_ID = 'v2pal-open-banner-host';
  var ext = typeof browser !== 'undefined' ? browser : typeof chrome !== 'undefined' ? chrome : null;

  function isSupportedV2exPage(urlObj) {
    if (!urlObj || (urlObj.protocol !== 'http:' && urlObj.protocol !== 'https:')) return false;
    var host = urlObj.hostname.toLowerCase();
    var validHost =
      host === 'v2ex.com' ||
      host === 'www.v2ex.com' ||
      host === 'global.v2ex.com' ||
      host === 'edge.v2ex.com';
    if (!validHost) return false;
    if (host === 'edge.v2ex.com') {
      return /^\/world(?:\/|$)/i.test(urlObj.pathname);
    }
    return (
      urlObj.pathname === '/' ||
      urlObj.pathname === '' ||
      /^\/(recent(?:\/|$)|t\/\d+|go\/[^/?#]+|(?:member|u)\/[^/?#]+|world(?:\/|$))/i.test(
        urlObj.pathname,
      )
    );
  }

  function buildDeepLinkUrl(rawHref) {
    return 'v2pal://open?url=' + encodeURIComponent(rawHref);
  }

  function getPageKey() {
    return window.location.origin + window.location.pathname + window.location.search;
  }

  function getStorageMode(callback) {
    var done = false;
    var finish = function (mode) {
      if (done) return;
      done = true;
      callback(mode === 'banner' || mode === 'off' ? mode : 'auto');
    };

    if (!ext || !ext.storage || !ext.storage.local) {
      finish('auto');
      return;
    }

    try {
      if (typeof browser !== 'undefined' && browser.storage && browser.storage.local) {
        browser.storage.local.get(STORAGE_KEY).then(
          function (items) {
            finish(items && items[STORAGE_KEY]);
          },
          function () {
            finish('auto');
          },
        );
        return;
      }

      ext.storage.local.get(STORAGE_KEY, function (items) {
        finish(items && items[STORAGE_KEY]);
      });
    } catch (_) {
      finish('auto');
    }
  }

  function removeBanner() {
    var existing = document.getElementById(BANNER_HOST_ID);
    if (existing && existing.parentNode) {
      existing.parentNode.removeChild(existing);
    }
  }

  function mountBanner() {
    if (document.getElementById(BANNER_HOST_ID)) return;

    var render = function () {
      if (!document.body || document.getElementById(BANNER_HOST_ID)) return;
      var host = document.createElement('div');
      host.id = BANNER_HOST_ID;
      host.style.position = 'sticky';
      host.style.top = '0';
      host.style.zIndex = '2147483647';
      host.style.width = '100%';

      var shadow = host.attachShadow ? host.attachShadow({ mode: 'open' }) : host;
      var style = document.createElement('style');
      style.textContent = [
        ':host { all: initial; display: block; width: 100%; }',
        '.bar {',
        '  box-sizing: border-box;',
        '  display: flex;',
        '  align-items: center;',
        '  justify-content: space-between;',
        '  gap: 10px;',
        '  padding: 10px 14px;',
        '  background: rgba(255, 255, 255, 0.94);',
        '  color: #111827;',
        '  border-bottom: 1px solid rgba(15, 23, 42, 0.08);',
        '  backdrop-filter: blur(14px);',
        '  -webkit-backdrop-filter: blur(14px);',
        '  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif;',
        '  font-size: 14px;',
        '  line-height: 1.3;',
        '}',
        '@media (prefers-color-scheme: dark) {',
        '  .bar {',
        '    background: rgba(24, 24, 27, 0.94);',
        '    color: #f4f4f5;',
        '    border-bottom-color: rgba(255, 255, 255, 0.12);',
        '  }',
        '  .close { color: #a1a1aa; }',
        '}',
        '.meta { display: flex; flex-direction: column; min-width: 0; flex: 1; }',
        '.title { font-weight: 600; font-size: 14px; }',
        '.sub { font-size: 12px; opacity: 0.7; }',
        '.actions { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }',
        '.open {',
        '  border: none;',
        '  border-radius: 999px;',
        '  padding: 6px 14px;',
        '  background: #007aff;',
        '  color: #ffffff;',
        '  font-size: 13px;',
        '  font-weight: 600;',
        '  cursor: pointer;',
        '}',
        '.close {',
        '  border: none;',
        '  background: transparent;',
        '  color: #6b7280;',
        '  font-size: 18px;',
        '  line-height: 1;',
        '  padding: 4px 6px;',
        '  cursor: pointer;',
        '}',
      ].join('\n');

      var bar = document.createElement('div');
      bar.className = 'bar';

      var meta = document.createElement('div');
      meta.className = 'meta';
      var title = document.createElement('div');
      title.className = 'title';
      title.textContent = '在 V2Pal 中打开';
      var sub = document.createElement('div');
      sub.className = 'sub';
      sub.textContent = '继续在客户端浏览';
      meta.appendChild(title);
      meta.appendChild(sub);

      var actions = document.createElement('div');
      actions.className = 'actions';

      var openBtn = document.createElement('button');
      openBtn.type = 'button';
      openBtn.className = 'open';
      openBtn.textContent = '打开';
      openBtn.addEventListener('click', function () {
        window.location.href = buildDeepLinkUrl(window.location.href);
      });

      var closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'close';
      closeBtn.setAttribute('aria-label', '留在网页');
      closeBtn.textContent = '×';
      closeBtn.addEventListener('click', function () {
        try {
          window.sessionStorage.setItem(DISMISSED_PREFIX + getPageKey(), '1');
        } catch (_) {}
        removeBanner();
      });

      actions.appendChild(openBtn);
      actions.appendChild(closeBtn);
      bar.appendChild(meta);
      bar.appendChild(actions);

      shadow.appendChild(style);
      shadow.appendChild(bar);
      document.body.insertBefore(host, document.body.firstChild);
    };

    if (document.body) {
      render();
    } else {
      document.addEventListener('DOMContentLoaded', render, { once: true });
    }
  }

  function applyMode(mode) {
    var currentUrl;
    try {
      currentUrl = new URL(window.location.href);
    } catch (_) {
      return;
    }
    if (!isSupportedV2exPage(currentUrl)) return;

    if (mode === 'off') {
      removeBanner();
      return;
    }

    var pageKey = getPageKey();
    var stayOnWeb = currentUrl.searchParams.get('v2pal_web') === '1';
    var dismissed = false;
    var alreadyRedirected = false;
    try {
      dismissed = window.sessionStorage.getItem(DISMISSED_PREFIX + pageKey) === '1';
      alreadyRedirected = window.sessionStorage.getItem(REDIRECTED_PREFIX + pageKey) === '1';
    } catch (_) {}

    if (mode === 'auto' && !stayOnWeb && !dismissed && !alreadyRedirected) {
      try {
        window.sessionStorage.setItem(REDIRECTED_PREFIX + pageKey, '1');
      } catch (_) {}
      var targetDeepLink = buildDeepLinkUrl(window.location.href);
      setTimeout(function () {
        window.location.href = targetDeepLink;
      }, 60);
    }

    if (!dismissed) {
      mountBanner();
    }
  }

  getStorageMode(applyMode);

  if (ext && ext.runtime && ext.runtime.onMessage) {
    ext.runtime.onMessage.addListener(function (message) {
      if (!message || typeof message !== 'object') return;
      if (message.type === 'v2pal:set-mode') {
        var nextMode = message.mode === 'banner' || message.mode === 'off' ? message.mode : 'auto';
        if (nextMode === 'off') {
          removeBanner();
        } else {
          try {
            window.sessionStorage.removeItem(DISMISSED_PREFIX + getPageKey());
          } catch (_) {}
          if (nextMode === 'auto') {
            try {
              window.sessionStorage.removeItem(REDIRECTED_PREFIX + getPageKey());
            } catch (_) {}
          }
          applyMode(nextMode);
        }
      } else if (message.type === 'v2pal:open-now') {
        window.location.href = buildDeepLinkUrl(window.location.href);
      }
    });
  }
})();
