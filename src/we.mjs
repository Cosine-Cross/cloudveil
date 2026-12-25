// Thin wrapper around Wallpaper Engine's documented command-line controls.
// Wallpaper Engine does all decoding/rendering, so scene, video and web
// wallpapers behave exactly as they do on the desktop.
import { spawn } from 'node:child_process';

export class WallpaperEngine {
  constructor(weDir, exe, title) {
    this.dir = weDir;
    this.exe = exe;
    this.title = title;
  }

  _run(args, timeoutMs = 6000) {
    return new Promise((resolve) => {
      let done = false;
      let child;
      let timer = null;
      const finish = (result) => {
        if (done) return;
        done = true;
        if (timer) clearTimeout(timer);
        resolve(result);
      };
      try {
        child = spawn(this.exe, args, { cwd: this.dir, windowsHide: true, stdio: 'ignore' });
      } catch (err) {
        finish({ ok: false, message: err.message });
        return;
      }
      child.once('error', err => finish({ ok: false, message: err.message }));
      child.once('exit', (code, signal) => finish({ ok: code === 0 || code === null, code, signal }));
      timer = setTimeout(() => {
        // A normal control invocation exits promptly; if a GUI process stayed
        // alive we must not keep the command queue blocked on it.
        finish({ ok: true, timedOut: true });
      }, timeoutMs);
    });
  }

  /** Open a pop-out render window. It is moved off-screen by the capture worker. */
  openPopup(projectFile, width, height) {
    return this._run([
      '-control', 'openWallpaper',
      '-file', projectFile,
      '-playInWindow', this.title,
      '-width', String(width),
      '-height', String(height),
      '-borderless',
    ]);
  }

  closePopup() {
    return this._run(['-control', 'closeWallpaper', '-location', this.title]);
  }

  /** Query the popup path; also tells us whether Wallpaper Engine is responsive. */
  getPopupWallpaper() {
    return this._run(['-control', 'getWallpaper', '-location', this.title], 3000);
  }
}
