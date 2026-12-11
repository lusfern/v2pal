import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const SRC = path.join(__dirname, 'sources');
const ICONS = path.join(ROOT, 'assets/app-icons');
const OUT_DYN = path.join(ROOT, 'assets/app-store/iphone-dynamic-island-1206x2622');
const OUT_DUO = path.join(ROOT, 'assets/app-store/iphone-duo-1398x2034');

const f = (p) => `file://${encodeURI(p)}`;

const ASSETS = {
  homeLight: f(path.join(SRC, 'screen_home_light_clean.png')),
  homeDark: f(path.join(SRC, 'screen_dark_mode_clean.png')),
  customTabs: f(path.join(SRC, 'screen_custom_tabs.png')),
  reading: f(path.join(SRC, 'screen_reading.png')),
  replies: f(path.join(SRC, 'screen_replies.png')),
  themeBlue: f(path.join(SRC, 'screen_themes_blue.png')),
  themeGreen: f(path.join(SRC, 'screen_themes_green.png')),
  themeCoral: f(path.join(SRC, 'screen_themes_coral.png')),
  duoSplit: f(path.join(SRC, 'duo_split.png')),
  duoPortrait: f(path.join(SRC, 'duo_portrait.png')),
  wNode: f(path.join(SRC, 'widget_node_programmer.png')),
  wPoster: f(path.join(SRC, 'widget_hot_poster.png')),
  wHot: f(path.join(SRC, 'widget_hot_tabs.png')),
  wCfg: f(path.join(SRC, 'widget_cfg_card.png')),
  iconDark1: f(path.join(ICONS, 'dark-1.png')),
  iconDark2: f(path.join(ICONS, 'dark-2.png')),
  iconLight1: f(path.join(ICONS, 'light-1.png')),
  iconLight2: f(path.join(ICONS, 'light-2.png')),
};

function baseDoc(w, h, bgCSS, bodyHTML) {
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
  .eyebrow {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-size: 16px;
    font-weight: 600;
    letter-spacing: 0.08em;
    margin-bottom: 14px;
  }
  .eyebrow-dot { width: 7px; height: 7px; border-radius: 50%; }
  .headline { font-weight: 800; letter-spacing: -0.025em; line-height: 1.16; margin-bottom: 14px; }
  .subtitle { font-weight: 400; line-height: 1.52; letter-spacing: 0.005em; }
  .iphone {
    position: relative;
    border-radius: 62px;
    padding: 13px;
    background: linear-gradient(155deg, #434956 0%, #232730 22%, #13151B 58%, #2E333E 100%);
    box-shadow:
      0 42px 96px rgba(10, 18, 36, 0.24),
      0 14px 32px rgba(10, 18, 36, 0.14),
      0 2px 6px rgba(10, 18, 36, 0.08),
      inset 0 0 0 1.5px rgba(255, 255, 255, 0.26),
      inset 0 0 0 3px rgba(0, 0, 0, 0.55);
  }
  .iphone-dark-shadow {
    box-shadow:
      0 50px 120px rgba(0, 0, 0, 0.72),
      0 18px 44px rgba(0, 0, 0, 0.55),
      0 0 70px rgba(29, 155, 240, 0.14),
      inset 0 0 0 1.5px rgba(255, 255, 255, 0.22),
      inset 0 0 0 3px rgba(0, 0, 0, 0.7);
  }
  .iphone-btn-l1, .iphone-btn-l2, .iphone-btn-l3, .iphone-btn-r1 {
    position: absolute;
    background: linear-gradient(180deg, #4B515F, #232730);
    border-radius: 2px;
  }
  .iphone-btn-l1 { left: -3.5px; top: 132px; width: 3.5px; height: 28px; }
  .iphone-btn-l2 { left: -3.5px; top: 184px; width: 3.5px; height: 52px; }
  .iphone-btn-l3 { left: -3.5px; top: 250px; width: 3.5px; height: 52px; }
  .iphone-btn-r1 { right: -3.5px; top: 205px; width: 3.5px; height: 78px; }
  .iphone-screen {
    width: 100%;
    height: 100%;
    border-radius: 50px;
    overflow: hidden;
    position: relative;
    background: #FFFFFF;
    box-shadow: inset 0 0 0 1px rgba(0,0,0,0.08);
  }
  .iphone-screen img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    object-position: top center;
    display: block;
  }
  .sb-cover {
    position: absolute;
    top: 0; left: 0; right: 0;
    height: 50px;
    z-index: 10;
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 8px 26px 0 30px;
    font-family: -apple-system, 'SF Pro Text', sans-serif;
  }
  .sb-island {
    position: absolute;
    left: 0; right: 0; margin: 0 auto;
    top: 11px;
    width: 104px;
    height: 28px;
    border-radius: 16px;
    background: #09090B;
  }
  .glass-chip {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    padding: 11px 20px;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.86);
    border: 1px solid rgba(255, 255, 255, 0.95);
    box-shadow:
      0 14px 30px rgba(15, 23, 42, 0.08),
      0 3px 8px rgba(15, 23, 42, 0.04);
    font-size: 18px;
    font-weight: 700;
    color: #0F172A;
    white-space: nowrap;
  }
  .widget-frame {
    position: relative;
    border-radius: 36px;
    overflow: hidden;
    box-shadow:
      0 32px 72px rgba(15, 23, 42, 0.16),
      0 10px 24px rgba(15, 23, 42, 0.09),
      0 0 0 1px rgba(255, 255, 255, 0.85);
  }
  .widget-frame img { width: 100%; height: auto; display: block; }
  .w-badge {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 7px 14px;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.84);
    border: 1px solid rgba(255, 255, 255, 0.95);
    box-shadow: 0 8px 20px rgba(15, 23, 42, 0.09);
    font-size: 13.5px;
    font-weight: 600;
    color: #1E293B;
    letter-spacing: 0.02em;
  }
