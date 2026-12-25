(function () {
  var STORAGE_KEY = 'v2pal_redirect_mode';
  var ext = typeof browser !== 'undefined' ? browser : typeof chrome !== 'undefined' ? chrome : null;
  var radios = Array.prototype.slice.call(document.querySelectorAll('input[name="mode"]'));
  var openNowBtn = document.getElementById('open-now');

  function isSupportedUrl(rawUrl) {
    if (!rawUrl) return false;
    try {
      var u = new URL(rawUrl);
      var host = u.hostname.toLowerCase();
      var validHost =
        host === 'v2ex.com' ||
        host === 'www.v2ex.com' ||
        host === 'global.v2ex.com' ||
        host === 'edge.v2ex.com';
      if (!validHost) return false;
      if (host === 'edge.v2ex.com') {
        return /^\/world(?:\/|$)/i.test(u.pathname);
      }
      return (
        u.pathname === '/' ||
        u.pathname === '' ||
        /^\/(recent(?:\/|$)|t\/\d+|go\/[^/?#]+|(?:member|u)\/[^/?#]+|world(?:\/|$))/i.test(
          u.pathname,
        )
      );
    } catch (_) {
      return false;
    }
  }

  function setCheckedMode(mode) {
    var normalized = mode === 'banner' || mode === 'off' ? mode : 'auto';
    radios.forEach(function (radio) {
      radio.checked = radio.value === normalized;
    });
  }

  function queryActiveTab(callback) {
    if (!ext || !ext.tabs || !ext.tabs.query) {
      callback(null);
      return;
    }
    try {
      if (typeof browser !== 'undefined' && browser.tabs && browser.tabs.query) {
        browser.tabs.query({ active: true, currentWindow: true }).then(
          function (tabs) {
            callback(tabs && tabs[0] ? tabs[0] : null);
          },
          function () {
            callback(null);
          },
        );
        return;
      }
      ext.tabs.query({ active: true, currentWindow: true }, function (tabs) {
        callback(tabs && tabs[0] ? tabs[0] : null);
      });
    } catch (_) {
      callback(null);
    }
  }

  function sendToActiveTab(payload) {
    queryActiveTab(function (tab) {
      if (!tab || typeof tab.id !== 'number' || !ext || !ext.tabs || !ext.tabs.sendMessage) return;
      try {
        var res = ext.tabs.sendMessage(tab.id, payload);
        if (res && typeof res.catch === 'function') {
          res.catch(function () {});
        }
      } catch (_) {}
    });
  }

  if (ext && ext.storage && ext.storage.local) {
    try {
      if (typeof browser !== 'undefined' && browser.storage && browser.storage.local) {
        browser.storage.local.get(STORAGE_KEY).then(
          function (items) {
            setCheckedMode(items && items[STORAGE_KEY]);
          },
          function () {
            setCheckedMode('auto');
          },
        );
      } else {
        ext.storage.local.get(STORAGE_KEY, function (items) {
          setCheckedMode(items && items[STORAGE_KEY]);
        });
      }
    } catch (_) {
      setCheckedMode('auto');
    }
  }

  radios.forEach(function (radio) {
    radio.addEventListener('change', function () {
      if (!radio.checked) return;
      var mode = radio.value;
      if (ext && ext.storage && ext.storage.local) {
        var data = {};
        data[STORAGE_KEY] = mode;
        try {
          ext.storage.local.set(data);
        } catch (_) {}
      }
      sendToActiveTab({ type: 'v2pal:set-mode', mode: mode });
    });
  });

  queryActiveTab(function (tab) {
    if (openNowBtn && tab && isSupportedUrl(tab.url)) {
      openNowBtn.hidden = false;
      openNowBtn.addEventListener('click', function () {
        sendToActiveTab({ type: 'v2pal:open-now' });
        window.close();
      });
    }
  });
})();
