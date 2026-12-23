export const YOUTUBE_EMBED_ORIGIN = 'https://www.youtube-nocookie.com';
export const BILIBILI_EMBED_ORIGIN = 'https://www.bilibili.com';

const FULLSCREEN_BRIDGE_SCRIPT = `(function(){
  function report(){
    try{
      var active = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
      window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify({type:'fullscreen',active:active}));
    }catch(e){}
  }
  document.addEventListener('fullscreenchange', report);
  document.addEventListener('webkitfullscreenchange', report);
})();`;

function escapeHtmlAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
}

export function buildYouTubeEmbedHtml(videoId: string): string {
  const safeId = encodeURIComponent(videoId);
  const src = `${YOUTUBE_EMBED_ORIGIN}/embed/${safeId}?autoplay=1&playsinline=1&rel=0&origin=${encodeURIComponent(YOUTUBE_EMBED_ORIGIN)}`;
  return `<!DOCTYPE html>
<html>
<head>
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<style>
html,body{margin:0;padding:0;width:100%;height:100%;background:#000;overflow:hidden;}
iframe{position:fixed;inset:0;width:100%;height:100%;border:0;}
</style>
</head>
<body>
<iframe
  src="${escapeHtmlAttr(src)}"
  referrerpolicy="strict-origin-when-cross-origin"
  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share; fullscreen"
  allowfullscreen
></iframe>
<script>
${FULLSCREEN_BRIDGE_SCRIPT}
</script>
</body>
</html>`;
}

export interface BilibiliPlaybackParams {
  page: number;
  startSec?: number;
}

export function parseBilibiliPlaybackParams(url: string): BilibiliPlaybackParams {
  try {
    const parsed = new URL(url);
    const rawPage = parsed.searchParams.get('p') ?? parsed.searchParams.get('page');
    const parsedPage = rawPage && /^\d+$/.test(rawPage) ? Number.parseInt(rawPage, 10) : 1;
    const page = Number.isFinite(parsedPage) && parsedPage >= 1 ? parsedPage : 1;

    const rawStart = parsed.searchParams.get('t');
    const parsedStart =
      rawStart && /^\d+(?:\.\d+)?$/.test(rawStart) ? Math.floor(Number(rawStart)) : undefined;
    const startSec =
      typeof parsedStart === 'number' && Number.isFinite(parsedStart) && parsedStart > 0
        ? parsedStart
        : undefined;

    return startSec ? { page, startSec } : { page };
  } catch {
    return { page: 1 };
  }
}

export interface BilibiliEmbedUrlOptions {
  bvid?: string;
  aid?: string | number;
  cid?: number;
  page?: number;
  startSec?: number;
}

export function buildBilibiliEmbedUrl(options: BilibiliEmbedUrlOptions): string | null {
  const params = new URLSearchParams();
  if (options.bvid) {
    params.set('bvid', options.bvid);
  } else if (options.aid !== undefined && options.aid !== null && String(options.aid).length > 0) {
    params.set('aid', String(options.aid));
  } else {
    return null;
  }

  if (typeof options.cid === 'number' && Number.isFinite(options.cid) && options.cid > 0) {
    params.set('cid', String(Math.floor(options.cid)));
  }

  const page =
    typeof options.page === 'number' && Number.isFinite(options.page) && options.page >= 1
      ? Math.floor(options.page)
      : 1;
  params.set('p', String(page));

  if (
    typeof options.startSec === 'number' &&
    Number.isFinite(options.startSec) &&
    options.startSec > 0
  ) {
    params.set('t', String(Math.floor(options.startSec)));
  }

  params.set('isOutside', 'true');
  params.set('autoplay', '1');
  params.set('high_quality', '1');
  params.set('danmaku', '0');
  params.set('as_wide', '1');

  return `https://player.bilibili.com/player.html?${params.toString()}`;
}

export function buildBilibiliEmbedHtml(embedUrl: string): string {
  return `<!DOCTYPE html>
<html>
<head>
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<style>
html,body{margin:0;padding:0;width:100%;height:100%;background:#000;overflow:hidden;}
iframe{position:fixed;inset:0;width:100%;height:100%;border:0;}
</style>
</head>
<body>
<iframe
  src="${escapeHtmlAttr(embedUrl)}"
  scrolling="no"
  frameborder="0"
  referrerpolicy="strict-origin-when-cross-origin"
  sandbox="allow-scripts allow-same-origin allow-presentation"
  allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
  allowfullscreen
></iframe>
<script>
${FULLSCREEN_BRIDGE_SCRIPT}
</script>
</body>
</html>`;
}

/**
 * Restrict Bilibili inline WebView navigations to the embedded player frame so
 * tapping play/controls cannot hijack the WebView into m.bilibili.com or the
 * bilibili:// app scheme.
 */
export function shouldAllowBilibiliWebViewRequest(url: string): boolean {
  const normalized = (url || '').trim();
  if (!normalized) return false;
  if (
    normalized === 'about:blank' ||
    normalized === BILIBILI_EMBED_ORIGIN ||
    normalized === `${BILIBILI_EMBED_ORIGIN}/`
  ) {
    return true;
  }

  try {
    const parsed = new URL(normalized);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return false;
    }
    const host = parsed.hostname.toLowerCase();
    if (host === 'player.bilibili.com') {
      return true;
    }
    if (
      (host === 'www.bilibili.com' || host === 'bilibili.com') &&
      parsed.pathname.startsWith('/blackboard/')
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}
