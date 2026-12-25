// 云幕 CloudVeil — wallpaper daemon for NetEase Cloud Music.
// Wallpaper Engine renders the real wallpaper in its pop-out window. This
// process parks that window off-screen, receives JPEG frames from the Python
// capture helper, and feeds them to the glass UI injected via local CDP.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import os from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import {
  ROOT, LOG_DIR, DATA_DIR, WE_WINDOW_TITLE, CONFIG_PATH, loadConfig, saveConfig,
  findWallpaperEngine, discoverWallpapers, publicWallpaper, pickDefaultWallpaper,
  sanitizeConfig, getRuntimePaths, APPEARANCE_DEFAULTS, cloneProfile,
  profileFromConfig, applyProfileToConfig, GPU_ENCODERS,
} from './config.mjs';
import { WallpaperEngine } from './we.mjs';
import { CdpConnection, findNetEasePage } from './cdp.mjs';
import { memoryPressure } from './memory.mjs';

const VERSION = '1.3.1';
const API_HOST = '127.0.0.1';
const API_PORT = Number(process.env.NCMWE_PORT || 17654);
const CDP_PORT = Number(process.env.NCMWE_CDP_PORT || 9222);
const API_BASE = `http://${API_HOST}:${API_PORT}`;
const RENDERER_DIR = path.join(ROOT, 'src', 'renderer');
const WORKER_FILE = path.join(ROOT, 'src', 'capture_worker.py');
const GPU_WORKER_FILE = path.join(ROOT, 'src', 'gpu_worker.py');
const HLS_DIR = path.join(DATA_DIR, 'hls');
const GPU_BITRATE = Number(process.env.NCMWE_GPU_BITRATE || 30000000);
const runtimePaths = getRuntimePaths();
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

let logFile = path.join(LOG_DIR, 'daemon.log');
function setupLog() {
  fs.mkdirSync(LOG_DIR, { recursive: true });
  fs.mkdirSync(DATA_DIR, { recursive: true });
  try {
    if (fs.existsSync(logFile) && fs.statSync(logFile).size > 2 * 1024 * 1024) {
      fs.renameSync(logFile, path.join(LOG_DIR, 'daemon.old.log'));
    }
  } catch { /* rotation is best effort */ }
}
function log(level, ...parts) {
  const line = `[${new Date().toISOString()}] [${level}] ${parts.join(' ')}`;
  try { fs.appendFileSync(logFile, line + '\n', 'utf8'); } catch { /* ignore */ }
  if (process.env.NCMWE_CONSOLE === '1') {
    try { process.stdout.write(line + '\n'); } catch { /* ignore */ }
  }
}

// ---------------------------------------------------------------------------
// Persistent configuration + discovered wallpaper library
// ---------------------------------------------------------------------------
let config = loadConfig();
let weInfo = null;
let we = null;
let wallpapers = [];
let wallpaperById = new Map();
let discoveryError = null;

async function initialiseLibrary() {
  try {
    weInfo = findWallpaperEngine();
    we = new WallpaperEngine(weInfo.dir, weInfo.exe, WE_WINDOW_TITLE);
    wallpapers = discoverWallpapers(weInfo.dir);
    wallpaperById = new Map(wallpapers.map(w => [w.id, w]));
    log('info', `Wallpaper Engine: ${weInfo.dir}; found ${wallpapers.length} wallpapers`);
  } catch (err) {
    discoveryError = err.message;
    log('error', 'Wallpaper Engine discovery failed:', err.message);
    return;
  }
  const before = JSON.stringify(config);
  if (!config.selectedId || !wallpaperById.has(config.selectedId)) {
    const chosen = pickDefaultWallpaper(wallpapers);
    config.selectedId = chosen?.id || null;
  }
  if (before !== JSON.stringify(config)) {
    try { saveConfig(config); } catch (err) { log('warn', 'Could not save config:', err.message); }
  }
}

// ---------------------------------------------------------------------------
// Runtime state
// ---------------------------------------------------------------------------
let phase = 'waiting';
let phaseMessage = '等待网易云音乐启动…';
let actualFps = 0;
let captureSize = null;
let lastFrameAt = 0;
let lastError = null;
let latestFrame = null;
let frameSeq = 0;
let recentFrameTimes = [];

let worker = null;
let workerReadBuffer = Buffer.alloc(0);
let workerErrorText = '';
let preferCpu = process.env.NCMWE_ENCODER === 'cpu';
let workerKind = preferCpu ? 'cpu' : 'gpu'; // effective capture path of active/last worker
let captureSession = 0;
let gpuFallbackTried = false;
let gpuInfo = null;                 // READY info from gpu_worker.py
let gpuFramesPrev = 0;
let gpuStats = null;
let gpuAdapters = [];               // DXGI hardware adapters discovered at startup
let gpuDetectionError = null;
let captureRetryCount = 0;
let retryTimer = null;

let cdpConn = null;
let attached = false;
let dims = null;
let monitorBusy = false;
let reconnectTimer = null;

let activePopupOpen = false;
let appliedKey = '';
let appliedWallpaper = null;
let appliedDims = null;
let appliedFps = null;
let operation = 0;
let pendingReconcile = false;
let queue = Promise.resolve();
let shuttingDown = false;

const streamClients = new Set();

