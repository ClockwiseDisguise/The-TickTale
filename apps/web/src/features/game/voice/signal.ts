import { voiceEvent, type VoiceEvent, type VoiceOperation } from '@ticktale/protocol/voice';
import { socketProtocols } from '../../../shared/socketTicket';

export class VoiceSignal {
  private socket?: WebSocket;
  private authRequest?: AbortController;
  private closed = false;
  private next = 0;
  private pending = new Map<number, {
    resolve(data: Record<string, unknown>): void;
    reject(error: Error): void;
    timer: number;
    queued?: string;
  }>();

  constructor(private event: (message: VoiceEvent) => void, private lost: (reason: string, interrupted?: boolean) => void) {
    this.connect();
  }

  private connect(protocols?: string[]) {
    if (this.closed) return;
    const socket = this.socket = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws/voice', protocols);
    const direct = !protocols;
    let opened = false;
    socket.onopen = () => {
      if (this.socket !== socket) return;
      opened = true;
      for (const p of this.pending.values()) {
        if (!p.queued) continue;
        socket.send(p.queued);
        p.queued = undefined;
      }
    };
    socket.onclose = e => {
      if (this.socket !== socket) return;
      this.socket = undefined;
      // 仅补救从未连上的握手。已发送的邀请、加入、发流等操作不能重放。
      if (!opened && direct) {
        this.authRequest = new AbortController();
        void socketProtocols('voice', this.authRequest).then(next => this.connect(next), () => {
          if (!this.closed) this.lost('语音暂时无法连接，请重试');
        });
        return;
      }
      this.lost(e.code === 4006 ? '' : e.code === 4004 ? '同时使用语音的房间已满，请稍后重试'
        : e.code === 4005 ? '本桌语音人数已满，请稍后重试'
        : e.code === 4003 ? '目前无法加入语音，仍可使用文字聊天'
        : e.code === 4002 ? '此账号已在另一页面加入语音，请先在那里退出'
        : e.code === 4001 ? '房间状态已更新，语音已退出'
        : e.code === 1008 ? '语音权限已变更，请重新加入' : '语音连接中断，请重试', e.code === 1006 || e.code === 1011);
    };
    socket.onmessage = e => {
      if (this.socket !== socket) return;
      try {
        const message = voiceEvent.parse(JSON.parse(String(e.data)));
        if (message.type !== 'result') return this.event(message);
        const pending = this.pending.get(message.id);
        if (!pending) return;
        this.pending.delete(message.id);
        clearTimeout(pending.timer);
        pending.resolve(message.data);
      } catch { this.lost('语音响应异常，请重试'); }
    };
  }

  request(op: VoiceOperation): Promise<Record<string, unknown>> {
    if (this.closed) return Promise.reject(new Error('语音已关闭'));
    const id = ++this.next;
    return new Promise((resolve, reject) => {
      const timer = window.setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('语音连接超时'));
      }, 10000);
      const payload = JSON.stringify({ ...op, id });
      const socket = this.socket?.readyState === WebSocket.OPEN ? this.socket : undefined;
      this.pending.set(id, { resolve, reject, timer, queued: socket ? undefined : payload });
      socket?.send(payload);
    });
  }

  close() {
    this.closed = true;
    this.authRequest?.abort();
    const socket = this.socket;
    this.socket = undefined;
    socket?.close();
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(new Error('语音已关闭'));
    }
    this.pending.clear();
  }
}
