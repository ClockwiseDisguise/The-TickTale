import { randomUUID } from 'node:crypto';
import { serverRequire } from '../deps.mjs';
import { PROTOCOL_VERSION, clientRequestSchema, serverMessageSchema } from '../../packages/protocol/src/index.ts';

const WebSocket = serverRequire('ws');

/** Test driver only. Every frame is validated against the original protocol. */
export class ProtocolClient {
  pending = new Map();
  listeners = new Set();
  reconnectListeners = new Set();
  disposed = false;
  connectedBefore = false;
  attempts = 0;
  constructor(baseUrl, cookie) {
    this.url = baseUrl.replace(/^http/, 'ws') + '/ws';
    this.cookie = cookie;
  }
  open() {
    if (this.disposed) return Promise.reject(new Error('联调连接已关闭'));
    if (this.socket?.readyState === WebSocket.OPEN) return Promise.resolve();
    if (this.opening) return this.opening;
    clearTimeout(this.retry);
    this.opening = new Promise((resolve, reject) => {
      const socket = this.socket = new WebSocket(this.url, { headers: { Cookie: this.cookie }, handshakeTimeout: 10_000 });
      socket.once('open', () => {
        const reconnected = this.connectedBefore;
        this.connectedBefore = true; this.attempts = 0;
        resolve();
        if (reconnected) for (const listener of this.reconnectListeners) listener();
      });
      socket.once('error', reject);
      socket.on('error', () => {});
      socket.on('close', (code, reason) => {
        reject(new Error('联调连接已关闭'));
        for (const pending of this.pending.values()) { clearTimeout(pending.timer); pending.reject(new Error('联调连接已关闭')); }
        this.pending.clear();
        // Retry transport failures, never replace an expired authenticated grant.
        if (!this.disposed && this.connectedBefore && !String(reason).includes('Authentication')) {
          const delay = code === 1008 ? 1000 : Math.min(250 * 2 ** this.attempts++, 10_000);
          this.retry = setTimeout(() => { void this.open().catch(() => {}); }, delay);
          this.retry.unref();
        }
      });
      socket.on('message', data => {
        let message;
        try { message = serverMessageSchema.parse(JSON.parse(String(data))); }
        catch { this.close(); return; }
        if (message.kind === 'response') {
          const pending = this.pending.get(message.requestId);
          if (!pending) return;
          this.pending.delete(message.requestId); clearTimeout(pending.timer);
          if (message.ok) pending.resolve(message.result);
          else pending.reject(Object.assign(new Error(message.error.message), { code: message.error.code }));
        } else if (message.kind === 'event') {
          if ('sequence' in message && 'roomId' in message) socket.send(JSON.stringify({ version: PROTOCOL_VERSION, kind: 'ack', roomId: message.roomId, sequence: message.sequence }));
          for (const listener of this.listeners) listener(message);
        }
      });
    }).finally(() => { this.opening = undefined; });
    return this.opening;
  }
  request(type, payload) {
    const request = clientRequestSchema.parse({ version: PROTOCOL_VERSION, kind: 'request', requestId: randomUUID(), type, payload });
    if (this.socket?.readyState !== WebSocket.OPEN) return Promise.reject(new Error('联调连接尚未就绪'));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(request.requestId); reject(new Error(`请求超时：${type}`)); }, 15_000);
      this.pending.set(request.requestId, { resolve, reject, timer });
      this.socket.send(JSON.stringify(request), error => {
        if (!error) return;
        clearTimeout(timer); this.pending.delete(request.requestId); reject(error);
      });
    });
  }
  close() {
    this.disposed = true;
    clearTimeout(this.retry);
    this.listeners.clear();
    this.reconnectListeners.clear();
    this.socket?.terminate();
  }
}
