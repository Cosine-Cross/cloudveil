import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  DEFAULT_CONFIG, APPEARANCE_DEFAULTS, sanitizeConfig, sanitizeProfile, loadConfig, saveConfig, publicWallpaper,
  findWallpaperEngine, discoverWallpapers, pickDefaultWallpaper, normalizeHex,
  switchThemeProfile, profileFromConfig,
} from '../src/config.mjs';

test('light/dark profiles, colours, opacity and FPS are clamped and normalized safely', () => {
  const c = sanitizeConfig({
    tint: 9, vivid: 999, blur: 99, fps: 999,
    palette: { accent: '#AbC', veil: 'not-a-colour', surface: '123456' },
    opacity: { sidebar: -1, header: 2, footer: 0.555, panel: 'bad' },
  });
  assert.equal(c.theme, 'light');
  assert.equal(c.tint, 0.8);
  assert.equal(c.blur, 12);
  assert.equal(c.fps, 60);
  assert.equal(c.vivid, 100);
  assert.deepEqual(c.palette, { accent: '#aabbcc', veil: '#f7f9fc', surface: '#123456' });
  assert.deepEqual(c.opacity, { sidebar: 0, header: 1, footer: 0.56, panel: 0.92 });
  assert.equal(sanitizeConfig({ tint: -5 }).tint, 0);
  assert.equal(sanitizeConfig({ fps: 'abc' }).fps, DEFAULT_CONFIG.fps);
  assert.equal(sanitizeConfig({ vivid: -5 }).vivid, 0);
  assert.equal(sanitizeConfig({ vivid: 'abc' }).vivid, APPEARANCE_DEFAULTS.light.vivid);
  assert.equal(sanitizeConfig({ enabled: 'false' }).enabled, true);
  assert.equal(sanitizeConfig({ selectedId: 'ws-123' }).selectedId, 'ws-123');
  assert.equal(normalizeHex('#AbC', '#000000'), '#aabbcc');
  assert.equal(normalizeHex('nope', '#123456'), '#123456');
});