function setPhase(next, message = '') {
  if (phase !== next) log('info', `phase ${phase} -> ${next}${message ? ` (${message})` : ''}`);
  phase = next;
  phaseMessage = message;
}

function wallpaperKey() {
  if (!config.enabled || !attached || !dims || !config.selectedId) return '';
  return `${config.selectedId}|${dims.w}x${dims.h}|${config.fps}|${config.gpuAdapter}|${config.gpuEncoder}`;
}

function detectGpuAdapters() {
  if (!fs.existsSync(GPU_WORKER_FILE)) {
    gpuDetectionError = 'gpu_worker.py missing';
    return [];
  }
  const result = spawnSync(runtimePaths.python, ['-u', GPU_WORKER_FILE, '--list-gpus'], {
    cwd: ROOT, windowsHide: true, encoding: 'utf8', timeout: 20000, maxBuffer: 2 * 1024 * 1024,
  });
  if (result.error || result.status !== 0) {
    gpuDetectionError = String(result.error?.message || (result.stderr || '').trim().split('\n').slice(-1)[0] || 'GPU discovery failed');
    log('warn', 'GPU auto-detection:', gpuDetectionError);
    return [];
  }
  try {
    const parsed = JSON.parse(result.stdout.trim().split(/\r?\n/).pop());
    gpuDetectionError = null;
    return Array.isArray(parsed.adapters) ? parsed.adapters : [];
  } catch (err) {
    gpuDetectionError = err.message;
    log('warn', 'GPU discovery parse:', err.message);
    return [];
  }
}

function memorySnapshot() {
  const totalMB = Math.round(os.totalmem() / 1048576);
  const availableMB = Math.round(os.freemem() / 1048576);
  const daemonRSSMB = Math.round(process.memoryUsage().rss / 1048576 * 10) / 10;
  const workerRSSMB = workerKind === 'gpu' ? Number(gpuStats?.rssMB) || 0 : 0;
  const { thresholdMB, pressure } = memoryPressure(totalMB, availableMB, process.env.NCMWE_MEMORY_LOW_MB);
  return {
    totalMB, availableMB, pressure, thresholdMB,
    daemonRSSMB, workerRSSMB, workerPeakRSSMB: workerKind === 'gpu' ? Number(gpuStats?.peakRSSMB) || 0 : 0,
    pluginRSSMB: Math.round((daemonRSSMB + workerRSSMB) * 10) / 10,
  };
}

function getState() {
  return {
    version: VERSION,
    enabled: config.enabled,
    selectedId: config.selectedId,
    gpus: gpuAdapters,
    gpuDetectionError,
    memory: memorySnapshot(),
    settings: {
      theme: config.theme,
      tint: config.tint,
      vivid: config.vivid,
      blur: config.blur,
      fps: config.fps,
      gpuAdapter: config.gpuAdapter,
      gpuEncoder: config.gpuEncoder,
      palette: { ...config.palette },
      opacity: { ...config.opacity },
    },
    wallpapers: wallpapers.map(publicWallpaper),
    status: {
      phase,
      message: phaseMessage,
      session: captureSession,
      fps: actualFps,
      width: captureSize?.width || dims?.w || null,
      height: captureSize?.height || dims?.h || null,
      frameSeq,
      lastFrameAt,
      frameBytes: latestFrame?.length || 0,
      mode: workerKind === 'gpu' ? 'h264' : 'mjpeg',
      encoder: workerKind === 'gpu' ? (gpuInfo?.encoder || 'H.264 · 检测编码器…') : 'JPEG (CPU)',
      capture: workerKind === 'gpu' ? 'Windows.Graphics.Capture · D3D11' : 'GDI PrintWindow',
      gpu: gpuInfo?.gpu || null,
      gpuVendor: gpuInfo?.gpuVendor || null,
      adapterId: gpuInfo?.adapterId || null,
      encoderBackend: gpuInfo?.backend || null,
      encoderHardware: gpuInfo?.hardwareEncode ?? null,
      encoderPreset: gpuInfo?.preset || null,
      encoderFallbacks: gpuInfo?.encoderFallbacks || [],
      inputPath: gpuInfo?.inputPath || null,
      workerRSSMB: gpuStats?.rssMB || null,
      readMs: gpuStats?.readMs ?? null,
      encodeMs: gpuStats?.encodeMs ?? null,
      sourceWidth: gpuInfo?.sourceWidth || null,
      sourceHeight: gpuInfo?.sourceHeight || null,
      gop: gpuInfo?.gop || null,
      bitrate: workerKind === 'gpu' ? GPU_BITRATE : null,
      encoderFps: gpuStats?.fps || null,
      capturedFrames: gpuStats?.captured || null,
      skippedFrames: gpuStats?.skipped || 0,
      queuedPackets: gpuStats?.queuedPackets || null,
      lastSegmentBytes: gpuStats?.lastSegmentBytes || null,
      attached,
      error: lastError,
    },
  };
}

