import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const SRC = path.join(__dirname, 'sources');
const ICONS = path.join(ROOT, 'assets/app-icons');
const APP_STORE = path.join(ROOT, 'assets/app-store');

const f = (p) => `file://${encodeURI(p)}`;

const A = {
  homeLight: f(path.join(SRC, 'screen_home_light_clean.png')),
  homeDark: f(path.join(SRC, 'screen_dark_mode_clean.png')),
  duoSplit: f(path.join(SRC, 'duo_split.png')),
  wNode: f(path.join(SRC, 'widget_node_programmer.png')),
  wPoster: f(path.join(SRC, 'widget_hot_poster.png')),
  wHot: f(path.join(SRC, 'widget_hot_tabs.png')),
  iconDark1: f(path.join(ICONS, 'dark-1.png')),
  iconDark2: f(path.join(ICONS, 'dark-2.png')),
  iconLight1: f(path.join(ICONS, 'light-1.png')),
  iconLight2: f(path.join(ICONS, 'light-2.png')),
};

function phoneCard({ src, w, h, radius = 52, pad = 11, darkShadow = false, screenBg = '#FFFFFF', style = '' }) {
  const innerR = Math.max(16, radius - pad);
  const shadow = darkShadow
    ? '0 44px 100px rgba(0,0,0,0.68), 0 14px 36px rgba(0,0,0,0.5), inset 0 0 0 1.5px rgba(255,255,255,0.22), inset 0 0 0 3px rgba(0,0,0,0.65)'
    : '0 36px 84px rgba(15,23,42,0.18), 0 10px 26px rgba(15,23,42,0.10), inset 0 0 0 1.5px rgba(255,255,255,0.26), inset 0 0 0 3px rgba(0,0,0,0.5)';
  return `
    <div style="width:${w}px;height:${h}px;border-radius:${radius}px;padding:${pad}px;background:linear-gradient(155deg,#434956 0%,#232730 28%,#12141A 64%,#2D323E 100%);box-shadow:${shadow};box-sizing:border-box;${style}">
      <div style="width:100%;height:100%;border-radius:${innerR}px;overflow:hidden;background:${screenBg};position:relative;">
        <img src="${src}" style="width:100%;height:100%;object-fit:cover;object-position:top center;display:block;"/>
      </div>
    </div>`;
}

function widgetCard({ src, w, radius = 32, darkMode = false, style = '' }) {
  const shadow = darkMode
    ? '0 36px 80px rgba(0,0,0,0.58), 0 10px 24px rgba(0,0,0,0.38), 0 0 0 1.5px rgba(255,255,255,0.24)'
    : '0 28px 64px rgba(15,23,42,0.14), 0 8px 20px rgba(15,23,42,0.08), 0 0 0 1.5px rgba(255,255,255,0.92)';
  return `
    <div style="width:${w}px;border-radius:${radius}px;overflow:hidden;box-shadow:${shadow};${style}">
      <img src="${src}" style="width:100%;height:auto;display:block;"/>
    </div>`;
}