test('config with appearance profiles round-trips through disk', () => {
  const dir = fs.mkdtempSync('cloudveil-test-');
  const file = `${dir}/config.json`;
  const config = sanitizeConfig({
    enabled: false, selectedId: 'ws-2903241954', theme: 'dark', tint: 0.67, blur: 3, fps: 30,
    palette: { accent: '#38bdf8', veil: '#030d1a', surface: '#0c1b2e' },
    opacity: { sidebar: 0.5, header: 0.7, footer: 0.8, panel: 0.6 },
  });
  saveConfig(config, file);
  assert.deepEqual(loadConfig(file), config);
  assert.equal(loadConfig(file).theme, 'dark');
  assert.equal(loadConfig(file).palette.accent, '#38bdf8');
  assert.equal(loadConfig(file).opacity.sidebar, 0.5);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('legacy v1 config migrates without losing wallpaper, FPS or veil', () => {
  const old = { version: 1, enabled: true, selectedId: 'ws-2903241954', tint: 0.28, blur: 3, fps: 24 };
  const c = sanitizeConfig(old);
  assert.equal(c.version, 2);
  assert.equal(c.selectedId, 'ws-2903241954');
  assert.equal(c.fps, 24);
  assert.equal(c.blur, 3);
  assert.equal(c.theme, 'light');
  assert.equal(c.tint, 0.28);
  assert.deepEqual(c.palette, APPEARANCE_DEFAULTS.light.palette);
  assert.deepEqual(c.opacity, APPEARANCE_DEFAULTS.light.opacity);
  assert.equal(c.themeMemory.light.tint, 0.28);
  assert.equal(c.themeMemory.dark.tint, APPEARANCE_DEFAULTS.dark.tint);
  assert.equal(c.vivid, APPEARANCE_DEFAULTS.light.vivid);
  assert.equal(c.themeMemory.dark.vivid, APPEARANCE_DEFAULTS.dark.vivid);
  assert.equal(c.gpuAdapter, 'auto');
  assert.equal(c.gpuEncoder, 'auto');
});

test('GPU adapter and encoder overrides are validated and persisted', () => {
  const tuned = sanitizeConfig({ gpuAdapter: '1', gpuEncoder: 'qsv' });
  assert.equal(tuned.gpuAdapter, '1');
  assert.equal(tuned.gpuEncoder, 'qsv');
  const dir = fs.mkdtempSync('cloudveil-gpu-test-');
  const file = `${dir}/config.json`;
  saveConfig(tuned, file);
  assert.equal(loadConfig(file).gpuAdapter, '1');
  assert.equal(loadConfig(file).gpuEncoder, 'qsv');
  fs.rmSync(dir, { recursive: true, force: true });
  assert.equal(sanitizeConfig({ gpuAdapter: 'evil; rm', gpuEncoder: 'h265' }).gpuAdapter, 'auto');
  assert.equal(sanitizeConfig({ gpuAdapter: 'evil; rm', gpuEncoder: 'h265' }).gpuEncoder, 'auto');
  assert.equal(sanitizeConfig({ gpuEncoder: 'x264' }).gpuEncoder, 'x264');
});

test('each theme keeps its own custom colours, tint and transparency', () => {
  let light = sanitizeConfig({
    tint: 0.33, vivid: 77, fps: 30, blur: 2,
    palette: { accent: '#123456', veil: '#f0f0f0', surface: '#fafafa' },
    opacity: { sidebar: 0.55, header: 0.66, footer: 0.77, panel: 0.44 },
  });
  // A dark profile starts from tuned dark defaults, never from light colours.
  let dark = switchThemeProfile(light, 'dark');
  assert.equal(dark.theme, 'dark');
  assert.equal(dark.fps, 30);
  assert.equal(dark.blur, 2);
  assert.deepEqual(dark.palette, APPEARANCE_DEFAULTS.dark.palette);
  assert.equal(dark.tint, APPEARANCE_DEFAULTS.dark.tint);
  assert.equal(dark.vivid, APPEARANCE_DEFAULTS.dark.vivid);
  assert.deepEqual(dark.opacity, APPEARANCE_DEFAULTS.dark.opacity);
  assert.deepEqual(dark.themeMemory.light.palette, light.palette);
  // Customize dark independently and persist through sanitizeConfig.
  dark = sanitizeConfig({ ...dark, tint: 0.71, vivid: 88, palette: { ...dark.palette, accent: '#00ffaa', surface: '#0c1b2e' }, opacity: { ...dark.opacity, sidebar: 0.52 } });
  assert.equal(dark.themeMemory.dark.palette.accent, '#00ffaa');
  assert.equal(dark.themeMemory.dark.opacity.sidebar, 0.52);
  assert.equal(dark.themeMemory.dark.vivid, 88);
  // Switching back restores the custom light profile intact.
  const back = switchThemeProfile(dark, 'light');
  assert.equal(back.theme, 'light');
  assert.deepEqual(back.palette, light.palette);
  assert.deepEqual(back.opacity, light.opacity);
  assert.equal(back.tint, 0.33);
  assert.equal(back.vivid, 77);
  assert.equal(back.themeMemory.dark.palette.accent, '#00ffaa');
  assert.equal(switchThemeProfile(back, 'neon'), back, 'invalid theme names are ignored');
  assert.deepEqual(profileFromConfig(light).palette, light.palette);
  assert.equal(sanitizeProfile({}, APPEARANCE_DEFAULTS.dark).tint, 0.34);
  assert.equal(sanitizeProfile({ vivid: 999 }, APPEARANCE_DEFAULTS.dark).vivid, 100);
  assert.equal(sanitizeProfile({ vivid: -5 }, APPEARANCE_DEFAULTS.dark).vivid, 0);
});

let we = null;
try { we = findWallpaperEngine(); } catch { /* the unit test also works without WE installed */ }

test('discovers real installed wallpapers and skips workshop presets', { skip: !we }, () => {
  const wallpapers = discoverWallpapers(we.dir);
  assert.ok(wallpapers.length >= 1, 'expected at least one installed wallpaper');
  assert.equal(new Set(wallpapers.map(w => w.id)).size, wallpapers.length, 'ids must be unique');
  for (const w of wallpapers) {
    assert.ok(['video', 'scene', 'web', 'application'].includes(w.type));
    assert.ok(w.title.length > 0);
    assert.ok(fs.existsSync(w.projectFile));
    if (w.previewFile) assert.ok(fs.existsSync(w.previewFile));
  }
  const presetOnly = wallpapers.find(w => w.id === 'ws-3344723039');
  assert.equal(presetOnly, undefined, 'preset-only dependency folder must not be listed');
  const video = wallpapers.find(w => w.id === 'ws-2903241954');
  if (video) assert.equal(video.type, 'video');
  const scene = wallpapers.find(w => w.id === 'ws-2983846453');
  if (scene) assert.equal(scene.type, 'scene');
});

test('public wallpaper payload never exposes local filesystem paths', () => {
  const pub = publicWallpaper({
    id: 'ws-1', title: 'Demo', type: 'video', typeLabel: '视频', source: 'subscribed', sourceLabel: '创意工坊',
    projectFile: 'D:/private/project.json', projectDir: 'D:/private', previewFile: 'D:/private/preview.gif',
    priority: 0,
  });
  assert.equal(pub.previewUrl, '/api/preview/ws-1?v=1');
  assert.equal('projectFile' in pub, false);
  assert.equal('previewFile' in pub, false);
  assert.equal(JSON.stringify(pub).includes('D:/private'), false);
});

test('default wallpaper prefers a subscribed video and falls back sensibly', () => {
  const list = [
    { id: 'a', source: 'builtin', type: 'scene' },
    { id: 'b', source: 'subscribed', type: 'scene' },
    { id: 'c', source: 'subscribed', type: 'video' },
  ];
  assert.equal(pickDefaultWallpaper(list).id, 'c');
  assert.equal(pickDefaultWallpaper(list.slice(0, 2)).id, 'b');
  assert.equal(pickDefaultWallpaper([]), null);
});
