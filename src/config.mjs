// Project paths, Wallpaper Engine discovery and persisted preferences.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DATA_DIR = path.join(ROOT, 'data');
export const LOG_DIR = path.join(ROOT, 'logs');
export const CONFIG_PATH = path.join(DATA_DIR, 'config.json');
export const WE_WINDOW_TITLE = 'NCMWE_CloudVeil_Capture';

// Each theme keeps its own appearance profile, so switching between light and
// dark never destroys custom colours made for the other theme.
export const APPEARANCE_DEFAULTS = Object.freeze({
  light: Object.freeze({
    palette: Object.freeze({ accent: '#fc3d49', veil: '#f7f9fc', surface: '#ffffff' }),
    opacity: Object.freeze({ sidebar: 0.80, header: 0.88, footer: 0.82, panel: 0.92 }),
    tint: 0.34,
    vivid: 40,
  }),
  dark: Object.freeze({
    palette: Object.freeze({ accent: '#ff647c', veil: '#070b15', surface: '#12192b' }),
    opacity: Object.freeze({ sidebar: 0.86, header: 0.94, footer: 0.89, panel: 0.93 }),
    // A near-black veil above ~40% turns bright pastel artwork grey. Keep the
    // dark chrome but preserve wallpaper colour with a lighter veil + vibrance.
    tint: 0.34,
    vivid: 60,
  }),
});

export const APPEARANCE_KEYS = Object.freeze(['accent', 'veil', 'surface']);
export const OPACITY_KEYS = Object.freeze(['sidebar', 'header', 'footer', 'panel']);
export const GPU_ENCODERS = Object.freeze(['auto', 'nvenc', 'qsv', 'amf', 'mf', 'x264']);

export const DEFAULT_CONFIG = Object.freeze({
  version: 2,
  enabled: true,
  selectedId: null,
  theme: 'light',
  tint: APPEARANCE_DEFAULTS.light.tint,
  vivid: APPEARANCE_DEFAULTS.light.vivid,
  blur: 0,
  fps: 18,
  gpuAdapter: 'auto',
  gpuEncoder: 'auto',
  palette: APPEARANCE_DEFAULTS.light.palette,
  opacity: APPEARANCE_DEFAULTS.light.opacity,
  themeMemory: APPEARANCE_DEFAULTS,
});

export const TYPE_LABELS = Object.freeze({
  video: '视频',
  scene: '场景',
  web: '网页',
  application: '应用',
});

export const PREVIEW_MIME = Object.freeze({
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
});

function readJson(file) {
  // Wallpaper Engine writes a UTF-8 BOM in several of its files.
  return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
}

function slug(value) {
  return String(value).toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'wallpaper';
}