function docShell(w, h, bgCSS, innerHTML) {
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8"/>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; -webkit-font-smoothing: antialiased; }
  html, body {
    width: ${w}px;
    height: ${h}px;
    overflow: hidden;
    position: relative;
    font-family: -apple-system, 'PingFang SC', 'SF Pro Display', 'Helvetica Neue', sans-serif;
    ${bgCSS}
  }
  .orb { position: absolute; border-radius: 50%; pointer-events: none; }
</style>
</head>
<body>${innerHTML}</body>
</html>`;
}

// 1. Universal Header (5244x2950 @ 2x => 2622x1475 CSS)
//    Apple Art Safe Area: 1402x962 @ (1921, 660) => 701x481 @ (960.5, 330) CSS
function buildHeader5244() {
  const W = 2622;
  const H = 1475;
  return docShell(
    W,
    H,
    'background: radial-gradient(ellipse 80% 70% at 50% 38%, #132042 0%, #0A1022 48%, #05070E 100%);',
    `
    <div class="orb" style="width:1200px;height:1200px;left:711px;top:-220px;background:radial-gradient(circle,rgba(29,155,240,0.22),rgba(99,102,241,0.10) 45%,transparent 70%);"></div>
    <div class="orb" style="width:920px;height:920px;left:-180px;top:240px;background:radial-gradient(circle,rgba(56,189,248,0.14),transparent 68%);"></div>
    <div class="orb" style="width:980px;height:980px;right:-160px;top:180px;background:radial-gradient(circle,rgba(124,58,237,0.16),transparent 68%);"></div>
    <div style="position:absolute;left:50%;top:570px;width:960px;height:960px;margin-left:-480px;margin-top:-480px;border-radius:50%;border:1px solid rgba(148,163,184,0.08);pointer-events:none;"></div>
    <div style="position:absolute;left:50%;top:570px;width:1380px;height:1380px;margin-left:-690px;margin-top:-690px;border-radius:50%;border:1px solid rgba(148,163,184,0.05);pointer-events:none;"></div>

    <div style="position:absolute;left:76px;top:178px;transform:rotate(-5.5deg);z-index:8;opacity:0.96;">
      ${widgetCard({ src: A.wPoster, w: 620, radius: 38, darkMode: true })}
    </div>
    <div style="position:absolute;left:148px;top:568px;transform:rotate(3.2deg);z-index:10;opacity:0.95;">
      ${widgetCard({ src: A.wNode, w: 580, radius: 36, darkMode: true })}
    </div>
    <div style="position:absolute;left:-40px;top:926px;transform:rotate(-2.6deg);z-index:6;opacity:0.86;">
      ${widgetCard({ src: A.wHot, w: 600, radius: 36, darkMode: true })}
    </div>

    <div style="position:absolute;right:52px;top:138px;transform:rotate(7deg);z-index:7;opacity:0.92;">
      ${phoneCard({ src: A.homeLight, w: 380, h: 808, radius: 52, pad: 10, darkShadow: true })}
    </div>
    <div style="position:absolute;right:356px;top:240px;transform:rotate(-4.5deg);z-index:11;">
      ${phoneCard({ src: A.homeDark, w: 422, h: 896, radius: 56, pad: 12, darkShadow: true, screenBg: '#1A1A1B' })}
    </div>
    <div style="position:absolute;right:-36px;bottom:-124px;transform:rotate(-2.2deg);z-index:12;opacity:0.92;">
      ${phoneCard({ src: A.duoSplit, w: 690, h: 492, radius: 34, pad: 10, darkShadow: true })}
    </div>

    <!-- Apple Universal Art Safe Area -->
    <div style="position:absolute;left:961px;top:330px;width:700px;height:481px;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;z-index:20;">
      <div style="position:relative;margin-bottom:28px;">
        <div style="position:absolute;inset:-24px;border-radius:46px;background:radial-gradient(circle,rgba(56,189,248,0.42),transparent 70%);"></div>
        <img src="${A.iconDark2}" style="position:relative;width:154px;height:154px;border-radius:36px;box-shadow:0 24px 56px rgba(0,0,0,0.65),0 0 0 1.5px rgba(255,255,255,0.20);display:block;"/>
      </div>
      <div style="font-size:96px;font-weight:800;letter-spacing:-0.03em;color:#FFFFFF;line-height:1.05;margin-bottom:18px;text-shadow:0 8px 30px rgba(0,0,0,0.45);">V2Pal</div>
      <div style="font-size:38px;font-weight:600;letter-spacing:0.02em;color:#E2E8F0;line-height:1.3;margin-bottom:18px;">轻盈专注的社区阅读体验</div>
      <div style="display:inline-flex;align-items:center;gap:14px;font-size:21px;font-weight:500;color:#93C5FD;letter-spacing:0.06em;">
        <span>今日热议</span>
        <span style="opacity:0.4;">·</span>
        <span>多彩主题</span>
        <span style="opacity:0.4;">·</span>
        <span>深色模式</span>
        <span style="opacity:0.4;">·</span>
        <span>桌面小组件</span>
      </div>
    </div>

    <div style="position:absolute;left:0;right:0;bottom:0;height:380px;background:linear-gradient(to bottom,rgba(5,7,14,0) 0%,rgba(5,7,14,0.72) 65%,rgba(5,7,14,0.94) 100%);pointer-events:none;z-index:15;"></div>`
  );
}

// 2. Wide 21:9 Header / Search (3840x1646 @ 2x => 1920x823 CSS)
//    Apple Art Safe Area: 1646x661 @ (1097, 493) => 823x330.5 @ (548.5, 246.5) CSS
function buildSearch3840x1646() {
  const W = 1920;
  const H = 823;
  return docShell(
    W,
    H,
    'background: linear-gradient(135deg, #F8FAFF 0%, #EEF4FE 50%, #E4EEFD 100%);',
    `
    <div class="orb" style="width:760px;height:760px;left:580px;top:-260px;background:radial-gradient(circle,rgba(56,189,248,0.18),transparent 68%);"></div>
    <div class="orb" style="width:680px;height:680px;left:-140px;bottom:-220px;background:radial-gradient(circle,rgba(251,146,60,0.14),transparent 68%);"></div>
    <div class="orb" style="width:720px;height:720px;right:-120px;top:-160px;background:radial-gradient(circle,rgba(99,102,241,0.14),transparent 68%);"></div>

    <div style="position:absolute;left:36px;top:92px;transform:rotate(-4.2deg);z-index:10;">
      ${widgetCard({ src: A.wPoster, w: 454, radius: 28 })}
    </div>
    <div style="position:absolute;left:64px;top:376px;transform:rotate(2.4deg);z-index:11;">
      ${widgetCard({ src: A.wNode, w: 444, radius: 28 })}
    </div>
    <div style="position:absolute;left:-18px;top:636px;transform:rotate(-2deg);z-index:8;opacity:0.92;">
      ${widgetCard({ src: A.wHot, w: 450, radius: 28 })}
    </div>

    <div style="position:absolute;right:34px;top:92px;transform:rotate(5.5deg);z-index:8;">
      ${phoneCard({ src: A.homeDark, w: 300, h: 638, radius: 42, pad: 9, screenBg: '#1A1A1B' })}
    </div>
    <div style="position:absolute;right:242px;top:148px;transform:rotate(-3.5deg);z-index:11;">
      ${phoneCard({ src: A.homeLight, w: 318, h: 676, radius: 44, pad: 10 })}
    </div>

    <!-- Apple 21:9 Art Safe Area -->
    <div style="position:absolute;left:549px;top:247px;width:822px;height:330px;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;z-index:20;">
      <div style="display:flex;align-items:center;gap:22px;margin-bottom:22px;">
        <img src="${A.iconDark1}" style="width:94px;height:94px;border-radius:23px;box-shadow:0 16px 36px rgba(15,23,42,0.22);display:block;"/>
        <div style="font-size:76px;font-weight:800;letter-spacing:-0.03em;color:#0A0F1E;line-height:1;">V2Pal</div>
      </div>
      <div style="font-size:48px;font-weight:800;letter-spacing:-0.02em;color:#0F172A;line-height:1.18;margin-bottom:14px;">发现好内容，畅享纯粹阅读</div>
      <div style="display:inline-flex;align-items:center;gap:14px;font-size:21px;font-weight:500;color:#475569;letter-spacing:0.03em;">
        <span style="color:#0284C7;font-weight:600;">今日热议</span>
        <span style="opacity:0.35;">·</span>
        <span>频道定制</span>
        <span style="opacity:0.35;">·</span>
        <span>多彩主题</span>
        <span style="opacity:0.35;">·</span>
        <span>深色模式</span>
        <span style="opacity:0.35;">·</span>
        <span>桌面小组件</span>
      </div>
    </div>`
  );
}

// 3. 3:2 Search Results (3840x2560 @ 2x => 1920x1280 CSS)
//    Apple Art Safe Area: 2168x1030 @ (836, 765) => 1084x515 @ (418, 382.5) CSS
function buildSearch3840x2560() {
  const W = 1920;
  const H = 1280;
  return docShell(
    W,
    H,
    'background: linear-gradient(140deg, #F8FAFF 0%, #EEF3FE 50%, #E1EBFC 100%);',
    `
    <div class="orb" style="width:900px;height:900px;left:-180px;top:-220px;background:radial-gradient(circle,rgba(56,189,248,0.16),transparent 68%);"></div>
    <div class="orb" style="width:940px;height:940px;right:-160px;bottom:-220px;background:radial-gradient(circle,rgba(99,102,241,0.16),transparent 68%);"></div>
    <div class="orb" style="width:680px;height:680px;left:540px;bottom:-200px;background:radial-gradient(circle,rgba(251,146,60,0.12),transparent 68%);"></div>

    <div style="position:absolute;left:64px;top:86px;transform:rotate(-3.5deg);z-index:6;opacity:0.92;">
      ${widgetCard({ src: A.wNode, w: 468, radius: 28 })}
    </div>
    <div style="position:absolute;left:120px;bottom:76px;transform:rotate(2.2deg);z-index:6;opacity:0.94;">
      ${widgetCard({ src: A.wHot, w: 492, radius: 28 })}
    </div>
    <div style="position:absolute;right:56px;top:66px;transform:rotate(4deg);z-index:6;opacity:0.94;">
      ${widgetCard({ src: A.wPoster, w: 472, radius: 28 })}
    </div>
    <div style="position:absolute;right:48px;bottom:-92px;transform:rotate(-2.4deg);z-index:7;opacity:0.90;">
      ${phoneCard({ src: A.duoSplit, w: 540, h: 386, radius: 28, pad: 8 })}
    </div>

    <!-- Apple 3:2 Art Safe Area -->
    <div style="position:absolute;left:418px;top:383px;width:1084px;height:515px;display:flex;align-items:center;justify-content:space-between;padding:0 24px;z-index:20;">
      <div style="width:520px;display:flex;flex-direction:column;align-items:flex-start;">
        <div style="display:flex;align-items:center;gap:20px;margin-bottom:26px;">
          <img src="${A.iconDark1}" style="width:96px;height:96px;border-radius:24px;box-shadow:0 18px 40px rgba(15,23,42,0.22);display:block;"/>
          <div>
            <div style="font-size:66px;font-weight:800;letter-spacing:-0.03em;color:#0A0F1E;line-height:1;">V2Pal</div>
            <div style="font-size:18px;font-weight:600;color:#0284C7;letter-spacing:0.06em;margin-top:6px;">纯粹专注的社区阅读</div>
          </div>
        </div>
        <div style="font-size:58px;font-weight:800;letter-spacing:-0.025em;color:#0B1221;line-height:1.18;margin-bottom:20px;">
          发现好内容<br/>畅享纯粹阅读
        </div>
        <div style="font-size:22px;font-weight:500;color:#475569;line-height:1.5;margin-bottom:22px;">
          精选今日热议、自由定制频道与多彩主题<br/>原生深色模式搭配桌面小组件
        </div>
        <div style="display:inline-flex;align-items:center;gap:12px;padding:10px 16px;border-radius:18px;background:rgba(255,255,255,0.82);border:1px solid rgba(255,255,255,0.95);box-shadow:0 10px 26px rgba(15,23,42,0.07);">
          <img src="${A.iconDark1}" style="width:36px;height:36px;border-radius:9px;"/>
          <img src="${A.iconDark2}" style="width:36px;height:36px;border-radius:9px;"/>
          <img src="${A.iconLight1}" style="width:36px;height:36px;border-radius:9px;"/>
          <img src="${A.iconLight2}" style="width:36px;height:36px;border-radius:9px;"/>
          <span style="font-size:15px;font-weight:600;color:#334155;margin-left:4px;">多款主题与图标</span>
        </div>
      </div>

      <div style="position:relative;width:496px;height:515px;">
        <div style="position:absolute;right:6px;top:36px;transform:rotate(5deg);z-index:8;">
          ${phoneCard({ src: A.homeDark, w: 236, h: 498, radius: 36, pad: 8, screenBg: '#1A1A1B' })}
        </div>
        <div style="position:absolute;left:36px;top:6px;transform:rotate(-3.5deg);z-index:12;">
          ${phoneCard({ src: A.homeLight, w: 256, h: 540, radius: 38, pad: 9 })}
        </div>
      </div>
    </div>`
  );
}

export function buildBanners() {
  return [
    {
      out: path.join(APP_STORE, 'header-5244x2950/v2pal-header-5244x2950.png'),
      html: buildHeader5244(),
      w: 2622,
      h: 1475,
      dpr: 2,
    },
    {
      out: path.join(APP_STORE, 'search-3840x1646/v2pal-search-3840x1646.png'),
      html: buildSearch3840x1646(),
      w: 1920,
      h: 823,
      dpr: 2,
    },
    {
      out: path.join(APP_STORE, 'search-3840x2560/v2pal-search-3840x2560.png'),
      html: buildSearch3840x2560(),
      w: 1920,
      h: 1280,
      dpr: 2,
    },
  ];
}
