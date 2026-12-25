/* 云幕 CloudVeil v1.3.1 — zero-copy NVIDIA path, memory SOS + cross-vendor GPU wallpaper for NetEase Cloud Music.
 * A standalone Shadow DOM surface plus a live wallpaper layer behind #root.
 * It never patches React: switching off removes the layer and class and restores
 * the original look exactly. Light/dark palettes and per-layer alpha are saved
 * independently for each theme by the local daemon. */
(function () {
  'use strict';
  if (window.__NCMWE_PLUGIN__ && typeof window.__NCMWE_PLUGIN__.destroy === 'function') {
    try { window.__NCMWE_PLUGIN__.destroy(); } catch (_) { /* old instance */ }
  }
  const VERSION = '1.3.1';
  const API = window.__NCMWE_API_BASE__ || 'http://127.0.0.1:17654';
  const APPEARANCE_DEFAULTS = {
    light: { tint: 0.34, vivid: 40, palette: { accent: '#fc3d49', veil: '#f7f9fc', surface: '#ffffff' }, opacity: { sidebar: 0.80, header: 0.88, footer: 0.82, panel: 0.92 } },
    dark: { tint: 0.34, vivid: 60, palette: { accent: '#ff647c', veil: '#070b15', surface: '#12192b' }, opacity: { sidebar: 0.86, header: 0.94, footer: 0.89, panel: 0.93 } },
  };
  const APPEARANCE_PRESETS = {
    light: [
      { name: '云白', palette: { accent: '#fc3d49', veil: '#f7f9fc', surface: '#ffffff' } },
      { name: '樱雾', palette: { accent: '#e64980', veil: '#fff0f6', surface: '#fff7fb' } },
      { name: '薄荷', palette: { accent: '#0ca678', veil: '#ebfbf4', surface: '#f4fffb' } },
      { name: '海盐', palette: { accent: '#2f80ed', veil: '#edf5ff', surface: '#f7fbff' } },
      { name: '琥珀', palette: { accent: '#d97706', veil: '#fff6e8', surface: '#fffaf0' } },
      { name: '紫藤', palette: { accent: '#7c5cff', veil: '#f3efff', surface: '#faf8ff' } },
    ],
    dark: [
      { name: '夜幕', palette: { accent: '#ff647c', veil: '#070b15', surface: '#12192b' } },
      { name: '深海', palette: { accent: '#38bdf8', veil: '#030d1a', surface: '#0c1b2e' } },
      { name: '极光', palette: { accent: '#34d399', veil: '#031411', surface: '#0c2220' } },
      { name: '暮紫', palette: { accent: '#b794f6', veil: '#0b0818', surface: '#181329' } },
      { name: '余烬', palette: { accent: '#ff9052', veil: '#150b06', surface: '#281910' } },
      { name: '墨银', palette: { accent: '#e2e8f0', veil: '#090c12', surface: '#181d27' } },
    ],
  };
  const PALETTE_KEYS = ['accent', 'veil', 'surface'];
  const LAYER_KEYS = ['sidebar', 'header', 'footer', 'panel'];
  const COLOR_HELP = {
    accent: ['强调色', '按钮、选中、滑杆与喜欢标记'],
    veil: ['壁纸遮罩色', '覆盖在动态壁纸上的氛围色'],
    surface: ['玻璃底色', '侧栏、顶栏、底栏与云幕面板'],
  };
  const LAYER_LABELS = { sidebar: '侧栏玻璃', header: '顶栏玻璃', footer: '播放条玻璃', panel: '云幕面板' };
  const THEME_ROOT_VARS = [
    '--ncmwe-accent-rgb', '--ncmwe-accent-2-rgb', '--ncmwe-veil-rgb',
    '--ncmwe-sidebar-a', '--ncmwe-sidebar-b', '--ncmwe-header-a', '--ncmwe-header-b', '--ncmwe-header-c',
    '--ncmwe-footer-a', '--ncmwe-footer-b', '--ncmwe-border-light', '--ncmwe-border-soft', '--ncmwe-border-footer',
    '--ncmwe-shadow-chrome', '--ncmwe-shadow-header', '--ncmwe-shadow-footer', '--ncmwe-native-card', '--ncmwe-native-elevated',
  ];

  const ICON_SPARKLE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11.2 2.4c.42 5.05 2.72 7.38 7.8 7.92-5.08.53-7.38 2.87-7.8 7.92-.42-5.05-2.72-7.39-7.8-7.92 5.08-.54 7.38-2.87 7.8-7.92Z" fill="currentColor"/><path d="M19.1 14.2c.22 2.67 1.4 3.89 4.06 4.18-2.66.28-3.84 1.51-4.06 4.18-.22-2.67-1.4-3.9-4.06-4.18 2.66-.29 3.84-1.51 4.06-4.18Z" fill="currentColor" opacity=".78"/></svg>';
  const ICON_CLOSE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.7 6.7l10.6 10.6M17.3 6.7L6.7 17.3" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/></svg>';
  const ICON_POWER = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.2v8.4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M6.3 6.9a8 8 0 1 0 11.4 0" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/></svg>';
  const ICON_SEARCH = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.1" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M15.4 15.4l4.2 4.2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
  const ICON_CHECK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5.2 12.5l4.4 4.4 9.2-9.6" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const ICON_SUN = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3.7" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M12 3.2v2.1M12 18.7v2.1M3.2 12h2.1M18.7 12h2.1M5.8 5.8l1.5 1.5M16.7 16.7l1.5 1.5M18.2 5.8l-1.5 1.5M7.3 16.7l-1.5 1.5" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"/></svg>';
  const ICON_MOON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19.7 14.7A8.1 8.1 0 0 1 9.3 4.3a8.15 8.15 0 1 0 10.4 10.4Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>';
  const ICON_TUNE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h8.2M18.2 7H20M4 17h1.8M10.8 17H20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><circle cx="15.2" cy="7" r="2.1" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="8.6" cy="17" r="2.1" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>';
  const ICON_CHEVRON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5.5l6.5 6.5L9 18.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const ICON_BACK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14.5 5.5L8 12l6.5 6.5M8.4 12H20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  const UI_CSS = `
    :host { all: initial; }
    *, *::before, *::after { box-sizing: border-box; }
    button, input { font-family: inherit; }
    .cv-ui {
      font-family: "Microsoft YaHei UI", "Microsoft YaHei", "Segoe UI", "PingFang SC", sans-serif; color: var(--cv-ink-strong, #232c3d); -webkit-font-smoothing: antialiased;
      --cv-accent: #fc3d49; --cv-accent-2: #ff6b5c; --cv-accent-rgb: 252, 61, 73; --cv-accent-text: #e03642; --cv-on-accent: #fff;
      --cv-panel-a: rgba(253,254,255,.93); --cv-panel-b: rgba(245,248,253,.87);
    }
    .cv-ui[data-scheme="light"] {
      --cv-ink-strong: #20283a; --cv-ink: #2a3449; --cv-ink-muted: #68758b; --cv-ink-soft: #8b95a9; --cv-ink-faint: #96a0b2;
      --cv-glass: rgba(255,255,255,.62); --cv-glass-soft: rgba(255,255,255,.52); --cv-glass-strong: rgba(255,255,255,.70); --cv-glass-hover: rgba(255,255,255,.93);
      --cv-line: rgba(255,255,255,.86); --cv-line-strong: rgba(255,255,255,.98); --cv-hairline: rgba(40,50,72,.085);
      --cv-chip: rgba(40,50,72,.06); --cv-chip-hover: rgba(40,50,72,.10);
      --cv-tab-active-bg: #252e43; --cv-tab-active-fg: #fff; --cv-seg-active-bg: #fff; --cv-seg-active-fg: #222c3f;
      --cv-shadow-card: rgba(25,36,55,.07); --cv-shadow-card-hover: rgba(25,36,55,.16); --cv-shadow-soft: rgba(22,30,48,.065);
      --cv-thumb-bg: linear-gradient(135deg,#e7ecf6 0%,#cdd9eb 100%); --cv-thumb-border: rgba(255,255,255,.88);
      --cv-card-bg: rgba(255,255,255,.67); --cv-card-bg-hover: rgba(255,255,255,.82);
      --cv-btn-bg: rgba(255,255,255,.78); --cv-btn-hover: #fff; --cv-btn-line: rgba(40,50,72,.10);
      --cv-input-bg: rgba(255,255,255,.68); --cv-input-bg-focus: rgba(255,255,255,.94);
      --cv-range-track: rgba(68,83,110,.17); --cv-scroll: rgba(75,90,115,.25); --cv-scroll-hover: rgba(75,90,115,.40);
      --cv-toast-bg: rgba(28,36,52,.92); --cv-toast-fg: #fff; --cv-toast-line: rgba(255,255,255,.08);
      --cv-panel-border: rgba(255,255,255,.90); --cv-panel-inset: rgba(255,255,255,.95); --cv-panel-shadow: rgba(13,22,40,.30);
      --cv-tweaks-bg: rgba(255,255,255,.52); --cv-tweaks-line: rgba(255,255,255,.82); --cv-tweaks-inset: rgba(255,255,255,.62);
      --cv-thumb-handle: #fff; --cv-check-color: #fff; --cv-preset-ring: #fff;
    }
    .cv-ui[data-scheme="dark"] {
      --cv-ink-strong: #f0f3fa; --cv-ink: #e4e9f4; --cv-ink-muted: #aab6ca; --cv-ink-soft: #8997ae; --cv-ink-faint: #7b8aa3;
      --cv-glass: rgba(255,255,255,.07); --cv-glass-soft: rgba(255,255,255,.05); --cv-glass-strong: rgba(255,255,255,.10); --cv-glass-hover: rgba(255,255,255,.14);
      --cv-line: rgba(255,255,255,.10); --cv-line-strong: rgba(255,255,255,.21); --cv-hairline: rgba(255,255,255,.11);
      --cv-chip: rgba(255,255,255,.08); --cv-chip-hover: rgba(255,255,255,.14);
      --cv-tab-active-bg: var(--cv-accent); --cv-tab-active-fg: var(--cv-on-accent); --cv-seg-active-bg: var(--cv-accent); --cv-seg-active-fg: var(--cv-on-accent);
      --cv-shadow-card: rgba(0,0,0,.24); --cv-shadow-card-hover: rgba(0,0,0,.44); --cv-shadow-soft: rgba(0,0,0,.20);
      --cv-thumb-bg: linear-gradient(135deg,#26344d 0%,#172238 100%); --cv-thumb-border: rgba(255,255,255,.11);
      --cv-card-bg: rgba(255,255,255,.06); --cv-card-bg-hover: rgba(255,255,255,.10);
      --cv-btn-bg: rgba(255,255,255,.08); --cv-btn-hover: rgba(255,255,255,.15); --cv-btn-line: rgba(255,255,255,.12);
      --cv-input-bg: rgba(255,255,255,.065); --cv-input-bg-focus: rgba(255,255,255,.11);
      --cv-range-track: rgba(255,255,255,.17); --cv-scroll: rgba(255,255,255,.22); --cv-scroll-hover: rgba(255,255,255,.36);
      --cv-toast-bg: rgba(8,12,22,.94); --cv-toast-fg: #edf1f9; --cv-toast-line: rgba(255,255,255,.12);
      --cv-panel-border: rgba(255,255,255,.15); --cv-panel-inset: rgba(255,255,255,.11); --cv-panel-shadow: rgba(0,0,0,.60);
      --cv-tweaks-bg: rgba(255,255,255,.055); --cv-tweaks-line: rgba(255,255,255,.095); --cv-tweaks-inset: rgba(255,255,255,.07);
      --cv-thumb-handle: #fff; --cv-check-color: var(--cv-on-accent); --cv-preset-ring: #1a2335;
    }
    .cv-ui button { -webkit-tap-highlight-color: transparent; }
    .cv-ui button:disabled, .cv-ui input:disabled { opacity: .48; cursor: default; }

    /* Floating entry pill */
    .cv-fab { position: fixed; right: 22px; bottom: 104px; z-index: 2; display: flex; align-items: center; gap: 8px;
      height: 42px; padding: 0 15px 0 6px; margin: 0; border: 0; border-radius: 999px;
      background: linear-gradient(135deg, var(--cv-accent) 0%, var(--cv-accent-2) 100%); color: var(--cv-on-accent); cursor: pointer;
      font-size: 13px; font-weight: 600; letter-spacing: .25px; line-height: 1; text-shadow: 0 1px 1px rgba(0,0,0,.10);
      box-shadow: 0 10px 26px rgba(var(--cv-accent-rgb), .34), 0 2px 7px rgba(20, 20, 35, .22), inset 0 1px 0 rgba(255, 255, 255, .35);
      pointer-events: auto; opacity: 1; transition: transform .2s ease, box-shadow .2s ease, opacity .18s ease; }
    .cv-fab:hover { transform: translateY(-2px); box-shadow: 0 14px 32px rgba(var(--cv-accent-rgb), .42), 0 3px 8px rgba(20, 20, 35, .24), inset 0 1px 0 rgba(255, 255, 255, .38); }
    .cv-fab:active { transform: translateY(0) scale(.975); }
    .cv-fab:focus-visible { outline: 2px solid rgba(var(--cv-accent-rgb), .55); outline-offset: 3px; }
    .cv-fab-badge { width: 30px; height: 30px; flex: none; display: grid; place-items: center; border-radius: 50%; background: rgba(255, 255, 255, .18); }
    .cv-fab-badge svg { width: 18px; height: 18px; display: block; }
    .cv-fab-live { width: 6px; height: 6px; flex: none; border-radius: 50%; background: currentColor; opacity: .9; box-shadow: 0 0 0 3px rgba(255, 255, 255, .20); }
    .cv-fab.is-paused .cv-fab-live { opacity: .36; box-shadow: none; }
    .cv-fab.is-paused { background: linear-gradient(135deg, #7a859c 0%, #9aa5ba 100%); color: #fff; box-shadow: 0 8px 22px rgba(38, 49, 72, .24), 0 2px 6px rgba(30, 40, 60, .14); }
    .cv-panel-open .cv-fab { opacity: 0; transform: translateY(8px) scale(.92); pointer-events: none; }

    /* Glass drawer */
    .cv-panel { position: fixed; top: 72px; right: 16px; bottom: 14px; z-index: 3; width: 420px; max-width: calc(100vw - 28px);
      display: flex; flex-direction: column; overflow: hidden; margin: 0; border-radius: 24px;
      background: linear-gradient(152deg, var(--cv-panel-a) 0%, var(--cv-panel-b) 100%);
      -webkit-backdrop-filter: blur(34px) saturate(1.55); backdrop-filter: blur(34px) saturate(1.55);
      border: 1px solid var(--cv-panel-border);
      box-shadow: 0 30px 84px var(--cv-panel-shadow), 0 5px 20px rgba(0, 0, 0, .16), inset 0 1px 0 var(--cv-panel-inset);
      color: var(--cv-ink-strong); pointer-events: auto; transform-origin: 100% 100%;
      opacity: 0; visibility: hidden; transform: translateY(10px) scale(.972);
      transition: opacity .20s ease, transform .24s cubic-bezier(.2, .8, .2, 1), visibility 0s linear .24s; }
    .cv-panel.cv-open { opacity: 1; visibility: visible; transform: none; transition: opacity .20s ease, transform .24s cubic-bezier(.2, .8, .2, 1), visibility 0s; }
    .cv-panel::before { content: ""; position: absolute; inset: 0 0 auto 0; height: 112px; pointer-events: none;
      background: radial-gradient(ellipse at 10% 0%, rgba(var(--cv-accent-rgb), .14), rgba(var(--cv-accent-rgb), 0) 68%); }

    .cv-head { flex: none; position: relative; display: flex; align-items: center; gap: 10px; padding: 17px 14px 11px 19px; }
    .cv-logo { width: 42px; height: 42px; flex: none; display: grid; place-items: center; border-radius: 14px; color: var(--cv-on-accent);
      background: linear-gradient(140deg, var(--cv-accent) 0%, var(--cv-accent-2) 100%);
      box-shadow: 0 7px 17px rgba(var(--cv-accent-rgb), .28), inset 0 1px 0 rgba(255, 255, 255, .42); }
    .cv-logo svg { width: 24px; height: 24px; display: block; }
    .cv-title { flex: 1; min-width: 0; }
    .cv-title h1 { margin: 0; padding: 0; display: flex; align-items: baseline; gap: 7px; color: var(--cv-ink-strong); font-size: 19px; line-height: 1.22; font-weight: 700; letter-spacing: .5px; white-space: nowrap; }
    .cv-title h1 span { font-family: "Segoe UI", sans-serif; font-size: 9.5px; line-height: 1; font-weight: 700; letter-spacing: 1.35px; text-transform: uppercase; color: var(--cv-ink-soft); }
    .cv-title p { margin: 4px 0 0; color: var(--cv-ink-muted); font-size: 11px; font-weight: 400; letter-spacing: .15px; line-height: 1.3; white-space: nowrap; }
    .cv-theme-switch { flex: none; display: inline-flex; align-items: center; gap: 2px; height: 31px; padding: 2px; margin: 0; border-radius: 999px; background: var(--cv-chip); border: 1px solid var(--cv-hairline); }
    .cv-theme-switch button { width: 28px; height: 25px; margin: 0; padding: 0; display: grid; place-items: center; border: 0; border-radius: 999px; color: var(--cv-ink-soft); background: transparent; cursor: pointer; transition: background .18s ease, color .18s ease, box-shadow .18s ease; }
    .cv-theme-switch button svg { width: 15px; height: 15px; display: block; }
    .cv-theme-switch button:hover { color: var(--cv-ink-strong); background: var(--cv-chip-hover); }
    .cv-theme-switch button.cv-active { color: var(--cv-on-accent); background: var(--cv-accent); box-shadow: 0 2px 7px rgba(var(--cv-accent-rgb), .32); }
    .cv-theme-switch button.cv-active:hover { color: var(--cv-on-accent); background: var(--cv-accent); }
    .cv-theme-switch button:focus-visible { outline: 2px solid rgba(var(--cv-accent-rgb), .48); outline-offset: 1px; }
    .cv-icon-btn { width: 30px; height: 30px; flex: none; display: grid; place-items: center; padding: 0; border: 0; border-radius: 50%;
      color: var(--cv-ink-muted); background: var(--cv-chip); cursor: pointer; transition: background .16s ease, color .16s ease, transform .16s ease; }
    .cv-icon-btn:hover { color: var(--cv-ink-strong); background: var(--cv-glass-hover); box-shadow: 0 2px 8px rgba(0,0,0,.12); transform: rotate(4deg); }
    .cv-icon-btn:focus-visible { outline: 2px solid rgba(var(--cv-accent-rgb), .45); outline-offset: 2px; }
    .cv-icon-btn svg { width: 16px; height: 16px; display: block; }
    .cv-icon-btn.cv-power:hover { color: #fff; background: linear-gradient(135deg, #d92d3a 0%, #ff665f 100%); box-shadow: 0 3px 10px rgba(217,45,58,.36); transform: rotate(0deg); }
    .cv-icon-btn.cv-power:focus-visible { outline-color: rgba(217,45,58,.62); }
    /* Always-available emergency release when system memory is critically low. */
    .cv-sos { position: fixed; right: 22px; bottom: 158px; z-index: 6; display: flex; align-items: center; gap: 9px; height: 45px; margin: 0; padding: 0 15px 0 11px; border-radius: 15px; border: 1px solid rgba(255,180,174,.50); pointer-events: auto; cursor: pointer; color: #fff; text-align: left;
      background: linear-gradient(135deg, rgba(192,24,42,.96) 0%, rgba(239,68,68,.92) 55%, rgba(255,111,97,.94) 100%); box-shadow: 0 10px 28px rgba(150,20,34,.42), 0 3px 8px rgba(0,0,0,.22), inset 0 1px 0 rgba(255,255,255,.30); -webkit-backdrop-filter: blur(16px) saturate(1.3); backdrop-filter: blur(16px) saturate(1.3); transition: transform .16s ease, box-shadow .16s ease, filter .16s ease; }
    .cv-sos[hidden] { display: none !important; }
    .cv-sos:hover { transform: translateY(-2px); filter: brightness(1.08); box-shadow: 0 14px 34px rgba(150,20,34,.50), 0 4px 10px rgba(0,0,0,.25), inset 0 1px 0 rgba(255,255,255,.34); }
    .cv-sos:active { transform: scale(.975); }
    .cv-sos:focus-visible { outline: 2px solid #ff9a94; outline-offset: 3px; }
    .cv-sos > svg { width: 19px; height: 19px; flex: none; display: block; }
    .cv-sos > span { display: flex; flex-direction: column; gap: 1px; white-space: nowrap; }
    .cv-sos b { font-size: 11.5px; line-height: 1.3; font-weight: 700; letter-spacing: .25px; }
    .cv-sos small { font-size: 9px; line-height: 1.35; font-weight: 500; opacity: .86; }
    .cv-panel-open .cv-sos { display: none !important; }

    /* Wallpaper status */
    .cv-now { flex: none; position: relative; display: flex; align-items: center; gap: 10px; margin: 0 16px 10px; padding: 10px 11px 10px 13px; min-height: 52px;
      border-radius: 16px; background: var(--cv-glass); border: 1px solid var(--cv-line);
      box-shadow: 0 4px 14px var(--cv-shadow-soft), inset 0 1px 0 var(--cv-line); }
    .cv-now-dot { width: 8px; height: 8px; flex: none; border-radius: 50%; background: #27b984; box-shadow: 0 0 0 4px rgba(39, 185, 132, .15); }
    .cv-now[data-state="starting"] .cv-now-dot, .cv-now[data-state="waiting"] .cv-now-dot { background: #f5a524; box-shadow: 0 0 0 4px rgba(245, 165, 36, .16); animation: cv-pulse 1.15s ease-in-out infinite; }
    .cv-now[data-state="paused"] .cv-now-dot, .cv-now[data-state="offline"] .cv-now-dot { background: #98a2b3; box-shadow: 0 0 0 4px rgba(152, 162, 179, .14); }
    .cv-now[data-state="error"] .cv-now-dot { background: #f04438; box-shadow: 0 0 0 4px rgba(240, 68, 56, .15); }
    @keyframes cv-pulse { 0%, 100% { transform: scale(1); opacity: 1; } 50% { transform: scale(.72); opacity: .55; } }
    .cv-now-text { flex: 1; min-width: 0; }
    .cv-now-label { margin: 0 0 3px; color: var(--cv-ink-muted); font-size: 10.5px; font-weight: 500; line-height: 1.25; letter-spacing: .1px; }
    .cv-now-title { margin: 0; color: var(--cv-ink-strong); font-size: 13px; font-weight: 600; line-height: 1.35; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .cv-now-badge { flex: none; height: 22px; padding: 0 8px; display: inline-flex; align-items: center; border-radius: 999px;
      color: var(--cv-accent-text); background: rgba(var(--cv-accent-rgb), .11); border: 1px solid rgba(var(--cv-accent-rgb), .15); font-size: 10.5px; font-weight: 600; line-height: 1; }

    /* Library tabs + search */
    .cv-toolbar { flex: none; display: flex; flex-direction: column; gap: 9px; padding: 0 16px 10px; }
    .cv-tabs { display: flex; align-items: center; gap: 6px; overflow-x: auto; scrollbar-width: none; padding: 1px; }
    .cv-tabs::-webkit-scrollbar { display: none; }
    .cv-tab { flex: none; height: 28px; margin: 0; padding: 0 11px; border: 0; border-radius: 999px; background: var(--cv-chip); color: var(--cv-ink-muted);
      font-size: 11.5px; font-weight: 600; line-height: 28px; white-space: nowrap; cursor: pointer; transition: background .16s ease, color .16s ease, box-shadow .16s ease; }
    .cv-tab b { margin-left: 3px; font-weight: 500; opacity: .60; font-size: 10.5px; }
    .cv-tab:hover { background: var(--cv-chip-hover); color: var(--cv-ink-strong); }
    .cv-tab.cv-active { background: var(--cv-tab-active-bg); color: var(--cv-tab-active-fg); box-shadow: 0 3px 10px rgba(0,0,0,.20); }
    .cv-tab.cv-active b { opacity: .70; }
    .cv-tab:focus-visible { outline: 2px solid rgba(var(--cv-accent-rgb), .48); outline-offset: 1px; }
    .cv-search { display: flex; align-items: center; gap: 7px; height: 35px; padding: 0 11px; border-radius: 11px; background: var(--cv-input-bg);
      border: 1px solid var(--cv-hairline); box-shadow: inset 0 1px 2px rgba(0, 0, 0, .05); transition: border-color .16s ease, box-shadow .16s ease, background .16s ease; }
    .cv-search:focus-within { background: var(--cv-input-bg-focus); border-color: rgba(var(--cv-accent-rgb), .55); box-shadow: 0 0 0 3px rgba(var(--cv-accent-rgb), .11); }
    .cv-search svg { width: 15px; height: 15px; flex: none; color: var(--cv-ink-soft); display: block; }
    .cv-search input { flex: 1; min-width: 0; width: 100%; height: 100%; margin: 0; padding: 0; border: 0; outline: 0; background: transparent; color: var(--cv-ink); font-size: 12.5px; line-height: 1.3; }
    .cv-search input::placeholder { color: var(--cv-ink-faint); }
    .cv-search input::-webkit-search-cancel-button { cursor: pointer; }

    /* Wallpaper library grid */
    .cv-scroll, .cv-app-scroll { flex: 1 1 auto; min-height: 118px; overflow-y: auto; overscroll-behavior: contain; scrollbar-width: thin; scrollbar-color: var(--cv-scroll) transparent; }
    .cv-scroll { padding: 2px 16px 12px; }
    .cv-scroll::-webkit-scrollbar, .cv-app-scroll::-webkit-scrollbar { width: 6px; }
    .cv-scroll::-webkit-scrollbar-track, .cv-app-scroll::-webkit-scrollbar-track { background: transparent; }
    .cv-scroll::-webkit-scrollbar-thumb, .cv-app-scroll::-webkit-scrollbar-thumb { border-radius: 999px; background: var(--cv-scroll); }
    .cv-scroll::-webkit-scrollbar-thumb:hover, .cv-app-scroll::-webkit-scrollbar-thumb:hover { background: var(--cv-scroll-hover); }
    .cv-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 11px; padding: 1px 2px 3px; }
    .cv-card { appearance: none; -webkit-appearance: none; position: relative; display: flex; flex-direction: column; min-width: 0; margin: 0; padding: 0; text-align: left; overflow: hidden;
      border-radius: 15px; border: 1.5px solid var(--cv-thumb-border); background: var(--cv-card-bg); color: inherit; cursor: pointer;
      box-shadow: 0 3px 12px var(--cv-shadow-card); transition: transform .18s ease, box-shadow .18s ease, border-color .18s ease, background .18s ease; }
    .cv-card:hover { transform: translateY(-2px); background: var(--cv-card-bg-hover); box-shadow: 0 9px 24px var(--cv-shadow-card-hover); border-color: var(--cv-line-strong); }
    .cv-card:active { transform: translateY(0) scale(.987); }
    .cv-card:focus-visible { outline: 2px solid rgba(var(--cv-accent-rgb), .60); outline-offset: 1px; }
    .cv-card.cv-selected { border-color: var(--cv-accent); box-shadow: 0 0 0 2px rgba(var(--cv-accent-rgb), .16), 0 8px 22px rgba(var(--cv-accent-rgb), .20); }
    .cv-thumb { position: relative; flex: none; width: 100%; aspect-ratio: 16 / 9.6; overflow: hidden; background: var(--cv-thumb-bg); }
    .cv-thumb > img { width: 100%; height: 100%; display: block; object-fit: cover; transition: transform .38s ease; -webkit-user-drag: none; }
    .cv-card:hover .cv-thumb > img { transform: scale(1.045); }
    .cv-thumb-fallback { position: absolute; inset: 0; display: grid; place-items: center; color: var(--cv-ink-soft); font-size: 30px; font-weight: 700; letter-spacing: 1px; }
    .cv-type { position: absolute; left: 7px; top: 7px; display: inline-flex; align-items: center; gap: 4px; height: 20px; padding: 0 7px; border-radius: 999px;
      background: rgba(17, 24, 39, .62); color: #fff; font-size: 9.5px; font-weight: 600; letter-spacing: .25px; line-height: 1; pointer-events: none;
      -webkit-backdrop-filter: blur(8px); backdrop-filter: blur(8px); }
    .cv-type::before { content: ""; width: 4px; height: 4px; border-radius: 50%; background: #ff9c8c; }
    .cv-type[data-type="scene"]::before { background: #c5a8ff; }
    .cv-type[data-type="web"]::before { background: #72e2da; }
    .cv-type[data-type="application"]::before { background: #ffd479; }
    .cv-check { position: absolute; right: 7px; top: 7px; width: 22px; height: 22px; display: none; place-items: center; border-radius: 50%; color: var(--cv-on-accent);
      background: linear-gradient(135deg, var(--cv-accent), var(--cv-accent-2)); box-shadow: 0 3px 8px rgba(var(--cv-accent-rgb), .40); pointer-events: none; }
    .cv-check svg { width: 13px; height: 13px; display: block; }
    .cv-card.cv-selected .cv-check { display: grid; }
    .cv-card.cv-busy .cv-thumb::after { content: ""; position: absolute; inset: 0; background: rgba(17, 26, 41, .25); }
    .cv-spinner { display: none; position: absolute; left: 50%; top: 50%; width: 24px; height: 24px; margin: -12px 0 0 -12px; border-radius: 50%;
      border: 2.5px solid rgba(255, 255, 255, .38); border-top-color: #fff; animation: cv-spin .75s linear infinite; z-index: 2; }
    .cv-card.cv-busy .cv-spinner { display: block; }
    @keyframes cv-spin { to { transform: rotate(360deg); } }
    .cv-card-body { min-width: 0; padding: 8px 9px 9px; display: flex; flex-direction: column; gap: 4px; }
    .cv-card-title { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; min-height: 35px; color: var(--cv-ink-strong); font-size: 12.5px; font-weight: 600; line-height: 1.4; overflow-wrap: anywhere; }
    .cv-card-meta { display: flex; align-items: center; justify-content: space-between; gap: 6px; color: var(--cv-ink-soft); font-size: 10px; line-height: 1.3; font-weight: 500; }
    .cv-card-source { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .cv-empty { padding: 34px 16px 30px; text-align: center; color: var(--cv-ink-muted); font-size: 12px; line-height: 1.65; }
    .cv-empty strong { display: block; margin-bottom: 3px; color: var(--cv-ink-strong); font-size: 13.5px; font-weight: 600; }

    /* Quick atmosphere controls on library view */
    .cv-tweaks { flex: none; margin: 0 16px 10px; padding: 11px 13px 11px; border-radius: 16px; background: var(--cv-tweaks-bg); border: 1px solid var(--cv-tweaks-line);
      box-shadow: inset 0 1px 0 var(--cv-tweaks-inset), 0 3px 12px rgba(22, 30, 48, .045); }
    .cv-tweak-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 7px; color: var(--cv-ink-muted); font-size: 10.5px; font-weight: 700; letter-spacing: .75px; }
    .cv-customize { display: inline-flex; align-items: center; gap: 4px; height: 24px; margin: 0 -3px 0 0; padding: 0 6px 0 7px; border: 1px solid rgba(var(--cv-accent-rgb), .15); border-radius: 8px; background: rgba(var(--cv-accent-rgb), .09); color: var(--cv-accent-text); font-size: 10.5px; font-weight: 600; letter-spacing: .1px; cursor: pointer; transition: background .16s ease, transform .16s ease; }
    .cv-customize:hover { background: rgba(var(--cv-accent-rgb), .16); transform: translateX(1px); }
    .cv-customize svg { width: 13px; height: 13px; display: block; }
    .cv-customize svg:first-child { width: 14px; height: 14px; }
    .cv-customize svg:last-child { width: 10px; height: 10px; opacity: .75; }
    .cv-customize:focus-visible { outline: 2px solid rgba(var(--cv-accent-rgb), .48); outline-offset: 1px; }
    .cv-reset { margin: 0 -3px 0 0; padding: 2px 5px; border: 0; border-radius: 5px; background: transparent; color: var(--cv-accent-text); font-size: 10.5px; font-weight: 600; cursor: pointer; }
    .cv-reset:hover { background: rgba(var(--cv-accent-rgb), .10); }
    .cv-slider-row { display: grid; grid-template-columns: 60px minmax(0, 1fr) 42px; align-items: center; gap: 8px; height: 25px; color: var(--cv-ink-muted); font-size: 11.5px; }
    .cv-slider-row label { font-weight: 500; white-space: nowrap; }
    .cv-slider-row output { text-align: right; color: var(--cv-ink-muted); font-size: 10.5px; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .cv-range { -webkit-appearance: none; appearance: none; width: 100%; height: 4px; margin: 0; border: 0; border-radius: 999px; outline: none; cursor: pointer;
      background: linear-gradient(to right, var(--cv-accent) 0%, var(--cv-accent-2) var(--fill, 42%), var(--cv-range-track) var(--fill, 42%), var(--cv-range-track) 100%); }
    .cv-range::-webkit-slider-thumb { -webkit-appearance: none; appearance: none; width: 14px; height: 14px; border-radius: 50%; border: 2px solid var(--cv-accent); background: var(--cv-thumb-handle); cursor: grab;
      box-shadow: 0 1px 5px rgba(20, 24, 38, .30); transition: transform .15s ease; }
    .cv-range:hover::-webkit-slider-thumb { transform: scale(1.12); }
    .cv-range:active::-webkit-slider-thumb { cursor: grabbing; transform: scale(1.08); }
    .cv-range:focus-visible::-webkit-slider-thumb { box-shadow: 0 0 0 4px rgba(var(--cv-accent-rgb), .18), 0 1px 5px rgba(20, 24, 38, .30); }
    .cv-fps-row { display: flex; align-items: center; justify-content: space-between; margin-top: 6px; color: var(--cv-ink-muted); font-size: 11.5px; }
    .cv-gpu-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: 6px; color: var(--cv-ink-muted); font-size: 11.5px; }
    .cv-gpu-select { min-width: 0; width: 236px; height: 25px; padding: 0 24px 0 9px; border: 1px solid rgba(var(--cv-accent-rgb), .24); border-radius: 9px; outline: none; appearance: none; -webkit-appearance: none; cursor: pointer;
      color: var(--cv-ink); font: 600 10px/23px "Microsoft YaHei UI", "Segoe UI", sans-serif; text-overflow: ellipsis;
      background-color: rgba(var(--cv-accent-rgb), .075); background-image: linear-gradient(45deg, transparent 50%, var(--cv-ink-muted) 50%), linear-gradient(135deg, var(--cv-ink-muted) 50%, transparent 50%); background-position: calc(100% - 12px) 10px, calc(100% - 8px) 10px; background-size: 4px 4px, 4px 4px; background-repeat: no-repeat; }
    .cv-gpu-select:hover { border-color: rgba(var(--cv-accent-rgb), .48); background-color: rgba(var(--cv-accent-rgb), .12); }
    .cv-gpu-select:focus-visible { border-color: var(--cv-accent); box-shadow: 0 0 0 3px rgba(var(--cv-accent-rgb), .13); }
    .cv-gpu-select:disabled { opacity: .5; cursor: default; }
    .cv-gpu-select option { color: #1e293b; background: #f8fafc; }
    .cv-gpu-status { margin-top: 6px; min-height: 15px; color: var(--cv-ink-soft); font-size: 9.5px; line-height: 1.5; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .cv-gpu-status b { color: var(--cv-accent-text); font-weight: 600; }
    .cv-seg { display: inline-flex; gap: 2px; padding: 2px; border-radius: 9px; background: var(--cv-chip); }
    .cv-seg button { height: 23px; margin: 0; padding: 0 6px; border: 0; border-radius: 7px; background: transparent; color: var(--cv-ink-muted); font-size: 9.5px; font-weight: 600; line-height: 23px; cursor: pointer; transition: background .15s ease, color .15s ease, box-shadow .15s ease; }
    .cv-seg button:hover { color: var(--cv-ink-strong); }
    .cv-seg button.cv-active { background: var(--cv-seg-active-bg); color: var(--cv-seg-active-fg); box-shadow: 0 1px 4px rgba(0, 0, 0, .14); }
    .cv-seg button:focus-visible { outline: 2px solid rgba(var(--cv-accent-rgb), .48); outline-offset: 1px; }

    /* Appearance studio (switch view on the same drawer) */
    .cv-appearance { display: none; flex: 1 1 auto; min-height: 0; flex-direction: column; }
    .cv-ui[data-view="appearance"] .cv-now, .cv-ui[data-view="appearance"] .cv-toolbar, .cv-ui[data-view="appearance"] .cv-scroll, .cv-ui[data-view="appearance"] .cv-tweaks, .cv-ui[data-view="appearance"] .cv-foot { display: none; }
    .cv-ui[data-view="appearance"] .cv-appearance { display: flex; }
    .cv-app-nav { flex: none; display: flex; align-items: center; justify-content: space-between; padding: 0 16px 8px 14px; }
    .cv-back { display: inline-flex; align-items: center; gap: 4px; height: 28px; margin: 0; padding: 0 10px 0 6px; border: 0; border-radius: 9px; background: var(--cv-chip); color: var(--cv-ink-muted); font-size: 11px; font-weight: 600; cursor: pointer; transition: background .16s ease, color .16s ease; }
    .cv-back:hover { background: var(--cv-chip-hover); color: var(--cv-ink-strong); }
    .cv-back svg { width: 15px; height: 15px; display: block; }
    .cv-back:focus-visible { outline: 2px solid rgba(var(--cv-accent-rgb), .48); outline-offset: 1px; }
    .cv-app-caption { color: var(--cv-ink-soft); font-family: "Segoe UI", sans-serif; font-size: 9px; font-weight: 700; letter-spacing: 1.4px; }
    .cv-app-scroll { padding: 2px 16px 6px; }
    .cv-section { margin: 0 0 10px; padding: 11px 12px 11px; border-radius: 16px; background: var(--cv-tweaks-bg); border: 1px solid var(--cv-tweaks-line); box-shadow: inset 0 1px 0 var(--cv-tweaks-inset), 0 3px 12px var(--cv-shadow-soft); }
    .cv-section-head { display: flex; align-items: baseline; flex-wrap: wrap; gap: 4px 7px; margin-bottom: 8px; }
    .cv-section-head h3 { margin: 0; color: var(--cv-ink-strong); font-size: 12px; line-height: 1.35; font-weight: 700; letter-spacing: .15px; }
    .cv-section-head small { color: var(--cv-ink-soft); font-size: 9.5px; line-height: 1.35; font-weight: 400; }
    .cv-theme-cards { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
    .cv-theme-card { appearance: none; -webkit-appearance: none; display: flex; align-items: center; gap: 9px; min-width: 0; height: 57px; padding: 0 10px; margin: 0; border: 1.5px solid var(--cv-line); border-radius: 13px; background: var(--cv-card-bg); color: var(--cv-ink); text-align: left; cursor: pointer; transition: border-color .18s ease, box-shadow .18s ease, transform .18s ease, background .18s ease; }
    .cv-theme-card:hover { transform: translateY(-1px); background: var(--cv-card-bg-hover); border-color: var(--cv-line-strong); }
    .cv-theme-card.cv-active { border-color: var(--cv-accent); background: rgba(var(--cv-accent-rgb), .085); box-shadow: 0 0 0 2px rgba(var(--cv-accent-rgb), .12); }
    .cv-theme-card:focus-visible { outline: 2px solid rgba(var(--cv-accent-rgb), .55); outline-offset: 1px; }
    .cv-theme-orb { width: 32px; height: 32px; flex: none; display: grid; place-items: center; border-radius: 10px; box-shadow: inset 0 1px 0 rgba(255,255,255,.45), 0 3px 8px rgba(0,0,0,.14); }
    .cv-theme-orb svg { width: 18px; height: 18px; display: block; }
    .cv-theme-orb.cv-orb-light { color: #d9820b; background: linear-gradient(140deg, #fff7dd 0%, #ffe0a3 100%); }
    .cv-theme-orb.cv-orb-dark { color: #d7dcff; background: linear-gradient(140deg, #28345c 0%, #141b35 100%); }
    .cv-theme-card-text { min-width: 0; display: flex; flex-direction: column; gap: 3px; }
    .cv-theme-card-text b { color: var(--cv-ink-strong); font-size: 11.5px; font-weight: 600; line-height: 1.25; white-space: nowrap; }
    .cv-theme-card-text small { color: var(--cv-ink-soft); font-size: 9.5px; font-weight: 400; line-height: 1.25; white-space: nowrap; }
    .cv-presets { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 7px; }
    .cv-preset { appearance: none; -webkit-appearance: none; display: flex; align-items: center; gap: 6px; height: 36px; min-width: 0; padding: 0 7px; margin: 0; border: 1.5px solid var(--cv-line); border-radius: 10px; background: var(--cv-card-bg); color: var(--cv-ink-muted); font-size: 10.5px; font-weight: 600; cursor: pointer; transition: border-color .16s ease, background .16s ease, transform .16s ease, box-shadow .16s ease; }
    .cv-preset:hover { background: var(--cv-card-bg-hover); color: var(--cv-ink-strong); border-color: var(--cv-line-strong); transform: translateY(-1px); }
    .cv-preset.cv-active { border-color: var(--cv-accent); color: var(--cv-ink-strong); background: rgba(var(--cv-accent-rgb), .09); box-shadow: 0 0 0 2px rgba(var(--cv-accent-rgb), .11); }
    .cv-preset:focus-visible { outline: 2px solid rgba(var(--cv-accent-rgb), .55); outline-offset: 1px; }
    .cv-preset-dots { flex: none; display: flex; align-items: center; width: 30px; height: 18px; }
    .cv-preset-dots i { width: 12px; height: 12px; display: block; border-radius: 50%; border: 1px solid var(--cv-preset-ring); box-shadow: 0 1px 2px rgba(0,0,0,.18); }
    .cv-preset-dots i + i { margin-left: -4px; }
    .cv-preset-name { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .cv-color-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 8px; margin-top: 8px; }
    .cv-color-row:first-of-type { margin-top: 0; }
    .cv-color-label b { display: block; color: var(--cv-ink); font-size: 11.5px; font-weight: 500; line-height: 1.35; }
    .cv-color-label small { display: block; margin-top: 1px; color: var(--cv-ink-soft); font-size: 9px; line-height: 1.4; }
    .cv-color-control { display: flex; align-items: center; gap: 5px; }
    .cv-color-picker { -webkit-appearance: none; appearance: none; width: 30px; height: 29px; flex: none; padding: 0; border: 1px solid var(--cv-line-strong); border-radius: 9px; background: transparent; cursor: pointer; overflow: hidden; }
    .cv-color-picker::-webkit-color-swatch-wrapper { padding: 0; }
    .cv-color-picker::-webkit-color-swatch { border: 0; border-radius: 8px; }
    .cv-color-picker:focus-visible { outline: 2px solid rgba(var(--cv-accent-rgb), .55); outline-offset: 2px; }
    .cv-hex { width: 76px; height: 29px; margin: 0; padding: 0 7px; border-radius: 9px; border: 1px solid var(--cv-hairline); background: var(--cv-input-bg); color: var(--cv-ink); font: 500 10.5px/1 Consolas, "Cascadia Mono", monospace; text-transform: uppercase; outline: none; }
    .cv-hex:focus { border-color: var(--cv-accent); box-shadow: 0 0 0 3px rgba(var(--cv-accent-rgb), .11); }
    .cv-appearance .cv-slider-row { grid-template-columns: 76px minmax(0, 1fr) 40px; height: 28px; }
    .cv-section-note { margin: 7px 0 0; color: var(--cv-ink-soft); font-size: 9.5px; line-height: 1.55; }
    .cv-app-actions { flex: none; display: flex; gap: 8px; padding: 6px 16px 14px; }
    .cv-ghost-btn, .cv-primary-btn { height: 33px; margin: 0; border-radius: 999px; font-size: 11.5px; font-weight: 600; cursor: pointer; transition: transform .15s ease, background .16s ease, box-shadow .16s ease; }
    .cv-ghost-btn { flex: 1; border: 1px solid var(--cv-btn-line); background: var(--cv-btn-bg); color: var(--cv-ink); box-shadow: 0 2px 7px rgba(0,0,0,.08); }
    .cv-ghost-btn:hover { background: var(--cv-btn-hover); border-color: rgba(var(--cv-accent-rgb), .30); color: var(--cv-accent-text); }
    .cv-primary-btn { flex: none; padding: 0 21px; border: 0; color: var(--cv-on-accent); background: linear-gradient(135deg, var(--cv-accent), var(--cv-accent-2)); box-shadow: 0 4px 12px rgba(var(--cv-accent-rgb), .30); }
    .cv-primary-btn:hover { transform: translateY(-1px); box-shadow: 0 6px 16px rgba(var(--cv-accent-rgb), .36); }
    .cv-ghost-btn:active, .cv-primary-btn:active { transform: scale(.975); }
    .cv-ghost-btn:focus-visible, .cv-primary-btn:focus-visible { outline: 2px solid rgba(var(--cv-accent-rgb), .50); outline-offset: 2px; }

    /* Footer */
    .cv-foot { flex: none; display: flex; align-items: center; gap: 10px; padding: 0 16px 14px 19px; }
    .cv-foot-info { flex: 1; min-width: 0; display: flex; align-items: center; gap: 7px; color: var(--cv-ink-muted); font-size: 10.5px; line-height: 1.4; }
    .cv-foot-dot { width: 6px; height: 6px; flex: none; border-radius: 50%; background: #27b984; }
    .cv-foot-dot[data-state="starting"], .cv-foot-dot[data-state="waiting"] { background: #f59e0b; }
    .cv-foot-dot[data-state="paused"], .cv-foot-dot[data-state="offline"] { background: #98a2b3; }
    .cv-foot-dot[data-state="error"] { background: #f04438; }
    #cv-foot-text { min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .cv-toggle { flex: none; height: 31px; margin: 0; padding: 0 14px; border-radius: 999px; border: 1px solid var(--cv-btn-line); background: var(--cv-btn-bg); color: var(--cv-ink); cursor: pointer;
      font-size: 11.5px; font-weight: 600; line-height: 29px; box-shadow: 0 2px 6px rgba(0, 0, 0, .10); transition: background .16s ease, color .16s ease, border-color .16s ease, transform .16s ease; }
    .cv-toggle:hover { background: var(--cv-btn-hover); border-color: rgba(var(--cv-accent-rgb), .32); color: var(--cv-accent-text); }
    .cv-toggle:active { transform: scale(.97); }
    .cv-toggle.cv-resume { color: var(--cv-on-accent); border-color: transparent; background: linear-gradient(135deg, var(--cv-accent), var(--cv-accent-2)); box-shadow: 0 4px 12px rgba(var(--cv-accent-rgb), .27); }
    .cv-toggle:disabled { opacity: .5; cursor: default; }
    .cv-toggle:focus-visible { outline: 2px solid rgba(var(--cv-accent-rgb), .46); outline-offset: 2px; }

    /* Toast */
    .cv-toast { position: fixed; left: 50%; bottom: 105px; z-index: 5; max-width: 390px; padding: 10px 15px; border-radius: 13px; pointer-events: none;
      background: var(--cv-toast-bg); color: var(--cv-toast-fg); border: 1px solid var(--cv-toast-line); font-size: 12px; font-weight: 500; line-height: 1.45; text-align: center; box-shadow: 0 12px 34px rgba(10, 18, 32, .34);
      -webkit-backdrop-filter: blur(14px); backdrop-filter: blur(14px); opacity: 0; transform: translate(-50%, 8px); transition: opacity .2s ease, transform .2s ease; }
    .cv-toast.cv-show { opacity: 1; transform: translate(-50%, 0); }

    @media (max-height: 610px) {
      .cv-panel { top: 48px; bottom: 8px; }
      .cv-head { padding-top: 11px; padding-bottom: 8px; }
      .cv-tweaks { padding-top: 8px; padding-bottom: 8px; }
      .cv-slider-row { height: 22px; }
    }
    @media (prefers-reduced-motion: reduce) {
      .cv-fab, .cv-panel, .cv-card, .cv-thumb > img, .cv-toast, .cv-theme-card, .cv-preset { transition: none; }
      .cv-now-dot { animation: none !important; }
    }
  `;

  const MARKUP = `
    <div class="cv-ui" id="cv-ui" data-view="library" data-scheme="light" data-theme="light">
      <button class="cv-fab" id="cv-fab" type="button" aria-label="打开云幕动态壁纸面板" aria-expanded="false" title="云幕 · Wallpaper Engine 动态壁纸">
        <span class="cv-fab-badge">${ICON_SPARKLE}</span>
        <span class="cv-fab-label">动态壁纸</span>
        <span class="cv-fab-live" aria-hidden="true"></span>
      </button>
      <aside class="cv-panel" id="cv-panel" role="dialog" aria-label="云幕 · Wallpaper Engine 动态壁纸" aria-hidden="true">
        <header class="cv-head">
          <div class="cv-logo">${ICON_SPARKLE}</div>
          <div class="cv-title"><h1>云幕 <span>CloudVeil</span></h1><p>Wallpaper Engine × 网易云音乐</p></div>
          <div class="cv-theme-switch" id="cv-theme-switch" role="group" aria-label="界面主题">
            <button type="button" data-theme="light" aria-label="切换到浅色主题" aria-pressed="true" title="浅色主题">${ICON_SUN}</button>
            <button type="button" data-theme="dark" aria-label="切换到深色主题" aria-pressed="false" title="深色主题">${ICON_MOON}</button>
          </div>
          <button class="cv-icon-btn cv-power" id="cv-power" type="button" aria-label="紧急关闭云幕并释放内存" title="紧急关闭云幕并释放内存（Ctrl+Alt+Shift+Q）">${ICON_POWER}</button>
          <button class="cv-icon-btn" id="cv-close" type="button" aria-label="关闭动态壁纸面板" title="关闭 (Esc)">${ICON_CLOSE}</button>
        </header>
        <div class="cv-now" id="cv-now" data-state="waiting">
          <span class="cv-now-dot" aria-hidden="true"></span>
          <div class="cv-now-text"><div class="cv-now-label" id="cv-now-label">正在连接插件后台…</div><div class="cv-now-title" id="cv-now-title">云幕</div></div>
          <span class="cv-now-badge" id="cv-now-badge" hidden>动态</span>
        </div>
        <div class="cv-toolbar">
          <div class="cv-tabs" id="cv-tabs" role="tablist" aria-label="按壁纸类型筛选"></div>
          <label class="cv-search">${ICON_SEARCH}<input id="cv-search" type="search" placeholder="搜索已安装的壁纸" aria-label="搜索已安装的壁纸" autocomplete="off" spellcheck="false"></label>
        </div>
        <div class="cv-scroll" id="cv-scroll" tabindex="-1">
          <div class="cv-grid" id="cv-grid" aria-live="polite"></div>
          <div class="cv-empty" id="cv-empty" hidden></div>
        </div>
        <section class="cv-tweaks" aria-label="界面氛围快捷设置">
          <div class="cv-tweak-head"><span>界面氛围</span><button class="cv-customize" id="cv-open-appearance" type="button" title="打开调色与透明度工作室">${ICON_TUNE}调色与透明度${ICON_CHEVRON}</button></div>
          <div class="cv-slider-row"><label for="cv-tint">柔光遮罩</label><input class="cv-range" id="cv-tint" type="range" min="0" max="80" step="1" value="42"><output id="cv-tint-out" for="cv-tint">42%</output></div>
          <div class="cv-slider-row"><label for="cv-blur">背景虚化</label><input class="cv-range" id="cv-blur" type="range" min="0" max="12" step="1" value="0"><output id="cv-blur-out" for="cv-blur">0 px</output></div>
          <div class="cv-fps-row"><span>画面流畅度</span><div class="cv-seg" id="cv-fps" role="group" aria-label="壁纸流畅度"><button type="button" data-fps="12">12 FPS</button><button type="button" data-fps="18">18 FPS</button><button type="button" data-fps="24">24 FPS</button><button type="button" data-fps="30">30 FPS</button><button type="button" data-fps="60">60 FPS</button></div></div>
          <div class="cv-gpu-row"><label for="cv-gpu-device">显卡捕获与编码</label><select class="cv-gpu-select" id="cv-gpu-device" aria-label="显卡捕获与编码设备"><option value="auto">自动检测中…</option></select></div>
          <div class="cv-gpu-status" id="cv-gpu-status" role="status">正在检测可用显卡…</div>
        </section>
        <section class="cv-appearance" id="cv-appearance" aria-label="外观定制">
          <div class="cv-app-nav">
            <button class="cv-back" id="cv-back" type="button" title="返回壁纸库">${ICON_BACK}壁纸库</button>
            <span class="cv-app-caption">外观工作室 · APPEARANCE</span>
          </div>
          <div class="cv-app-scroll" id="cv-app-scroll">
            <section class="cv-section">
              <div class="cv-section-head"><h3>主题</h3><small>浅色与深色各自记住一套配色</small></div>
              <div class="cv-theme-cards">
                <button class="cv-theme-card" type="button" data-theme-card="light" aria-pressed="true"><span class="cv-theme-orb cv-orb-light">${ICON_SUN}</span><span class="cv-theme-card-text"><b>浅色 · 云白</b><small>明亮通透，适合日间</small></span></button>
                <button class="cv-theme-card" type="button" data-theme-card="dark" aria-pressed="false"><span class="cv-theme-orb cv-orb-dark">${ICON_MOON}</span><span class="cv-theme-card-text"><b>深色 · 夜幕</b><small>低光沉浸，文字更柔和</small></span></button>
              </div>
            </section>
            <section class="cv-section">
              <div class="cv-section-head"><h3>配色灵感</h3><small>点击色板，整套替换当前主题的三种颜色</small></div>
              <div class="cv-presets" id="cv-presets"></div>
            </section>
            <section class="cv-section">
              <div class="cv-section-head"><h3>自定义调色</h3><small>点击色块取色，或直接输入 HEX</small></div>
              <div class="cv-color-row"><div class="cv-color-label"><b>强调色</b><small>按钮、选中、滑杆与喜欢标记</small></div><div class="cv-color-control"><input class="cv-color-picker" id="cv-color-accent" type="color" value="#fc3d49" aria-label="强调色"><input class="cv-hex" id="cv-hex-accent" type="text" maxlength="7" value="#FC3D49" spellcheck="false" autocomplete="off" aria-label="强调色 HEX"></div></div>
              <div class="cv-color-row"><div class="cv-color-label"><b>壁纸遮罩色</b><small>覆盖在动态壁纸上的氛围色</small></div><div class="cv-color-control"><input class="cv-color-picker" id="cv-color-veil" type="color" value="#f7f9fc" aria-label="壁纸遮罩色"><input class="cv-hex" id="cv-hex-veil" type="text" maxlength="7" value="#F7F9FC" spellcheck="false" autocomplete="off" aria-label="壁纸遮罩色 HEX"></div></div>
              <div class="cv-color-row"><div class="cv-color-label"><b>玻璃底色</b><small>侧栏、顶栏、底栏与云幕面板的底色</small></div><div class="cv-color-control"><input class="cv-color-picker" id="cv-color-surface" type="color" value="#ffffff" aria-label="玻璃底色"><input class="cv-hex" id="cv-hex-surface" type="text" maxlength="7" value="#FFFFFF" spellcheck="false" autocomplete="off" aria-label="玻璃底色 HEX"></div></div>
            </section>
            <section class="cv-section">
              <div class="cv-section-head"><h3>分层透明度</h3><small>数值越低，壁纸透出越多</small></div>
              <div class="cv-slider-row"><label for="cv-veil-opacity">壁纸遮罩</label><input class="cv-range" id="cv-veil-opacity" type="range" min="0" max="80" step="1" value="42"><output id="cv-veil-opacity-out" for="cv-veil-opacity">42%</output></div>
              <div class="cv-slider-row"><label for="cv-op-sidebar">侧栏玻璃</label><input class="cv-range" id="cv-op-sidebar" type="range" min="0" max="100" step="1" value="80"><output id="cv-op-sidebar-out" for="cv-op-sidebar">80%</output></div>
              <div class="cv-slider-row"><label for="cv-op-header">顶栏玻璃</label><input class="cv-range" id="cv-op-header" type="range" min="0" max="100" step="1" value="88"><output id="cv-op-header-out" for="cv-op-header">88%</output></div>
              <div class="cv-slider-row"><label for="cv-op-footer">播放条玻璃</label><input class="cv-range" id="cv-op-footer" type="range" min="0" max="100" step="1" value="82"><output id="cv-op-footer-out" for="cv-op-footer">82%</output></div>
              <div class="cv-slider-row"><label for="cv-op-panel">云幕面板</label><input class="cv-range" id="cv-op-panel" type="range" min="0" max="100" step="1" value="92"><output id="cv-op-panel-out" for="cv-op-panel">92%</output></div>
              <p class="cv-section-note">遮罩浓度控制壁纸上的氛围色层；其余四项控制各自玻璃的实心程度。每个主题独立保存，互不覆盖。</p>
            </section>
            <section class="cv-section">
              <div class="cv-section-head"><h3>壁纸鲜活度</h3><small>为壁纸补回颜色，抵消遮盖层带来的灰感</small></div>
              <div class="cv-slider-row"><label for="cv-vivid">色彩增强</label><input class="cv-range" id="cv-vivid" type="range" min="0" max="100" step="1" value="50"><output id="cv-vivid-out" for="cv-vivid">50%</output></div>
              <p class="cv-section-note">只对壁纸画面做饱和度、对比度和亮度补偿，不改变视频原始码流或壁纸文件。0% 为原始渲染；调高会让淡彩更鲜活，调低更素雅。每个主题独立保存。</p>
            </section>
          </div>
          <div class="cv-app-actions"><button class="cv-ghost-btn" id="cv-reset-appearance" type="button">恢复当前主题默认</button><button class="cv-primary-btn" id="cv-done" type="button">完成</button></div>
        </section>
        <footer class="cv-foot">
          <div class="cv-foot-info"><span class="cv-foot-dot" id="cv-foot-dot" data-state="waiting" aria-hidden="true"></span><span id="cv-foot-text">正在连接云幕插件…</span></div>
          <button class="cv-toggle" id="cv-toggle" type="button" disabled>暂停壁纸</button>
        </footer>
      </aside>
      <div class="cv-toast" id="cv-toast" role="status" aria-live="polite"></div>
      <button class="cv-sos" id="cv-sos" type="button" hidden title="系统可用内存过低：点击立即关闭云幕、壁纸弹窗与后台进程">${ICON_POWER}<span><b>内存紧张 · 一键关闭云幕</b><small id="cv-sos-detail">立即释放壁纸、编码器与界面</small></span></button>
    </div>
  `;

  const plugin = { alive: true, version: VERSION, destroy: null };
  window.__NCMWE_PLUGIN__ = plugin;

  // -------------------------------------------------------------------------
  // Colour math + dynamic theme variables
  // -------------------------------------------------------------------------
  function normalizeHexLocal(raw, fallback) {
    if (typeof raw !== 'string') return fallback || null;
    let s = raw.trim().toLowerCase();
    if (s && !s.startsWith('#')) s = '#' + s;
    if (/^#[0-9a-f]{3}$/.test(s)) s = '#' + s.slice(1).split('').map(ch => ch + ch).join('');
    return /^#[0-9a-f]{6}$/.test(s) ? s : (fallback || null);
  }
  function hexToRgb(hex) {
    const s = normalizeHexLocal(hex, '#000000');
    return [parseInt(s.slice(1, 3), 16), parseInt(s.slice(3, 5), 16), parseInt(s.slice(5, 7), 16)];
  }
  function rgba(rgb, alpha) {
    const a = Math.max(0, Math.min(1, Number(alpha)));
    return 'rgba(' + rgb[0] + ', ' + rgb[1] + ', ' + rgb[2] + ', ' + Math.round(a * 1000) / 1000 + ')';
  }
  function mixHex(a, b, t) {
    const A = hexToRgb(a), B = hexToRgb(b);
    const c = A.map((v, i) => Math.round(v + (B[i] - v) * t));
    return '#' + c.map(v => v.toString(16).padStart(2, '0')).join('');
  }
  function luminance(rgb) {
    return (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255;
  }
  function defaultsFor(theme) {
    const base = APPEARANCE_DEFAULTS[theme === 'dark' ? 'dark' : 'light'];
    return { theme: theme === 'dark' ? 'dark' : 'light', tint: base.tint, vivid: base.vivid, blur: 0, fps: 18, palette: { ...base.palette }, opacity: { ...base.opacity } };
  }

  /** Push the active local appearance to both NetEase's glass layer and our drawer. */
  function applyThemeToDom(s) {
    const theme = s.theme === 'dark' ? 'dark' : 'light';
    const defs = APPEARANCE_DEFAULTS[theme];
    const pal = { ...defs.palette, ...(s.palette || {}) };
    const op = { ...defs.opacity, ...(s.opacity || {}) };
    const accent = normalizeHexLocal(pal.accent, defs.palette.accent);
    const veil = normalizeHexLocal(pal.veil, defs.palette.veil);
    const surface = normalizeHexLocal(pal.surface, defs.palette.surface);
    const aRgb = hexToRgb(accent), vRgb = hexToRgb(veil), sRgb = hexToRgb(surface);
    const darkUI = luminance(sRgb) < 0.44;
    const accent2 = mixHex(accent, '#ffffff', darkUI ? 0.15 : 0.17);
    const a2Rgb = hexToRgb(accent2);
    const root = document.documentElement, rs = root.style;
    rs.setProperty('--ncmwe-accent-rgb', aRgb.join(', '));
    rs.setProperty('--ncmwe-accent-2-rgb', a2Rgb.join(', '));
    rs.setProperty('--ncmwe-veil-rgb', vRgb.join(', '));
    rs.setProperty('--ncmwe-surface-rgb', sRgb.join(', '));
    // Shared acrylic material for native NetEase surfaces. These are layered
    // tints over a blurred backdrop (not solid cards), and derive from the
    // theme's glass colour so every palette stays coherent.
    const acRgb = hexToRgb(mixHex(surface, accent, darkUI ? 0.14 : 0.05));
    rs.setProperty('--ncmwe-acrylic-strong', rgba(acRgb, darkUI ? 0.72 : 0.74));
    rs.setProperty('--ncmwe-acrylic-mid', rgba(acRgb, darkUI ? 0.55 : 0.58));
    rs.setProperty('--ncmwe-acrylic-soft', rgba(acRgb, darkUI ? 0.32 : 0.40));
    rs.setProperty('--ncmwe-acrylic-clear-a', rgba(acRgb, darkUI ? 0.42 : 0.52));
    rs.setProperty('--ncmwe-acrylic-clear-b', rgba(acRgb, darkUI ? 0.22 : 0.32));
    // Accent-tinted crystal for secondary buttons and search capsules. A small
    // amount of surface is mixed in so even a pale accent (silver) stays legible.
    const btnRgb = hexToRgb(mixHex(accent, surface, darkUI ? 0.20 : 0.08));
    rs.setProperty('--ncmwe-acrylic-accent-a', rgba(btnRgb, darkUI ? 0.62 : 0.34));
    rs.setProperty('--ncmwe-acrylic-accent-b', rgba(btnRgb, darkUI ? 0.32 : 0.16));
    rs.setProperty('--ncmwe-acrylic-accent-border', rgba(btnRgb, darkUI ? 0.72 : 0.46));
    rs.setProperty('--ncmwe-acrylic-search-a', rgba(btnRgb, darkUI ? 0.38 : 0.20));
    rs.setProperty('--ncmwe-acrylic-search-b', rgba(btnRgb, darkUI ? 0.15 : 0.08));
    rs.setProperty('--ncmwe-acrylic-text-shadow', darkUI ? '0 1px 2px rgba(4, 20, 38, 0.64)' : '0 1px 1px rgba(255, 255, 255, 0.52)');
    rs.setProperty('--ncmwe-acrylic-border', darkUI ? 'rgba(255, 255, 255, 0.16)' : 'rgba(255, 255, 255, 0.78)');
    rs.setProperty('--ncmwe-acrylic-highlight', darkUI ? 'rgba(255, 255, 255, 0.15)' : 'rgba(255, 255, 255, 0.88)');
    rs.setProperty('--ncmwe-acrylic-shadow', darkUI ? 'rgba(0, 0, 0, 0.22)' : 'rgba(23, 32, 52, 0.12)');
    const sidebar = Math.max(0, Math.min(1, Number(op.sidebar)));
    const header = Math.max(0, Math.min(1, Number(op.header)));
    const footer = Math.max(0, Math.min(1, Number(op.footer)));
    rs.setProperty('--ncmwe-sidebar-a', rgba(sRgb, sidebar));
    rs.setProperty('--ncmwe-sidebar-b', rgba(sRgb, sidebar * (darkUI ? 0.84 : 0.78)));
    rs.setProperty('--ncmwe-header-a', rgba(sRgb, header));
    rs.setProperty('--ncmwe-header-b', rgba(sRgb, header * 0.88));
    rs.setProperty('--ncmwe-header-c', rgba(sRgb, header * (darkUI ? 0.64 : 0.50)));
    rs.setProperty('--ncmwe-footer-a', rgba(sRgb, footer));
    rs.setProperty('--ncmwe-footer-b', rgba(sRgb, footer * (darkUI ? 0.91 : 0.85)));
    if (darkUI) {
      rs.setProperty('--ncmwe-border-light', 'rgba(255, 255, 255, 0.10)');
      rs.setProperty('--ncmwe-border-soft', 'rgba(255, 255, 255, 0.09)');
      rs.setProperty('--ncmwe-border-footer', 'rgba(255, 255, 255, 0.11)');
      rs.setProperty('--ncmwe-shadow-chrome', 'rgba(0, 0, 0, 0.24)');
      rs.setProperty('--ncmwe-shadow-header', 'rgba(0, 0, 0, 0.22)');
      rs.setProperty('--ncmwe-shadow-footer', 'rgba(0, 0, 0, 0.32)');
    } else {
      rs.setProperty('--ncmwe-border-light', 'rgba(255, 255, 255, 0.66)');
      rs.setProperty('--ncmwe-border-soft', 'rgba(255, 255, 255, 0.62)');
      rs.setProperty('--ncmwe-border-footer', 'rgba(255, 255, 255, 0.76)');
      rs.setProperty('--ncmwe-shadow-chrome', 'rgba(20, 28, 45, 0.09)');
      rs.setProperty('--ncmwe-shadow-header', 'rgba(22, 30, 48, 0.065)');
      rs.setProperty('--ncmwe-shadow-footer', 'rgba(20, 28, 45, 0.115)');
    }
    if (theme === 'dark') {
      // Native cards, dropdowns and popovers use these tokens. Keep them
      // frosted and tinted instead of opaque slabs; elevated layers are denser
      // for menus that need stronger contrast over busy wallpapers.
      rs.setProperty('--ncmwe-native-card', rgba(acRgb, 0.62));
      rs.setProperty('--ncmwe-native-elevated', rgba(acRgb, 0.78));
    } else {
      rs.setProperty('--ncmwe-native-card', rgba(acRgb, darkUI ? 0.66 : 0.68));
      rs.setProperty('--ncmwe-native-elevated', rgba(acRgb, 0.82));
    }
    root.setAttribute('data-ncmwe-theme', theme);
    if (!ui) return;
    ui.dataset.theme = theme;
    ui.dataset.scheme = darkUI ? 'dark' : 'light';
    const us = ui.style;
    us.setProperty('--cv-accent', accent);
    us.setProperty('--cv-accent-2', accent2);
    us.setProperty('--cv-accent-rgb', aRgb.join(', '));
    us.setProperty('--cv-accent-text', darkUI ? mixHex(accent, '#ffffff', 0.18) : mixHex(accent, '#000000', 0.10));
    us.setProperty('--cv-on-accent', luminance(aRgb) > 0.62 ? '#151b28' : '#ffffff');
    us.setProperty('--cv-panel-a', rgba(sRgb, Number(op.panel)));
    us.setProperty('--cv-panel-b', rgba(sRgb, Number(op.panel) * (darkUI ? 0.92 : 0.94)));
  }

  // -------------------------------------------------------------------------
  // Live wallpaper surface (below NetEase's React root)
  // -------------------------------------------------------------------------
  let backdrop = null, wallpaperImg = null, wallpaperVideo = null, veil = null;
  let host = null, shadow = null, ui = null;
  let fab, panel, closeBtn, nowEl, nowLabel, nowTitle, nowBadge, tabsEl, searchEl, scrollEl, gridEl, emptyEl;
  let tintEl, tintOut, blurEl, blurOut, fpsEl, resetBtn, footDot, footText, toggleBtn, toastEl;
  let gpuSelect, gpuStatusEl, gpuOptionsSignature = '';
  let powerBtn, sosEl, sosDetailEl, emergencyInFlight = false;
  let themeSwitchEl, themeBtns = [], openAppearanceBtn, backBtn, doneBtn, resetAppearanceBtn, presetsEl, appScrollEl;
  let themeCards = [], veilOpacityEl, veilOpacityOut, opacityEls = {}, opacityOuts = {}, vividEl, vividOut;
  const colorEls = {}, hexEls = {};
  let state = null, online = false, panelOpen = false, destroyed = false;
  let filterType = 'all', searchQuery = '', busyId = null, panelView = 'library', presetTheme = '';
  let gridSignature = '', tabsSignature = '', selectedRendered = null;
  let pollTimer = null, reconnectTimer = null, toastTimer = null, streamActive = false, streamGeneration = 0, streamWatchdog = 0;
  let hlsInstance = null, hlsActive = false, hlsSession = null, hlsRetryTimer = null, hlsMode = null;
  const hlsErrors = [];
  let localSettings = defaultsFor('light');
  const dirty = new Set();

  function createBackdrop() {
    const old = document.getElementById('ncmwe-backdrop');
    if (old) old.remove();
    backdrop = document.createElement('div');
    backdrop.id = 'ncmwe-backdrop';
    wallpaperImg = document.createElement('img');
    wallpaperImg.className = 'ncmwe-wallpaper';
    wallpaperImg.alt = '';
    wallpaperImg.draggable = false;
    wallpaperImg.decoding = 'async';
    wallpaperVideo = document.createElement('video');
    wallpaperVideo.className = 'ncmwe-wallpaper-video';
    wallpaperVideo.muted = true;
    wallpaperVideo.defaultMuted = true;
    wallpaperVideo.autoplay = true;
    wallpaperVideo.playsInline = true;
    wallpaperVideo.preload = 'auto';
    wallpaperVideo.disablePictureInPicture = true;
    wallpaperVideo.setAttribute('muted', '');
    wallpaperVideo.setAttribute('playsinline', '');
    wallpaperVideo.setAttribute('aria-hidden', 'true');
    wallpaperVideo.tabIndex = -1;
    veil = document.createElement('div');
    veil.className = 'ncmwe-veil';
    wallpaperImg.addEventListener('error', onStreamError);
    backdrop.appendChild(wallpaperImg);
    backdrop.appendChild(wallpaperVideo);
    backdrop.appendChild(veil);
    document.body.insertBefore(backdrop, document.body.firstChild);
  }

  function onStreamError() {
    if (destroyed || !state || !state.enabled || !streamActive) return;
    streamActive = false;
    if (reconnectTimer) clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(() => { reconnectTimer = null; startStream(); }, 900);
  }
  function startStream() {
    if (destroyed || !state || !state.enabled || streamActive) return;
    streamActive = true;
    streamGeneration += 1;
    wallpaperImg.src = API + '/api/stream.mjpeg?g=' + streamGeneration + '&t=' + Date.now();
    streamWatchdog = Date.now();
  }
  function stopStream() {
    streamActive = false;
    streamGeneration += 1;
    if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
    if (wallpaperImg) wallpaperImg.removeAttribute('src');
  }
  function ensureStream() {
    if (!state || !state.enabled) { stopStream(); return; }
    if (!streamActive) startStream();
  }

  // GPU path: NVENC H.264 arrives as live MPEG-TS/HLS segments. hls.js muxes
  // them through MSE; <video> decodes on the GPU (no JPEG, no CPU decoder).
  function stopHls() {
    if (hlsRetryTimer) { clearTimeout(hlsRetryTimer); hlsRetryTimer = null; }
    const instance = hlsInstance;
    hlsInstance = null;
    hlsActive = false;
    hlsSession = null;
    hlsMode = null;
    if (instance) { try { instance.destroy(); } catch (_) { /* ignore */ } }
    if (wallpaperVideo) {
      try { wallpaperVideo.pause(); } catch (_) { /* ignore */ }
      wallpaperVideo.classList.remove('is-active');
      wallpaperVideo.removeAttribute('src');
      try { wallpaperVideo.load(); } catch (_) { /* ignore */ }
    }
    if (wallpaperImg) wallpaperImg.style.display = 'block';
  }

  function scheduleHlsRetry(delay) {
    if (destroyed || hlsRetryTimer) return;
    hlsRetryTimer = setTimeout(() => {
      hlsRetryTimer = null;
      if (!destroyed && state && state.enabled && state.status && state.status.mode === 'h264') ensurePlayback();
    }, delay || 650);
  }

  function startHls() {
    if (destroyed || hlsActive || hlsRetryTimer || !state || !state.enabled || !wallpaperVideo) return;
    const Hls = window.Hls;
    if (!Hls || !window.MediaSource || !Hls.isSupported()) {
      console.warn('[CloudVeil] hls.js/MSE is unavailable; GPU stream cannot be played');
      scheduleHlsRetry(1500);
      return;
    }
    const session = state.status.session || 0;
    hlsActive = true;
    hlsSession = session;
    hlsMode = 'h264';
    const hls = new Hls({
      enableWorker: true,
      lowLatencyMode: false,
      liveSyncDurationCount: 1,
      liveMaxLatencyDurationCount: 5,
      maxLiveSyncPlaybackRate: 1.5,
      maxBufferLength: 2,
      maxMaxBufferLength: 4,
      backBufferLength: 0,
      startFragPrefetch: true,
      manifestLoadingTimeOut: 5000,
      manifestLoadingMaxRetry: 20,
      manifestLoadingRetryDelay: 250,
      levelLoadingMaxRetry: 20,
      levelLoadingRetryDelay: 200,
      fragLoadingMaxRetry: 20,
      fragLoadingRetryDelay: 200,
    });
    hlsInstance = hls;
    hls.on(Hls.Events.MEDIA_ATTACHED, () => {
      if (hls !== hlsInstance) return;
      hls.loadSource(API + '/api/hls/index.m3u8?session=' + session + '&t=' + Date.now());
    });
    hls.on(Hls.Events.MANIFEST_PARSED, () => {
      if (hls !== hlsInstance) return;
      const p = wallpaperVideo.play();
      if (p && p.catch) p.catch(() => {});
    });
    hls.on(Hls.Events.FRAG_BUFFERED, () => {
      if (hls !== hlsInstance) return;
      if (wallpaperVideo.paused) { const p = wallpaperVideo.play(); if (p && p.catch) p.catch(() => {}); }
    });
    hls.on(Hls.Events.ERROR, (_event, data) => {
      if (hls !== hlsInstance || !data) return;
      if (data.fatal || data.details === 'bufferStalledError' || data.details === 'bufferAppendError') hlsErrors.push((data.fatal ? 'fatal ' : '') + data.type + ':' + data.details + (data.reason ? ':' + data.reason : ''));
      if (hlsErrors.length > 24) hlsErrors.shift();
      if (!data.fatal) return;
      console.warn('[CloudVeil] HLS fatal:', data.type, data.details || '');
      try { hls.destroy(); } catch (_) { /* ignore */ }
      hlsInstance = null;
      hlsActive = false;
      hlsSession = null;
      hlsMode = null;
      wallpaperVideo.classList.remove('is-active');
      wallpaperImg.style.display = 'block';
      scheduleHlsRetry(700);
    });
    wallpaperVideo.addEventListener('playing', () => {
      if (hlsInstance !== hls) return;
      wallpaperVideo.classList.add('is-active');
      wallpaperImg.style.display = 'none';
    });
    wallpaperVideo.addEventListener('error', () => {
      if (hlsInstance !== hls) return;
      try { hls.destroy(); } catch (_) { /* ignore */ }
      hlsInstance = null;
      hlsActive = false;
      hlsSession = null;
      hlsMode = null;
      wallpaperVideo.classList.remove('is-active');
      wallpaperImg.style.display = 'block';
      scheduleHlsRetry(700);
    });
    hls.attachMedia(wallpaperVideo);
  }

  function ensurePlayback() {
    if (!state || !state.enabled) { stopStream(); stopHls(); return; }
    const mode = (state.status && state.status.mode) || 'mjpeg';
    if (mode === 'h264') {
      if (streamActive) stopStream();
      if (hlsRetryTimer) return;
      if (hlsInstance && hlsSession !== (state.status.session || 0)) stopHls();
      if (!hlsInstance && !hlsActive) startHls();
      else if (hlsInstance && !document.hidden && wallpaperVideo && wallpaperVideo.paused) {
        const p = wallpaperVideo.play();
        if (p && p.catch) p.catch(() => {});
      }
    } else {
      if (hlsInstance || hlsActive || hlsRetryTimer) stopHls();
      if (!streamActive) startStream();
    }
  }

  function onVisibilityChange() {
    if (destroyed) return;
    // Chromium pauses <video> while its window is minimized. Keep hls.js
    // attached so it can jump to the live edge immediately on restore.
    if (!document.hidden && state && state.enabled && state.status && state.status.mode === 'h264') {
      ensurePlayback();
    }
  }

  function updateVisuals() {
    if (!backdrop) return;
    if (ui) applyThemeToDom(localSettings);
    backdrop.style.setProperty('--ncmwe-veil', String(localSettings.tint));
    backdrop.style.setProperty('--ncmwe-blur', localSettings.blur + 'px');
    // Compensate for the colour a veil removes, rather than painting the
    // wallpaper grey. 0 keeps the original gentle base lift; dark defaults to
    // 60 (1.593x saturation) and light to 40, and both are user adjustable.
    const vivid = Math.max(0, Math.min(100, Number(localSettings.vivid) || 0));
    const dark = localSettings.theme === 'dark';
    backdrop.style.setProperty('--ncmwe-saturate', (1.035 + vivid * 0.0093).toFixed(3));
    backdrop.style.setProperty('--ncmwe-contrast', (1 + vivid * (dark ? 0.0008 : 0.0004)).toFixed(3));
    backdrop.style.setProperty('--ncmwe-brightness', (1.025 + vivid * (dark ? 0.0007 : 0.00015)).toFixed(3));
    const wp = state ? state.wallpapers.find(w => w.id === state.selectedId) : null;
    if (wp && wp.previewUrl) {
      backdrop.style.backgroundImage = 'url("' + API + wp.previewUrl + '")';
      backdrop.style.backgroundSize = 'cover';
      backdrop.style.backgroundPosition = 'center';
    } else {
      backdrop.style.backgroundImage = 'none';
    }
    const active = !!(state && state.enabled);
    document.documentElement.classList.toggle('ncmwe-active', active);
    if (active) ensurePlayback(); else { stopStream(); stopHls(); }
  }

  // -------------------------------------------------------------------------
  // Build Shadow DOM surface
  // -------------------------------------------------------------------------
  function buildUi() {
    const old = document.getElementById('ncmwe-ui-host');
    if (old) old.remove();
    host = document.createElement('div');
    host.id = 'ncmwe-ui-host';
    host.style.cssText = 'position:fixed;inset:0;z-index:2147483000;pointer-events:none;';
    shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = '<style>' + UI_CSS + '</style>' + MARKUP;
    document.documentElement.appendChild(host);
    const $ = id => shadow.getElementById(id);
    fab = $('cv-fab'); panel = $('cv-panel'); ui = $('cv-ui'); closeBtn = $('cv-close');
    nowEl = $('cv-now'); nowLabel = $('cv-now-label'); nowTitle = $('cv-now-title'); nowBadge = $('cv-now-badge');
    tabsEl = $('cv-tabs'); searchEl = $('cv-search'); scrollEl = $('cv-scroll'); gridEl = $('cv-grid'); emptyEl = $('cv-empty');
    tintEl = $('cv-tint'); tintOut = $('cv-tint-out'); blurEl = $('cv-blur'); blurOut = $('cv-blur-out'); fpsEl = $('cv-fps');
    gpuSelect = $('cv-gpu-device'); gpuStatusEl = $('cv-gpu-status');
    powerBtn = $('cv-power'); sosEl = $('cv-sos'); sosDetailEl = $('cv-sos-detail');
    footDot = $('cv-foot-dot'); footText = $('cv-foot-text'); toggleBtn = $('cv-toggle'); toastEl = $('cv-toast');
    themeSwitchEl = $('cv-theme-switch'); themeBtns = [...themeSwitchEl.querySelectorAll('[data-theme]')];
    openAppearanceBtn = $('cv-open-appearance'); backBtn = $('cv-back'); doneBtn = $('cv-done'); resetAppearanceBtn = $('cv-reset-appearance'); presetsEl = $('cv-presets'); appScrollEl = $('cv-app-scroll');
    themeCards = [...shadow.querySelectorAll('[data-theme-card]')];
    veilOpacityEl = $('cv-veil-opacity'); veilOpacityOut = $('cv-veil-opacity-out');
    vividEl = $('cv-vivid'); vividOut = $('cv-vivid-out');
    for (const key of LAYER_KEYS) { opacityEls[key] = $('cv-op-' + key); opacityOuts[key] = $('cv-op-' + key + '-out'); }
    for (const key of PALETTE_KEYS) { colorEls[key] = $('cv-color-' + key); hexEls[key] = $('cv-hex-' + key); }

    fab.addEventListener('click', () => setPanelOpen(true));
    powerBtn.addEventListener('click', () => emergencyShutdown());
    sosEl.addEventListener('click', () => emergencyShutdown());
    closeBtn.addEventListener('click', () => setPanelOpen(false));
    themeBtns.forEach(btn => btn.addEventListener('click', () => switchTheme(btn.getAttribute('data-theme'))));
    themeCards.forEach(btn => btn.addEventListener('click', () => switchTheme(btn.getAttribute('data-theme-card'))));
    openAppearanceBtn.addEventListener('click', () => setPanelView('appearance'));
    backBtn.addEventListener('click', () => setPanelView('library'));
    doneBtn.addEventListener('click', () => setPanelView('library'));
    resetAppearanceBtn.addEventListener('click', resetAppearance);
    tabsEl.addEventListener('click', (event) => {
      const b = event.target.closest('[data-type]');
      if (!b) return;
      filterType = b.getAttribute('data-type');
      renderTabs(); renderGrid();
    });
    searchEl.addEventListener('input', () => { searchQuery = searchEl.value.trim().toLowerCase(); renderGrid(); });
    gridEl.addEventListener('click', (event) => {
      const card = event.target.closest('.cv-card');
      if (card) selectWallpaper(card.getAttribute('data-id'));
    });
    tintEl.addEventListener('input', () => onTintInput(tintEl));
    tintEl.addEventListener('change', () => commitSettingsPatch({ tint: localSettings.tint }, ['tint']));
    veilOpacityEl.addEventListener('input', () => onTintInput(veilOpacityEl));
    veilOpacityEl.addEventListener('change', () => commitSettingsPatch({ tint: localSettings.tint }, ['tint']));
    vividEl.addEventListener('input', () => {
      localSettings.vivid = Number(vividEl.value);
      dirty.add('vivid');
      vividOut.textContent = localSettings.vivid + '%';
      paintRange(vividEl, localSettings.vivid, 100, '');
      updateVisuals();
    });
    vividEl.addEventListener('change', () => commitSettingsPatch({ vivid: localSettings.vivid }, ['vivid']));
    blurEl.addEventListener('input', () => {
      localSettings.blur = Number(blurEl.value); dirty.add('blur');
      paintRange(blurEl, localSettings.blur, 12, '');
      blurOut.textContent = localSettings.blur + ' px';
      updateVisuals();
    });
    blurEl.addEventListener('change', () => commitSettingsPatch({ blur: localSettings.blur }, ['blur']));
    fpsEl.addEventListener('click', (event) => {
      const b = event.target.closest('[data-fps]');
      if (b) commitSettingsPatch({ fps: Number(b.getAttribute('data-fps')) }, []);
    });
    gpuSelect.addEventListener('change', async () => {
      const value = gpuSelect.value || 'auto';
      gpuSelect.disabled = true;
      const ok = await commitSettingsPatch({ gpuAdapter: value }, []);
      if (ok) showToast(value === 'auto' ? '已切换为自动选择显卡与编码器' : '正在切换显卡并重新检测编码器…');
      else renderControls();
    });
    for (const key of LAYER_KEYS) {
      const el = opacityEls[key];
      el.addEventListener('input', () => {
        localSettings.opacity[key] = Number(el.value) / 100;
        dirty.add('opacity.' + key);
        updateVisuals();
        paintRange(el, Number(el.value), 100, '');
        opacityOuts[key].textContent = el.value + '%';
      });
      el.addEventListener('change', () => commitSettingsPatch({ opacity: { [key]: localSettings.opacity[key] } }, ['opacity.' + key]));
    }
    for (const key of PALETTE_KEYS) {
      const ce = colorEls[key], he = hexEls[key];
      ce.addEventListener('input', () => {
        const hex = normalizeHexLocal(ce.value, localSettings.palette[key]);
        localSettings.palette[key] = hex; dirty.add('palette.' + key);
        he.value = hex.toUpperCase();
        updateVisuals(); renderAppearance();
      });
      ce.addEventListener('change', () => commitSettingsPatch({ palette: { [key]: localSettings.palette[key] } }, ['palette.' + key]));
      he.addEventListener('input', () => {
        const hex = normalizeHexLocal(he.value, null);
        if (!hex) return;
        localSettings.palette[key] = hex; dirty.add('palette.' + key);
        ce.value = hex;
        updateVisuals(); renderAppearance();
      });
      he.addEventListener('change', () => {
        const hex = normalizeHexLocal(he.value, null);
        if (!hex) {
          dirty.delete('palette.' + key);
          const base = state && state.settings && state.settings.palette ? state.settings.palette[key] : localSettings.palette[key];
          he.value = String(base).toUpperCase();
          showToast('请输入有效的 HEX 颜色，例如 #FF647C');
          return;
        }
        localSettings.palette[key] = hex; dirty.add('palette.' + key);
        he.value = hex.toUpperCase(); ce.value = hex;
        commitSettingsPatch({ palette: { [key]: hex } }, ['palette.' + key]);
      });
      he.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); he.blur(); } });
    }
    document.addEventListener('keydown', onDocumentKeydown, true);
    document.addEventListener('mousedown', onDocumentMouseDown, true);
    document.addEventListener('visibilitychange', onVisibilityChange);
    ui.dataset.view = panelView;
    applyThemeToDom(localSettings);
  }

  function paintRange(el, value, max, unused) { el.style.setProperty('--fill', Math.max(0, Math.min(100, value / max * 100)) + '%'); }
  function onTintInput(source) {
    localSettings.tint = Number(source.value) / 100;
    dirty.add('tint');
    updateVisuals();
    renderControls();
  }

  async function apiFetch(path, options, timeoutMs) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs || 5000);
    try {
      const response = await fetch(API + path, { ...(options || {}), signal: controller.signal, cache: 'no-store' });
      let data = null;
      try { data = await response.json(); } catch (_) { /* non-json error */ }
      if (!response.ok) throw new Error((data && data.error) || ('HTTP ' + response.status));
      return data;
    } catch (err) {
      if (err && err.name === 'AbortError') throw new Error('插件后台响应超时');
      if (err && /Failed to fetch|NetworkError/i.test(err.message || '')) throw new Error('无法连接云幕插件后台');
      throw err;
    } finally { clearTimeout(timer); }
  }
  function apiPost(path, body) { return apiFetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) }, 7000); }

  async function emergencyShutdown() {
    if (destroyed || emergencyInFlight) return;
    emergencyInFlight = true;
    try {
      // The daemon stops the encoder child, closes the private WE popup,
      // destroys this UI and releases its HTTP/CDP sockets. Destroy locally
      // right away as well so the video decoder memory is released even if
      // the teardown response is cut short.
      await apiFetch('/api/shutdown', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', keepalive: true }, 1800);
      destroy();
    } catch (err) {
      emergencyInFlight = false;
      showToast('紧急关闭请求未送达：' + (err && err.message ? err.message : '未知错误') + '。请运行 stop.cmd');
    }
  }

  function setPanelOpen(open) {
    panelOpen = !!open;
    ui.classList.toggle('cv-panel-open', panelOpen);
    panel.classList.toggle('cv-open', panelOpen);
    panel.setAttribute('aria-hidden', panelOpen ? 'false' : 'true');
    fab.setAttribute('aria-expanded', panelOpen ? 'true' : 'false');
    if (panelOpen) {
      renderAll();
      setTimeout(() => { if (panelOpen && !destroyed) { try { (panelView === 'appearance' ? backBtn : closeBtn).focus({ preventScroll: true }); } catch (_) {} } }, 60);
    } else {
      try { fab.focus({ preventScroll: true }); } catch (_) {}
    }
  }
  function setPanelView(view) {
    panelView = view === 'appearance' ? 'appearance' : 'library';
    ui.dataset.view = panelView;
    if (panelView === 'appearance') { if (appScrollEl) appScrollEl.scrollTop = 0; renderAppearance(); }
    else { renderAll(); if (searchEl) { try { searchEl.focus({ preventScroll: true }); } catch (_) {} } }
  }
  function onDocumentKeydown(event) {
    if (destroyed) return;
    if (event.ctrlKey && event.altKey && event.shiftKey && (event.code === 'KeyQ' || String(event.key).toLowerCase() === 'q')) {
      event.preventDefault(); event.stopPropagation();
      emergencyShutdown();
      return;
    }
    if (!panelOpen) return;
    if (event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation();
      if (panelView === 'appearance') setPanelView('library'); else setPanelOpen(false);
    }
  }
  function onDocumentMouseDown(event) {
    if (!panelOpen || destroyed) return;
    const path = event.composedPath ? event.composedPath() : [];
    if (!path.includes(host)) setPanelOpen(false);
  }
  function showToast(text) {
    if (!toastEl) return;
    toastEl.textContent = text;
    toastEl.classList.add('cv-show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toastEl.classList.remove('cv-show'); toastTimer = null; }, 2600);
  }

  // -------------------------------------------------------------------------
  // Server state -> controls
  // -------------------------------------------------------------------------
  function selectedWallpaper() { return state ? (state.wallpapers.find(w => w.id === state.selectedId) || null) : null; }

  function applyServerState(next, keepDirty) {
    state = next;
    if (!keepDirty) dirty.clear();
    const s = next.settings || {};
    localSettings.theme = s.theme === 'dark' ? 'dark' : 'light';
    if (!dirty.has('tint')) localSettings.tint = Number.isFinite(Number(s.tint)) ? Number(s.tint) : APPEARANCE_DEFAULTS[localSettings.theme].tint;
    if (!dirty.has('vivid')) localSettings.vivid = Number.isFinite(Number(s.vivid)) ? Math.max(0, Math.min(100, Number(s.vivid))) : APPEARANCE_DEFAULTS[localSettings.theme].vivid;
    if (!dirty.has('blur')) localSettings.blur = Number(s.blur) || 0;
    localSettings.fps = Number(s.fps) || 18;
    const pal = s.palette || APPEARANCE_DEFAULTS[localSettings.theme].palette;
    const op = s.opacity || APPEARANCE_DEFAULTS[localSettings.theme].opacity;
    for (const key of PALETTE_KEYS) {
      if (!dirty.has('palette.' + key)) localSettings.palette[key] = normalizeHexLocal(pal[key], APPEARANCE_DEFAULTS[localSettings.theme].palette[key]);
    }
    for (const key of LAYER_KEYS) {
      if (!dirty.has('opacity.' + key)) localSettings.opacity[key] = Math.max(0, Math.min(1, Number(op[key])));
    }
    updateVisuals();
  }

  function statusModel() {
    const wp = selectedWallpaper();
    const title = wp ? wp.title : '尚未选择壁纸';
    if (!online || !state) return { state: 'offline', label: '未连接到云幕插件后台', title, foot: '请重新运行云幕启动脚本', badge: wp ? wp.typeLabel : '' };
    const st = state.status || {}, phase = st.phase || 'waiting';
    if (!state.enabled || phase === 'disabled') return { state: 'paused', label: '界面壁纸已暂停 · 网易云音乐已还原', title, foot: '点击右侧按钮可随时恢复动态壁纸', badge: wp ? wp.typeLabel : '' };
    if (phase === 'running') {
      const fps = Math.round(st.fps || state.settings.fps);
      const size = st.width && st.height ? st.width + ' × ' + st.height : '';
      const gpuShort = st.gpu ? st.gpu.replace(/^NVIDIA\s+/i, '').replace(/\s+Laptop GPU$/i, '').replace(/\s+GPU$/i, '') : '';
      const pipeline = st.mode === 'h264'
        ? ((st.encoder || 'H.264') + (gpuShort ? ' · ' + gpuShort : '') + (size ? ' · ' + size : ''))
        : ('Wallpaper Engine 实时渲染' + (size ? ' · ' + size : ''));
      return { state: 'running', label: '正在播放动态壁纸 · ' + fps + ' FPS', title, foot: pipeline, badge: wp ? wp.typeLabel : '' };
    }
    if (phase === 'starting') return { state: 'starting', label: '正在点亮你的动态壁纸…', title, foot: st.message || '正在连接 Wallpaper Engine…', badge: wp ? wp.typeLabel : '' };
    if (phase === 'error') return { state: 'error', label: '暂时无法显示动态壁纸', title, foot: st.message || st.error || '请检查 Wallpaper Engine 是否正在运行', badge: wp ? wp.typeLabel : '' };
    if (phase === 'waiting') return { state: 'waiting', label: '等待网易云音乐…', title, foot: st.message || '等待客户端就绪', badge: wp ? wp.typeLabel : '' };
    return { state: 'paused', label: '动态壁纸未运行', title, foot: st.message || '', badge: wp ? wp.typeLabel : '' };
  }

  function renderStatus() {
    const m = statusModel();
    nowEl.setAttribute('data-state', m.state);
    nowLabel.textContent = m.label;
    nowTitle.textContent = m.title; nowTitle.setAttribute('title', m.title);
    if (m.badge) { nowBadge.textContent = m.badge; nowBadge.hidden = false; } else nowBadge.hidden = true;
    footDot.setAttribute('data-state', m.state);
    footText.textContent = m.foot; footText.setAttribute('title', m.foot);
    const enabled = !!(state && state.enabled && online);
    fab.classList.toggle('is-paused', !enabled);
    toggleBtn.disabled = !online || !state;
    toggleBtn.textContent = state && !state.enabled ? '恢复壁纸' : '暂停壁纸';
    toggleBtn.classList.toggle('cv-resume', !!(state && !state.enabled));
    themeBtns.forEach(btn => {
      const active = btn.getAttribute('data-theme') === localSettings.theme;
      btn.classList.toggle('cv-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      btn.disabled = !online || !state;
    });
    const memory = state && state.memory ? state.memory : {};
    const pressure = online && state ? (memory.pressure || 'normal') : 'normal';
    ui.dataset.memory = pressure;
    if (sosEl) {
      const show = pressure === 'high' && !destroyed;
      sosEl.hidden = !show;
      if (show) sosDetailEl.textContent = '可用 ' + Math.round(memory.availableMB) + ' MB · 插件 ' + Math.round(memory.pluginRSSMB) + ' MB · 立即释放';
    }
  }

  function syncTintControls() {
    const t = Math.round(localSettings.tint * 100);
    for (const [el, out] of [[tintEl, tintOut], [veilOpacityEl, veilOpacityOut]]) {
      el.value = String(t); out.textContent = t + '%'; paintRange(el, t, 80, '');
    }
  }
  function syncOpacityControl(key) {
    const el = opacityEls[key], value = Math.round(localSettings.opacity[key] * 100);
    el.value = String(value); opacityOuts[key].textContent = value + '%'; paintRange(el, value, 100, '');
  }
  function renderGpuControls() {
    if (!gpuSelect) return;
    const gpus = Array.isArray(state?.gpus) ? state.gpus : [];
    const s = state?.settings || {};
    const selected = String(s.gpuAdapter || 'auto');
    const signature = JSON.stringify([selected, gpus.map(a => [a.id, a.name, a.vendor, a.preferredEncoder, a.preferredHardware, a.recommended]), state?.gpuDetectionError || '']);
    if (signature !== gpuOptionsSignature) {
      gpuOptionsSignature = signature;
      gpuSelect.textContent = '';
      const rec = gpus.find(a => a.recommended);
      const auto = document.createElement('option');
      auto.value = 'auto';
      auto.textContent = '自动选择（推荐' + (rec ? ' ' + rec.name.replace(/^NVIDIA\s+/i, '') : '') + '）';
      gpuSelect.appendChild(auto);
      for (const a of gpus) {
        const opt = document.createElement('option');
        opt.value = a.id;
        opt.textContent = a.name + ' · ' + (a.preferredEncoder || 'H.264').replace(/\s*H\.264$/i, '');
        gpuSelect.appendChild(opt);
      }
      gpuSelect.value = gpus.some(a => a.id === selected) ? selected : 'auto';
    }
    gpuSelect.disabled = !online || !state;
    const st = state?.status || {};
    let note = '正在检测显卡与编码器…';
    if (!online || !state) note = '等待云幕后台…';
    else if (!gpus.length) note = state.gpuDetectionError ? '显卡检测失败：' + state.gpuDetectionError : '未发现 DXGI 硬件显卡，将使用 CPU 兼容回退';
    else if (st.mode === 'mjpeg') note = 'CPU 兼容模式 · 重新选择显卡可重试';
    else if (st.gpu) {
      const kind = st.encoderHardware === true ? ' · 硬件编码' : st.encoderHardware === false ? ' · 软件编码' : '';
      note = st.gpu + ' · ' + (st.encoder || 'H.264') + kind;
    } else if (st.phase === 'running' || st.phase === 'starting') note = '正在检测显卡与编码器…';
    gpuStatusEl.textContent = note;
    gpuStatusEl.title = note;
  }
  function renderControls() {
    const disabled = !online || !state;
    syncTintControls();
    const vivid = Math.round(Number(localSettings.vivid) || 0);
    vividEl.value = String(vivid); vividOut.textContent = vivid + '%'; paintRange(vividEl, vivid, 100, '');
    const b = Math.round(localSettings.blur);
    blurEl.value = String(b); blurOut.textContent = b + ' px'; paintRange(blurEl, b, 12, '');
    for (const btn of fpsEl.querySelectorAll('[data-fps]')) btn.classList.toggle('cv-active', Number(btn.getAttribute('data-fps')) === localSettings.fps);
    tintEl.disabled = disabled; veilOpacityEl.disabled = disabled; blurEl.disabled = disabled;
    vividEl.disabled = disabled;
    for (const btn of fpsEl.querySelectorAll('[data-fps]')) btn.disabled = disabled;
    for (const key of LAYER_KEYS) { syncOpacityControl(key); opacityEls[key].disabled = disabled; }
    for (const key of PALETTE_KEYS) {
      colorEls[key].disabled = disabled; hexEls[key].disabled = disabled;
      if (!dirty.has('palette.' + key) && shadow.activeElement !== hexEls[key]) {
        colorEls[key].value = localSettings.palette[key];
        hexEls[key].value = localSettings.palette[key].toUpperCase();
      }
    }
    resetAppearanceBtn.disabled = disabled;
    renderGpuControls();
  }

  function renderPresets() {
    const theme = localSettings.theme === 'dark' ? 'dark' : 'light';
    if (presetTheme !== theme) {
      presetTheme = theme;
      presetsEl.textContent = '';
      for (const preset of APPEARANCE_PRESETS[theme]) {
        const btn = document.createElement('button');
        btn.type = 'button'; btn.className = 'cv-preset'; btn.setAttribute('data-preset', preset.name);
        btn.title = '应用配色 · ' + preset.name;
        const dots = document.createElement('span'); dots.className = 'cv-preset-dots';
        for (const key of ['accent', 'veil', 'surface']) {
          const dot = document.createElement('i'); dot.style.background = preset.palette[key]; dots.appendChild(dot);
        }
        const name = document.createElement('span'); name.className = 'cv-preset-name'; name.textContent = preset.name;
        btn.appendChild(dots); btn.appendChild(name);
        btn.addEventListener('click', () => applyPreset(preset));
        presetsEl.appendChild(btn);
      }
    }
    for (const btn of presetsEl.querySelectorAll('.cv-preset')) {
      const preset = APPEARANCE_PRESETS[theme].find(p => p.name === btn.getAttribute('data-preset'));
      const active = !!preset && PALETTE_KEYS.every(k => localSettings.palette[k] === preset.palette[k]);
      btn.classList.toggle('cv-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      btn.disabled = !online || !state;
    }
  }

  function renderAppearance() {
    if (!ui) return;
    for (const card of themeCards) {
      const active = card.getAttribute('data-theme-card') === localSettings.theme;
      card.classList.toggle('cv-active', active);
      card.setAttribute('aria-pressed', active ? 'true' : 'false');
      card.disabled = !online || !state;
    }
    renderPresets();
    for (const key of PALETTE_KEYS) {
      if (!dirty.has('palette.' + key) && shadow.activeElement !== hexEls[key]) {
        colorEls[key].value = localSettings.palette[key];
        hexEls[key].value = localSettings.palette[key].toUpperCase();
      }
    }
  }

  function filteredWallpapers() {
    if (!state) return [];
    return state.wallpapers.filter(w => {
      if (filterType !== 'all' && w.type !== filterType) return false;
      if (searchQuery && !w.title.toLowerCase().includes(searchQuery)) return false;
      return true;
    });
  }
  function renderTabs() {
    if (!state) return;
    const sig = state.wallpapers.map(w => w.id + ':' + w.type).join('|') + '#' + filterType;
    if (sig === tabsSignature) return;
    tabsSignature = sig;
    const types = [{ key: 'all', label: '全部' }];
    for (const [key, label] of [['video', '视频'], ['scene', '场景'], ['web', '网页'], ['application', '应用']]) if (state.wallpapers.some(w => w.type === key)) types.push({ key, label });
    tabsEl.textContent = '';
    for (const t of types) {
      const count = t.key === 'all' ? state.wallpapers.length : state.wallpapers.filter(w => w.type === t.key).length;
      const btn = document.createElement('button');
      btn.type = 'button'; btn.className = 'cv-tab' + (filterType === t.key ? ' cv-active' : '');
      btn.setAttribute('role', 'tab'); btn.setAttribute('aria-selected', filterType === t.key ? 'true' : 'false'); btn.setAttribute('data-type', t.key);
      btn.appendChild(document.createTextNode(t.label));
      const b = document.createElement('b'); b.textContent = String(count); btn.appendChild(b);
      tabsEl.appendChild(btn);
    }
  }
  function renderGrid() {
    if (!state) return;
    const items = filteredWallpapers();
    const sig = state.wallpapers.map(w => w.id).join('|') + '#' + filterType + '#' + searchQuery;
    if (sig !== gridSignature) {
      gridSignature = sig;
      gridEl.textContent = '';
      for (const wp of items) {
        const card = document.createElement('button');
        card.type = 'button'; card.className = 'cv-card'; card.setAttribute('data-id', wp.id);
        const thumb = document.createElement('div'); thumb.className = 'cv-thumb';
        if (wp.previewUrl) {
          const img = document.createElement('img'); img.loading = 'lazy'; img.decoding = 'async'; img.alt = ''; img.draggable = false;
          img.addEventListener('error', () => { if (img.parentNode) img.remove(); const fb = document.createElement('span'); fb.className = 'cv-thumb-fallback'; fb.textContent = (wp.title || '♪').slice(0, 1); thumb.appendChild(fb); });
          img.src = API + wp.previewUrl; thumb.appendChild(img);
        } else {
          const fb = document.createElement('span'); fb.className = 'cv-thumb-fallback'; fb.textContent = (wp.title || '♪').slice(0, 1); thumb.appendChild(fb);
        }
        const type = document.createElement('span'); type.className = 'cv-type'; type.setAttribute('data-type', wp.type); type.textContent = wp.typeLabel;
        const check = document.createElement('span'); check.className = 'cv-check'; check.innerHTML = ICON_CHECK;
        const spinner = document.createElement('span'); spinner.className = 'cv-spinner';
        thumb.appendChild(type); thumb.appendChild(check); thumb.appendChild(spinner);
        const body = document.createElement('div'); body.className = 'cv-card-body';
        const title = document.createElement('div'); title.className = 'cv-card-title'; title.textContent = wp.title; title.title = wp.title;
        const meta = document.createElement('div'); meta.className = 'cv-card-meta';
        const source = document.createElement('span'); source.className = 'cv-card-source'; source.textContent = wp.sourceLabel;
        const hint = document.createElement('span'); hint.textContent = '点击应用';
        meta.appendChild(source); meta.appendChild(hint);
        body.appendChild(title); body.appendChild(meta);
        card.appendChild(thumb); card.appendChild(body);
        card.setAttribute('aria-label', '应用壁纸：' + wp.title + '（' + wp.typeLabel + '）');
        gridEl.appendChild(card);
      }
      selectedRendered = null;
    }
    emptyEl.hidden = items.length > 0;
    if (!items.length) {
      emptyEl.innerHTML = state.wallpapers.length ? '<strong>没有找到匹配的壁纸</strong>试试其他关键词或切换类型筛选。' : '<strong>Wallpaper Engine 里还没有壁纸</strong>请先在 Wallpaper Engine 中订阅或创建壁纸。';
    }
    renderSelection();
  }
  function renderSelection() {
    if (!gridEl) return;
    const selected = state ? state.selectedId : null;
    for (const card of gridEl.querySelectorAll('.cv-card')) {
      const id = card.getAttribute('data-id'), isSel = id === selected;
      card.classList.toggle('cv-selected', isSel);
      card.classList.toggle('cv-busy', id === busyId);
      card.setAttribute('aria-pressed', isSel ? 'true' : 'false');
    }
    selectedRendered = selected;
  }
  function renderAll() {
    if (!state) { renderStatus(); return; }
    renderStatus(); renderControls(); renderTabs(); renderGrid(); renderAppearance();
  }

  // -------------------------------------------------------------------------
  // User actions
  // -------------------------------------------------------------------------
  async function selectWallpaper(id) {
    if (!online || !state || !id) return;
    const wp = state.wallpapers.find(w => w.id === id);
    if (!wp) return;
    if (state.selectedId === id && state.enabled && state.status.phase !== 'error') { showToast('正在使用「' + wp.title + '」'); return; }
    busyId = id; renderSelection();
    try {
      const next = await apiPost('/api/select', { id });
      next.status = { ...next.status, phase: 'starting', message: '正在铺开「' + wp.title + '」…' };
      applyServerState(next, false); renderAll();
      showToast('已选择「' + wp.title + '」，正在加载动态壁纸');
      if (!pollTimer) schedulePoll(400);
    } catch (err) { showToast('切换壁纸失败：' + err.message); }
    finally { busyId = null; renderSelection(); }
  }

  async function toggleEnabled() {
    if (!online || !state) return;
    const enable = !state.enabled;
    toggleBtn.disabled = true;
    try {
      const next = await apiPost('/api/toggle', { enabled: enable });
      applyServerState(next, false); renderAll();
      showToast(enable ? '已恢复动态壁纸' : '已暂停壁纸，网易云音乐已还原原始界面');
    } catch (err) { showToast('操作失败：' + err.message); toggleBtn.disabled = false; }
  }

  async function commitSettingsPatch(patch, dirtyKeys) {
    const keys = dirtyKeys || [];
    if (!online || !state) { keys.forEach(k => dirty.delete(k)); return false; }
    try {
      const next = await apiPost('/api/settings', patch);
      keys.forEach(k => dirty.delete(k));
      applyServerState(next, true); renderAll();
      return true;
    } catch (err) {
      keys.forEach(k => dirty.delete(k));
      showToast('设置保存失败：' + err.message);
      if (state) applyServerState({ ...state }, false);
      renderAll();
      return false;
    }
  }

  async function switchTheme(theme) {
    if (!online || !state || (theme !== 'light' && theme !== 'dark')) return;
    if (localSettings.theme === theme) return;
    // Drop in-flight slider edits from the outgoing theme; each profile is atomic.
    dirty.clear();
    try {
      const next = await apiPost('/api/settings', { theme });
      applyServerState(next, false); renderAll();
      showToast(theme === 'dark' ? '已切换到深色主题 · 夜幕' : '已切换到浅色主题 · 云白');
    } catch (err) { showToast('主题切换失败：' + err.message); }
  }

  async function applyPreset(preset) {
    if (!online || !state) return;
    for (const key of PALETTE_KEYS) dirty.delete('palette.' + key);
    localSettings.palette = { ...preset.palette };
    updateVisuals(); renderAll();
    try {
      const next = await apiPost('/api/settings', { palette: { ...preset.palette } });
      applyServerState(next, true); renderAll();
      showToast('已应用「' + preset.name + '」配色');
    } catch (err) {
      showToast('应用配色失败：' + err.message);
      if (state) applyServerState({ ...state }, false);
      renderAll();
    }
  }

  async function resetAppearance() {
    if (!online || !state) return;
    const theme = localSettings.theme === 'dark' ? 'dark' : 'light';
    const defs = APPEARANCE_DEFAULTS[theme];
    dirty.delete('tint');
    dirty.delete('vivid');
    for (const key of PALETTE_KEYS) dirty.delete('palette.' + key);
    for (const key of LAYER_KEYS) dirty.delete('opacity.' + key);
    localSettings.tint = defs.tint;
    localSettings.vivid = defs.vivid;
    localSettings.palette = { ...defs.palette };
    localSettings.opacity = { ...defs.opacity };
    updateVisuals(); renderAll();
    const ok = await commitSettingsPatch({ tint: defs.tint, vivid: defs.vivid, palette: { ...defs.palette }, opacity: { ...defs.opacity } }, []);
    if (ok) showToast('已恢复「' + (theme === 'dark' ? '夜幕' : '云白') + '」主题的默认外观');
  }

  // -------------------------------------------------------------------------
  // Polling loop + lifecycle
  // -------------------------------------------------------------------------
  async function refreshState() {
    if (destroyed) return;
    try {
      const next = await apiFetch('/api/state', {}, 2200);
      if (destroyed) return;
      online = true;
      // Preserve only controls currently held by the user (slider drag / HEX typing).
      applyServerState(next, true);
      renderAll();
      if (next.enabled && next.status.frameSeq > 0 && streamActive) {
        const idle = Date.now() - (next.status.lastFrameAt || 0);
        if (idle < 5000 && wallpaperImg && wallpaperImg.naturalWidth === 0 && Date.now() - (streamWatchdog || 0) > 4500) { stopStream(); startStream(); }
      }
    } catch (err) { online = false; renderStatus(); renderControls(); renderAppearance(); }
  }
  function schedulePoll(delay) {
    if (destroyed) return;
    if (pollTimer) clearTimeout(pollTimer);
    pollTimer = setTimeout(async () => { pollTimer = null; await refreshState(); schedulePoll(900); }, delay || 900);
  }
  function destroy() {
    if (destroyed) return;
    destroyed = true; plugin.alive = false;
    if (pollTimer) { clearTimeout(pollTimer); pollTimer = null; }
    if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
    if (toastTimer) { clearTimeout(toastTimer); toastTimer = null; }
    stopStream();
    stopHls();
    document.removeEventListener('keydown', onDocumentKeydown, true);
    document.removeEventListener('mousedown', onDocumentMouseDown, true);
    document.removeEventListener('visibilitychange', onVisibilityChange);
    try { if (host) host.remove(); } catch (_) {}
    try { if (backdrop) backdrop.remove(); } catch (_) {}
    try {
      const root = document.documentElement;
      root.classList.remove('ncmwe-active');
      root.removeAttribute('data-ncmwe-theme');
      for (const name of THEME_ROOT_VARS) root.style.removeProperty(name);
    } catch (_) {}
    if (window.__NCMWE_PLUGIN__ === plugin) window.__NCMWE_PLUGIN__ = null;
  }
  plugin.destroy = destroy;
  plugin.emergencyShutdown = emergencyShutdown;
  plugin.debug = () => ({ hls: hlsInstance, video: wallpaperVideo, hlsActive, hlsSession, hlsMode, errors: hlsErrors.slice(-20) });

  createBackdrop();
  buildUi();
  renderStatus();
  refreshState();
  schedulePoll(900);
})();