// ---------------------------------------------------------------------------
// Capture worker: Python -> length-prefixed JPEG frames on stdout
// ---------------------------------------------------------------------------
function onWorkerStdout(child, chunk) {
  if (worker !== child) return;
  workerReadBuffer = workerReadBuffer.length ? Buffer.concat([workerReadBuffer, chunk]) : chunk;
  while (workerReadBuffer.length >= 4) {
    const length = workerReadBuffer.readUInt32BE(0);
    if (length <= 0 || length > 12 * 1024 * 1024) {
      log('error', `capture protocol error: invalid frame size ${length}`);
      try { child.kill('SIGKILL'); } catch { /* ignore */ }
      worker = null;
      workerReadBuffer = Buffer.alloc(0);
      handleCaptureFailure('捕获数据异常');
      return;
    }
    if (workerReadBuffer.length < 4 + length) break;
    // Copy so the retained frame does not pin a much larger pipe buffer.
    const jpeg = Buffer.from(workerReadBuffer.subarray(4, 4 + length));
    workerReadBuffer = workerReadBuffer.subarray(4 + length);
    deliverFrame(jpeg);
  }
}

function onWorkerStderr(child, chunk) {
  if (worker !== child) return;
  workerErrorText += chunk.toString('utf8');
  let nl;
  while ((nl = workerErrorText.indexOf('\n')) >= 0) {
    const line = workerErrorText.slice(0, nl).trim();
    workerErrorText = workerErrorText.slice(nl + 1);
    if (!line) continue;
    if (line.startsWith('STATS ')) {
      try {
        const stat = JSON.parse(line.slice(6));
        actualFps = Number(stat.fps) || actualFps;
        if (workerKind === 'gpu') {
          gpuStats = stat;
          const total = Number(stat.frames) || 0;
          const delta = Math.max(0, total - gpuFramesPrev);
          gpuFramesPrev = total;
          if (delta > 0 && Number(stat.segments) > 0) {
            frameSeq += delta;
            lastFrameAt = Date.now();
            lastError = null;
            if (phase === 'starting' || phase === 'waiting') {
              setPhase('running', '');
              lastError = null;
              captureRetryCount = 0;
            } else if (phase === 'running') phaseMessage = '';
          }
        }
      } catch { /* ignore malformed stats line */ }
    } else if (line.startsWith('READY ')) {
      try {
        captureSize = JSON.parse(line.slice(6));
        if (workerKind === 'gpu') gpuInfo = captureSize;
      } catch { /* ignore */ }
      log('info', line);
    } else if (line.startsWith('ERROR') || line.startsWith('WARN') || line.startsWith('GONE')) {
      lastError = line.replace(/^(ERROR|WARN|GONE) /, '');
      log(line.startsWith('WARN') ? 'warn' : 'error', line);
    } else {
      log('worker', line);
    }
  }
  if (workerErrorText.length > 8000) workerErrorText = workerErrorText.slice(-2000);
}

function deliverFrame(jpeg) {
  latestFrame = jpeg;
  frameSeq += 1;
  lastFrameAt = Date.now();
  recentFrameTimes.push(lastFrameAt);
  if (recentFrameTimes.length > 80) recentFrameTimes.shift();
  if (phase === 'starting' || phase === 'waiting') {
    setPhase('running', '');
    lastError = null;
    captureRetryCount = 0;
  } else if (phase === 'running') {
    phaseMessage = '';
  }
  broadcastFrame(jpeg);
}

function stopWorker() {
  const child = worker;
  worker = null;
  workerReadBuffer = Buffer.alloc(0);
  workerErrorText = '';
  actualFps = 0;
  if (!child || child.exitCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    let settled = false;
    const done = () => { if (!settled) { settled = true; clearTimeout(killTimer); clearTimeout(waitTimer); resolve(); } };
    child.once('exit', done);
    try { child.kill('SIGTERM'); } catch { done(); return; }
    const killTimer = setTimeout(() => { try { if (child.exitCode === null) child.kill('SIGKILL'); } catch { /* ignore */ } }, 700);
    const waitTimer = setTimeout(done, 1100);
  });
}

function clearHlsDir() {
  try {
    fs.rmSync(HLS_DIR, { recursive: true, force: true });
    fs.mkdirSync(HLS_DIR, { recursive: true });
  } catch (err) { log('warn', 'clear HLS dir:', err.message); }
}