</style>
</head>
<body>${bodyHTML}</body>
</html>`;
}

function cleanStatusBar(bg = '#FFFFFF', fg = '#0F172A', island = true, scale = 1) {
  const h = Math.round(52 * scale);
  const fz = (15.5 * scale).toFixed(1);
  const iw = Math.round(104 * scale);
  const ih = Math.round(28 * scale);
  const it = Math.round(11 * scale);
  const px = Math.round(26 * scale);
  return `
    <div class="sb-cover" style="height:${h}px;background:${bg};padding:${Math.round(8 * scale)}px ${px}px 0 ${Math.round(30 * scale)}px;">
      <div style="font-size:${fz}px;font-weight:600;letter-spacing:-0.2px;color:${fg};">9:41</div>
      ${island ? `<div class="sb-island" style="top:${it}px;width:${iw}px;height:${ih}px;border-radius:${Math.round(ih / 2 + 2)}px;"></div>` : ''}
      <div style="display:flex;align-items:center;gap:${Math.round(5.5 * scale)}px;">
        <svg width="${Math.round(17 * scale)}" height="${Math.round(11 * scale)}" viewBox="0 0 24 16" fill="none">
          <rect x="0" y="10" width="4" height="6" rx="1.2" fill="${fg}"/>
          <rect x="6" y="7" width="4" height="9" rx="1.2" fill="${fg}"/>
          <rect x="12" y="3.5" width="4" height="12.5" rx="1.2" fill="${fg}"/>
          <rect x="18" y="0" width="4" height="16" rx="1.2" fill="${fg}"/>
        </svg>
        <svg width="${Math.round(15 * scale)}" height="${Math.round(11 * scale)}" viewBox="0 0 21 16" fill="none">
          <path d="M10.5 13.5C11.45 13.5 12.2 14.25 12.2 15.2C12.2 16.15 11.45 16 10.5 16C9.55 16 8.8 16.15 8.8 15.2C8.8 14.25 9.55 13.5 10.5 13.5Z" fill="${fg}"/>
          <path d="M6.4 10.6C7.55 9.6 8.98 9.05 10.5 9.05C12.02 9.05 13.45 9.6 14.6 10.6" stroke="${fg}" stroke-width="2.2" stroke-linecap="round"/>
          <path d="M3.4 7.5C5.35 5.8 7.82 4.85 10.5 4.85C13.18 4.85 15.65 5.8 17.6 7.5" stroke="${fg}" stroke-width="2.2" stroke-linecap="round"/>
          <path d="M0.8 4.4C3.55 2.1 6.9 0.9 10.5 0.9C14.1 0.9 17.45 2.1 20.2 4.4" stroke="${fg}" stroke-width="2.2" stroke-linecap="round"/>
        </svg>
        <svg width="${Math.round(25 * scale)}" height="${Math.round(12 * scale)}" viewBox="0 0 34 17" fill="none">
          <rect x="1" y="1" width="28" height="15" rx="4.5" stroke="${fg}" stroke-opacity="0.4" stroke-width="1.6"/>
          <rect x="3.5" y="3.5" width="23" height="10" rx="2.5" fill="${fg}"/>
          <path d="M31 5.8C32.2 6.2 32.8 7.2 32.8 8.5C32.8 9.8 32.2 10.8 31 11.2V5.8Z" fill="${fg}" fill-opacity="0.45"/>
        </svg>
      </div>
    </div>`;
}

function headerBlock({ eyebrow, dotColor, title, subtitle, dark = false, compact = false }) {
  const titleColor = dark ? '#F8FAFC' : '#0B1221';
  const subColor = dark ? '#94A3B8' : '#475569';
  const eyeColor = dark ? '#93C5FD' : dotColor;
  const pt = compact ? 54 : 76;
  const fzTitle = compact ? 45 : 46;
  const fzSub = compact ? 20 : 21;
  return `
    <div style="position:relative;z-index:20;text-align:center;padding:${pt}px 36px 0;">
      <div class="eyebrow" style="color:${eyeColor};font-size:${compact ? 15 : 16}px;">
        <span class="eyebrow-dot" style="background:${dotColor};"></span>
        <span>${eyebrow}</span>
      </div>
      <div class="headline" style="color:${titleColor};font-size:${fzTitle}px;">${title}</div>
      <div class="subtitle" style="color:${subColor};font-size:${fzSub}px;">${subtitle}</div>
    </div>`;
}

function phoneShell({
  src,
  w,
  h,
  extraClass = '',
  style = '',
  overlay = '',
  screenBg = '#FFFFFF',
  radius = 60,
  pad = 12,
  buttons = true,
}) {
  const innerR = Math.max(20, radius - pad);
  return `
    <div class="iphone ${extraClass}" style="width:${w}px;height:${h}px;border-radius:${radius}px;padding:${pad}px;${style}">
      ${buttons ? '<div class="iphone-btn-l1"></div><div class="iphone-btn-l2"></div><div class="iphone-btn-l3"></div><div class="iphone-btn-r1"></div>' : ''}
      <div class="iphone-screen" style="border-radius:${innerR}px;background:${screenBg};">
        <img src="${src}"/>
        ${overlay}
      </div>
    </div>`;
}

export function buildDynamicIslandSlides() {
  const W = 603;
  const H = 1311;

  const s01 = baseDoc(
    W,
    H,
    'background: linear-gradient(180deg, #F5F8FF 0%, #EAF1FC 52%, #E2ECFB 100%);',
    `
    <div class="orb" style="width:520px;height:520px;left:-140px;top:-120px;background:radial-gradient(circle,rgba(56,189,248,0.16),transparent 68%);"></div>
    <div class="orb" style="width:540px;height:540px;right:-160px;top:240px;background:radial-gradient(circle,rgba(59,130,246,0.14),transparent 68%);"></div>
    ${headerBlock({
      eyebrow: '首页热议 · 精彩即达',
      dotColor: '#1D9BF0',
      title: '今日热议，一触即达',
      subtitle: '精选图文热议卡片与多频道信息流<br/>随时畅享纯粹社区阅读体验',
    })}
    <div style="position:absolute;left:0;right:0;top:314px;display:flex;justify-content:center;">
      ${phoneShell({ src: ASSETS.homeLight, w: 486, h: 1030, radius: 64, pad: 13 })}
    </div>`
  );

  const s02 = baseDoc(
    W,
    H,
    'background: linear-gradient(180deg, #FDF9F3 0%, #F7EFE4 56%, #F1E5D5 100%);',
    `
    <div class="orb" style="width:500px;height:500px;right:-140px;top:-80px;background:radial-gradient(circle,rgba(251,146,60,0.16),transparent 68%);"></div>
    <div class="orb" style="width:460px;height:460px;left:-140px;top:460px;background:radial-gradient(circle,rgba(245,158,11,0.12),transparent 68%);"></div>
    ${headerBlock({
      eyebrow: '频道定制 · 自由排序',
      dotColor: '#EA580C',
      title: '频道随心排，聚焦所爱',
      subtitle: '自由增删节点与拖拽排序<br/>定制只属于你的首页标签栏',
    })}
    <div style="position:relative;z-index:15;display:flex;justify-content:center;gap:10px;margin-top:24px;">
      <div class="glass-chip" style="padding:9px 16px;font-size:15px;"><span style="color:#0284C7;">#</span>技术</div>
      <div class="glass-chip" style="padding:9px 16px;font-size:15px;"><span style="color:#EA580C;">#</span>创意</div>
      <div class="glass-chip" style="padding:9px 16px;font-size:15px;"><span style="color:#1D9BF0;">#</span>Apple</div>
      <div class="glass-chip" style="padding:9px 16px;font-size:15px;"><span style="color:#059669;">#</span>分享创造</div>
    </div>
    <div style="position:absolute;left:0;right:0;top:368px;display:flex;justify-content:center;">
      ${phoneShell({
        src: ASSETS.customTabs,
        w: 478,
        h: 1012,
        radius: 62,
        pad: 13,
        screenBg: '#D4D4D6',
        overlay: cleanStatusBar('#D6D6D8', '#0F172A', true, 1.04),
      })}
    </div>`
  );

  const s03 = baseDoc(
    W,
    H,
    'background: linear-gradient(180deg, #F2FAF6 0%, #E5F4EC 55%, #D9EEE3 100%);',
    `
    <div class="orb" style="width:520px;height:520px;left:-140px;top:160px;background:radial-gradient(circle,rgba(16,185,129,0.14),transparent 68%);"></div>
    <div class="orb" style="width:520px;height:520px;right:-160px;top:-100px;background:radial-gradient(circle,rgba(52,211,153,0.14),transparent 68%);"></div>
    ${headerBlock({
      eyebrow: '沉浸阅读 · 楼层引用',
      dotColor: '#059669',
      title: '高清图文，讨论更清晰',
      subtitle: '精致长文排版搭配引用对话与 OP 标识<br/>精彩回复脉络一目了然',
    })}
    <div style="position:absolute;left:-44px;top:418px;transform:rotate(-4.5deg);z-index:5;">
      ${phoneShell({
        src: ASSETS.reading,
        w: 368,
        h: 810,
        radius: 52,
        pad: 11,
        buttons: false,
        overlay: cleanStatusBar('#FFFFFF', '#0F172A', true, 0.8),
      })}
    </div>
    <div style="position:absolute;right:18px;top:350px;transform:rotate(1.6deg);z-index:12;">
      ${phoneShell({
        src: ASSETS.replies,
        w: 406,
        h: 896,
        radius: 56,
        pad: 12,
        overlay: cleanStatusBar('#FFFFFF', '#0F172A', true, 0.89),
      })}
    </div>`
  );

  const s04 = baseDoc(
    W,
    H,
    'background: linear-gradient(180deg, #F6F4FD 0%, #ECE8FA 55%, #E3DDF7 100%);',
    `
    <div class="orb" style="width:520px;height:520px;left:-140px;top:-100px;background:radial-gradient(circle,rgba(139,92,246,0.15),transparent 68%);"></div>
    <div class="orb" style="width:480px;height:480px;right:-140px;top:340px;background:radial-gradient(circle,rgba(59,130,246,0.14),transparent 68%);"></div>
    ${headerBlock({
      eyebrow: '个性外观 · 随心定制',
      dotColor: '#7C3AED',
      title: '多彩主题，定制你的风格',
      subtitle: '多款主题色、字号样式与自定义图标<br/>随心搭配专属阅读氛围',
    })}
    <div style="position:relative;z-index:20;display:flex;justify-content:center;margin-top:26px;">
      <div style="display:inline-flex;align-items:center;gap:14px;padding:10px 18px;border-radius:26px;background:rgba(255,255,255,0.84);border:1px solid rgba(255,255,255,0.95);box-shadow:0 16px 36px rgba(15,23,42,0.08);">
        <div style="display:flex;align-items:center;gap:9px;">
          <span style="width:22px;height:22px;border-radius:50%;background:#1E293B;display:inline-block;"></span>
          <span style="width:26px;height:26px;border-radius:50%;background:#1D9BF0;box-shadow:0 0 0 2.5px #FFFFFF,0 0 0 4.5px #1D9BF0;display:inline-block;"></span>
          <span style="width:22px;height:22px;border-radius:50%;background:#07C160;display:inline-block;"></span>
          <span style="width:22px;height:22px;border-radius:50%;background:#F43F5E;display:inline-block;"></span>
          <span style="width:22px;height:22px;border-radius:50%;background:#FF5A2A;display:inline-block;"></span>
        </div>
        <div style="width:1.5px;height:28px;background:rgba(15,23,42,0.10);"></div>
        <div style="display:flex;align-items:center;gap:8px;">
          <img src="${ASSETS.iconDark1}" style="width:34px;height:34px;border-radius:9px;box-shadow:0 4px 10px rgba(0,0,0,0.18);"/>
          <img src="${ASSETS.iconDark2}" style="width:34px;height:34px;border-radius:9px;box-shadow:0 4px 10px rgba(0,0,0,0.16);"/>
          <img src="${ASSETS.iconLight1}" style="width:34px;height:34px;border-radius:9px;box-shadow:0 4px 10px rgba(37,99,235,0.14);"/>
          <img src="${ASSETS.iconLight2}" style="width:34px;height:34px;border-radius:9px;box-shadow:0 4px 10px rgba(124,58,237,0.14);"/>
        </div>
      </div>
    </div>
    <div style="position:absolute;left:-156px;top:482px;transform:rotate(-7.5deg);z-index:4;opacity:0.94;">
      ${phoneShell({ src: ASSETS.themeGreen, w: 368, h: 790, radius: 50, pad: 11, buttons: false, overlay: cleanStatusBar('#FFFFFF', '#0F172A', true, 0.8) })}
    </div>
    <div style="position:absolute;right:-156px;top:482px;transform:rotate(7.5deg);z-index:4;opacity:0.94;">
      ${phoneShell({ src: ASSETS.themeCoral, w: 368, h: 790, radius: 50, pad: 11, buttons: false, overlay: cleanStatusBar('#FFFFFF', '#0F172A', true, 0.8) })}
    </div>
    <div style="position:absolute;left:0;right:0;top:404px;display:flex;justify-content:center;z-index:12;">
      ${phoneShell({
        src: ASSETS.themeBlue,
        w: 432,
        h: 926,
        radius: 58,
        pad: 12,
        overlay: cleanStatusBar('#FFFFFF', '#0F172A', true, 0.96),
      })}
    </div>`
  );

  const s05 = baseDoc(
    W,
    H,
    'background: linear-gradient(180deg, #070A12 0%, #0C1220 50%, #10192D 100%);',
    `
    <div class="orb" style="width:560px;height:560px;left:20px;top:240px;background:radial-gradient(circle,rgba(59,130,246,0.18),transparent 64%);"></div>
    <div class="orb" style="width:420px;height:420px;right:-120px;top:-80px;background:radial-gradient(circle,rgba(99,102,241,0.16),transparent 65%);"></div>
    ${headerBlock({
      eyebrow: '深色模式 · 夜间护眼',
      dotColor: '#60A5FA',
      title: '深色模式，夜间更舒适',
      subtitle: '柔和暗色调与清晰文字对比<br/>支持跟随系统或随时手动切换',
      dark: true,
    })}
    <div style="position:absolute;left:0;right:0;top:314px;display:flex;justify-content:center;">
      ${phoneShell({
        src: ASSETS.homeDark,
        w: 486,
        h: 1030,
        radius: 64,
        pad: 13,
        extraClass: 'iphone-dark-shadow',
        screenBg: '#1A1A1B',
      })}
    </div>`
  );

  const s06 = baseDoc(
    W,
    H,
    'background: linear-gradient(180deg, #F1F5FF 0%, #E5ECFC 48%, #DDE5FA 100%);',
    `
    <div class="orb" style="width:540px;height:540px;left:-140px;top:140px;background:radial-gradient(circle,rgba(99,102,241,0.16),transparent 68%);"></div>
    <div class="orb" style="width:500px;height:500px;right:-120px;top:520px;background:radial-gradient(circle,rgba(251,146,60,0.16),transparent 68%);"></div>
    <div class="orb" style="width:500px;height:500px;left:40px;bottom:-120px;background:radial-gradient(circle,rgba(56,189,248,0.18),transparent 68%);"></div>
    ${headerBlock({
      eyebrow: '桌面小组件 · 一瞥即知',
      dotColor: '#4F46E5',
      title: '桌面小组件，热帖随手看',
      subtitle: '热议海报、多维热榜与自定义节点<br/>无需打开应用即可直达精彩讨论',
    })}
    <div style="position:relative;width:100%;height:960px;margin-top:30px;">
      <div style="position:absolute;left:36px;top:16px;width:531px;z-index:12;transform:rotate(-1.0deg);">
        <div class="widget-frame" style="border-radius:36px;box-shadow:0 30px 68px rgba(15,23,42,0.18),0 10px 24px rgba(15,23,42,0.10),0 0 0 1.5px rgba(255,255,255,0.88);">
          <img src="${ASSETS.wPoster}"/>
        </div>
        <div class="w-badge" style="position:absolute;left:166px;top:-20px;">
          <span style="width:8px;height:8px;border-radius:50%;background:#F97316;"></span>今日热议海报
        </div>
      </div>
      <div style="position:absolute;left:34px;top:296px;width:530px;z-index:10;transform:rotate(0.9deg);">
        <div class="widget-frame" style="border-radius:36px;">
          <img src="${ASSETS.wHot}"/>
        </div>
        <div class="w-badge" style="position:absolute;left:22px;bottom:-17px;">
          <span style="width:8px;height:8px;border-radius:50%;background:#EF4444;"></span>热帖 · 最新 · 历史 一键切换
        </div>
      </div>
      <div style="position:absolute;left:26px;top:584px;width:452px;z-index:9;transform:rotate(-1.5deg);">
        <div class="widget-frame" style="border-radius:32px;">
          <img src="${ASSETS.wNode}"/>
        </div>
        <div class="w-badge" style="position:absolute;left:18px;bottom:-18px;">
          <span style="width:8px;height:8px;border-radius:50%;background:#1D9BF0;"></span>指定节点实时追踪
        </div>
      </div>
      <div style="position:absolute;right:20px;top:674px;width:258px;z-index:15;transform:rotate(2.8deg);">
        <div class="widget-frame" style="border-radius:28px;box-shadow:0 32px 72px rgba(15,23,42,0.22),0 12px 26px rgba(15,23,42,0.12),0 0 0 1.5px rgba(255,255,255,0.95);">
          <img src="${ASSETS.wCfg}"/>
        </div>
        <div class="w-badge" style="position:absolute;right:12px;top:-17px;background:rgba(15,23,42,0.90);color:#FFFFFF;border-color:rgba(255,255,255,0.22);">
          长按自由切换节点
        </div>
      </div>
    </div>`
  );

  return [
    { out: path.join(OUT_DYN, '01-home.png'), html: s01, w: W, h: H, dpr: 2 },
    { out: path.join(OUT_DYN, '02-custom-tabs.png'), html: s02, w: W, h: H, dpr: 2 },
    { out: path.join(OUT_DYN, '03-reading-replies.png'), html: s03, w: W, h: H, dpr: 2 },
    { out: path.join(OUT_DYN, '04-themes.png'), html: s04, w: W, h: H, dpr: 2 },
    { out: path.join(OUT_DYN, '05-dark-mode.png'), html: s05, w: W, h: H, dpr: 2 },
    { out: path.join(OUT_DYN, '06-widgets.png'), html: s06, w: W, h: H, dpr: 2 },
  ];
}

export function buildDuoSlides() {
  const W = 699;
  const H = 1017;

  const d01 = baseDoc(
    W,
    H,
    'background: linear-gradient(180deg, #F5F8FF 0%, #EAF1FC 54%, #E1ECFB 100%);',
    `
    <div class="orb" style="width:520px;height:520px;left:-120px;top:-100px;background:radial-gradient(circle,rgba(56,189,248,0.16),transparent 68%);"></div>
    <div class="orb" style="width:540px;height:540px;right:-140px;bottom:-100px;background:radial-gradient(circle,rgba(59,130,246,0.16),transparent 68%);"></div>
    ${headerBlock({
      eyebrow: '宽屏双栏 · 畅快阅读',
      dotColor: '#1D9BF0',
      title: '列表正文，同屏一览',
      subtitle: '左览热议列表，右读高清图文正文，侧边悬浮导航单手即达',
      compact: true,
    })}
    <div style="position:absolute;left:0;right:0;top:292px;display:flex;flex-direction:column;align-items:center;">
      <div class="iphone" style="width:666px;height:476px;border-radius:36px;padding:12px;">
        <div class="iphone-screen" style="border-radius:25px;background:#FFFFFF;">
          <img src="${ASSETS.duoSplit}" style="object-fit:cover;object-position:center;"/>
        </div>
      </div>
      <div style="display:flex;align-items:center;gap:16px;margin-top:44px;">
        <div class="glass-chip" style="padding:11px 20px;font-size:15.5px;"><span style="color:#1D9BF0;">●</span>大屏双栏联动</div>
        <div class="glass-chip" style="padding:11px 20px;font-size:15.5px;"><span style="color:#059669;">●</span>原生图文排版</div>
        <div class="glass-chip" style="padding:11px 20px;font-size:15.5px;"><span style="color:#7C3AED;">●</span>侧边悬浮导航</div>
      </div>
    </div>`
  );

  const d02 = baseDoc(
    W,
    H,
    'background: linear-gradient(180deg, #FDF9F3 0%, #F7EFE4 56%, #F1E5D5 100%);',
    `
    <div class="orb" style="width:500px;height:500px;right:-120px;top:-80px;background:radial-gradient(circle,rgba(251,146,60,0.16),transparent 68%);"></div>
    ${headerBlock({
      eyebrow: '频道定制 · 自由排序',
      dotColor: '#EA580C',
      title: '频道随心排，聚焦所爱',
      subtitle: '自由增删节点与拖拽排序，定制只属于你的首页标签栏',
      compact: true,
    })}
    <div style="position:absolute;left:28px;top:372px;display:flex;flex-direction:column;gap:14px;z-index:12;">
      <div class="glass-chip" style="padding:10px 18px;font-size:16px;"><span style="color:#0284C7;">#</span>技术</div>
      <div class="glass-chip" style="padding:10px 18px;font-size:16px;"><span style="color:#EA580C;">#</span>创意</div>
      <div class="glass-chip" style="padding:10px 18px;font-size:16px;"><span style="color:#1D9BF0;">#</span>Apple</div>
    </div>
    <div style="position:absolute;right:26px;top:418px;display:flex;flex-direction:column;gap:14px;z-index:12;">
      <div class="glass-chip" style="padding:10px 18px;font-size:16px;"><span style="color:#059669;">#</span>分享</div>
      <div class="glass-chip" style="padding:10px 18px;font-size:16px;"><span style="color:#7C3AED;">#</span>酷工作</div>
      <div class="glass-chip" style="padding:10px 18px;font-size:16px;"><span style="color:#0F172A;">#</span>问与答</div>
    </div>
    <div style="position:absolute;left:0;right:0;top:246px;display:flex;justify-content:center;z-index:8;">
      ${phoneShell({
        src: ASSETS.customTabs,
        w: 392,
        h: 830,
        radius: 54,
        pad: 11,
        screenBg: '#D4D4D6',
        overlay: cleanStatusBar('#D6D6D8', '#0F172A', true, 0.86),
      })}
    </div>`
  );

  const d03 = baseDoc(
    W,
    H,
    'background: linear-gradient(180deg, #F2FAF6 0%, #E5F4EC 55%, #D9EEE3 100%);',
    `
    <div class="orb" style="width:520px;height:520px;left:-140px;top:200px;background:radial-gradient(circle,rgba(16,185,129,0.14),transparent 68%);"></div>
    ${headerBlock({
      eyebrow: '沉浸阅读 · 楼层引用',
      dotColor: '#059669',
      title: '高清图文，讨论更清晰',
      subtitle: '精致长文排版搭配引用对话与 OP 标识，精彩回复一目了然',
      compact: true,
    })}
    <div style="position:absolute;left:24px;top:300px;z-index:8;">
      ${phoneShell({
        src: ASSETS.reading,
        w: 318,
        h: 702,
        radius: 46,
        pad: 10,
        buttons: false,
        overlay: cleanStatusBar('#FFFFFF', '#0F172A', true, 0.86),
      })}
    </div>
    <div style="position:absolute;right:24px;top:266px;z-index:10;">
      ${phoneShell({
        src: ASSETS.replies,
        w: 320,
        h: 722,
        radius: 46,
        pad: 10,
        buttons: false,
        overlay: cleanStatusBar('#FFFFFF', '#0F172A', true, 0.86),
      })}
    </div>`
  );

  const d04 = baseDoc(
    W,
    H,
    'background: linear-gradient(180deg, #F6F4FD 0%, #ECE8FA 55%, #E3DDF7 100%);',
    `
    <div class="orb" style="width:520px;height:520px;left:-100px;top:-80px;background:radial-gradient(circle,rgba(139,92,246,0.15),transparent 68%);"></div>
    ${headerBlock({
      eyebrow: '个性外观 · 随心定制',
      dotColor: '#7C3AED',
      title: '多彩主题，定制你的风格',
      subtitle: '多款主题色、字号样式与多款应用图标自由搭配',
      compact: true,
    })}
    <div style="position:relative;z-index:20;display:flex;justify-content:center;margin-top:20px;">
      <div style="display:inline-flex;align-items:center;gap:14px;padding:9px 18px;border-radius:24px;background:rgba(255,255,255,0.86);border:1px solid rgba(255,255,255,0.95);box-shadow:0 14px 32px rgba(15,23,42,0.08);">
        <div style="display:flex;align-items:center;gap:9px;">
          <span style="width:20px;height:20px;border-radius:50%;background:#1E293B;display:inline-block;"></span>
          <span style="width:24px;height:24px;border-radius:50%;background:#1D9BF0;box-shadow:0 0 0 2.5px #FFFFFF,0 0 0 4.5px #1D9BF0;display:inline-block;"></span>
          <span style="width:20px;height:20px;border-radius:50%;background:#07C160;display:inline-block;"></span>
          <span style="width:20px;height:20px;border-radius:50%;background:#F43F5E;display:inline-block;"></span>
          <span style="width:20px;height:20px;border-radius:50%;background:#FF5A2A;display:inline-block;"></span>
        </div>
        <div style="width:1.5px;height:26px;background:rgba(15,23,42,0.10);"></div>
        <div style="display:flex;align-items:center;gap:8px;">
          <img src="${ASSETS.iconDark1}" style="width:32px;height:32px;border-radius:8px;"/>
          <img src="${ASSETS.iconDark2}" style="width:32px;height:32px;border-radius:8px;"/>
          <img src="${ASSETS.iconLight1}" style="width:32px;height:32px;border-radius:8px;"/>
          <img src="${ASSETS.iconLight2}" style="width:32px;height:32px;border-radius:8px;"/>
        </div>
      </div>
    </div>
    <div style="position:absolute;left:-26px;top:384px;transform:rotate(-6.5deg);z-index:4;opacity:0.95;">
      ${phoneShell({
        src: ASSETS.themeGreen,
        w: 320,
        h: 686,
        radius: 46,
        pad: 10,
        buttons: false,
        overlay:
          cleanStatusBar('#FFFFFF', '#0F172A', true, 0.74) +
          '<div style="position:absolute;left:42px;top:253px;width:98px;height:24px;background:#F3F4F6;color:#111827;font-family:ui-monospace,SFMono-Regular,monospace;font-size:10.5px;display:flex;align-items:center;padding-left:2px;">#07C160</div>',
      })}
    </div>
    <div style="position:absolute;right:-26px;top:384px;transform:rotate(6.5deg);z-index:4;opacity:0.95;">
      ${phoneShell({
        src: ASSETS.themeCoral,
        w: 320,
        h: 686,
        radius: 46,
        pad: 10,
        buttons: false,
        overlay:
          cleanStatusBar('#FFFFFF', '#0F172A', true, 0.74) +
          '<div style="position:absolute;left:42px;top:253px;width:98px;height:24px;background:#F3F4F6;color:#111827;font-family:ui-monospace,SFMono-Regular,monospace;font-size:10.5px;display:flex;align-items:center;padding-left:2px;">#FF5A2A</div>',
      })}
    </div>
    <div style="position:absolute;left:0;right:0;top:314px;display:flex;justify-content:center;z-index:12;">
      ${phoneShell({ src: ASSETS.themeBlue, w: 356, h: 760, radius: 50, pad: 11, overlay: cleanStatusBar('#FFFFFF', '#0F172A', true, 0.78) })}
    </div>`
  );

  const d05 = baseDoc(
    W,
    H,
    'background: linear-gradient(180deg, #070A12 0%, #0C1220 50%, #10192D 100%);',
    `
    <div class="orb" style="width:580px;height:580px;left:60px;top:180px;background:radial-gradient(circle,rgba(59,130,246,0.18),transparent 65%);"></div>
    ${headerBlock({
      eyebrow: '深色模式 · 夜间护眼',
      dotColor: '#60A5FA',
      title: '深色模式，夜间更舒适',
      subtitle: '柔和暗色调与清晰文字对比，支持跟随系统或随时手动切换',
      dark: true,
      compact: true,
    })}
    <div style="position:absolute;left:0;right:0;top:244px;display:flex;justify-content:center;">
      ${phoneShell({
        src: ASSETS.homeDark,
        w: 404,
        h: 860,
        radius: 56,
        pad: 12,
        extraClass: 'iphone-dark-shadow',
        screenBg: '#1A1A1B',
      })}
    </div>`
  );

  const d06 = baseDoc(
    W,
    H,
    'background: linear-gradient(180deg, #F1F5FF 0%, #E5ECFC 48%, #DDE5FA 100%);',
    `
    <div class="orb" style="width:520px;height:520px;left:-100px;top:140px;background:radial-gradient(circle,rgba(99,102,241,0.16),transparent 68%);"></div>
    <div class="orb" style="width:520px;height:520px;right:-100px;bottom:-60px;background:radial-gradient(circle,rgba(251,146,60,0.16),transparent 68%);"></div>
    ${headerBlock({
      eyebrow: '桌面小组件 · 一瞥即知',
      dotColor: '#4F46E5',
      title: '桌面小组件，热帖随手看',
      subtitle: '热议海报、多维热榜与自定义节点，无需打开即刻直达',
      compact: true,
    })}
    <div style="position:relative;width:100%;height:760px;margin-top:24px;">
      <div style="position:absolute;left:26px;top:16px;width:438px;z-index:12;transform:rotate(-1.0deg);">
        <div class="widget-frame" style="border-radius:30px;box-shadow:0 26px 60px rgba(15,23,42,0.18),0 8px 20px rgba(15,23,42,0.10),0 0 0 1.5px rgba(255,255,255,0.88);">
          <img src="${ASSETS.wPoster}"/>
        </div>
        <div class="w-badge" style="position:absolute;left:144px;top:-19px;font-size:13px;">
          <span style="width:7px;height:7px;border-radius:50%;background:#F97316;"></span>今日热议海报
        </div>
      </div>
      <div style="position:absolute;right:26px;top:248px;width:454px;z-index:11;transform:rotate(0.9deg);">
        <div class="widget-frame" style="border-radius:30px;">
          <img src="${ASSETS.wHot}"/>
        </div>
        <div class="w-badge" style="position:absolute;left:18px;top:-18px;font-size:13px;">
          <span style="width:7px;height:7px;border-radius:50%;background:#EF4444;"></span>热帖 · 最新 · 历史 一键切换
        </div>
      </div>
      <div style="position:absolute;left:24px;top:492px;width:426px;z-index:12;transform:rotate(-1.2deg);">
        <div class="widget-frame" style="border-radius:28px;">
          <img src="${ASSETS.wNode}"/>
        </div>
        <div class="w-badge" style="position:absolute;left:18px;bottom:-16px;font-size:13px;">
          <span style="width:7px;height:7px;border-radius:50%;background:#1D9BF0;"></span>指定节点实时追踪
        </div>
      </div>
      <div style="position:absolute;right:22px;top:474px;width:244px;z-index:15;transform:rotate(2.4deg);">
        <div class="widget-frame" style="border-radius:26px;box-shadow:0 28px 64px rgba(15,23,42,0.22),0 10px 24px rgba(15,23,42,0.12),0 0 0 1.5px rgba(255,255,255,0.95);">
          <img src="${ASSETS.wCfg}"/>
        </div>
        <div class="w-badge" style="position:absolute;right:10px;top:-16px;font-size:12.5px;background:rgba(15,23,42,0.90);color:#FFFFFF;border-color:rgba(255,255,255,0.22);">
          长按切换任意节点
        </div>
      </div>
    </div>`
  );

  return [
    { out: path.join(OUT_DUO, '01-home.png'), html: d01, w: W, h: H, dpr: 2 },
    { out: path.join(OUT_DUO, '02-custom-tabs.png'), html: d02, w: W, h: H, dpr: 2 },
    { out: path.join(OUT_DUO, '03-reading-replies.png'), html: d03, w: W, h: H, dpr: 2 },
    { out: path.join(OUT_DUO, '04-themes.png'), html: d04, w: W, h: H, dpr: 2 },
    { out: path.join(OUT_DUO, '05-dark-mode.png'), html: d05, w: W, h: H, dpr: 2 },
    { out: path.join(OUT_DUO, '06-widgets.png'), html: d06, w: W, h: H, dpr: 2 },
  ];
}
