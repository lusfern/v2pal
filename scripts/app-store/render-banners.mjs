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
  midnight: f(path.join(SRC, 'glass-midnight.png')),
  ice: f(path.join(SRC, 'glass-ice.png')),
  headerLight: f(path.join(SRC, 'header-home.png')),
  headerDark: f(path.join(SRC, 'header-night.png')),
  topic: f(path.join(SRC, 'topic-cove.png')),
  wNode: f(path.join(SRC, 'widget_node_programmer.png')),
  wPoster: f(path.join(SRC, 'widget_hot_poster.png')),
  wHot: f(path.join(SRC, 'widget_hot_tabs.png')),
  icon: f(path.join(ICONS, 'dark-1.png')),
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

// Positions are in CSS pixels. The renderer exports at 2x.
function brandIcon(size, darkBackground) {
  const shadow = darkBackground
    ? '0 18px 44px #000b33aa, 0 0 52px #008aff66'
    : '0 10px 22px #1856b838, 0 2px 3px #07398222';
  return `<div style="position:relative;width:${size}px;height:${size}px;border-radius:24%;
    background:url('${A.icon}') center/cover;
    box-shadow:inset 0 0 0 1.5px #ffffff85, inset 0 -3px 7px #53b8ff35, ${shadow}"></div>`;
}

// Universal safe area: (960.5, 330), 701 × 481. Anchor the whole group to its top center.
function buildHeader5244() {
  return docShell(2622, 1475, 'background:#000519;', `
    <style>
      .sky {
        position:absolute; inset:0;
        background:radial-gradient(ellipse 27% 31% at 50% 34%,#126eff96,transparent),
          url('${A.midnight}') center top / 100% 1005px no-repeat;
        mask-image:linear-gradient(#000 61%,transparent 68%);
      }
      .hero {
        position:absolute; top:330px; left:50%; transform:translateX(-50%);
        width:701px; height:481px; text-align:center; color:white;
      }
      .panels {
        position:absolute; inset:-100px -120px;
        mask-image:linear-gradient(#000 42%,#0007 47%,#0001 53%,transparent 56%);
      }
      .panel {
        position:absolute; width:260px; top:140px; padding:6px; border-radius:36px;
        background:linear-gradient(150deg,#fff9,#82c4ff57 40%,#163b7d66);
        box-shadow:inset 0 0 0 1px #d3f2ffb0,0 15px 45px #000f42aa;
      }
      .panel img {display:block;width:100%;border-radius:30px}
      .day {right:calc(50% + 50px);transform:rotate(-10deg)}
      .night {left:calc(50% + 50px);transform:rotate(10deg)}
      .mark {
        position:absolute; inset:121px 0 auto; display:flex; flex-direction:column;
        align-items:center; text-shadow:0 5px 26px #00133c;
      }
      .title {font-size:91px;line-height:1.1;letter-spacing:-.052em;font-weight:750;margin:14px 0 5px;-webkit-text-stroke:1.4px}
      .tagline {font-size:30px;line-height:1.35;font-weight:550;letter-spacing:.06em;color:#e5f5ff}
    </style>
    <div class="sky"></div>
    <div class="hero">
      <div class="panels">
        <div class="panel day"><img src="${A.headerLight}"></div>
        <div class="panel night"><img src="${A.headerDark}"></div>
      </div>
      <div class="mark">
        ${brandIcon(150, true)}
        <div class="title">V2Pal</div>
        <div class="tagline">自在浏览，专注阅读</div>
      </div>
    </div>`);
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
        <img src="${A.icon}" style="width:94px;height:94px;border-radius:23px;box-shadow:0 16px 36px rgba(15,23,42,0.22);display:block;"/>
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

// Search safe area: (418, 382.5), 1084 × 515. Only the device ends extend beyond it.
function buildSearch3840x2560() {
  return docShell(1920, 1280, `background:url('${A.ice}') center/cover;`, `
    <style>
      .group {position:absolute;left:418px;top:382.5px;width:1084px;height:515px}
      .copy {
        position:absolute;left:35px;top:50%;transform:translateY(-50%);color:#071c46;
        font-weight:750;font-size:57px;line-height:1.25;letter-spacing:-.04em;
      }
      .brand {
        display:flex;align-items:center;gap:16px;font-size:54px;line-height:1;
        letter-spacing:-.052em;margin-bottom:34px;-webkit-text-stroke:1px
      }
      .headline {font-size:77px;line-height:1.2;margin-bottom:8px}
      .blue {background:linear-gradient(115deg,#006ae7,#1a48ee 66%,#6344ef);
        background-clip:text;color:transparent;letter-spacing:-.055em}
      .device {
        position:absolute; border-radius:16% / 7.6%; padding:10px;
        background:linear-gradient(122deg,#b3bccd,#f5f8ff 10%,#5f7194 27%,#dae6fb 50%,#495778 80%,#e7f4ff);
        box-shadow:inset 0 0 0 1px #667599, inset 0 0 0 3px #ffffff90,
          inset 0 0 0 9px #0b0e16, 0 36px 53px -12px #1d519650,0 12px 15px -7px #1b345b44;
      }
      .device img {display:block;width:100%;border-radius:14% / 6.7%;box-shadow:0 0 0 2px #080a10}
      .rear {left:749px;top:-45px;width:283px;transform:rotate(9deg)}
      .front {left:544px;top:-94px;width:332px;transform:rotate(-6deg)}
      .story {
        position:absolute;left:493px;top:315px;width:342px;transform:rotate(-3deg);
        padding:5px;background:linear-gradient(150deg,#fff,#ffffff82);
        border-radius:25px;box-shadow:0 22px 42px -8px #0a316c66,0 4px 8px #14295026;
      }
      .story img {display:block;width:100%;border-radius:20px}
    </style>
    <div class="group">
      <div class="copy">
        <div class="brand">${brandIcon(75, false)}V2Pal</div>
        <div class="headline">探索 <span class="blue">V2EX</span></div>
        <div>发现有趣的讨论</div>
      </div>
      <div class="device rear"><img src="${A.homeDark}"></div>
      <div class="device front"><img src="${A.homeLight}"></div>
      <div class="story"><img src="${A.topic}"></div>
    </div>`);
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
