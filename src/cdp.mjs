// Minimal Chrome DevTools Protocol client for NetEase Cloud Music's CEF page.
import { EventEmitter } from 'node:events';

export async function findNetEasePage(port = 9222, timeoutMs = 1800) {
  let response;
  try {
    response = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!response.ok) return null;
    const list = await response.json();
    return list.find(t => t.type === 'page' && /^orpheus:|music\.163\.com/i.test(t.url || t.url || ''))
      || list.find(t => t.type === 'page' && /网易云音乐/.test(t.title || ''))
      || list.find(t => t.type === 'page')
      || null;
  } catch {
    return null;
  }
}

export class CdpConnection extends EventEmitter {
  constructor(webSocketUrl) {
    super();
    this.url = webSocketUrl;
    this.ws = null;
    this.seq = 0;
    this.pending = new Map();
    this.connected = false;
  }

  connect(timeoutMs = 4500) {
    return new Promise((resolve, reject) => {
      let settled = false;
      let timer = null;
      let ws;
      try { ws = new WebSocket(this.url); } catch (err) { reject(err); return; }
      this.ws = ws;
      timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try { ws.close(); } catch { /* ignore */ }
        reject(new Error('CDP WebSocket connection timed out'));
      }, timeoutMs);
      ws.addEventListener('open', () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.connected = true;
        resolve(this);
      }, { once: true });
      ws.addEventListener('error', (ev) => {
        const err = new Error(`CDP WebSocket error: ${ev?.message || 'connection failed'}`);
        if (!settled) { settled = true; clearTimeout(timer); reject(err); }
        this._failPending(err);
      });
      ws.addEventListener('close', () => {
        clearTimeout(timer);
        const wasConnected = this.connected;
        this.connected = false;
        this._failPending(new Error('CDP connection closed'));
        if (wasConnected) this.emit('close');
        if (!settled) { settled = true; reject(new Error('CDP WebSocket closed before opening')); }
      });
      ws.addEventListener('message', (event) => {
        let message;
        try { message = JSON.parse(typeof event.data === 'string' ? event.data : Buffer.from(event.data).toString('utf8')); } catch { return; }
        if (message.id && this.pending.has(message.id)) {
          const entry = this.pending.get(message.id);
          this.pending.delete(message.id);
          if (entry.timer) clearTimeout(entry.timer);
          if (message.error) entry.reject(new Error(`${entry.method}: ${message.error.message || JSON.stringify(message.error)}`));
          else entry.resolve(message.result);
        } else if (message.method) {
          this.emit('event', message);
        }
      });
    });
  }

  _failPending(error) {
    for (const entry of this.pending.values()) {
      if (entry.timer) clearTimeout(entry.timer);
      entry.reject(error);
    }
    this.pending.clear();
  }

  send(method, params = {}, timeoutMs = 6000) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return Promise.reject(new Error('CDP is not connected'));
    return new Promise((resolve, reject) => {
      const id = ++this.seq;
      const timer = setTimeout(() => {
        if (this.pending.delete(id)) reject(new Error(`${method}: timed out after ${timeoutMs} ms`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer, method });
      try { this.ws.send(JSON.stringify({ id, method, params })); } catch (err) {
        this.pending.delete(id);
        clearTimeout(timer);
        reject(err);
      }
    });
  }

  async evaluate(expression, { awaitPromise = false, timeoutMs = 6000 } = {}) {
    const result = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise }, timeoutMs);
    if (result.exceptionDetails) {
      const detail = result.exceptionDetails.exception?.description || result.exceptionDetails.text || 'javascript exception';
      throw new Error(detail);
    }
    return result.result?.value;
  }

  close() {
    this.connected = false;
    try { this.ws?.close(); } catch { /* ignore */ }
    this._failPending(new Error('CDP client closed'));
  }
}