async function startWorker(width, height, fps) {
  await stopWorker();
  if (shuttingDown) return;
  captureSession += 1;
  lastError = null;
  gpuInfo = null;
  gpuStats = null;
  gpuFramesPrev = 0;
  latestFrame = null;
  const useGpu = !preferCpu && fs.existsSync(GPU_WORKER_FILE);
  workerKind = useGpu ? 'gpu' : 'cpu';
  let args;
  if (useGpu) {
    clearHlsDir();
    const adapter = process.env.NCMWE_GPU_ADAPTER || config.gpuAdapter || 'auto';
    const encoder = process.env.NCMWE_GPU_ENCODER || config.gpuEncoder || 'auto';
    args = ['-u', GPU_WORKER_FILE, '--title', WE_WINDOW_TITLE, '--width', String(width), '--height', String(height), '--fps', String(fps), '--bitrate', String(GPU_BITRATE), '--hls-dir', HLS_DIR, '--adapter', adapter, '--encoder', encoder];
  } else {
    args = ['-u', WORKER_FILE, '--title', WE_WINDOW_TITLE, '--width', String(width), '--height', String(height), '--fps', String(fps), '--quality', '82'];
  }
  let child;
  try {
    child = spawn(runtimePaths.python, args, { cwd: ROOT, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (err) {
    handleCaptureFailure(`无法启动帧捕获：${err.message}`);
    return;
  }
  worker = child;
  workerReadBuffer = Buffer.alloc(0);
  workerErrorText = '';
  actualFps = 0;
  lastFrameAt = 0;
  if (workerKind === 'gpu') {
    child.stdout.on('data', () => { /* GPU worker communicates through HLS files + stderr stats. */ });
  } else {
    child.stdout.on('data', chunk => onWorkerStdout(child, chunk));
  }
  child.stderr.on('data', chunk => onWorkerStderr(child, chunk));
  child.once('error', (err) => {
    if (worker !== child) return;
    worker = null;
    handleCaptureFailure(`无法启动帧捕获：${err.message}`);
  });
  child.once('exit', async (code, signal) => {
    if (worker !== child) return;
    worker = null;
    actualFps = 0;
    if (shuttingDown) return;
    const failedKind = workerKind;
    const reason = lastError || `Wallpaper Engine 捕获进程已退出（${code ?? signal ?? '未知'}）`;
    if (failedKind === 'gpu' && !gpuFallbackTried && !gpuInfo && config.enabled && attached) {
      // Last-resort degradation: if WGC/WinRT itself or every H.264 encoder
      // failed, a machine still gets the old JPEG path instead of a dead UI.
      gpuFallbackTried = true;
      preferCpu = true;
      lastError = null;
      log('warn', `GPU pipeline unavailable (${reason}); falling back to CPU JPEG`);
      await startWorker(width, height, fps);
      return;
    }
    handleCaptureFailure(reason);
  });
  log('info', `${workerKind === 'gpu' ? `GPU (WGC + H.264, adapter ${process.env.NCMWE_GPU_ADAPTER || config.gpuAdapter || 'auto'}, encoder ${process.env.NCMWE_GPU_ENCODER || config.gpuEncoder || 'auto'})` : 'CPU (GDI + JPEG)'} capture worker started pid=${child.pid} for ${width}x${height} @ ${fps} fps`);
}

function handleCaptureFailure(message) {
  if (shuttingDown || !config.enabled) return;
  actualFps = 0;
  lastError = message;
  setPhase('error', message);
  if (retryTimer || captureRetryCount >= 3) return;
  captureRetryCount += 1;
  const delay = 1600 * captureRetryCount;
  log('info', `capture retry ${captureRetryCount}/3 in ${delay} ms`);
  retryTimer = setTimeout(() => {
    retryTimer = null;
    if (shuttingDown || !config.enabled || !attached) return;
    appliedKey = '';
    scheduleReconcile('retry');
  }, delay);
}

// ---------------------------------------------------------------------------
// MJPEG relay (browser native, single connection) + JPEG snapshot fallback
// ---------------------------------------------------------------------------
function broadcastFrame(frame) {
  if (!streamClients.size) return;
  const header = Buffer.from(`--ncmweFrame\r\nContent-Type: image/jpeg\r\nContent-Length: ${frame.length}\r\n\r\n`, 'ascii');
  const tail = Buffer.from('\r\n', 'ascii');
  for (const res of [...streamClients]) {
    if (res.destroyed || res.writableEnded) { streamClients.delete(res); continue; }
    // If a client falls behind, drop frames for it rather than buffering
    // unbounded image data in Node or in the renderer.
    if (res.writableLength > 2 * 1024 * 1024) continue;
    try {
      res.write(header);
      res.write(frame);
      res.write(tail);
    } catch {
      streamClients.delete(res);
      try { res.destroy(); } catch { /* ignore */ }
    }
  }
}

function handleStream(req, res) {
  res.writeHead(200, {
    'Content-Type': 'multipart/x-mixed-replace; boundary=ncmweFrame',
    'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
    'Pragma': 'no-cache',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no',
    'Access-Control-Allow-Origin': '*',
  });
  res.flushHeaders?.();
  streamClients.add(res);
  const cleanup = () => streamClients.delete(res);
  req.on('close', cleanup);
  res.on('close', cleanup);
  res.on('error', cleanup);
  if (latestFrame) broadcastFrame(latestFrame);
}

// ---------------------------------------------------------------------------
// Reconciliation: keep WE popup + capture worker matching desired settings
// ---------------------------------------------------------------------------
function scheduleReconcile(reason, { force = false } = {}) {
  if (shuttingDown) return;
  if (force) appliedKey = '';
  if (pendingReconcile) return;
  pendingReconcile = true;
  const next = async () => {
    try { await reconcile(reason); }
    catch (err) {
      log('error', `reconcile(${reason}) failed:`, err.stack || err.message);
      lastError = err.message;
      setPhase('error', err.message);
    }
  };
  queue = queue.then(next).finally(() => {
    pendingReconcile = false;
    if (!shuttingDown && wallpaperKey() !== appliedKey && phase !== 'error') {
      // A newer request arrived while the previous transition was running.
      scheduleReconcile('followup');
    }
  });
  queue.catch(() => {});
}

async function stopActiveCapture() {
  operation += 1;
  await stopWorker();
  clearHlsDir();
  if (activePopupOpen && we) {
    const r = await we.closePopup();
    if (!r.ok) log('warn', 'closeWallpaper:', r.message || r.code);
    activePopupOpen = false;
  }
  appliedWallpaper = null;
  appliedDims = null;
  appliedFps = null;
  appliedKey = '';
}

async function reconcile(reason) {
  if (shuttingDown) return;
  if (!attached || !cdpConn || !dims) {
    if (worker || activePopupOpen) await stopActiveCapture();
    setPhase('waiting', discoveryError || '等待网易云音乐启动…');
    return;
  }
  if (!config.enabled) {
    if (worker || activePopupOpen) await stopActiveCapture();
    setPhase('disabled', '已暂停 · 点击恢复');
    return;
  }
  if (discoveryError || !we) {
    setPhase('error', discoveryError || 'Wallpaper Engine 不可用');
    return;
  }
  const wp = wallpaperById.get(config.selectedId);
  if (!wp) {
    setPhase('error', '没有可用的 Wallpaper Engine 壁纸');
    return;
  }
  const key = wallpaperKey();
  if (!key) return;
  if (key === appliedKey && ['running', 'starting'].includes(phase)) return;
  if (key === appliedKey && phase === 'error' && reason === 'heartbeat') return;

  const myOperation = ++operation;
  // Snapshot the desired canvas/settings. If another heartbeat arrives while
  // we await WE or the worker, appliedKey must describe what was actually
  // started (not the newer request), so the follow-up reconcile is scheduled.
  const wantedDims = { ...dims };
  const wantedFps = config.fps;
  const wantedKey = `${wp.id}|${wantedDims.w}x${wantedDims.h}|${wantedFps}|${config.gpuAdapter}|${config.gpuEncoder}`;
  const needReopen = appliedWallpaper !== wp.id || !activePopupOpen;
  const justWorker = !needReopen && worker;
  if (needReopen) {
    setPhase('starting', `正在铺开「${wp.title}」…`);
    lastError = null;
    if (worker) await stopWorker();
    if (activePopupOpen) {
      await we.closePopup();
      activePopupOpen = false;
      appliedWallpaper = null;
      await sleep(260);
    }
    // The user may have switched again while the old popup was closing.
    if (myOperation !== operation || shuttingDown || !attached || !cdpConn || !config.enabled || config.selectedId !== wp.id) return;
    if (!dims) return;
    const res = await we.openPopup(wp.projectFile, wantedDims.w, wantedDims.h);
    if (myOperation !== operation || shuttingDown) return;
    if (!res.ok) {
      lastError = `Wallpaper Engine 未能打开壁纸${res.message ? `：${res.message}` : ''}`;
      setPhase('error', lastError);
      appliedKey = wallpaperKey();
      return;
    }
    activePopupOpen = true;
    appliedWallpaper = wp.id;
    log('info', `${reason}: opened "${wp.title}" (${wp.type}) at ${wantedDims.w}x${wantedDims.h}`);
  } else {
    if (!justWorker) { appliedKey = ''; return; }
    setPhase('starting', needReopen ? phaseMessage : '正在调整壁纸画布…');
    await stopWorker();
    if (myOperation !== operation || shuttingDown || !attached || !cdpConn || !config.enabled || config.selectedId !== wp.id) return;
  }
  // Give WE a moment to create the popup; the worker also waits for its title.
  await startWorker(wantedDims.w, wantedDims.h, wantedFps);
  appliedDims = wantedDims;
  appliedFps = wantedFps;
  appliedKey = wantedKey;
}

// ---------------------------------------------------------------------------
// CDP attachment + renderer injection
// ---------------------------------------------------------------------------
const HEARTBEAT_EXPR = `JSON.stringify({ok:!!(window.__NCMWE_PLUGIN__&&window.__NCMWE_PLUGIN__.alive),w:window.innerWidth,h:window.innerHeight,d:window.devicePixelRatio||1})`;

async function injectRenderer(conn) {
  const css = fs.readFileSync(path.join(RENDERER_DIR, 'glass.css'), 'utf8');
  const js = fs.readFileSync(path.join(RENDERER_DIR, 'plugin.js'), 'utf8');
  await conn.evaluate(`(()=>{try{if(window.__NCMWE_PLUGIN__)window.__NCMWE_PLUGIN__.destroy()}catch(e){};const old=document.getElementById('ncmwe-glass-style');if(old)old.remove();const s=document.createElement('style');s.id='ncmwe-glass-style';s.textContent=${JSON.stringify(css)};(document.head||document.documentElement).appendChild(s);window.__NCMWE_API_BASE__=${JSON.stringify(API_BASE)};return true})()`);
  const hlsFile = path.join(RENDERER_DIR, 'hls.min.js');
  if (fs.existsSync(hlsFile)) {
    const hls = fs.readFileSync(hlsFile, 'utf8');
    await conn.evaluate(`if(!window.Hls){${hls}\n}\n//# sourceURL=cloudveil-hls.js`, { timeoutMs: 15000 });
  }
  await conn.evaluate(`${js}\n//# sourceURL=cloudveil-renderer.js`);
  log('info', 'renderer injected into NetEase Cloud Music');
}

async function heartbeat(conn) {
  let raw;
  try {
    raw = await conn.evaluate(HEARTBEAT_EXPR, { timeoutMs: 3500 });
  } catch (err) {
    // Context destruction during a SPA navigation/reload is expected.
    if (!/context|navigat|destroyed|closed|disconnected/i.test(err.message)) log('warn', 'heartbeat:', err.message);
    return null;
  }
  let info;
  try { info = JSON.parse(raw); } catch { return null; }
  if (!info.ok) {
    try { await injectRenderer(conn); raw = await conn.evaluate(HEARTBEAT_EXPR, { timeoutMs: 3500 }); info = JSON.parse(raw); }
    catch (err) { log('warn', 'reinject:', err.message); return null; }
  }
  if (!info.w || !info.h) return info;
  const nextDims = { w: Math.max(320, Math.round(info.w * (info.d || 1))), h: Math.max(240, Math.round(info.h * (info.d || 1))) };
  if (!dims || dims.w !== nextDims.w || dims.h !== nextDims.h) {
    dims = nextDims;
    log('info', `NetEase viewport ${info.w}x${info.h} @${info.d}x -> ${dims.w}x${dims.h}`);
    if (attached && config.enabled) {
      // Size changes only need the lightweight capture worker restarted.
      scheduleReconcile('viewport');
    }
  }
  return info;
}

function handleCdpClosed(conn) {
  if (cdpConn !== conn) return;
  cdpConn = null;
  attached = false;
  log('info', 'CDP connection closed');
  clearTimeout(reconnectTimer);
  reconnectTimer = setTimeout(() => {
    if (shuttingDown || cdpConn) return;
    // Grace period elapsed: hide our popup/capture while the app is closed.
    scheduleReconcile('detached', { force: true });
  }, 1300);
}

async function monitor() {
  if (monitorBusy || shuttingDown) return;
  monitorBusy = true;
  try {
    if (!cdpConn || !cdpConn.connected) {
      const target = await findNetEasePage(CDP_PORT);
      if (!target) {
        if (attached) handleCdpClosed(cdpConn);
        return;
      }
      const conn = new CdpConnection(target.webSocketDebuggerUrl);
      try { await conn.connect(); }
      catch (err) { log('warn', 'CDP connect:', err.message); return; }
      if (shuttingDown) { conn.close(); return; }
      cdpConn = conn;
      attached = true;
      clearTimeout(reconnectTimer);
      retryTimer && clearTimeout(retryTimer); retryTimer = null;
      conn.on('close', () => handleCdpClosed(conn));
      log('info', `CDP attached to "${target.title}" (${target.url})`);
      try {
        await injectRenderer(conn);
        await heartbeat(conn);
      } catch (err) {
        log('warn', 'initial inject:', err.message);
        conn.close();
        return;
      }
      captureRetryCount = 0;
      scheduleReconcile('attached', { force: true });
    } else {
      await heartbeat(cdpConn);
    }
  } catch (err) {
    log('warn', 'monitor:', err.message);
  } finally {
    monitorBusy = false;
  }
}

// ---------------------------------------------------------------------------
// Local HTTP API used by the injected UI
// ---------------------------------------------------------------------------
function corsHeaders(extra = {}) {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Private-Network': 'true',
    ...extra,
  };
}

function sendJson(res, status, value) {
  const body = Buffer.from(JSON.stringify(value), 'utf8');
  res.writeHead(status, corsHeaders({ 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': body.length, 'Cache-Control': 'no-store' }));
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > 64 * 1024) { reject(Object.assign(new Error('请求体过大'), { status: 413 })); req.destroy(); return; }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) { resolve({}); return; }
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch { reject(Object.assign(new Error('JSON 格式错误'), { status: 400 })); }
    });
    req.on('error', reject);
  });
}