function steamLibraries() {
  const libs = new Set();
  const addSteam = (steamPath) => {
    if (!steamPath) return;
    const root = path.resolve(steamPath.replace(/^"|"$/g, ''));
    libs.add(path.join(root, 'steamapps', 'common', 'wallpaper_engine'));
    const vdf = path.join(root, 'steamapps', 'libraryfolders.vdf');
    try {
      const text = fs.readFileSync(vdf, 'utf8');
      for (const m of text.matchAll(/"path"\s+"([^"]+)"/gi)) {
        libs.add(path.join(m[1].replace(/\\\\/g, '\\'), 'steamapps', 'common', 'wallpaper_engine'));
      }
    } catch { /* libraryfolders.vdf is optional */ }
  };
  const env = process.env;
  const candidates = [
    env.NCMWE_WALLPAPER_ENGINE_DIR,
    env.WALLPAPER_ENGINE_DIR,
    'D:\\Steam\\steamapps\\common\\wallpaper_engine',
    path.join(env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Steam', 'steamapps', 'common', 'wallpaper_engine'),
    path.join(env.ProgramFiles || 'C:\\Program Files', 'Steam', 'steamapps', 'common', 'wallpaper_engine'),
    'C:\\Program Files (x86)\\Steam\\steamapps\\common\\wallpaper_engine',
    'C:\\Program Files\\Steam\\steamapps\\common\\wallpaper_engine',
  ];
  for (const c of candidates) if (c) libs.add(c);
  for (const hive of ['HKCU\\Software\\Valve\\Steam', 'HKLM\\SOFTWARE\\WOW6432Node\\Valve\\Steam', 'HKLM\\SOFTWARE\\Valve\\Steam']) {
    try {
      const out = execFileSync('reg.exe', ['query', hive, '/v', 'SteamPath'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
      const m = out.match(/SteamPath\s+REG_\w+\s+(.+)/);
      if (m) addSteam(m[1].trim());
    } catch { /* registry lookup is best-effort */ }
  }
  return [...libs];
}

/** Locate the Wallpaper Engine installation that owns wallpaper64.exe. */
export function findWallpaperEngine() {
  const tried = [];
  const configRoots = [
    process.env.NCMWE_WALLPAPER_ENGINE_DIR,
    ...steamLibraries(),
  ].filter(Boolean);
  for (const dir of configRoots) {
    tried.push(dir);
    const exe = path.join(dir, 'wallpaper64.exe');
    if (fs.existsSync(exe) && fs.existsSync(path.join(dir, 'projects'))) {
      return { dir: path.normalize(dir), exe };
    }
    const cfg = path.join(dir, 'config.json');
    try {
      const weConfig = readJson(cfg);
      const installDir = weConfig.installdirectory || weConfig.installDirectory;
      if (installDir) {
        const resolved = path.resolve(String(installDir).replace(/\//g, '\\'));
        const altExe = path.join(resolved, 'wallpaper64.exe');
        if (fs.existsSync(altExe)) return { dir: resolved, exe: altExe };
      }
      if (fs.existsSync(path.join(dir, 'wallpaper64.exe'))) return { dir: path.normalize(dir), exe: path.join(dir, 'wallpaper64.exe') };
    } catch { /* try the next known location */ }
  }
  const err = new Error(`找不到 Wallpaper Engine（wallpaper64.exe）。已检查：${tried.slice(0, 4).join('；')}`);
  err.code = 'WE_NOT_FOUND';
  throw err;
}

function listDirs(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => path.join(dir, e.name));
  } catch { return []; }
}

/**
 * Read every installed project.json. Workshop presets (no type/entry, only a
 * dependency) are skipped, while legacy built-ins without `type` are treated
 * as scenes because their entry JSON is an old scene description.
 */
export function discoverWallpapers(weDir) {
  const seen = new Set();
  const wallpapers = [];
  const sources = [
    { dir: path.join(weDir, 'projects', 'myprojects'), source: 'my', priority: 1 },
    { dir: path.join(weDir, 'projects', 'defaultprojects'), source: 'builtin', priority: 2 },
    { dir: path.join(process.env.NCMWE_STEAM_LIBRARY || 'D:\\Steam', 'steamapps', 'workshop', 'content', '431960'), source: 'subscribed', priority: 0 },
  ];
  // Also inspect the actual Steam library that contains this WE install.
  const derivedWorkshop = path.join(path.dirname(path.dirname(path.dirname(weDir))), 'workshop', 'content', '431960');
  if (!sources.some(s => s.dir === derivedWorkshop)) sources.push({ dir: derivedWorkshop, source: 'subscribed', priority: 0 });
  if (process.env.NCMWE_WORKSHOP_DIR) sources.push({ dir: process.env.NCMWE_WORKSHOP_DIR, source: 'subscribed', priority: 0 });

  for (const { dir: sourceDir, source, priority } of sources) {
    for (const dir of listDirs(sourceDir)) {
      const projectFile = path.join(dir, 'project.json');
      if (!fs.existsSync(projectFile)) continue;
      let p;
      try { p = readJson(projectFile); } catch { continue; }
      if (!p || typeof p !== 'object' || !p.title || !p.file) continue;
      let type = String(p.type || '').toLowerCase();
      if (!type) {
        // Old official scene projects predate the explicit "type" field.
        if (/\.json$/i.test(p.file) && !p.dependency) type = 'scene';
        else continue;
      }
      if (!TYPE_LABELS[type]) continue;
      const base = path.basename(dir);
      let id = source === 'subscribed' ? `ws-${slug(base)}` : `${source === 'builtin' ? 'builtin' : 'mine'}-${slug(base)}`;
      if (seen.has(id)) id += `-${wallpapers.length}`;
      seen.add(id);
      let previewFile = null;
      let previewMime = null;
      if (typeof p.preview === 'string') {
        const candidate = path.resolve(dir, p.preview);
        const ext = path.extname(candidate).toLowerCase();
        if (PREVIEW_MIME[ext] && fs.existsSync(candidate) && candidate.startsWith(path.resolve(dir) + path.sep)) {
          previewFile = candidate;
          previewMime = PREVIEW_MIME[ext];
        }
      }
      wallpapers.push({
        id,
        title: String(p.title),
        type,
        typeLabel: TYPE_LABELS[type],
        source,
        sourceLabel: source === 'subscribed' ? '创意工坊' : source === 'my' ? '我的壁纸' : '内置',
        projectFile,
        projectDir: dir,
        previewFile,
        previewMime,
        priority,
        workshopId: /^\d+$/.test(base) ? base : null,
      });
    }
  }
  wallpapers.sort((a, b) => a.priority - b.priority || (a.source === 'builtin' ? a.title.localeCompare(b.title, 'en') : a.title.localeCompare(b.title, 'zh-CN')));
  return wallpapers;
}

export function publicWallpaper(w) {
  return {
    id: w.id, title: w.title, type: w.type, typeLabel: w.typeLabel,
    source: w.source, sourceLabel: w.sourceLabel,
    previewUrl: w.previewFile ? `/api/preview/${encodeURIComponent(w.id)}?v=1` : null,
  };
}

export function pickDefaultWallpaper(wallpapers) {
  return wallpapers.find(w => w.source === 'subscribed' && w.type === 'video')
    || wallpapers.find(w => w.source === 'subscribed')
    || wallpapers.find(w => w.type === 'video')
    || wallpapers[0]
    || null;
}

function clampNumber(v, d, min, max) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : d;
}

/** Normalize a CSS hex colour to #rrggbb. Returns fallback for invalid input. */
export function normalizeHex(value, fallback) {
  if (typeof value !== 'string') return fallback;
  let s = value.trim().toLowerCase();
  if (!s.startsWith('#')) s = '#' + s;
  if (/^#[0-9a-f]{3}$/.test(s)) s = '#' + s.slice(1).split('').map(ch => ch + ch).join('');
  return /^#[0-9a-f]{6}$/.test(s) ? s : fallback;
}

export function cloneProfile(profile) {
  return {
    palette: { ...profile.palette },
    opacity: { ...profile.opacity },
    tint: profile.tint,
    vivid: profile.vivid,
  };
}

/** Validate one theme profile (palette + per-layer transparency + veil). */
export function sanitizeProfile(input, defaults) {
  const src = input && typeof input === 'object' ? input : {};
  const pal = src.palette && typeof src.palette === 'object' ? src.palette : {};
  const op = src.opacity && typeof src.opacity === 'object' ? src.opacity : {};
  const palette = {};
  for (const key of APPEARANCE_KEYS) palette[key] = normalizeHex(pal[key], defaults.palette[key]);
  const opacity = {};
  for (const key of OPACITY_KEYS) {
    opacity[key] = Math.round(clampNumber(op[key], defaults.opacity[key], 0, 1) * 100) / 100;
  }
  const tint = Math.round(clampNumber(src.tint, defaults.tint, 0, 0.8) * 100) / 100;
  const vivid = Math.round(clampNumber(src.vivid, defaults.vivid, 0, 100));
  return { palette, opacity, tint, vivid };
}

export function sanitizeConfig(input, fallback = DEFAULT_CONFIG) {
  const fb = fallback || DEFAULT_CONFIG;
  const raw = input && typeof input === 'object' ? input : {};
  const theme = (raw.theme !== undefined ? raw.theme : (fb.theme || 'light')) === 'dark' ? 'dark' : 'light';
  const switching = raw.theme !== undefined && raw.theme !== fb.theme;
  const themeDefaults = APPEARANCE_DEFAULTS[theme];
  // Explicitly switching themes in a partial patch starts from the incoming
  // theme's tuned profile; raw fields then override it. A full config from
  // disk simply overrides its already-switched profile.
  const paletteSource = switching
    ? { ...themeDefaults.palette, ...(raw.palette || {}) }
    : { ...themeDefaults.palette, ...(fb.palette || {}), ...(raw.palette || {}) };
  const opacitySource = switching
    ? { ...themeDefaults.opacity, ...(raw.opacity || {}) }
    : { ...themeDefaults.opacity, ...(fb.opacity || {}), ...(raw.opacity || {}) };
  const tintSource = switching ? (raw.tint !== undefined ? raw.tint : themeDefaults.tint) : (raw.tint !== undefined ? raw.tint : (fb.tint !== undefined ? fb.tint : themeDefaults.tint));
  const vividSource = switching ? (raw.vivid !== undefined ? raw.vivid : themeDefaults.vivid) : (raw.vivid !== undefined ? raw.vivid : (fb.vivid !== undefined ? fb.vivid : themeDefaults.vivid));
  const active = sanitizeProfile({ palette: paletteSource, opacity: opacitySource, tint: tintSource, vivid: vividSource }, themeDefaults);
  const rawMemory = raw.themeMemory && typeof raw.themeMemory === 'object'
    ? raw.themeMemory
    : (fb.themeMemory && typeof fb.themeMemory === 'object' ? fb.themeMemory : {});
  const fbProfile = sanitizeProfile({ palette: fb.palette, opacity: fb.opacity, tint: fb.tint, vivid: fb.vivid }, APPEARANCE_DEFAULTS[fb.theme === 'dark' ? 'dark' : 'light']);
  const memory = {};
  for (const mode of ['light', 'dark']) {
    const defaults = APPEARANCE_DEFAULTS[mode];
    let source = rawMemory[mode];
    if (!source) {
      if (mode === theme) source = active;
      else if (mode === (fb.theme === 'dark' ? 'dark' : 'light')) source = fbProfile;
      else source = defaults;
    }
    memory[mode] = sanitizeProfile(source, defaults);
  }
  memory[theme] = cloneProfile(active);
  return {
    version: 2,
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : (typeof fb.enabled === 'boolean' ? fb.enabled : true),
    selectedId: typeof raw.selectedId === 'string' ? raw.selectedId : (typeof fb.selectedId === 'string' ? fb.selectedId : null),
    theme,
    tint: active.tint,
    vivid: active.vivid,
    blur: Math.round(clampNumber(raw.blur !== undefined ? raw.blur : fb.blur, 0, 0, 12)),
    fps: Math.round(clampNumber(raw.fps !== undefined ? raw.fps : fb.fps, 18, 8, 60)),
    gpuAdapter: /^(auto|\d+)$/.test(String(raw.gpuAdapter !== undefined ? raw.gpuAdapter : (fb.gpuAdapter ?? 'auto')))
      ? String(raw.gpuAdapter !== undefined ? raw.gpuAdapter : (fb.gpuAdapter ?? 'auto')) : 'auto',
    gpuEncoder: GPU_ENCODERS.includes(raw.gpuEncoder !== undefined ? raw.gpuEncoder : fb.gpuEncoder)
      ? (raw.gpuEncoder !== undefined ? raw.gpuEncoder : fb.gpuEncoder) : 'auto',
    palette: active.palette,
    opacity: active.opacity,
    themeMemory: memory,
  };
}

/** Take a detached copy of the currently active theme profile. */
export function profileFromConfig(config) {
  return cloneProfile({ palette: config.palette, opacity: config.opacity, tint: config.tint, vivid: config.vivid });
}

/** Write a profile into the active flat fields. */
export function applyProfileToConfig(config, profile) {
  const clean = cloneProfile(profile);
  config.tint = clean.tint;
  config.vivid = clean.vivid;
  config.palette = clean.palette;
  config.opacity = clean.opacity;
}

/**
 * Switch the active theme while keeping each theme's colours and transparency
 * in its own memory slot. Invalid theme names are ignored.
 */
export function switchThemeProfile(config, nextTheme) {
  if (nextTheme !== 'light' && nextTheme !== 'dark') return config;
  if (config.theme === nextTheme) return config;
  const next = JSON.parse(JSON.stringify(config));
  if (!next.themeMemory || typeof next.themeMemory !== 'object') next.themeMemory = {};
  next.themeMemory[next.theme] = profileFromConfig(next);
  const incoming = next.themeMemory[nextTheme] || APPEARANCE_DEFAULTS[nextTheme];
  next.theme = nextTheme;
  applyProfileToConfig(next, incoming);
  next.themeMemory[nextTheme] = cloneProfile(incoming);
  return next;
}

export function loadConfig(file = CONFIG_PATH) {
  try {
    return sanitizeConfig(readJson(file));
  } catch {
    return sanitizeConfig({});
  }
}

export function saveConfig(config, file = CONFIG_PATH) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(config, null, 2) + '\n', 'utf8');
  fs.renameSync(temp, file);
}

export function getRuntimePaths() {
  const home = os.homedir();
  return {
    node: process.env.NCMWE_NODE || process.execPath,
    python: process.env.NCMWE_PYTHON || path.join(home, '.dsh', 'dsh-runtimes', 'dsh-primary-runtime', 'dependencies', 'python', 'python.exe'),
  };
}