function persistConfig() {
  try { saveConfig(config); } catch (err) { log('warn', 'saveConfig:', err.message); }
}

async function handleApi(req, res, url) {
  const pathname = url.pathname;
  if (req.method === 'OPTIONS') {
    res.writeHead(204, corsHeaders({ 'Access-Control-Max-Age': '600' }));
    res.end();
    return;
  }
  if (req.method === 'GET' && pathname === '/api/health') {
    sendJson(res, 200, { ok: true, name: 'cloudveil', version: VERSION, pid: process.pid, phase });
    return;
  }
  if (req.method === 'GET' && pathname === '/api/state') {
    sendJson(res, 200, getState());
    return;
  }
  if (req.method === 'GET' && pathname === '/api/frame.jpg') {
    if (!latestFrame) { sendJson(res, 503, { error: 'no frame yet' }); return; }
    res.writeHead(200, corsHeaders({ 'Content-Type': 'image/jpeg', 'Content-Length': latestFrame.length, 'Cache-Control': 'no-store, max-age=0' }));
    res.end(latestFrame);
    return;
  }
  if (req.method === 'GET' && pathname === '/api/stream.mjpeg') {
    handleStream(req, res);
    return;
  }
  if ((req.method === 'GET' || req.method === 'HEAD') && pathname === '/api/hls/index.m3u8') {
    try {
      const body = fs.readFileSync(path.join(HLS_DIR, 'index.m3u8'));
      res.writeHead(200, corsHeaders({ 'Content-Type': 'application/vnd.apple.mpegurl', 'Content-Length': body.length, 'Cache-Control': 'no-store, no-cache, must-revalidate', 'Pragma': 'no-cache' }));
      res.end(req.method === 'HEAD' ? undefined : body);
    } catch {
      sendJson(res, 404, { error: 'HLS playlist is not ready' });
    }
    return;
  }
  if ((req.method === 'GET' || req.method === 'HEAD') && pathname.startsWith('/api/hls/')) {
    const name = pathname.slice('/api/hls/'.length);
    if (!/^seg_\d{6}\.ts$/.test(name)) { sendJson(res, 404, { error: 'segment not found' }); return; }
    const file = path.join(HLS_DIR, name);
    let stat;
    try { stat = fs.statSync(file); } catch { sendJson(res, 404, { error: 'segment not found' }); return; }
    res.writeHead(200, corsHeaders({ 'Content-Type': 'video/mp2t', 'Content-Length': stat.size, 'Cache-Control': 'no-store, no-cache, must-revalidate', 'Pragma': 'no-cache' }));
    if (req.method === 'HEAD') { res.end(); return; }
    const stream = fs.createReadStream(file);
    stream.on('error', () => { try { res.destroy(); } catch { /* ignore */ } });
    stream.pipe(res);
    return;
  }
  if (req.method === 'GET' && pathname.startsWith('/api/preview/')) {
    let id;
    try { id = decodeURIComponent(pathname.slice('/api/preview/'.length)); } catch { id = ''; }
    const wp = wallpaperById.get(id);
    if (!wp?.previewFile) { sendJson(res, 404, { error: 'preview not found' }); return; }
    let stat;
    try { stat = fs.statSync(wp.previewFile); } catch { sendJson(res, 404, { error: 'preview not found' }); return; }
    res.writeHead(200, corsHeaders({ 'Content-Type': wp.previewMime, 'Content-Length': stat.size, 'Cache-Control': 'public, max-age=86400' }));
    if (req.method === 'HEAD') { res.end(); return; }
    const stream = fs.createReadStream(wp.previewFile);
    stream.on('error', () => { try { res.destroy(); } catch { /* ignore */ } });
    stream.pipe(res);
    return;
  }
  if (req.method !== 'POST') { sendJson(res, 404, { error: 'not found' }); return; }
  let body;
  try { body = await readJsonBody(req); }
  catch (err) { sendJson(res, err.status || 400, { error: err.message }); return; }

  if (pathname === '/api/select') {
    const wp = wallpaperById.get(String(body.id || ''));
    if (!wp) { sendJson(res, 400, { error: '未找到该壁纸，可能已从 Wallpaper Engine 取消订阅。' }); return; }
    config.selectedId = wp.id;
    config.enabled = true;
    persistConfig();
    captureRetryCount = 0;
    if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
    log('info', `user selected "${wp.title}" (${wp.id})`);
    scheduleReconcile('select', { force: true });
    sendJson(res, 200, getState());
    return;
  }
  if (pathname === '/api/toggle') {
    if (typeof body.enabled !== 'boolean') { sendJson(res, 400, { error: 'enabled 必须是布尔值' }); return; }
    config.enabled = body.enabled;
    if (config.enabled && (!config.selectedId || !wallpaperById.has(config.selectedId))) {
      config.selectedId = pickDefaultWallpaper(wallpapers)?.id || null;
    }
    persistConfig();
    captureRetryCount = 0;
    if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
    log('info', `wallpaper effect ${config.enabled ? 'enabled' : 'paused'}`);
    scheduleReconcile('toggle', { force: true });
    sendJson(res, 200, getState());
    return;
  }
  if (pathname === '/api/settings') {
    const before = { fps: config.fps, theme: config.theme, gpuAdapter: config.gpuAdapter, gpuEncoder: config.gpuEncoder };
    if (body.gpuEncoder !== undefined && !GPU_ENCODERS.includes(body.gpuEncoder)) {
      sendJson(res, 400, { error: 'gpuEncoder 必须是 auto/nvenc/qsv/amf/mf/x264' }); return;
    }
    if (body.gpuAdapter !== undefined) {
      if (!gpuAdapters.length) gpuAdapters = detectGpuAdapters();
      const requested = String(body.gpuAdapter);
      if (requested !== 'auto' && !gpuAdapters.some(a => a.id === requested)) {
        sendJson(res, 400, { error: '未找到所选显卡适配器；请刷新状态后重选' }); return;
      }
      body.gpuAdapter = requested;
    }
    const candidate = JSON.parse(JSON.stringify(config));
    let themeChanged = false;
    if (body.theme !== undefined) {
      if (body.theme !== 'light' && body.theme !== 'dark') { sendJson(res, 400, { error: 'theme 必须是 light 或 dark' }); return; }
      if (body.theme !== candidate.theme) {
        // Stash every custom colour/slider of the outgoing theme, then restore
        // the incoming theme's own profile (or its tuned defaults on first use).
        candidate.themeMemory[candidate.theme] = profileFromConfig(candidate);
        const nextProfile = candidate.themeMemory[body.theme] || APPEARANCE_DEFAULTS[body.theme];
        candidate.theme = body.theme;
        applyProfileToConfig(candidate, nextProfile);
        candidate.themeMemory[body.theme] = cloneProfile(nextProfile);
        themeChanged = true;
      }
    }
    if ('tint' in body) candidate.tint = body.tint;
    if ('vivid' in body) candidate.vivid = body.vivid;
    if ('blur' in body) candidate.blur = body.blur;
    if ('fps' in body) candidate.fps = body.fps;
    if (body.gpuAdapter !== undefined) candidate.gpuAdapter = body.gpuAdapter;
    if (body.gpuEncoder !== undefined) candidate.gpuEncoder = body.gpuEncoder;
    if (body.palette && typeof body.palette === 'object') {
      for (const key of ['accent', 'veil', 'surface']) if (key in body.palette) candidate.palette[key] = body.palette[key];
    }
    if (body.opacity && typeof body.opacity === 'object') {
      for (const key of ['sidebar', 'header', 'footer', 'panel']) if (key in body.opacity) candidate.opacity[key] = body.opacity[key];
    }
    config = sanitizeConfig(candidate);
    config.themeMemory[config.theme] = profileFromConfig(config);
    persistConfig();
    const gpuTouched = config.gpuAdapter !== before.gpuAdapter || config.gpuEncoder !== before.gpuEncoder || ('gpuAdapter' in body) || ('gpuEncoder' in body);
    if (gpuTouched && process.env.NCMWE_ENCODER !== 'cpu') {
      // Apply the chosen capture adapter / encoder and retry GPU after a
      // previous last-resort JPEG fallback or a transient encoder failure.
      preferCpu = false;
      gpuFallbackTried = false;
      captureRetryCount = 0;
      if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
      log('info', `GPU selection adapter=${config.gpuAdapter} encoder=${config.gpuEncoder}`);
      scheduleReconcile('gpu', { force: true });
    } else if (config.fps !== before.fps) scheduleReconcile('fps');
    if (themeChanged) log('info', `appearance theme ${before.theme} -> ${config.theme}`);
    sendJson(res, 200, getState());
    return;
  }
  if (pathname === '/api/shutdown') {
    sendJson(res, 200, { ok: true });
    setTimeout(() => shutdown('api'), 60);
    return;
  }
  sendJson(res, 404, { error: 'not found' });
}

const server = http.createServer((req, res) => {
  let url;
  try { url = new URL(req.url, API_BASE); } catch { res.writeHead(400); res.end(); return; }
  handleApi(req, res, url).catch((err) => {
    log('error', 'HTTP handler:', err.stack || err.message);
    if (!res.headersSent) sendJson(res, err.status || 500, { error: err.message || 'internal error' });
    else { try { res.end(); } catch { /* ignore */ } }
  });
});

// ---------------------------------------------------------------------------
// Clean shutdown
// ---------------------------------------------------------------------------
let shutdownDone = false;
async function shutdown(reason) {
  if (shutdownDone) return;
  shutdownDone = true;
  shuttingDown = true;
  log('info', `shutting down (${reason})`);
  clearInterval(monitorTimer);
  clearTimeout(reconnectTimer);
  if (retryTimer) clearTimeout(retryTimer);
  try {
    if (cdpConn?.connected) {
      await Promise.race([
        cdpConn.evaluate(`(()=>{try{window.__NCMWE_PLUGIN__&&window.__NCMWE_PLUGIN__.destroy();}catch(e){};const s=document.getElementById('ncmwe-glass-style');if(s)s.remove();document.documentElement.classList.remove('ncmwe-active');return true})()`, { timeoutMs: 1500 }),
        sleep(1700),
      ]);
    }
  } catch (err) { log('warn', 'renderer cleanup:', err.message); }
  try { cdpConn?.close(); } catch { /* ignore */ }
  for (const res of [...streamClients]) { try { res.end(); } catch { /* ignore */ } }
  streamClients.clear();
  await stopActiveCapture();
  await new Promise(resolve => {
    let finished = false;
    const done = () => { if (!finished) { finished = true; resolve(); } };
    server.close(done);
    setTimeout(done, 700);
  });
  log('info', 'stopped');
  process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('uncaughtException', (err) => { log('error', 'uncaughtException:', err.stack || err.message); });
process.on('unhandledRejection', (err) => { log('error', 'unhandledRejection:', err?.stack || String(err)); });

let monitorTimer = null;

async function main() {
  setupLog();
  log('info', `CloudVeil ${VERSION} starting; node=${process.version} python=${runtimePaths.python}`);
  gpuAdapters = detectGpuAdapters();
  if (gpuAdapters.length) {
    log('info', 'GPU auto-detection: ' + gpuAdapters.map(a => `${a.id}=${a.name} [${a.vendor}, ${a.dedicatedMemoryMB} MB, ${a.preferredEncoder}]${a.recommended ? ' ★auto' : ''}`).join(' | '));
    if (config.gpuAdapter !== 'auto' && !gpuAdapters.some(a => a.id === config.gpuAdapter)) {
      log('warn', `Configured GPU adapter ${config.gpuAdapter} is not present; switching back to auto`);
      config.gpuAdapter = 'auto';
      try { saveConfig(config); } catch { /* persisted later */ }
    }
  }
  // Single instance guard: a healthy HTTP server means we're already running.
  try {
    const existing = await fetch(`${API_BASE}/api/health`, { signal: AbortSignal.timeout(700) });
    if (existing.ok && (await existing.json()).name === 'cloudveil') {
      log('info', 'another CloudVeil daemon is already running; exiting');
      process.exit(0);
    }
  } catch { /* no existing instance */ }

  await initialiseLibrary();

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(API_PORT, API_HOST, () => resolve());
  }).catch((err) => {
    log('error', `HTTP listen ${API_HOST}:${API_PORT}:`, err.message);
    process.exit(1);
  });
  log('info', `API listening on ${API_BASE}`);

  if (we) {
    // A crashed previous daemon may have left its private popup parked offscreen.
    await we.closePopup();
  }
  monitorTimer = setInterval(monitor, 650);
  monitor();
}

main().catch((err) => {
  log('error', 'fatal:', err.stack || err.message);
  process.exit(1);
});
